using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace EkspertizaCameraBridge;

public sealed class MockAdapterHttpException : Exception
{
    public int Status { get; }
    public string Code { get; }
    public JsonElement? Body { get; }

    public MockAdapterHttpException(int status, string code, string message, JsonElement? body = null) : base(message)
    {
        Status = status;
        Code = code;
        Body = body;
    }
}

public sealed class MockStoreEntry
{
    public string DeliveryId { get; set; } = "";
    public string DeviceId { get; set; } = "";
    public string PhotoId { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string? OrderInstanceId { get; set; }
    public string Sha256 { get; set; } = "";
    public long Size { get; set; }
    public string RelativePath { get; set; } = "";
    public DateTimeOffset StoredAt { get; set; }
}

/// <summary>
/// Phase 1 mock adapter: a separate client of the local loopback Adapter API that simulates
/// a saved-order catalog, target lease heartbeat, durable "IndexedDB" writes and explicit ACK/NACK.
/// It is strictly local/synthetic and used by the GUI and integration tests until Phase 2/3.
/// </summary>
public sealed class MockEkspertizaAdapter : IAsyncDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = false };
    private static readonly JsonSerializerOptions JsonIndented = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    private sealed class MockStoreFile
    {
        public List<MockStoreEntry> Entries { get; set; } = new();
    }

    private readonly HttpClient _http;
    private readonly string _httpBase;
    private readonly string _token;
    private readonly string _dataDir;
    private readonly string _mockDir;
    private readonly string _ordersPath;
    private readonly string _storePath;
    private readonly string _photosDir;
    private readonly object _stateLock = new();
    private readonly List<OrderCatalogEntry> _orders;
    private readonly Dictionary<string, MockStoreEntry> _store = new(StringComparer.Ordinal);
    private CancellationTokenSource _cts = new();
    private Task? _loop;
    private volatile bool _available = true;
    private volatile string? _activeOrderNo;
    private string? _targetId;
    private DateTimeOffset _targetLeaseExpiresAt;
    private bool _catalogSynced;
    private DateTimeOffset _lastCatalogAttempt = DateTimeOffset.MinValue;
    private long _dropNextAck;
    private volatile int _writeDelayMs;
    private string? _lastError;
    private long _droppedAcks;
    private int _deliveriesAcked;
    private int _deliveriesStored;
    private int _deliveriesNacked;
    private int _targetAcquisitions;
    private int _targetConflicts;

    public string ClientId { get; }
    public string AdapterBaseUrl => _httpBase;
    public string MockDir => _mockDir;
    public string OrdersPath => _ordersPath;
    public string StorePath => _storePath;
    public string PhotosDir => _photosDir;
    public int PollIntervalMs { get; set; } = 150;
    public int TargetLeaseSeconds { get; set; } = 15;
    public int HeartbeatIntervalMs { get; set; } = 2000;
    public bool DropNextAckOnce { get => Interlocked.Read(ref _dropNextAck) != 0; set => Interlocked.Exchange(ref _dropNextAck, value ? 1 : 0); }
    public int WriteDelayMs { get => _writeDelayMs; set => _writeDelayMs = Math.Max(0, value); }
    public bool Available { get => _available; }
    public string? ActiveOrderNo { get => _activeOrderNo; }
    public string? LastError { get { lock (_stateLock) return _lastError; } }
    public string? TargetId { get { lock (_stateLock) return _targetId; } }
    public DateTimeOffset TargetLeaseExpiresAt { get { lock (_stateLock) return _targetLeaseExpiresAt; } }
    public long DroppedAcks => Interlocked.Read(ref _droppedAcks);
    public int DeliveriesAcked => Volatile.Read(ref _deliveriesAcked);
    public int DeliveriesStored => Volatile.Read(ref _deliveriesStored);
    public int DeliveriesNacked => Volatile.Read(ref _deliveriesNacked);
    public int TargetAcquisitions => Volatile.Read(ref _targetAcquisitions);
    public int TargetConflicts => Volatile.Read(ref _targetConflicts);

    public OrderCatalogEntry[] Orders { get { lock (_stateLock) return _orders.Select(CloneOrder).ToArray(); } }
    public MockStoreEntry[] StoreEntries { get { lock (_stateLock) return _store.Values.OrderBy(x => x.StoredAt).Select(CloneEntry).ToArray(); } }

    public MockEkspertizaAdapter(string dataDir, string adapterBaseUrl, string adapterToken, string? clientId = null, Action<string>? log = null)
    {
        _dataDir = Path.GetFullPath(dataDir);
        _httpBase = adapterBaseUrl.TrimEnd('/');
        _token = adapterToken;
        _logSink = log;
        ClientId = string.IsNullOrWhiteSpace(clientId) ? "mock-adapter-" + Guid.NewGuid().ToString("N")[..12] : clientId.Trim();
        _mockDir = Path.Combine(_dataDir, "mock-adapter");
        _ordersPath = Path.Combine(_mockDir, "mock-orders.json");
        _storePath = Path.Combine(_mockDir, "mock-store.json");
        _photosDir = Path.Combine(_mockDir, "orders");
        Directory.CreateDirectory(_photosDir);
        _orders = LoadOrders();
        LoadStore();
        _http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false })
        {
            BaseAddress = new Uri(_httpBase + "/"),
            Timeout = TimeSpan.FromSeconds(15),
        };
    }

    private List<OrderCatalogEntry> LoadOrders()
    {
        try
        {
            if (File.Exists(_ordersPath))
            {
                var loaded = JsonSerializer.Deserialize<List<OrderCatalogEntry>>(File.ReadAllText(_ordersPath), Json);
                if (loaded != null && loaded.Count > 0)
                    return loaded.Select(CloneOrder).ToList();
            }
        }
        catch { }
        var defaults = new List<OrderCatalogEntry>
        {
            new() { OrderNo = "NALOG-2026-014", OrderInstanceId = "mock-instance-NALOG-2026-014", Customer = "MOCK KUPAC A", Model = "VARTA 60", UpdatedAt = DateTimeOffset.Parse("2026-12-24T09:00:00Z") },
            new() { OrderNo = "NALOG-2026-015", OrderInstanceId = "mock-instance-NALOG-2026-015", Customer = "MOCK KUPAC B", Model = "VARTA 70", UpdatedAt = DateTimeOffset.Parse("2026-12-24T09:05:00Z") },
            new() { OrderNo = "NALOG-2026-016", OrderInstanceId = "mock-instance-NALOG-2026-016", Customer = "MOCK KUPAC C", Model = "EXIDE 74", UpdatedAt = DateTimeOffset.Parse("2026-12-24T09:10:00Z") },
        };
        SaveJsonAtomic(_ordersPath, defaults);
        return defaults;
    }

    private void LoadStore()
    {
        try
        {
            if (!File.Exists(_storePath)) return;
            var file = JsonSerializer.Deserialize<MockStoreFile>(File.ReadAllText(_storePath), Json);
            if (file?.Entries == null) return;
            foreach (var e in file.Entries)
                if (!string.IsNullOrEmpty(e.DeliveryId)) _store[e.DeliveryId] = e;
        }
        catch { }
    }

    private void SaveStore()
    {
        SaveJsonAtomic(_storePath, new MockStoreFile { Entries = _store.Values.OrderBy(x => x.StoredAt).ThenBy(x => x.DeliveryId).ToList() });
    }

    private static void SaveJsonAtomic<T>(string path, T value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string tmp = path + ".tmp-" + Guid.NewGuid().ToString("N");
        File.WriteAllText(tmp, JsonSerializer.Serialize(value, JsonIndented), new UTF8Encoding(false));
        File.Move(tmp, path, true);
    }

    private static OrderCatalogEntry CloneOrder(OrderCatalogEntry o) => new()
    {
        OrderNo = o.OrderNo, OrderInstanceId = o.OrderInstanceId, Customer = o.Customer, Model = o.Model, UpdatedAt = o.UpdatedAt,
    };

    private static MockStoreEntry CloneEntry(MockStoreEntry e) => new()
    {
        DeliveryId = e.DeliveryId, DeviceId = e.DeviceId, PhotoId = e.PhotoId, OrderNo = e.OrderNo,
        OrderInstanceId = e.OrderInstanceId, Sha256 = e.Sha256, Size = e.Size, RelativePath = e.RelativePath, StoredAt = e.StoredAt,
    };

    public async Task StartAsync()
    {
        if (_loop != null) return;
        if (_cts.IsCancellationRequested)
        {
            _cts.Dispose();
            _cts = new CancellationTokenSource();
        }
        _loop = Task.Run(() => RunAsync(_cts.Token));
        await Task.CompletedTask;
    }

    public async Task StopAsync()
    {
        _cts.Cancel();
        if (_loop != null)
        {
            try { await _loop.WaitAsync(TimeSpan.FromSeconds(3)); } catch { }
            _loop = null;
        }
    }

    public async ValueTask DisposeAsync()
    {
        await StopAsync();
        _cts.Dispose();
        _http.Dispose();
    }

    public async Task SetAvailableAsync(bool available)
    {
        _available = available;
        if (!available)
        {
            await ReleaseOwnedTargetAsync(CancellationToken.None);
        }
    }

    public async Task<bool> SetActiveOrderAsync(string? orderNo)
    {
        string? normalized = string.IsNullOrWhiteSpace(orderNo) ? null : orderNo.Trim();
        if (normalized != null && Orders.All(o => !string.Equals(o.OrderNo, normalized, StringComparison.Ordinal)))
            throw new ArgumentException("Mock order is not in the saved mock catalog: " + normalized);
        string? previous = _activeOrderNo;
        _activeOrderNo = normalized;
        if (previous != null && !string.Equals(previous, normalized, StringComparison.Ordinal))
            await ReleaseOwnedTargetAsync(CancellationToken.None);
        if (normalized == null)
            await ReleaseOwnedTargetAsync(CancellationToken.None);
        return true;
    }

    private async Task RunAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (!_available)
                {
                    await ReleaseOwnedTargetAsync(ct);
                    await Task.Delay(Math.Max(50, PollIntervalMs), ct);
                    continue;
                }

                if (!_catalogSynced && DateTimeOffset.UtcNow - _lastCatalogAttempt > TimeSpan.FromMilliseconds(500))
                {
                    _lastCatalogAttempt = DateTimeOffset.UtcNow;
                    await SyncCatalogAsync(ct);
                }

                await MaintainTargetAsync(ct);

                JsonElement list;
                try
                {
                    list = await SendJsonAsync(HttpMethod.Get, "adapter/v1/deliveries?status=pending", null, ct);
                }
                catch (MockAdapterHttpException ex)
                {
                    SetError($"deliveries list: {ex.Message}");
                    await Task.Delay(Math.Max(50, PollIntervalMs), ct);
                    continue;
                }
                catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
                {
                    SetError("Bridge unavailable: " + ex.Message);
                    await Task.Delay(Math.Max(100, PollIntervalMs), ct);
                    continue;
                }

                if (list.TryGetProperty("deliveries", out var deliveries) && deliveries.ValueKind == JsonValueKind.Array)
                {
                    foreach (var delivery in deliveries.EnumerateArray().ToList())
                    {
                        if (!_available || ct.IsCancellationRequested) break;
                        await ProcessDeliveryAsync(delivery, ct);
                    }
                }

                await Task.Delay(Math.Max(30, PollIntervalMs), ct);
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex)
            {
                SetError(ex.Message);
                try { await Task.Delay(Math.Max(100, PollIntervalMs), ct); } catch { break; }
            }
        }
    }

    private async Task SyncCatalogAsync(CancellationToken ct)
    {
        try
        {
            var orders = Orders;
            var body = new { revision = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString(), orders };
            await SendJsonAsync(HttpMethod.Post, "adapter/v1/orders/catalog", body, ct);
            _catalogSynced = true;
            ClearError();
        }
        catch (Exception ex) when (ex is HttpRequestException or MockAdapterHttpException or TaskCanceledException)
        {
            SetError("catalog sync: " + ex.Message);
        }
    }

    private async Task MaintainTargetAsync(CancellationToken ct)
    {
        string? activeOrder = _activeOrderNo;
        DateTimeOffset now = DateTimeOffset.UtcNow;
        string? currentTarget;
        DateTimeOffset expires;
        lock (_stateLock)
        {
            currentTarget = _targetId;
            expires = _targetLeaseExpiresAt;
        }

        if (activeOrder == null)
        {
            await ReleaseOwnedTargetAsync(ct);
            return;
        }

        var order = Orders.FirstOrDefault(o => string.Equals(o.OrderNo, activeOrder, StringComparison.Ordinal));
        if (order == null)
        {
            await ReleaseOwnedTargetAsync(ct);
            SetError("Mock active order is no longer in saved mock catalog: " + activeOrder);
            return;
        }

        if (currentTarget == null || expires <= now.AddMilliseconds(250))
        {
            try
            {
                var res = await SendJsonAsync(HttpMethod.Post, "adapter/v1/target/acquire",
                    new { clientId = ClientId, orderNo = order.OrderNo, orderInstanceId = order.OrderInstanceId, leaseSeconds = TargetLeaseSeconds }, ct);
                string targetId = res.GetProperty("id").GetString() ?? "";
                DateTimeOffset lease = res.GetProperty("leaseExpiresAt").GetDateTimeOffset();
                lock (_stateLock)
                {
                    _targetId = targetId;
                    _targetLeaseExpiresAt = lease;
                }
                Interlocked.Increment(ref _targetAcquisitions);
                ClearError();
            }
            catch (MockAdapterHttpException ex)
            {
                if (ex.Code == "target_conflict") Interlocked.Increment(ref _targetConflicts);
                SetError($"target acquire ({ex.Code}): {ex.Message}");
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                SetError("Bridge unavailable during target acquire: " + ex.Message);
            }
            return;
        }

        if (now.AddMilliseconds(HeartbeatIntervalMs) >= expires)
        {
            try
            {
                var res = await SendJsonAsync(HttpMethod.Post, "adapter/v1/target/heartbeat",
                    new { clientId = ClientId, targetId = currentTarget, leaseSeconds = TargetLeaseSeconds }, ct);
                DateTimeOffset lease = res.GetProperty("leaseExpiresAt").GetDateTimeOffset();
                lock (_stateLock) _targetLeaseExpiresAt = lease;
            }
            catch (MockAdapterHttpException ex)
            {
                SetError($"target heartbeat ({ex.Code}): {ex.Message}");
                lock (_stateLock) _targetId = null;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                SetError("Bridge unavailable during target heartbeat: " + ex.Message);
            }
        }
    }

    private async Task ReleaseOwnedTargetAsync(CancellationToken ct)
    {
        string? targetId;
        lock (_stateLock) targetId = _targetId;
        if (string.IsNullOrEmpty(targetId)) return;
        try
        {
            await SendJsonAsync(HttpMethod.Post, "adapter/v1/target/release",
                new { clientId = ClientId, targetId, reason = "mock_adapter_unavailable_or_order_closed" }, ct);
        }
        catch { }
        lock (_stateLock)
        {
            if (_targetId == targetId) _targetId = null;
        }
    }

    private async Task ProcessDeliveryAsync(JsonElement delivery, CancellationToken ct)
    {
        string deliveryId = delivery.GetProperty("deliveryId").GetString() ?? "";
        string kind = delivery.GetProperty("kind").GetString() ?? DeliveryKinds.Auto;
        string orderNo = delivery.GetProperty("orderNo").GetString() ?? "";
        string? orderInstanceId = delivery.TryGetProperty("orderInstanceId", out var oi) && oi.ValueKind == JsonValueKind.String ? oi.GetString() : null;
        string? targetId = delivery.TryGetProperty("targetId", out var ti) && ti.ValueKind == JsonValueKind.String ? ti.GetString() : null;

        JsonElement claim;
        try
        {
            claim = await SendJsonAsync(HttpMethod.Post, $"adapter/v1/deliveries/{Uri.EscapeDataString(deliveryId)}/claim",
                new { adapterId = ClientId }, ct);
        }
        catch (MockAdapterHttpException ex) when (ex.Status == 409 || ex.Status == 404)
        {
            // Another attempt/instance owns it, it was completed/closed, or target changed.
            if (ex.Code is not ("delivery_claimed" or "delivery_completed")) SetError($"claim {deliveryId}: {ex.Code}");
            return;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            SetError("Bridge unavailable during claim: " + ex.Message);
            return;
        }

        string attemptId = claim.GetProperty("attemptId").GetString() ?? "";
        if (string.IsNullOrEmpty(attemptId)) return;

        byte[] original;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get,
                $"adapter/v1/deliveries/{Uri.EscapeDataString(deliveryId)}/content?attemptId={Uri.EscapeDataString(attemptId)}");
            AddToken(req);
            using var resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            byte[] bytes = await resp.Content.ReadAsByteArrayAsync(ct);
            if (!resp.IsSuccessStatusCode)
            {
                string code = "http_" + (int)resp.StatusCode;
                try
                {
                    using var doc = JsonDocument.Parse(bytes);
                    if (doc.RootElement.TryGetProperty("error", out var e)) code = e.GetString() ?? code;
                }
                catch { }
                if (code is "target_changed" or "delivery_completed" or "delivery_cancelled") return;
                SetError($"content {deliveryId}: {code}");
                return;
            }
            original = bytes;
            string? expectedHeader = resp.Headers.TryGetValues("X-Content-Sha256", out var vals) ? vals.FirstOrDefault() : null;
            string actual = Convert.ToHexString(SHA256.HashData(original)).ToLowerInvariant();
            JsonElement? photoElem = delivery.TryGetProperty("photo", out var pe) && pe.ValueKind == JsonValueKind.Object ? pe : null;
            string expected = photoElem?.GetProperty("sha256").GetString()
                              ?? photoElem?.GetProperty("expectedSha256").GetString()
                              ?? expectedHeader ?? "";
            if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase)
                || (expectedHeader != null && !string.Equals(actual, expectedHeader, StringComparison.OrdinalIgnoreCase)))
            {
                await TryNackAsync(deliveryId, attemptId, "hash_mismatch", "Original bytes SHA-256 mismatch in mock adapter.", ct);
                return;
            }
            orderInstanceId ??= delivery.TryGetProperty("orderInstanceId", out var oi2) && oi2.ValueKind == JsonValueKind.String ? oi2.GetString() : null;

            if (WriteDelayMs > 0)
                await Task.Delay(WriteDelayMs, ct);

            if (kind == DeliveryKinds.Auto)
            {
                try
                {
                    var status = await SendJsonAsync(HttpMethod.Get, "adapter/v1/status", null, ct);
                    bool targetStillMatches = status.TryGetProperty("activeTarget", out var at) && at.ValueKind == JsonValueKind.Object
                        && string.Equals(at.GetProperty("id").GetString(), targetId, StringComparison.Ordinal)
                        && string.Equals(at.GetProperty("orderNo").GetString(), orderNo, StringComparison.Ordinal);
                    if (!targetStillMatches)
                    {
                        await TryNackAsync(deliveryId, attemptId, PhotoReasons.TargetChanged, "Active target changed before mock write.", ct);
                        return;
                    }
                }
                catch (Exception ex) when (ex is HttpRequestException or MockAdapterHttpException or TaskCanceledException)
                {
                    SetError("Target check before write failed: " + ex.Message);
                    await TryNackAsync(deliveryId, attemptId, "storage_error", "Could not verify active target before write.", ct);
                    return;
                }
            }
            else
            {
                if (!Orders.Any(o => string.Equals(o.OrderNo, orderNo, StringComparison.Ordinal)))
                {
                    await TryNackAsync(deliveryId, attemptId, PhotoReasons.OrderMissing, "Mock saved order does not exist.", ct);
                    return;
                }
            }

            bool alreadyPresent;
            bool newlyStored = false;
            lock (_stateLock)
            {
                if (_store.TryGetValue(deliveryId, out var existing))
                {
                    alreadyPresent = string.Equals(existing.Sha256, actual, StringComparison.OrdinalIgnoreCase)
                                     && string.Equals(existing.OrderNo, orderNo, StringComparison.Ordinal)
                                     && File.Exists(Path.Combine(_photosDir, existing.RelativePath.Replace('/', Path.DirectorySeparatorChar)));
                    if (!alreadyPresent)
                    {
                        // Existing conflicting mock record cannot be overwritten silently.
                        alreadyPresent = false;
                    }
                }
                else
                {
                    alreadyPresent = false;
                    string safeOrder = SanitizePathPart(orderNo);
                    string safeDevice = SanitizePathPart(delivery.GetProperty("deviceId").GetString() ?? "device");
                    string safePhoto = SanitizePathPart(delivery.GetProperty("photoId").GetString() ?? "photo");
                    string rel = Path.Combine(safeOrder, safeDevice + "_" + safePhoto + ".jpg").Replace('\\', '/');
                    string full = Path.Combine(_photosDir, rel.Replace('/', Path.DirectorySeparatorChar));
                    Directory.CreateDirectory(Path.GetDirectoryName(full)!);
                    string tmp = full + ".tmp-" + Guid.NewGuid().ToString("N");
                    File.WriteAllBytes(tmp, original);
                    File.Move(tmp, full, true);
                    var entry = new MockStoreEntry
                    {
                        DeliveryId = deliveryId,
                        DeviceId = delivery.GetProperty("deviceId").GetString() ?? "",
                        PhotoId = delivery.GetProperty("photoId").GetString() ?? "",
                        OrderNo = orderNo,
                        OrderInstanceId = orderInstanceId,
                        Sha256 = actual,
                        Size = original.Length,
                        RelativePath = rel,
                        StoredAt = DateTimeOffset.UtcNow,
                    };
                    _store[deliveryId] = entry;
                    SaveStore();
                    newlyStored = true;
                    Interlocked.Increment(ref _deliveriesStored);
                }
            }

            if (!alreadyPresent && !newlyStored)
            {
                await TryNackAsync(deliveryId, attemptId, "order_missing", "Mock store already contains a different record for this delivery.", ct);
                return;
            }

            if (Interlocked.Exchange(ref _dropNextAck, 0) != 0)
            {
                // Simulate an ACK lost on the way back to the Bridge. The delivery stays claimed until lease expiry,
                // then the normal retry path sees alreadyPresent=true and ACKs without duplicating the stored file.
                Interlocked.Increment(ref _droppedAcks);
                Log($"Simulated lost ACK for {deliveryId}; mock store has the photo (alreadyPresent={alreadyPresent}).");
                return;
            }

            JsonElement ack;
            try
            {
                ack = await SendJsonAsync(HttpMethod.Post, $"adapter/v1/deliveries/{Uri.EscapeDataString(deliveryId)}/ack", new
                {
                    attemptId,
                    orderNo,
                    orderInstanceId,
                    photoKey = "nalog:" + orderNo,
                    sha256 = actual,
                    alreadyPresent,
                    storedAtUtc = DateTimeOffset.UtcNow.ToString("O"),
                }, ct);
                Interlocked.Increment(ref _deliveriesAcked);
                ClearError();
                Log($"Mock ACK ok for {deliveryId} order {orderNo} alreadyPresent={alreadyPresent}.");
            }
            catch (MockAdapterHttpException ex)
            {
                SetError($"ack {deliveryId}: {ex.Code}: {ex.Message}");
                if (!alreadyPresent && ex.Code == "target_changed")
                {
                    // Bridge rejected automatic delivery because target changed after our write; roll back this mock copy.
                    RemoveMockEntry(deliveryId);
                }
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                // Treat as lost response: keep mock copy; retry after claim expiry and ACK idempotently.
                SetError("ACK response lost for " + deliveryId + ": " + ex.Message);
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException)
        {
            SetError($"content {deliveryId}: {ex.Message}");
        }
    }

    private async Task TryNackAsync(string deliveryId, string attemptId, string reason, string detail, CancellationToken ct)
    {
        try
        {
            await SendJsonAsync(HttpMethod.Post, $"adapter/v1/deliveries/{Uri.EscapeDataString(deliveryId)}/nack",
                new { attemptId, reason, detail }, ct);
            Interlocked.Increment(ref _deliveriesNacked);
            Log($"Mock NACK {deliveryId} reason={reason}.");
        }
        catch (Exception ex) when (ex is HttpRequestException or MockAdapterHttpException or TaskCanceledException)
        {
            SetError($"nack {deliveryId}: {ex.Message}");
        }
    }

    private void RemoveMockEntry(string deliveryId)
    {
        lock (_stateLock)
        {
            if (!_store.Remove(deliveryId, out var entry)) return;
            try
            {
                string full = Path.Combine(_photosDir, entry.RelativePath.Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(full)) File.Delete(full);
            }
            catch { }
            SaveStore();
        }
    }

    private static string SanitizePathPart(string s)
    {
        var chars = s.Select(c => char.IsLetterOrDigit(c) || c == '-' || c == '_' || c == '.' ? c : '_').ToArray();
        string result = new string(chars);
        if (result.Length == 0 || result is "." or "..") result = "_";
        return result.Length > 80 ? result[..80] : result;
    }

    private void AddToken(HttpRequestMessage req)
    {
        req.Headers.TryAddWithoutValidation("X-Bridge-Adapter-Token", _token);
    }

    private async Task<JsonElement> SendJsonAsync(HttpMethod method, string path, object? body, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(method, path);
        AddToken(req);
        if (body != null) req.Content = JsonContent.Create(body, options: Json);
        using var resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        string text = await resp.Content.ReadAsStringAsync(ct);
        JsonElement root = default;
        bool hasJson = false;
        if (!string.IsNullOrWhiteSpace(text))
        {
            try
            {
                using var doc = JsonDocument.Parse(text);
                root = doc.RootElement.Clone();
                hasJson = true;
            }
            catch { }
        }
        if (!resp.IsSuccessStatusCode)
        {
            string code = "http_" + (int)resp.StatusCode;
            string message = text.Length > 300 ? text[..300] : text;
            if (hasJson && root.ValueKind == JsonValueKind.Object)
            {
                if (root.TryGetProperty("error", out var e)) code = e.GetString() ?? code;
                if (root.TryGetProperty("message", out var m)) message = m.GetString() ?? message;
            }
            throw new MockAdapterHttpException((int)resp.StatusCode, code, message, hasJson ? root : null);
        }
        if (!hasJson) return default;
        return root;
    }

    private void SetError(string message)
    {
        lock (_stateLock) _lastError = message.Length > 500 ? message[..500] : message;
    }

    private void ClearError()
    {
        lock (_stateLock) _lastError = null;
    }

    private void Log(string message) => _logSink?.Invoke(message);
    private readonly Action<string>? _logSink;
}
