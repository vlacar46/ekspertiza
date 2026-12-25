using System.Net;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using EkspertizaCameraBridge;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using Microsoft.Extensions.Logging;

namespace EkspertizaCameraBridge;

/// <summary>
/// Hosts the loopback/LAN HTTPS device API, loopback admin API, loopback adapter API, mDNS responder
/// and lease-expiry maintenance for the Bridge core. GUI and headless mode share exactly this host.
/// </summary>
public sealed class BridgeHost : IAsyncDisposable
{
    public BridgeOptions Options { get; }
    public BridgeIdentity Identity { get; }
    public BridgeService Service { get; }
    public string AdminToken { get; }
    public string AdapterToken { get; }
    public bool MdnsRunning => _mdns != null;
    public string? MdnsError { get; private set; }
    public string AdapterBaseUrl => $"http://127.0.0.1:{Options.AdapterPort}";

    private readonly Action<string>? _log;
    private WebApplication? _app;
    private MdnsResponder? _mdns;
    private CancellationTokenSource? _maintenanceCts;
    private Task? _maintenanceTask;

    private BridgeHost(BridgeOptions options, BridgeIdentity identity, BridgeService service, string adminToken, string adapterToken, Action<string>? log)
    {
        Options = options;
        Identity = identity;
        Service = service;
        AdminToken = adminToken;
        AdapterToken = adapterToken;
        _log = log;
    }

    public static async Task<BridgeHost> StartAsync(BridgeOptions options, Action<string>? log = null)
    {
        var identity = BridgeIdentity.LoadOrCreate(options);
        var service = new BridgeService(options, identity, log);
        string adminToken = string.IsNullOrWhiteSpace(options.AdminToken)
            ? Convert.ToHexString(RandomNumberGenerator.GetBytes(16))
            : options.AdminToken!;
        string adapterToken = options.AdapterEnabled
            ? AdapterTokenStore.LoadOrCreate(options.DataDir, options.AdapterToken)
            : "";
        var host = new BridgeHost(options, identity, service, adminToken, adapterToken, log);
        await host.StartWebAsync();
        return host;
    }

    private async Task StartWebAsync()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = Array.Empty<string>() });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(k =>
        {
            k.Limits.MaxRequestBodySize = 2L * 1024 * 1024;
            foreach (var ip in Options.BindAddresses.Distinct())
            {
                k.Listen(ip, Options.Port, lo =>
                {
                    lo.Protocols = HttpProtocols.Http1AndHttp2;
                    lo.UseHttps(https =>
                    {
                        https.ServerCertificate = Identity.ServerCertificate;
                        // Pairing must work before the phone has a registered client cert.
                        // Every non-pairing /v1 endpoint enforces the registered SPKI allowlist.
                        https.ClientCertificateMode = ClientCertificateMode.AllowCertificate;
                        https.ClientCertificateValidation = (_, _, _) => true;
                        https.CheckCertificateRevocation = false;
                        https.SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13;
                    });
                });
            }
            if (Options.AdapterEnabled)
            {
                k.Listen(IPAddress.Loopback, Options.AdapterPort, lo =>
                {
                    lo.Protocols = HttpProtocols.Http1;
                });
            }
        });

        var app = builder.Build();

        // Boundary + token authentication for the router.
        app.Use(async (ctx, next) =>
        {
            string path = ctx.Request.Path.Value ?? "";
            int localPort = ctx.Connection.LocalPort;
            var remote = ctx.Connection.RemoteIpAddress;
            bool isLoopback = remote != null && IPAddress.IsLoopback(remote.IsIPv4MappedToIPv6 ? remote.MapToIPv4() : remote);

            if (Options.AdapterEnabled && localPort == Options.AdapterPort)
            {
                if (!isLoopback)
                {
                    await WriteError(ctx, 403, "adapter_loopback_only", "Adapter API is available only on loopback.");
                    return;
                }
                if (!path.StartsWith("/adapter/v1/", StringComparison.Ordinal))
                {
                    await WriteError(ctx, 404, "not_found", "Adapter endpoint not found.");
                    return;
                }
                string supplied = ctx.Request.Headers["X-Bridge-Adapter-Token"].ToString();
                if (!FixedTimeEquals(supplied, AdapterToken))
                {
                    await WriteError(ctx, 403, "adapter_forbidden", "Invalid adapter token.");
                    return;
                }
                await next();
                return;
            }

            if (path.StartsWith("/adapter/", StringComparison.OrdinalIgnoreCase))
            {
                await WriteError(ctx, 404, "not_found", "Adapter API is not exposed on the LAN listener.");
                return;
            }

            if (path.StartsWith("/admin/", StringComparison.Ordinal))
            {
                if (!isLoopback || remote == null)
                {
                    await WriteError(ctx, 403, "admin_loopback_only", "Admin API is available only from loopback.");
                    return;
                }
                string supplied = ctx.Request.Headers["X-Admin-Token"].ToString();
                if (!FixedTimeEquals(supplied, AdminToken))
                {
                    await WriteError(ctx, 403, "admin_forbidden", "Invalid admin token.");
                    return;
                }
                await next();
                return;
            }

            if (path.Equals("/v1/pair", StringComparison.OrdinalIgnoreCase))
            {
                await next();
                return;
            }

            if (path.StartsWith("/v1/", StringComparison.OrdinalIgnoreCase))
            {
                var cert = ctx.Connection.ClientCertificate;
                if (cert == null)
                {
                    await WriteError(ctx, 401, "client_certificate_required", "A registered client certificate is required.");
                    return;
                }
                string pin;
                try { pin = BridgeIdentity.ComputeSpkiSha256Hex(cert); }
                catch
                {
                    await WriteError(ctx, 403, "unknown_device", "Client certificate public key is not supported.");
                    return;
                }
                var device = Service.Authenticate(pin);
                if (device == null)
                {
                    await WriteError(ctx, 403, "unknown_device", "This device is not paired with the bridge.");
                    return;
                }
                ctx.Items["device"] = device;
                ctx.Items["clientCert"] = cert;
            }
            await next();
        });

        // Convert API exceptions into the stable JSON error shape.
        app.Use(async (ctx, next) =>
        {
            try
            {
                await next();
            }
            catch (ApiException ex)
            {
                if (!ctx.Response.HasStarted) await WriteError(ctx, ex.Status, ex.Code, ex.Message, ex.Extra);
            }
            catch (JsonException)
            {
                if (!ctx.Response.HasStarted) await WriteError(ctx, 400, "bad_json", "Request body is not valid JSON.");
            }
            catch (Microsoft.AspNetCore.Http.BadHttpRequestException ex)
            {
                if (!ctx.Response.HasStarted) await WriteError(ctx, ex.StatusCode, "bad_request", "Request could not be read.");
            }
            catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested)
            {
                // Client disconnected; do not log as an internal error.
            }
            catch (Exception ex)
            {
                Log("Unhandled API error: " + ex.GetType().Name + ": " + ex.Message);
                if (!ctx.Response.HasStarted) await WriteError(ctx, 500, "internal_error", "Internal bridge error.");
            }
        });

        PairedDevice Device(HttpContext ctx) => (PairedDevice)ctx.Items["device"]!;
        async Task<T?> ReadJson<T>(HttpContext ctx) where T : class
            => await JsonSerializer.DeserializeAsync<T>(ctx.Request.Body, BridgeService.Json, ctx.RequestAborted);

        // ---------- anonymous pairing ----------
        app.MapPost("/v1/pair", async (HttpContext ctx) =>
        {
            var req = await ReadJson<PairRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing pairing request.");
            return Ok(Service.Pair(req));
        });

        // ---------- authenticated device API ----------
        app.MapGet("/v1/status", (HttpContext ctx) => Ok(Service.Status()));

        app.MapPost("/v1/uploads", async (HttpContext ctx) =>
        {
            var req = await ReadJson<InitUploadRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing upload metadata.");
            return Ok(Service.InitUpload(Device(ctx), req));
        });

        app.MapPut("/v1/uploads/{photoId}", async (HttpContext ctx, string photoId) =>
        {
            if (!long.TryParse(ctx.Request.Query["offset"].ToString(), out long offset))
                throw new ApiException(400, "bad_offset", "Query parameter offset is required.");
            return Ok(await Service.UploadChunkAsync(Device(ctx), photoId, offset, ctx.Request.Body, ctx.Request.ContentLength));
        });

        app.MapPost("/v1/uploads/{photoId}/complete", (HttpContext ctx, string photoId) =>
            Ok(Service.CompleteUpload(Device(ctx), photoId)));

        app.MapGet("/v1/uploads/{photoId}", (HttpContext ctx, string photoId) =>
            Ok(Service.GetPhoto(Device(ctx), photoId)));

        app.MapGet("/v1/photos", (HttpContext ctx) => Ok(Service.ListPhotos(Device(ctx))));

        // ---------- loopback-only legacy/admin API ----------
        app.MapPost("/admin/pairing/offer", () => Ok(Service.CreatePairingOffer()));
        app.MapGet("/admin/state", () => Ok(Service.AdminState()));
        app.MapPost("/admin/target/open", async (HttpContext ctx) =>
        {
            var req = await ReadJson<TargetRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing order.");
            return Ok(Service.OpenTarget(req.OrderNo));
        });
        app.MapPost("/admin/target/close", () => Ok(new { activeTarget = (object?)null, closed = Service.CloseTarget() }));
        app.MapPost("/admin/assign", async (HttpContext ctx) =>
        {
            var req = await ReadJson<AssignRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing photo ID.");
            return Ok(Service.AdminAssign(req));
        });
        app.MapPost("/admin/revoke", async (HttpContext ctx) =>
        {
            var req = await ReadJson<RevokeRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing device ID.");
            return Ok(Service.Revoke(req));
        });

        // ---------- loopback-only adapter API (Phase 1: called by MockEkspertizaAdapter; Phase 2+: real Ekspertiza adapter) ----------
        app.MapGet("/adapter/v1/status", () => Ok(Service.AdapterStatus()));
        app.MapGet("/adapter/v1/catalog", () => Ok(new { orders = Service.GetOrderCatalog(), updatedAt = Service.AdminState().OrderCatalogUpdatedAt }));

        app.MapPost("/adapter/v1/orders/catalog", async (HttpContext ctx) =>
        {
            var req = await ReadJson<OrderCatalogRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing order catalog.");
            var orders = Service.SyncOrderCatalog(req);
            return Ok(new { ok = true, count = orders.Length, orders, updatedAt = Service.AdminState().OrderCatalogUpdatedAt });
        });

        app.MapPost("/adapter/v1/target/acquire", async (HttpContext ctx) =>
        {
            var req = await ReadJson<TargetAcquireRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing target request.");
            return Ok(Service.AcquireTarget(req));
        });

        app.MapPost("/adapter/v1/target/heartbeat", async (HttpContext ctx) =>
        {
            var req = await ReadJson<TargetHeartbeatRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing heartbeat request.");
            return Ok(Service.HeartbeatTarget(req));
        });

        app.MapPost("/adapter/v1/target/release", async (HttpContext ctx) =>
        {
            var req = await ReadJson<TargetReleaseRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing release request.");
            var released = Service.ReleaseTarget(req);
            return Ok(new { ok = true, released });
        });

        app.MapGet("/adapter/v1/deliveries", (HttpContext ctx) =>
        {
            string? status = ctx.Request.Query["status"].ToString();
            if (string.IsNullOrWhiteSpace(status)) status = null;
            return Ok(new { deliveries = Service.ListDeliveries(status) });
        });

        app.MapGet("/adapter/v1/deliveries/{deliveryId}", (string deliveryId) =>
        {
            var d = Service.GetDelivery(deliveryId) ?? throw new ApiException(404, "unknown_delivery", "Delivery is unknown.");
            return Ok(d);
        });

        app.MapPost("/adapter/v1/deliveries/{deliveryId}/claim", async (HttpContext ctx, string deliveryId) =>
        {
            DeliveryClaimRequest? req = null;
            using (var reader = new StreamReader(ctx.Request.Body, Encoding.UTF8))
            {
                string text = await reader.ReadToEndAsync(ctx.RequestAborted);
                if (!string.IsNullOrWhiteSpace(text))
                    req = JsonSerializer.Deserialize<DeliveryClaimRequest>(text, BridgeService.Json);
            }
            return Ok(Service.ClaimDelivery(deliveryId, req));
        });

        app.MapGet("/adapter/v1/deliveries/{deliveryId}/content", async (HttpContext ctx, string deliveryId) =>
        {
            string attemptId = ctx.Request.Query["attemptId"].ToString();
            var info = Service.GetDeliveryContent(deliveryId, attemptId);
            ctx.Response.StatusCode = 200;
            ctx.Response.ContentType = "image/jpeg";
            ctx.Response.ContentLength = info.Size;
            ctx.Response.Headers["Cache-Control"] = "no-store";
            ctx.Response.Headers["X-Content-Sha256"] = info.Sha256;
            await ctx.Response.SendFileAsync(info.FilePath, ctx.RequestAborted);
            return Results.Empty;
        });

        app.MapPost("/adapter/v1/deliveries/{deliveryId}/ack", async (HttpContext ctx, string deliveryId) =>
        {
            var req = await ReadJson<DeliveryAckRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing ACK request.");
            return Ok(Service.AckDelivery(deliveryId, req));
        });

        app.MapPost("/adapter/v1/deliveries/{deliveryId}/nack", async (HttpContext ctx, string deliveryId) =>
        {
            var req = await ReadJson<DeliveryNackRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing NACK request.");
            return Ok(Service.NackDelivery(deliveryId, req));
        });

        app.MapPost("/adapter/v1/photos/{photoId}/manual-assign", async (HttpContext ctx, string photoId) =>
        {
            var req = await ReadJson<ManualAssignRequest>(ctx) ?? throw new ApiException(400, "bad_request", "Missing manual assignment request.");
            var corrected = new ManualAssignRequest(req.DeviceId, photoId, req.OrderNo, req.OrderInstanceId);
            return Ok(Service.ManualAssign(corrected));
        });

        _app = app;
        await app.StartAsync();

        if (Options.EnableMdns)
        {
            try
            {
                _mdns = new MdnsResponder(Options, Identity, Options.Port, Options.AdvertiseAddresses, Log);
                MdnsError = null;
                Log($"mDNS service _ekspertiza-cam._tcp.local -> Ekspertiza-{Identity.BridgeId}._ekspertiza-cam._tcp.local:{Options.Port} UDP {Options.MdnsPort}");
            }
            catch (Exception ex)
            {
                MdnsError = ex.Message;
                Log("mDNS disabled after startup error: " + ex.Message);
            }
        }

        _maintenanceCts = new CancellationTokenSource();
        _maintenanceTask = Task.Run(async () =>
        {
            while (!_maintenanceCts.IsCancellationRequested)
            {
                try
                {
                    Service.PollLeaseExpiry();
                    await Task.Delay(500, _maintenanceCts.Token);
                }
                catch (OperationCanceledException) { break; }
                catch (Exception ex) { Log("Lease maintenance error: " + ex.Message); }
            }
        });
    }

    public async ValueTask DisposeAsync()
    {
        try { _maintenanceCts?.Cancel(); } catch { }
        try { if (_maintenanceTask != null) await _maintenanceTask.WaitAsync(TimeSpan.FromSeconds(2)); } catch { }
        _maintenanceCts?.Dispose();
        try { _mdns?.Dispose(); } catch { }
        _mdns = null;
        if (_app != null)
        {
            try { using var stopCts = new CancellationTokenSource(3000); await _app.StopAsync(stopCts.Token); } catch { }
            try { await _app.DisposeAsync(); } catch { }
            _app = null;
        }
    }

    private void Log(string message) => _log?.Invoke(message);

    private static IResult Ok(object value) => Results.Json(value, BridgeService.Json);

    private static async Task WriteError(HttpContext ctx, int status, string code, string message, object? extra = null)
    {
        var payload = new Dictionary<string, object?> { ["error"] = code, ["message"] = message };
        if (extra != null)
        {
            var node = JsonSerializer.SerializeToElement(extra, BridgeService.Json);
            if (node.ValueKind == JsonValueKind.Object)
                foreach (var p in node.EnumerateObject()) payload[p.Name] = p.Value;
        }
        ctx.Response.StatusCode = status;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        await JsonSerializer.SerializeAsync(ctx.Response.Body, payload, BridgeService.Json);
    }

    private static bool FixedTimeEquals(string a, string b)
    {
        byte[] x = Encoding.UTF8.GetBytes(a ?? ""), y = Encoding.UTF8.GetBytes(b ?? "");
        return x.Length == y.Length && CryptographicOperations.FixedTimeEquals(x, y);
    }
}
