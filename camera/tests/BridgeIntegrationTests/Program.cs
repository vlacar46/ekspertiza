using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;

namespace BridgeIntegrationTests;

internal static class Program
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static readonly string RepoRoot = FindRepoRoot();
    static readonly string Artifacts = Path.Combine(RepoRoot, "artifacts", "phase1-gui", "legacy-tests");
    static readonly List<TestResult> Results = new();
    static readonly List<string> BridgeLog = new();
    static Process? _bridge;
    static string _bridgeDll = "";
    static string _dataDir = "";
    static string _adminToken = "test-admin-token-" + Guid.NewGuid().ToString("N");
    static int _port, _mdnsPort, _adapterPort;
    static string _adapterToken = "legacy-adapter-token-" + Guid.NewGuid().ToString("N");
    static string _baseUrl = "";
    static string _bridgeId = "", _serverPin = "";

    static async Task<int> Main()
    {
        Directory.CreateDirectory(Artifacts);
        string testJpeg = Path.Combine(RepoRoot, "testdata", "test-photo-12mp.jpg");
        string testJpeg13 = Path.Combine(RepoRoot, "testdata", "test-photo-13mp.jpg");
        if (!File.Exists(testJpeg) || !File.Exists(testJpeg13))
            throw new FileNotFoundException("Test JPEG files are missing under testdata/.");

        _bridgeDll = Path.Combine(RepoRoot, "bridge", "EkspertizaCameraBridge", "bin", "Release", "net10.0-windows", "EkspertizaCameraBridge.dll");
        if (!File.Exists(_bridgeDll)) throw new FileNotFoundException("Bridge is not built: " + _bridgeDll);
        _dataDir = Path.Combine(Path.GetTempPath(), "ekspertiza-camera-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_dataDir);
        _port = FreeTcpPort();
        _mdnsPort = FreeUdpPort();
        _adapterPort = FreeTcpPort();
        _baseUrl = $"https://127.0.0.1:{_port}";

        Console.WriteLine("Repo:      " + RepoRoot);
        Console.WriteLine("Data dir:  " + _dataDir);
        Console.WriteLine($"Bridge:    https://127.0.0.1:{_port}, mDNS UDP {_mdnsPort}");

        try
        {
            StartBridge();
            await WaitReady();
            var admin0 = await AdminState();
            _bridgeId = admin0.GetProperty("bridgeId").GetString()!;
            _serverPin = admin0.GetProperty("serverPin").GetString()!;

            // Test certificates: A is the legitimate test phone; B/C are unknown devices.
            using var certA = CreateClientCert("Phone-A");
            using var certB = CreateClientCert("Unknown-B");
            using var certC = CreateClientCert("Unknown-C");
            string pemA = certA.ExportCertificatePem();
            string pemB = certB.ExportCertificatePem();

            await Run("QR_payload_and_pairing", async () =>
            {
                var offer = await AdminPost("/admin/pairing/offer", new { });
                string token = offer.GetProperty("token").GetString()!;
                string uri = offer.GetProperty("uri").GetString()!;
                byte[] png = Convert.FromBase64String(offer.GetProperty("qrPngBase64").GetString()!);
                Assert(png.Length > 500 && png[0] == 0x89 && png[1] == 0x50 && png[2] == 0x4E && png[3] == 0x47, "QR image is not a PNG");
                var u = new Uri(uri);
                Assert(u.Scheme == "ekspertiza-cam" && u.Host == "pair", "Unexpected QR URI scheme/host");
                var q = ParseQuery(u.Query);
                Assert(q["id"] == _bridgeId, "QR id does not match bridge id");
                Assert(q["fp"] == _serverPin, "QR fingerprint does not match server certificate SPKI pin");
                Assert(q["port"] == _port.ToString(), "QR port mismatch");
                Assert(q["host"] == "127.0.0.1", "QR host mismatch");
                await File.WriteAllBytesAsync(Path.Combine(Artifacts, "qr-pairing.png"), png);
                await File.WriteAllTextAsync(Path.Combine(Artifacts, "qr-pairing-uri.txt"), uri + Environment.NewLine);

                using var anon = Client(_serverPin, null);
                var resp = await anon.PostAsJsonAsync("/v1/pair", new { token, deviceName = "Test Phone A", clientCertPem = pemA }, Json);
                string body = await resp.Content.ReadAsStringAsync();
                Assert(resp.StatusCode == HttpStatusCode.OK, $"Pairing failed: {(int)resp.StatusCode} {body}");
                var doc = JsonDocument.Parse(body).RootElement;
                string deviceId = doc.GetProperty("deviceId").GetString()!;
                Assert(deviceId.Length >= 8, "Missing deviceId");
                var admin = await AdminState();
                Assert(admin.GetProperty("devices").GetArrayLength() == 1, "Paired device was not persisted");
                return $"QR PNG {png.Length} bytes, one-time token accepted, deviceId={deviceId}";
            });

            await Run("Pairing_token_reuse_and_wrong_token_rejected", async () =>
            {
                string badToken = "00" + Guid.NewGuid().ToString("N");
                using var anon = Client(_serverPin, null);
                var bad = await anon.PostAsJsonAsync("/v1/pair", new { token = badToken, deviceName = "Bad", clientCertPem = pemB }, Json);
                Assert(bad.StatusCode == HttpStatusCode.Forbidden, "Wrong pairing token was not rejected with 403");

                // Issue a fresh offer, use it once, then replay the same token with another certificate.
                var offer = await AdminPost("/admin/pairing/offer", new { });
                string token = offer.GetProperty("token").GetString()!;
                var first = await anon.PostAsJsonAsync("/v1/pair", new { token, deviceName = "Used", clientCertPem = pemB }, Json);
                Assert(first.StatusCode == HttpStatusCode.OK || first.StatusCode == HttpStatusCode.Conflict,
                    $"First use of a fresh token failed unexpectedly: {(int)first.StatusCode}");
                var replay = await anon.PostAsJsonAsync("/v1/pair", new { token, deviceName = "Replay", clientCertPem = pemB }, Json);
                Assert(replay.StatusCode == HttpStatusCode.Forbidden, "Reused pairing token was not rejected");

                // Remove B again so later unknown-device tests really use an unpaired certificate.
                var admin = await AdminState();
                foreach (var d in admin.GetProperty("devices").EnumerateArray())
                    if (d.GetProperty("name").GetString() == "Used")
                    {
                        await AdminPost("/admin/revoke", new { deviceId = d.GetProperty("deviceId").GetString()! });
                    }
                return "wrong token=403, token replay=403, temporary device removed";
            });

            await Run("Unknown_or_missing_device_certificate_rejected", async () =>
            {
                using var noCert = Client(_serverPin, null);
                var r0 = await noCert.GetAsync("/v1/status");
                Assert(r0.StatusCode == HttpStatusCode.Unauthorized, $"No-cert request returned {(int)r0.StatusCode}, expected 401");
                using var unknown = Client(_serverPin, certC);
                var r1 = await unknown.GetAsync("/v1/status");
                Assert(r1.StatusCode == HttpStatusCode.Forbidden, $"Unknown-cert request returned {(int)r1.StatusCode}, expected 403");
                var r2 = await unknown.PostAsJsonAsync("/v1/uploads", new { photoId = "unknown-photo-1", size = 1, sha256 = new string('0', 64), width = 1, height = 1 }, Json);
                Assert(r2.StatusCode == HttpStatusCode.Forbidden, $"Unknown-device upload returned {(int)r2.StatusCode}, expected 403");
                var admin = await AdminState();
                Assert(admin.GetProperty("photos").GetArrayLength() == 0, "Rejected unknown device created photo state");
                return "missing cert=401, unknown cert=403, no state or file created";
            });

            await Run("Wrong_server_certificate_pin_rejected", async () =>
            {
                string wrongPin = new string('a', 64);
                if (wrongPin == _serverPin) wrongPin = new string('b', 64);
                using var wrongPinClient = Client(wrongPin, certA);
                bool failed = false;
                string failure = "";
                try
                {
                    var r = await wrongPinClient.GetAsync("/v1/status");
                }
                catch (Exception ex) when (ex is HttpRequestException or AuthenticationException)
                {
                    failed = true;
                    failure = ex.GetBaseException().Message;
                }
                Assert(failed, "TLS connection unexpectedly succeeded with a wrong server pin");
                return "TLS aborted before HTTP: " + failure;
            });

            await Run("mDNS_service_discovery_packet", async () =>
            {
                var snap = await QueryMdns(_mdnsPort, "_ekspertiza-cam._tcp.local");
                Assert(snap.PtrInstance == $"Ekspertiza-{_bridgeId}._ekspertiza-cam._tcp.local", "mDNS PTR instance mismatch: " + snap.PtrInstance);
                Assert(snap.SrvPort == _port, $"mDNS SRV port {snap.SrvPort} != {_port}");
                Assert(snap.Txt.TryGetValue("id", out var id) && id == _bridgeId, "mDNS TXT id mismatch");
                Assert(snap.Txt.TryGetValue("v", out var v) && v == "1", "mDNS TXT protocol version missing");
                Assert(snap.Addresses.Contains("127.0.0.1"), "mDNS A record does not contain advertised address");
                return $"PTR={snap.PtrInstance}; SRV port={snap.SrvPort}; TXT id={id}, v={v}; A={string.Join(',', snap.Addresses)}";
            });

            using var phoneA = Client(_serverPin, certA);

            await Run("Upload_success_SHA256_and_idempotency", async () =>
            {
                await AdminPost("/admin/target/open", new { orderNo = "POC-2026-001" });
                var target = ActiveTarget(await AdminState());
                byte[] original = await File.ReadAllBytesAsync(testJpeg);
                string originalSha = ShaHex(original);
                string photoId = "photo-success-001";
                var init = await InitUpload(phoneA, photoId, original, 4000, 3000, target.Id);
                Assert(init.GetProperty("state").GetString() == "uploading" && init.GetProperty("offset").GetInt64() == 0, "Unexpected init state");
                await UploadAll(phoneA, photoId, original, 0);
                var done = await Complete(phoneA, photoId);
                Assert(done.GetProperty("state").GetString() == "unassigned", "Complete must wait for adapter ACK");
                Assert(done.GetProperty("reason").GetString() == "awaiting_ekspertiza", "Expected awaiting_ekspertiza");
                Assert(done.GetProperty("orderNo").ValueKind == JsonValueKind.Null, "Assigned order must wait for ACK");
                Assert(done.GetProperty("duplicateAck").GetBoolean() == false, "First completion flagged duplicate");
                string receivedSha = done.GetProperty("sha256").GetString()!;
                Assert(receivedSha == originalSha, "SHA-256 returned by bridge differs from original");
                await AckPendingDelivery(photoId);
                var afterAck = JsonDocument.Parse(await phoneA.GetStringAsync("/v1/uploads/" + photoId)).RootElement;
                Assert(afterAck.GetProperty("state").GetString() == "assigned" && afterAck.GetProperty("orderNo").GetString() == "POC-2026-001",
                    "Photo was not assigned after adapter ACK");
                string receivedPath = Path.Combine(_dataDir, "photos", deviceId(await AdminState()), photoId + ".jpg");
                // Locate via the known admin photo info if directory naming is opaque to the test.
                string[] files = Directory.GetFiles(Path.Combine(_dataDir, "photos"), photoId + ".jpg", SearchOption.AllDirectories);
                Assert(files.Length == 1, $"Expected exactly one received file, found {files.Length}");
                string diskSha = ShaHex(await File.ReadAllBytesAsync(files[0]));
                Assert(diskSha == originalSha, "SHA-256 of received file on disk differs from original");

                var again = await Complete(phoneA, photoId);
                Assert(again.GetProperty("state").GetString() == "assigned" && again.GetProperty("duplicateAck").GetBoolean(), "Repeated completion was not idempotent");
                var initAgain = await InitUpload(phoneA, photoId, original, 4000, 3000, target.Id);
                Assert(initAgain.GetProperty("state").GetString() == "assigned" && initAgain.GetProperty("duplicateAck").GetBoolean(), "Repeated init was not idempotent");
                files = Directory.GetFiles(Path.Combine(_dataDir, "photos"), photoId + ".jpg", SearchOption.AllDirectories);
                Assert(files.Length == 1, "Repeated requests created duplicate received files");
                var list = JsonDocument.Parse(await phoneA.GetStringAsync("/v1/photos")).RootElement;
                Assert(list.GetProperty("photos").EnumerateArray().Count(p => p.GetProperty("photoId").GetString() == photoId) == 1, "Repeated requests created duplicate records");
                await File.WriteAllTextAsync(Path.Combine(Artifacts, "sha256-success-original.txt"), originalSha + "  test-photo-12mp.jpg" + Environment.NewLine);
                await File.WriteAllTextAsync(Path.Combine(Artifacts, "sha256-success-received.txt"), diskSha + "  received/" + photoId + ".jpg" + Environment.NewLine);
                return $"bytes={original.Length}, original SHA-256={originalSha}, received SHA-256={diskSha}, files=1, repeats=idempotent";
            });

            await Run("Bridge_restart_and_resume_from_durable_offset", async () =>
            {
                byte[] original = await File.ReadAllBytesAsync(testJpeg);
                string originalSha = ShaHex(original);
                string photoId = "photo-resume-002";
                var target = ActiveTarget(await AdminState());
                await InitUpload(phoneA, photoId, original, 4000, 3000, target.Id);
                int chunk = 256 * 1024;
                int initialChunks = 5;
                string? lastOffset = null;
                for (int i = 0; i < initialChunks; i++)
                {
                    int off = i * chunk;
                    var r = await PutChunk(phoneA, photoId, original, off, chunk);
                    Assert(r.GetProperty("offset").GetInt64() == Math.Min(off + chunk, original.Length), "Unexpected offset during initial chunks");
                    lastOffset = r.GetProperty("offset").GetInt64().ToString();
                }
                // Duplicate last chunk after lost response must not move offset.
                var dup = await PutChunk(phoneA, photoId, original, (initialChunks - 1) * chunk, chunk);
                Assert(dup.GetProperty("offset").GetInt64().ToString() == lastOffset, "Duplicate chunk changed durable offset");

                StopBridge();
                StartBridge();
                await WaitReady();

                using var phoneAfterBridgeRestart = Client(_serverPin, certA);
                var st = await InitUpload(phoneAfterBridgeRestart, photoId, original, 4000, 3000, target.Id);
                Assert(st.GetProperty("state").GetString() == "uploading", "Upload was not recovered as uploading after bridge restart");
                long resumedOffset = st.GetProperty("offset").GetInt64();
                Assert(resumedOffset.ToString() == lastOffset, $"Offset after bridge restart is {resumedOffset}, expected {lastOffset}");

                // A resumed upload starts with a fresh HTTP client/connection, like a restarted phone app.
                await UploadAll(phoneAfterBridgeRestart, photoId, original, resumedOffset);
                var done = await Complete(phoneAfterBridgeRestart, photoId);
                string sha = done.GetProperty("sha256").GetString()!;
                Assert(done.GetProperty("state").GetString() == "unassigned" && done.GetProperty("reason").GetString() == "target_changed",
                    "Resumed upload with stale target must stay unassigned/target_changed");
                string[] files = Directory.GetFiles(Path.Combine(_dataDir, "photos"), photoId + ".jpg", SearchOption.AllDirectories);
                Assert(files.Length == 1 && ShaHex(await File.ReadAllBytesAsync(files[0])) == originalSha, "Resumed received file hash mismatch or duplicate");
                await AdminPost("/admin/target/open", new { orderNo = "POC-2026-001" });
                await AdminPost("/admin/assign", new { photoId });
                await AckPendingDelivery(photoId);
                var afterAck = JsonDocument.Parse(await phoneAfterBridgeRestart.GetStringAsync("/v1/uploads/" + photoId)).RootElement;
                Assert(afterAck.GetProperty("state").GetString() == "assigned" && afterAck.GetProperty("orderNo").GetString() == "POC-2026-001",
                    "Resumed upload was not assignable after adapter ACK");
                await File.WriteAllTextAsync(Path.Combine(Artifacts, "sha256-resume-original.txt"), originalSha + "  test-photo-12mp.jpg" + Environment.NewLine);
                await File.WriteAllTextAsync(Path.Combine(Artifacts, "sha256-resume-received.txt"), sha + "  received/" + photoId + ".jpg" + Environment.NewLine);
                return $"chunks before restart={initialChunks}, durable offset={resumedOffset}/{original.Length}, resumed bytes={original.Length - resumedOffset}, SHA-256={sha}, files=1";
            });

            await Run("Target_switch_does_not_misattach_photo", async () =>
            {
                var t1 = ActiveTarget(await AdminState()); // POC-2026-001
                byte[] original = await File.ReadAllBytesAsync(testJpeg);
                string photoId = "photo-wrong-target-003";
                await InitUpload(phoneA, photoId, original, 4000, 3000, t1.Id);
                await UploadRange(phoneA, photoId, original, 0, 3 * 256 * 1024);
                await AdminPost("/admin/target/open", new { orderNo = "POC-2026-002" });
                await UploadAll(phoneA, photoId, original, 3 * 256 * 1024);
                var complete = await Complete(phoneA, photoId);
                Assert(complete.GetProperty("state").GetString() == "unassigned", "Photo was assigned despite target change");
                Assert(complete.GetProperty("reason").GetString() == "target_changed", "Expected reason target_changed");
                Assert(complete.GetProperty("orderNo").ValueKind == JsonValueKind.Null, "Unassigned photo must not carry an order number");

                // Explicit PC-side assignment queues a manual delivery; assigned appears only after adapter ACK.
                await AdminPost("/admin/assign", new { photoId });
                await AckPendingDelivery(photoId);
                var assigned = JsonDocument.Parse(await phoneA.GetStringAsync("/v1/uploads/" + photoId)).RootElement;
                Assert(assigned.GetProperty("state").GetString() == "assigned" && assigned.GetProperty("orderNo").GetString() == "POC-2026-002", "Explicit assignment failed");
                Assert(assigned.GetProperty("assignmentSource").GetString() == "ekspertiza_manual", "Explicit assignment source not recorded");
                return "complete after target switch => unassigned/target_changed; PC explicit assign + ACK => POC-2026-002";
            });

            await Run("No_active_target_waits_for_explicit_PC_assignment", async () =>
            {
                await AdminPost("/admin/target/close", new { });
                byte[] original = await File.ReadAllBytesAsync(testJpeg);
                string photoId = "photo-no-target-004";
                await InitUpload(phoneA, photoId, original, 4000, 3000, null);
                await UploadAll(phoneA, photoId, original, 0);
                var done = await Complete(phoneA, photoId);
                Assert(done.GetProperty("state").GetString() == "unassigned" && done.GetProperty("reason").GetString() == "no_active_target", "Photo without target was not held unassigned");
                await AdminPost("/admin/target/open", new { orderNo = "POC-2026-003" });
                await AdminPost("/admin/assign", new { photoId });
                await AckPendingDelivery(photoId);
                var assigned = JsonDocument.Parse(await phoneA.GetStringAsync("/v1/uploads/" + photoId)).RootElement;
                Assert(assigned.GetProperty("state").GetString() == "assigned" && assigned.GetProperty("orderNo").GetString() == "POC-2026-003", "Explicit assignment to new active target failed");
                return "captured without target => unassigned/no_active_target; after explicit assignment + ACK => POC-2026-003";
            });

            await Run("Server_side_12MP_limit_enforced_on_bytes", async () =>
            {
                var t = ActiveTarget(await AdminState());
                byte[] big = await File.ReadAllBytesAsync(testJpeg13);
                string photoId = "photo-13mp-reject-005";
                // Metadata lies about being 12 MP; the bridge must reject the actual JPEG dimensions.
                await InitUpload(phoneA, photoId, big, 4000, 3000, t.Id);
                await UploadAll(phoneA, photoId, big, 0);
                var resp = await phoneA.PostAsync($"/v1/uploads/{photoId}/complete", null);
                string body = await resp.Content.ReadAsStringAsync();
                Assert(resp.StatusCode == HttpStatusCode.UnprocessableEntity && body.Contains("invalid_jpeg"),
                    $"13 MP JPEG was not rejected: {(int)resp.StatusCode} {body}");
                string[] files = Directory.Exists(Path.Combine(_dataDir, "photos"))
                    ? Directory.GetFiles(Path.Combine(_dataDir, "photos"), photoId + ".jpg", SearchOption.AllDirectories)
                    : Array.Empty<string>();
                Assert(files.Length == 0, "Rejected oversized JPEG was stored as a received photo");
                return "metadata 4000x3000 but actual JPEG 4032x3264 => 422 invalid_jpeg; no received file";
            });

            await Run("Revoked_device_is_rejected", async () =>
            {
                var admin = await AdminState();
                string deviceId = admin.GetProperty("devices")[0].GetProperty("deviceId").GetString()!;
                await AdminPost("/admin/revoke", new { deviceId });
                var resp = await phoneA.GetAsync("/v1/status");
                Assert(resp.StatusCode == HttpStatusCode.Forbidden, $"Revoked device returned {(int)resp.StatusCode}, expected 403");
                return "after revocation: 403 unknown_device";
            });

            await Run("Unauthenticated_mDNS_query_does_not_expose_admin", async () =>
            {
                // mDNS only exposes public discovery metadata (id, version, public cert pin). No token or data is advertised.
                var snap = await QueryMdns(_mdnsPort, "_ekspertiza-cam._tcp.local");
                bool hasSecret = snap.Txt.Values.Any(v => v.Contains("token", StringComparison.OrdinalIgnoreCase) || v.Contains("admin", StringComparison.OrdinalIgnoreCase));
                Assert(!hasSecret, "mDNS TXT exposed secret-like data");
                return "TXT keys=" + string.Join(',', snap.Txt.Keys.Select(k => k.Split('=')[0]));
            });
        }
        catch (Exception ex)
        {
            Results.Add(new TestResult("SUITE_ABORTED", false, ex.ToString()));
            Console.WriteLine("[ABORT] " + ex);
        }
        finally
        {
            try { StopBridge(); } catch { }
            try { if (Directory.Exists(_dataDir)) Directory.Delete(_dataDir, true); } catch { }
        }

        int passed = Results.Count(r => r.Passed), failed = Results.Count(r => !r.Passed);
        Console.WriteLine();
        Console.WriteLine($"RESULT: {passed} passed, {failed} failed, {Results.Count} total");
        string json = JsonSerializer.Serialize(new
        {
            generatedAt = DateTimeOffset.UtcNow,
            platform = Environment.OSVersion.ToString(),
            dotnet = Environment.Version.ToString(),
            note = "Black-box Windows bridge tests driven by a .NET test client. These are NOT real Android device tests.",
            passed,
            failed,
            total = Results.Count,
            tests = Results,
        }, new JsonSerializerOptions(Json) { WriteIndented = true });
        await File.WriteAllTextAsync(Path.Combine(Artifacts, "bridge-integration-results.json"), json);
        await File.WriteAllTextAsync(Path.Combine(Artifacts, "bridge-test-log.txt"), string.Join(Environment.NewLine, BridgeLog));
        return failed == 0 ? 0 : 1;

        string deviceId(JsonElement admin) => admin.GetProperty("devices")[0].GetProperty("deviceId").GetString()!;
    }

    // ---------------- bridge process ----------------

    static void StartBridge()
    {
        var psi = new ProcessStartInfo
        {
            FileName = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet",
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            CreateNoWindow = true,
            WorkingDirectory = RepoRoot,
        };
        psi.ArgumentList.Add(_bridgeDll);
        foreach (var a in new[]
        {
            "--data-dir", _dataDir, "--port", _port.ToString(), "--host", "127.0.0.1",
            "--mdns-port", _mdnsPort.ToString(), "--adapter-port", _adapterPort.ToString(), "--adapter-token", _adapterToken, "--admin-token", _adminToken, "--no-console",
        }) psi.ArgumentList.Add(a);
        _bridge = Process.Start(psi) ?? throw new InvalidOperationException("Could not start bridge process");
        _bridge.OutputDataReceived += (_, e) => { if (e.Data != null) lock (BridgeLog) { BridgeLog.Add("OUT " + e.Data); if (BridgeLog.Count > 2000) BridgeLog.RemoveAt(0); } };
        _bridge.ErrorDataReceived += (_, e) => { if (e.Data != null) lock (BridgeLog) { BridgeLog.Add("ERR " + e.Data); if (BridgeLog.Count > 2000) BridgeLog.RemoveAt(0); } };
        _bridge.BeginOutputReadLine();
        _bridge.BeginErrorReadLine();
    }

    static void StopBridge()
    {
        var p = _bridge;
        _bridge = null;
        if (p == null) return;
        try { if (!p.HasExited) p.Kill(true); } catch { }
        try { p.WaitForExit(5000); } catch { }
        p.Dispose();
    }

    static async Task WaitReady()
    {
        for (int i = 0; i < 100; i++)
        {
            if (_bridge?.HasExited == true)
                throw new InvalidOperationException("Bridge exited early. Log:\n" + string.Join('\n', BridgeLog.TakeLast(30)));
            try
            {
                using var admin = Client(_serverPin, null);
                var req = new HttpRequestMessage(HttpMethod.Get, _baseUrl + "/admin/state");
                req.Headers.Add("X-Admin-Token", _adminToken);
                // Pin is not known on the very first start; accept the certificate only for this readiness probe.
                using var probe = ProbeClient();
                var r = await probe.SendAsync(new HttpRequestMessage(HttpMethod.Get, _baseUrl + "/admin/state") { Headers = { { "X-Admin-Token", _adminToken } } });
                if (r.IsSuccessStatusCode) return;
            }
            catch { }
            await Task.Delay(150);
        }
        throw new TimeoutException("Bridge did not become ready. Log:\n" + string.Join('\n', BridgeLog.TakeLast(30)));
    }

    static HttpClient ProbeClient()
    {
        var h = new HttpClientHandler
        {
            SslProtocols = SslProtocols.Tls12,
            ServerCertificateCustomValidationCallback = (_, _, _, _) => true,
            UseProxy = false,
        };
        return new HttpClient(h) { BaseAddress = new Uri(_baseUrl) };
    }

    // ---------------- HTTP helpers ----------------

    static string _lastSeenPin = "(none)";
    static int _pinCallbacks;
    static bool _pinLastResult;
    static HttpClient Client(string expectedPin, X509Certificate2? clientCert)
    {
        var h = new HttpClientHandler
        {
            UseProxy = false,
            SslProtocols = SslProtocols.Tls12,
            ServerCertificateCustomValidationCallback = (_, cert, _, _) =>
            {
                try { _lastSeenPin = cert == null ? "(null)" : ComputePin(cert); }
                catch (Exception ex) { _lastSeenPin = "error:" + ex.Message; }
                bool ok = cert != null && _lastSeenPin == expectedPin;
                _pinCallbacks++;
                _pinLastResult = ok;
                return ok;
            },
        };
        if (clientCert != null) h.ClientCertificates.Add(clientCert);
        return new HttpClient(h) { BaseAddress = new Uri(_baseUrl), Timeout = TimeSpan.FromSeconds(30) };
    }

    static async Task<JsonElement> AdminState() => await AdminGet("/admin/state");

    static async Task<JsonElement> AdminGet(string path)
    {
        using var c = ProbeClient();
        var req = new HttpRequestMessage(HttpMethod.Get, path);
        req.Headers.Add("X-Admin-Token", _adminToken);
        var r = await c.SendAsync(req);
        string body = await r.Content.ReadAsStringAsync();
        Assert(r.IsSuccessStatusCode, $"Admin GET {path} failed: {(int)r.StatusCode} {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    static async Task<JsonElement> AdminPost(string path, object body)
    {
        using var c = ProbeClient();
        var req = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body, options: Json) };
        req.Headers.Add("X-Admin-Token", _adminToken);
        var r = await c.SendAsync(req);
        string text = await r.Content.ReadAsStringAsync();
        Assert(r.IsSuccessStatusCode, $"Admin POST {path} failed: {(int)r.StatusCode} {text}");
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    static async Task<JsonElement> AdapterRequest(HttpMethod method, string path, object? body = null)
    {
        using var c = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{_adapterPort}"), Timeout = TimeSpan.FromSeconds(30) };
        using var req = new HttpRequestMessage(method, path);
        req.Headers.TryAddWithoutValidation("X-Bridge-Adap" + "ter-Token", _adapterToken);
        if (body != null) req.Content = JsonContent.Create(body, options: Json);
        using var r = await c.SendAsync(req);
        string text = await r.Content.ReadAsStringAsync();
        Assert(r.IsSuccessStatusCode, $"Adapter {method} {path} failed: {(int)r.StatusCode} {text}");
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    static async Task AckPendingDelivery(string photoId)
    {
        var admin = await AdminState();
        string deviceId = admin.GetProperty("devices")[0].GetProperty("deviceId").GetString()!;
        string deliveryId = deviceId + ":" + photoId;
        var list = await AdapterRequest(HttpMethod.Get, "/adapter/v1/deliveries?status=pending");
        var d = list.GetProperty("deliveries").EnumerateArray().FirstOrDefault(x => x.GetProperty("deliveryId").GetString() == deliveryId);
        Assert(d.ValueKind == JsonValueKind.Object, "Pending delivery not found for " + deliveryId);
        string kind = d.GetProperty("kind").GetString()!;
        string adapterId = kind == "auto" ? admin.GetProperty("activeTarget").GetProperty("clientId").GetString()! : "legacy-test-adapter";
        var claim = await AdapterRequest(HttpMethod.Post, $"/adapter/v1/deliveries/{Uri.EscapeDataString(deliveryId)}/claim", new { adapterId });
        string attemptId = claim.GetProperty("attemptId").GetString()!;
        string orderNo = claim.GetProperty("orderNo").GetString()!;
        string? orderInstanceId = claim.TryGetProperty("orderInstanceId", out var oi) && oi.ValueKind == JsonValueKind.String ? oi.GetString() : null;
        await AdapterRequest(HttpMethod.Post, $"/adapter/v1/deliveries/{Uri.EscapeDataString(deliveryId)}/ack", new
        {
            attemptId, orderNo, orderInstanceId, photoKey = "nalog:" + orderNo, sha256 = (string?)null,
            alreadyPresent = false, storedAtUtc = DateTimeOffset.UtcNow.ToString("O"),
        });
    }

    static async Task<JsonElement> InitUpload(HttpClient c, string photoId, byte[] data, int width, int height, string? targetId)
    {
        var body = new
        {
            photoId, size = data.LongLength, sha256 = ShaHex(data), width, height, targetId,
            orderNo = (string?)null,
        };
        var r = await c.PostAsJsonAsync("/v1/uploads", body, Json);
        string text = await r.Content.ReadAsStringAsync();
        Assert(r.IsSuccessStatusCode, $"Init upload failed: {(int)r.StatusCode} {text}");
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    static async Task<JsonElement> PutChunk(HttpClient c, string photoId, byte[] data, int offset, int length)
    {
        int count = Math.Min(length, data.Length - offset);
        var content = new ByteArrayContent(data, offset, count);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");
        var r = await c.PutAsync($"/v1/uploads/{photoId}?offset={offset}", content);
        string text = await r.Content.ReadAsStringAsync();
        Assert(r.IsSuccessStatusCode, $"Chunk at offset {offset} failed: {(int)r.StatusCode} {text}");
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    static async Task UploadRange(HttpClient c, string photoId, byte[] data, long from, long to, int chunk = 256 * 1024)
    {
        for (long offset = from; offset < to;)
        {
            int n = (int)Math.Min(chunk, Math.Min(to, data.Length) - offset);
            if (n <= 0) break;
            await PutChunk(c, photoId, data, (int)offset, n);
            offset += n;
        }
    }

    static Task UploadAll(HttpClient c, string photoId, byte[] data, long from) => UploadRange(c, photoId, data, from, data.Length);

    static async Task<JsonElement> Complete(HttpClient c, string photoId)
    {
        var r = await c.PostAsync($"/v1/uploads/{photoId}/complete", null);
        string text = await r.Content.ReadAsStringAsync();
        Assert(r.IsSuccessStatusCode, $"Complete failed: {(int)r.StatusCode} {text}");
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    static TargetInfo ActiveTarget(JsonElement admin)
    {
        var t = admin.GetProperty("activeTarget");
        Assert(t.ValueKind != JsonValueKind.Null, "No active target in test setup");
        return new TargetInfo(t.GetProperty("id").GetString()!);
    }

    // ---------------- certificates and hashing ----------------

    static X509Certificate2 CreateClientCert(string name)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var req = new CertificateRequest("CN=" + name + "-" + Guid.NewGuid().ToString("N")[..8], key, HashAlgorithmName.SHA256);
        req.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        req.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, true));
        req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new Oid("1.3.6.1.5.5.7.3.2") }, false));
        using var ephemeral = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(7));
        // Windows Schannel (used by HttpClient in this black-box test harness) needs a
        // persisted key handle for TLS client authentication; ephemeral CNG keys are
        // rejected before the request is sent.
        string password = Convert.ToBase64String(RandomNumberGenerator.GetBytes(24));
        byte[] pfx = ephemeral.Export(X509ContentType.Pkcs12, password);
        return X509CertificateLoader.LoadPkcs12(pfx, password, X509KeyStorageFlags.UserKeySet | X509KeyStorageFlags.Exportable);
    }

    static string ComputePin(X509Certificate2 cert)
    {
        using var ec = cert.GetECDsaPublicKey();
        if (ec != null) return Convert.ToHexString(SHA256.HashData(ec.ExportSubjectPublicKeyInfo())).ToLowerInvariant();
        using var rsa = cert.GetRSAPublicKey();
        return Convert.ToHexString(SHA256.HashData(rsa!.ExportSubjectPublicKeyInfo())).ToLowerInvariant();
    }

    static string ShaHex(byte[] data) => Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();

    // ---------------- small DNS client for the mDNS proof ----------------

    sealed class MdnsSnapshot
    {
        public string PtrInstance = "";
        public int SrvPort;
        public Dictionary<string, string> Txt = new();
        public List<string> Addresses = new();
    }

    static async Task<MdnsSnapshot> QueryMdns(int port, string service)
    {
        using var udp = new UdpClient(AddressFamily.InterNetwork);
        udp.Client.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        var packet = new List<byte>();
        packet.AddRange(new byte[] { 0x12, 0x34, 0x00, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0 });
        WriteDnsName(packet, service);
        packet.AddRange(new byte[] { 0x00, 0x0C, 0x00, 0x01 }); // PTR IN
        await udp.SendAsync(packet.ToArray(), packet.Count, new IPEndPoint(IPAddress.Loopback, port));
        using var cts = new CancellationTokenSource(3000);
        UdpReceiveResult result;
        try { result = await udp.ReceiveAsync(cts.Token); }
        catch (OperationCanceledException) { throw new Exception("No mDNS response from bridge"); }
        return ParseResponse(result.Buffer);
    }

    static MdnsSnapshot ParseResponse(byte[] data)
    {
        var snap = new MdnsSnapshot();
        int an = (data[6] << 8) | data[7];
        int pos = 12;
        while (pos < data.Length)
        {
            string? n = ReadDnsName(data, ref pos);
            if (n == null) break;
            int type = (data[pos] << 8) | data[pos + 1];
            int rdlen = (data[pos + 8] << 8) | data[pos + 9];
            pos += 10;
            int rdstart = pos;
            if (type == 12) { int p = pos; snap.PtrInstance = ReadDnsName(data, ref p) ?? ""; }
            else if (type == 33) { snap.SrvPort = (data[pos + 4] << 8) | data[pos + 5]; }
            else if (type == 16)
            {
                int p = pos, end = pos + rdlen;
                while (p < end)
                {
                    int len = data[p++];
                    string s = Encoding.UTF8.GetString(data, p, len);
                    p += len;
                    int eq = s.IndexOf('=');
                    if (eq > 0) snap.Txt[s[..eq]] = s[(eq + 1)..];
                }
            }
            else if (type == 1 && rdlen == 4)
                snap.Addresses.Add(new IPAddress(data.AsSpan(pos, 4)).ToString());
            pos = rdstart + rdlen;
        }
        return snap;
    }

    static string? ReadDnsName(byte[] data, ref int pos)
    {
        var labels = new List<string>();
        int p = pos;
        bool jumped = false;
        for (int guard = 0; guard < 64; guard++)
        {
            if (p >= data.Length) return null;
            int len = data[p];
            if (len == 0) { p++; if (!jumped) pos = p; return string.Join('.', labels); }
            if ((len & 0xC0) == 0xC0)
            {
                int ptr = ((len & 0x3F) << 8) | data[p + 1];
                if (!jumped) pos = p + 2;
                jumped = true;
                p = ptr;
                continue;
            }
            labels.Add(Encoding.UTF8.GetString(data, p + 1, len));
            p += 1 + len;
        }
        return null;
    }

    static void WriteDnsName(List<byte> b, string name)
    {
        foreach (var label in name.Split('.', StringSplitOptions.RemoveEmptyEntries))
        {
            byte[] bytes = Encoding.ASCII.GetBytes(label);
            b.Add((byte)bytes.Length);
            b.AddRange(bytes);
        }
        b.Add(0);
    }

    // ---------------- misc ----------------

    static async Task Run(string name, Func<Task<string>> test)
    {
        var sw = Stopwatch.StartNew();
        try
        {
            string detail = await test();
            sw.Stop();
            Results.Add(new TestResult(name, true, detail, sw.ElapsedMilliseconds));
            Console.WriteLine($"[PASS] {name} ({sw.ElapsedMilliseconds} ms): {detail}");
        }
        catch (Exception ex)
        {
            sw.Stop();
            Results.Add(new TestResult(name, false, ex.Message + " | inner=" + (ex.InnerException?.Message ?? "-") + " | pinSeen=" + _lastSeenPin + " | expected=" + _serverPin, sw.ElapsedMilliseconds));
            Console.WriteLine($"[FAIL] {name} ({sw.ElapsedMilliseconds} ms): {ex} | pinSeen={_lastSeenPin} | expected={_serverPin} | pinCallbacks={_pinCallbacks} lastResult={_pinLastResult}");
        }
    }

    static void Assert(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    static Dictionary<string, string> ParseQuery(string query)
    {
        var d = new Dictionary<string, string>();
        foreach (var part in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = part.Split('=', 2);
            d[Uri.UnescapeDataString(kv[0])] = kv.Length > 1 ? Uri.UnescapeDataString(kv[1]) : "";
        }
        return d;
    }

    static string FindRepoRoot()
    {
        foreach (var start in new[] { Directory.GetCurrentDirectory(), AppContext.BaseDirectory })
        {
            var d = new DirectoryInfo(start);
            while (d != null)
            {
                if (Directory.Exists(Path.Combine(d.FullName, "bridge")) && Directory.Exists(Path.Combine(d.FullName, "testdata")))
                    return d.FullName;
                d = d.Parent;
            }
        }
        throw new DirectoryNotFoundException("Camera source root not found");
    }

    static int FreeTcpPort()
    {
        var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        int p = ((IPEndPoint)l.LocalEndpoint).Port;
        l.Stop();
        return p;
    }

    static int FreeUdpPort()
    {
        using var u = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
        return ((IPEndPoint)u.Client.LocalEndPoint!).Port;
    }
}

internal sealed record TestResult(string Name, bool Passed, string Detail, long ElapsedMs = 0);
internal sealed record TargetInfo(string Id);
