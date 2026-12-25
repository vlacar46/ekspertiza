using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using QRCoder;

namespace EkspertizaCameraBridge;

public sealed class BridgeService
{
    public const int MaxChunkBytes = 1024 * 1024;
    public const long MaxPhotoBytes = 50L * 1024 * 1024;
    public const long MaxPixels = 12_000_000;
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    private sealed class PairingOfferState
    {
        public required string Token { get; init; }
        public required DateTimeOffset ExpiresAt { get; init; }
        public required string Uri { get; init; }
        public required byte[] QrPng { get; init; }
        public required string Host { get; init; }
        public required int Port { get; init; }
        public bool Used { get; set; }
    }

    private static readonly Regex PhotoIdRegex = new("^[A-Za-z0-9_-]{8,64}$", RegexOptions.Compiled);
    private static readonly Regex ShaRegex = new("^[0-9a-fA-F]{64}$", RegexOptions.Compiled);
    private static readonly Regex DeviceIdRegex = new("^[a-fA-F0-9]{8,64}$", RegexOptions.Compiled);

    private readonly object _gate = new();
    private readonly BridgeOptions _options;
    private readonly BridgeIdentity _identity;
    private readonly BridgeStateData _state;
    private readonly string _statePath;
    private readonly TargetLeaseManager _leases;
    private readonly DeliveryQueue _deliveries;
    private readonly Dictionary<string, PairingOfferState> _offers = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DateTimeOffset> _lastSeen = new(StringComparer.Ordinal);
    private readonly Action<string>? _log;

    public BridgeOptions Options => _options;
    public BridgeIdentity Identity => _identity;
    public string DataDir => _options.DataDir;
    public string StatePath => _statePath;

    public BridgeService(BridgeOptions options, BridgeIdentity identity, Action<string>? log = null)
    {
        _options = options;
        _identity = identity;
        _log = log;
        _statePath = Path.Combine(options.DataDir, "state.json");
        _leases = new TargetLeaseManager { DefaultLeaseSeconds = options.TargetLeaseSeconds };
        _state = LoadState();
        _state.BridgeId = identity.BridgeId;
        _state.Deliveries ??= new Dictionary<string, DeliveryRecord>(StringComparer.Ordinal);
        _deliveries = new DeliveryQueue(_state, SaveState, options.DeliveryClaimLeaseSeconds);
        RecoverUploads();
        RecoverAfterRestart();
    }

    private BridgeStateData LoadState()
    {
        if (!File.Exists(_statePath)) return new BridgeStateData { BridgeId = _identity.BridgeId };
        try
        {
            var loaded = JsonSerializer.Deserialize<BridgeStateData>(File.ReadAllText(_statePath), Json)
                         ?? new BridgeStateData();
            loaded.Devices = new Dictionary<string, PairedDevice>(loaded.Devices ?? new(), StringComparer.Ordinal);
            loaded.Photos = new Dictionary<string, PhotoRecord>(loaded.Photos ?? new(), StringComparer.Ordinal);
            loaded.Deliveries = new Dictionary<string, DeliveryRecord>(loaded.Deliveries ?? new(), StringComparer.Ordinal);
            loaded.OrderCatalog ??= new List<OrderCatalogEntry>();
            return loaded;
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException("Bridge state.json could not be read: " + ex.Message, ex);
        }
    }

    private void SaveState()
    {
        string tmp = _statePath + ".tmp-" + Guid.NewGuid().ToString("N");
        File.WriteAllText(tmp, JsonSerializer.Serialize(_state, Json), new UTF8Encoding(false));
        File.Move(tmp, _statePath, true);
    }

    private void RecoverUploads()
    {
        foreach (var rec in _state.Photos.Values)
        {
            if (rec.State != PhotoStates.Uploading) continue;
            string part = PartPath(rec.DeviceId, rec.PhotoId);
            Directory.CreateDirectory(Path.GetDirectoryName(part)!);
            if (!File.Exists(part))
            {
                rec.Offset = 0;
                continue;
            }
            using var fs = new FileStream(part, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            long target = Math.Min(rec.Offset, fs.Length);
            fs.SetLength(target);
            fs.Flush(true);
            rec.Offset = target;
        }
    }

    private void RecoverAfterRestart()
    {
        DateTimeOffset now = DateTimeOffset.UtcNow;
        int changed = _deliveries.FailOpenAutoOnRestart(now);
        foreach (var rec in _state.Deliveries.Values)
        {
            if (rec.Kind != DeliveryKinds.Auto || rec.State != DeliveryStates.Failed || rec.LastReason != PhotoReasons.TargetExpiredRestart) continue;
            var photo = FindPhotoByIdLocked(rec.DeviceId, rec.PhotoId);
            if (photo != null && photo.State == PhotoStates.Unassigned && photo.OrderNo == null)
            {
                photo.Reason = PhotoReasons.TargetExpiredRestart;
                photo.UpdatedAt = now;
                changed++;
            }
        }
        if (changed > 0) SaveState();
    }

    private string PartPath(string deviceId, string photoId) =>
        Path.Combine(_options.DataDir, "uploads", deviceId, photoId + ".part");

    private string FinalPath(string deviceId, string photoId) =>
        Path.Combine(_options.DataDir, "photos", deviceId, photoId + ".jpg");

    private static string PhotoKey(string deviceId, string photoId) => DeviceIdRegex.IsMatch(deviceId) && PhotoIdRegex.IsMatch(photoId)
        ? deviceId + ":" + photoId
        : deviceId + ":" + photoId;

    private PhotoRecord? FindPhotoLocked(string deviceId, string photoId) =>
        _state.Photos.TryGetValue(PhotoKey(deviceId, photoId), out var p) ? p : null;

    private PhotoRecord? FindPhotoByIdLocked(string deviceId, string photoId) =>
        _state.Photos.TryGetValue(PhotoKey(deviceId, photoId), out var p) ? p : null;

    private string? FindPhotoFileLocked(PhotoRecord photo)
    {
        if (!string.IsNullOrEmpty(photo.RelativePath))
        {
            string path = Path.Combine(_options.DataDir, photo.RelativePath.Replace('/', Path.DirectorySeparatorChar));
            return File.Exists(path) ? path : null;
        }
        string fallback = FinalPath(photo.DeviceId, photo.PhotoId);
        return File.Exists(fallback) ? fallback : null;
    }

    private void Log(string message) => _log?.Invoke(message);

    // ---------------- lease / target helpers (call under _gate) ----------------

    private ActiveTarget? RefreshLeaseLocked(DateTimeOffset now)
    {
        var active = _leases.CheckExpiry(now, out var expired);
        if (expired != null)
        {
            Log($"Target lease expired: client={expired.ClientId} order={expired.OrderNo} target={expired.Id}.");
            CancelAutoDeliveriesLocked(expired.Id, PhotoReasons.TargetChanged, now);
        }
        return active;
    }

    private int CancelAutoDeliveriesLocked(string targetId, string reason, DateTimeOffset now)
    {
        int count = 0;
        foreach (var rec in _state.Deliveries.Values)
        {
            if (rec.Kind != DeliveryKinds.Auto || rec.TargetId != targetId) continue;
            if (rec.State is not (DeliveryStates.Pending or DeliveryStates.Claimed)) continue;
            rec.State = DeliveryStates.Cancelled;
            rec.LastReason = reason;
            rec.LastError = reason;
            rec.AttemptId = null;
            rec.ClaimedBy = null;
            rec.ClaimedAt = null;
            rec.ClaimExpiresAt = null;
            rec.UpdatedAt = now;
            var photo = FindPhotoLocked(rec.DeviceId, rec.PhotoId);
            if (photo != null && photo.State == PhotoStates.Unassigned && photo.OrderNo == null)
            {
                photo.Reason = reason;
                photo.UpdatedAt = now;
            }
            count++;
        }
        if (count > 0) SaveState();
        if (count > 0) Log($"Cancelled {count} automatic pending delivery(s) for target {targetId} ({reason}).");
        return count;
    }

    // ---------------- pairing / devices ----------------

    public PairingOfferInfo CreatePairingOffer(string? hostOverride = null)
    {
        lock (_gate)
        {
            CleanupOffers(DateTimeOffset.UtcNow);
            string host = hostOverride ?? _options.PrimaryAdvertiseAddress.ToString();
            string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
            string name = Uri.EscapeDataString(_options.Name);
            string uri = $"ekspertiza-cam://pair?v=1&id={_identity.BridgeId}&host={Uri.EscapeDataString(host)}" +
                         $"&port={_options.Port}&fp={_identity.ServerSpkiSha256Hex}&token={token}&name={name}";
            byte[] png;
            using (var generator = new QRCodeGenerator())
            using (var data = generator.CreateQrCode(uri, QRCodeGenerator.ECCLevel.M))
                png = new PngByteQRCode(data).GetGraphic(8);
            var expires = DateTimeOffset.UtcNow.AddMinutes(5);
            _offers[token] = new PairingOfferState
            {
                Token = token,
                ExpiresAt = expires,
                Uri = uri,
                QrPng = png,
                Host = host,
                Port = _options.Port,
            };
            return new PairingOfferInfo
            {
                Token = token,
                Uri = uri,
                Host = host,
                Port = _options.Port,
                ExpiresAt = expires,
                QrPngBase64 = Convert.ToBase64String(png),
            };
        }
    }

    private void CleanupOffers(DateTimeOffset now)
    {
        foreach (var key in _offers.Where(kv => kv.Value.ExpiresAt <= now).Select(kv => kv.Key).ToList())
            _offers.Remove(key);
    }

    public object Pair(PairRequest req)
    {
        if (req == null) throw new ApiException(400, "bad_request", "Missing pairing request.");
        lock (_gate)
        {
            CleanupOffers(DateTimeOffset.UtcNow);
            if (string.IsNullOrWhiteSpace(req.Token) || !_offers.TryGetValue(req.Token, out var offer) || offer.Used)
                throw new ApiException(403, "invalid_pairing_token", "Pairing token is invalid, used or expired.");
            if (offer.ExpiresAt <= DateTimeOffset.UtcNow)
            {
                _offers.Remove(offer.Token);
                throw new ApiException(403, "invalid_pairing_token", "Pairing token has expired.");
            }
            if (string.IsNullOrWhiteSpace(req.DeviceName) || req.DeviceName.Length > 80)
                throw new ApiException(400, "bad_device_name", "Device name is missing or too long.");

            System.Security.Cryptography.X509Certificates.X509Certificate2 cert;
            try
            {
                cert = System.Security.Cryptography.X509Certificates.X509Certificate2.CreateFromPem(req.ClientCertPem);
            }
            catch
            {
                throw new ApiException(400, "bad_client_certificate", "Client certificate is not valid PEM.");
            }

            using (cert)
            {
                if (!HasClientAuthEku(cert))
                    throw new ApiException(400, "bad_client_certificate", "Certificate is not valid for client authentication.");
                string pin = BridgeIdentity.ComputeSpkiSha256Hex(cert);
                var existing = _state.Devices.Values.FirstOrDefault(d => d.PublicKeySpkiSha256 == pin);
                offer.Used = true;
                if (existing != null)
                {
                    existing.Name = req.DeviceName.Trim();
                    SaveState();
                    return new { deviceId = existing.DeviceId, bridgeId = _identity.BridgeId, name = existing.Name, pairedAt = existing.PairedAt };
                }

                var device = new PairedDevice
                {
                    DeviceId = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant(),
                    Name = req.DeviceName.Trim(),
                    PublicKeySpkiSha256 = pin,
                    PairedAt = DateTimeOffset.UtcNow,
                };
                _state.Devices[device.DeviceId] = device;
                SaveState();
                Log($"Device paired: {device.Name} ({device.DeviceId}).");
                return new { deviceId = device.DeviceId, bridgeId = _identity.BridgeId, name = device.Name, pairedAt = device.PairedAt };
            }
        }
    }

    private static bool HasClientAuthEku(System.Security.Cryptography.X509Certificates.X509Certificate2 cert)
    {
        foreach (var ext in cert.Extensions)
        {
            if (ext is System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension eku)
            {
                foreach (var oid in eku.EnhancedKeyUsages)
                    if (oid.Value == "1.3.6.1.5.5.7.3.2") return true;
            }
        }
        return false;
    }

    public PairedDevice? Authenticate(string spkiSha256Hex)
    {
        lock (_gate)
        {
            var d = _state.Devices.Values.FirstOrDefault(x =>
                string.Equals(x.PublicKeySpkiSha256, spkiSha256Hex, StringComparison.OrdinalIgnoreCase));
            if (d != null) _lastSeen[d.DeviceId] = DateTimeOffset.UtcNow;
            return d;
        }
    }

    public object Revoke(RevokeRequest req)
    {
        lock (_gate)
        {
            if (req == null || string.IsNullOrWhiteSpace(req.DeviceId) || !_state.Devices.Remove(req.DeviceId))
                throw new ApiException(404, "unknown_device", "Device is not paired.");
            _lastSeen.Remove(req.DeviceId);
            SaveState();
            Log($"Device revoked: {req.DeviceId}.");
            return new { revoked = true, deviceId = req.DeviceId };
        }
    }

    // ---------------- device API ----------------

    public BridgePublicStatus Status()
    {
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            return new BridgePublicStatus
            {
                BridgeId = _identity.BridgeId,
                Name = _options.Name,
                Version = BridgeOptions.ProductVersion,
                ServerTime = now,
                ActiveTarget = active == null ? null : TargetLeaseManager.ToView(active),
            };
        }
    }

    public PhotoView InitUpload(PairedDevice device, InitUploadRequest req)
    {
        if (req == null) throw new ApiException(400, "bad_request", "Missing upload metadata.");
        ValidateInit(req);
        lock (_gate)
        {
            string key = PhotoKey(device.DeviceId, req.PhotoId);
            if (_state.Photos.TryGetValue(key, out var existing))
            {
                if (existing.Size != req.Size || !string.Equals(existing.Sha256, req.Sha256, StringComparison.OrdinalIgnoreCase))
                    throw new ApiException(409, "photo_id_conflict", "Photo ID already exists with different size or SHA-256.");
                if (existing.State == PhotoStates.Uploading)
                    return BuildPhotoViewLocked(existing, duplicateAck: false);
                if (existing.State == PhotoStates.Rejected)
                {
                    PrepareNewUpload(device.DeviceId, req, existing);
                    _state.Deliveries.Remove(DeliveryQueue.DeliveryIdFor(device.DeviceId, req.PhotoId));
                    SaveState();
                    return BuildPhotoViewLocked(existing, duplicateAck: false);
                }
                return BuildPhotoViewLocked(existing, duplicateAck: true);
            }

            var rec = new PhotoRecord();
            PrepareNewUpload(device.DeviceId, req, rec);
            _state.Photos[key] = rec;
            SaveState();
            return BuildPhotoViewLocked(rec, duplicateAck: false);
        }
    }

    private void PrepareNewUpload(string deviceId, InitUploadRequest req, PhotoRecord rec)
    {
        string part = PartPath(deviceId, req.PhotoId);
        Directory.CreateDirectory(Path.GetDirectoryName(part)!);
        using (var fs = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None))
            fs.Flush(true);

        DateTimeOffset now = DateTimeOffset.UtcNow;
        rec.DeviceId = deviceId;
        rec.PhotoId = req.PhotoId;
        rec.Sha256 = req.Sha256.ToLowerInvariant();
        rec.ReceivedSha256 = null;
        rec.Size = req.Size;
        rec.Offset = 0;
        rec.Width = req.Width;
        rec.Height = req.Height;
        rec.CaptureTargetId = string.IsNullOrWhiteSpace(req.TargetId) ? null : req.TargetId.Trim();
        rec.CaptureOrderNo = string.IsNullOrWhiteSpace(req.OrderNo) ? null : req.OrderNo.Trim();
        rec.OrderNo = null;
        rec.AssignedTargetId = null;
        rec.AssignmentSource = null;
        rec.State = PhotoStates.Uploading;
        rec.Reason = null;
        rec.RelativePath = "";
        rec.CreatedAt = now;
        rec.UpdatedAt = now;
        rec.CompletedAt = null;
        rec.AssignedAt = null;
    }

    private static void ValidateInit(InitUploadRequest req)
    {
        if (!PhotoIdRegex.IsMatch(req.PhotoId ?? "")) throw new ApiException(400, "bad_photo_id", "Invalid photo ID.");
        if (!ShaRegex.IsMatch(req.Sha256 ?? "")) throw new ApiException(400, "bad_sha256", "Invalid SHA-256.");
        if (req.Size <= 0 || req.Size > MaxPhotoBytes) throw new ApiException(413, "bad_size", "Photo size is outside allowed limits.");
        if (req.Width <= 0 || req.Height <= 0 || (long)req.Width * req.Height > MaxPixels || req.Width > 20000 || req.Height > 20000)
            throw new ApiException(400, "bad_dimensions", "Photo dimensions exceed the 12 MP limit.");
        if (req.TargetId != null && (req.TargetId.Length == 0 || req.TargetId.Length > 80))
            throw new ApiException(400, "bad_target", "Invalid target ID.");
        if (req.OrderNo != null && req.OrderNo.Length > 80)
            throw new ApiException(400, "bad_order", "Invalid order number.");
    }

    public async Task<PhotoView> UploadChunkAsync(PairedDevice device, string photoId, long offset, Stream body, long? contentLength)
    {
        if (contentLength is null or <= 0) throw new ApiException(411, "length_required", "Content-Length is required.");
        if (contentLength > MaxChunkBytes) throw new ApiException(413, "chunk_too_large", "Chunk exceeds 1 MiB.");
        byte[] data = new byte[(int)contentLength.Value];
        int read = 0;
        while (read < data.Length)
        {
            int n = await body.ReadAsync(data.AsMemory(read, data.Length - read));
            if (n <= 0) throw new ApiException(400, "short_body", "Request body ended before Content-Length.");
            read += n;
        }

        lock (_gate)
        {
            var rec = GetOwnedPhoto(device, photoId);
            if (rec.State != PhotoStates.Uploading) return BuildPhotoViewLocked(rec, duplicateAck: true);
            if (offset < 0) throw new ApiException(400, "bad_offset", "Invalid offset.");

            if (offset > rec.Offset)
                throw new ApiException(409, "offset_mismatch", "Requested offset is ahead of the durable offset.", new { durableOffset = rec.Offset });
            if (offset + data.Length <= rec.Offset)
                return BuildPhotoViewLocked(rec, duplicateAck: true);
            if (offset != rec.Offset)
                throw new ApiException(409, "offset_mismatch", "Chunk overlaps an already received range.", new { durableOffset = rec.Offset });
            if (offset + data.Length > rec.Size)
                throw new ApiException(413, "too_much_data", "Chunk exceeds declared photo size.");

            string part = PartPath(rec.DeviceId, rec.PhotoId);
            using (var fs = new FileStream(part, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            {
                fs.SetLength(rec.Offset);
                fs.Position = rec.Offset;
                fs.Write(data, 0, data.Length);
                fs.Flush(true);
            }
            rec.Offset += data.Length;
            rec.UpdatedAt = DateTimeOffset.UtcNow;
            SaveState();
            return BuildPhotoViewLocked(rec, duplicateAck: false);
        }
    }

    public PhotoView CompleteUpload(PairedDevice device, string photoId)
    {
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            var rec = GetOwnedPhoto(device, photoId);
            if (rec.State != PhotoStates.Uploading) return BuildPhotoViewLocked(rec, duplicateAck: true);
            if (rec.Offset != rec.Size)
                throw new ApiException(409, "upload_incomplete", "Not all bytes have been received.", new { durableOffset = rec.Offset });

            string part = PartPath(rec.DeviceId, rec.PhotoId);
            string actualHash;
            using (var fs = new FileStream(part, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (fs.Length != rec.Size) throw new ApiException(409, "upload_incomplete", "Partial file size does not match metadata.");
                actualHash = Convert.ToHexString(SHA256.HashData(fs)).ToLowerInvariant();
            }
            if (!string.Equals(actualHash, rec.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                rec.State = PhotoStates.Rejected;
                rec.Reason = PhotoReasons.HashMismatch;
                rec.ReceivedSha256 = actualHash;
                rec.Offset = 0;
                rec.UpdatedAt = now;
                try { File.Delete(part); } catch { }
                SaveState();
                throw new ApiException(422, "sha256_mismatch", "SHA-256 of received bytes does not match.");
            }

            string? jpegError = JpegInspector.TryGetError(part, out int w, out int h);
            if (jpegError != null)
            {
                rec.State = PhotoStates.Rejected;
                rec.Reason = "invalid_jpeg";
                rec.UpdatedAt = now;
                rec.Offset = 0;
                try { File.Delete(part); } catch { }
                SaveState();
                throw new ApiException(422, "invalid_jpeg", jpegError);
            }

            string final = FinalPath(rec.DeviceId, rec.PhotoId);
            Directory.CreateDirectory(Path.GetDirectoryName(final)!);
            File.Move(part, final, true);

            rec.ReceivedSha256 = actualHash;
            rec.Width = w;
            rec.Height = h;
            rec.RelativePath = Path.GetRelativePath(_options.DataDir, final).Replace('\\', '/');
            rec.CompletedAt = now;
            rec.UpdatedAt = now;
            rec.Offset = rec.Size;

            bool targetMatches = active != null
                && rec.CaptureTargetId != null
                && string.Equals(rec.CaptureTargetId, active.Id, StringComparison.Ordinal)
                && (string.IsNullOrEmpty(rec.CaptureOrderNo) || string.Equals(rec.CaptureOrderNo, active.OrderNo, StringComparison.Ordinal))
                && (string.IsNullOrEmpty(active.OrderInstanceId) || string.IsNullOrEmpty(rec.CaptureOrderNo)
                    || string.Equals(rec.CaptureOrderNo, active.OrderNo, StringComparison.Ordinal));

            if (targetMatches)
            {
                // Never mark assigned here. The photo waits in the durable delivery queue for an explicit adapter ACK.
                rec.State = PhotoStates.Unassigned;
                rec.OrderNo = null;
                rec.AssignedTargetId = null;
                rec.AssignmentSource = null;
                rec.AssignedAt = null;
                rec.Reason = PhotoReasons.AwaitingEkspertiza;
                _deliveries.Enqueue(rec, DeliveryKinds.Auto, active!.OrderNo, active.OrderInstanceId, active.Id, now);
                Log($"Photo {rec.PhotoId} received and queued for active order {active.OrderNo} (target {active.Id}); waiting for adapter ACK.");
            }
            else
            {
                rec.State = PhotoStates.Unassigned;
                rec.OrderNo = null;
                rec.AssignedTargetId = null;
                rec.AssignmentSource = null;
                rec.AssignedAt = null;
                rec.Reason = rec.CaptureTargetId == null ? PhotoReasons.NoActiveTarget : PhotoReasons.TargetChanged;
                SaveState();
                Log($"Photo {rec.PhotoId} received unassigned ({rec.Reason}); manual assignment required.");
            }
            return BuildPhotoViewLocked(rec, duplicateAck: false);
        }
    }

    public PhotoView GetPhoto(PairedDevice device, string photoId)
    {
        lock (_gate) return BuildPhotoViewLocked(GetOwnedPhoto(device, photoId), duplicateAck: false);
    }

    public object ListPhotos(PairedDevice device)
    {
        lock (_gate)
        {
            var list = _state.Photos.Values
                .Where(p => p.DeviceId == device.DeviceId && p.State != PhotoStates.Uploading)
                .OrderBy(p => p.CompletedAt ?? p.CreatedAt)
                .Select(p => BuildPhotoViewLocked(p, duplicateAck: false))
                .ToList();
            return new { photos = list };
        }
    }

    private PhotoRecord GetOwnedPhoto(PairedDevice device, string photoId)
    {
        if (string.IsNullOrEmpty(photoId) || !_state.Photos.TryGetValue(PhotoKey(device.DeviceId, photoId), out var rec))
            throw new ApiException(404, "unknown_photo", "Photo is unknown for this device.");
        return rec;
    }

    private PhotoView BuildPhotoViewLocked(PhotoRecord p, bool duplicateAck = false)
    {
        var d = _deliveries.FindByPhoto(p.DeviceId, p.PhotoId);
        return new PhotoView
        {
            PhotoId = p.PhotoId,
            DeviceId = p.DeviceId,
            State = p.State,
            Offset = p.Offset,
            Size = p.Size,
            ExpectedSha256 = p.Sha256,
            Sha256 = p.ReceivedSha256,
            ReceivedSha256 = p.ReceivedSha256,
            OrderNo = p.OrderNo,
            TargetId = p.State == PhotoStates.Uploading ? null : (p.AssignedTargetId ?? p.CaptureTargetId),
            CaptureTargetId = p.CaptureTargetId,
            CaptureOrderNo = p.CaptureOrderNo,
            AssignedTargetId = p.AssignedTargetId,
            AssignmentSource = p.AssignmentSource,
            Width = p.Width,
            Height = p.Height,
            Reason = p.Reason,
            DuplicateAck = duplicateAck,
            DeliveryState = d?.State,
            DeliveryKind = d?.Kind,
            DeliveryOrderNo = d?.OrderNo,
            DeliveryAttempts = d?.Attempts ?? 0,
            DeliveryLastError = d?.LastError,
            CompletedAt = p.CompletedAt,
        };
    }

    private DeliveryInfo BuildDeliveryInfoLocked(DeliveryRecord rec)
    {
        _state.Photos.TryGetValue(PhotoKey(rec.DeviceId, rec.PhotoId), out var photo);
        return DeliveryQueue.DeliveryView(rec, photo == null ? null : BuildPhotoViewLocked(photo, duplicateAck: false));
    }

    private DeliveryRecord RequireDelivery(string deliveryId)
    {
        if (string.IsNullOrWhiteSpace(deliveryId) || !_state.Deliveries.TryGetValue(deliveryId, out var rec))
            throw new ApiException(404, "unknown_delivery", "Delivery is unknown.");
        return rec;
    }

    // ---------------- adapter API ----------------

    public TargetView AcquireTarget(TargetAcquireRequest req)
    {
        if (req == null) throw new ApiException(400, "bad_request", "Missing target request.");
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            RefreshLeaseLocked(now);
            var acquired = _leases.Acquire(req.ClientId, req.OrderNo, req.OrderInstanceId, req.LeaseSeconds, now, out var replaced, out var expired);
            if (replaced != null) CancelAutoDeliveriesLocked(replaced.Id, PhotoReasons.TargetChanged, now);
            if (expired != null) CancelAutoDeliveriesLocked(expired.Id, PhotoReasons.TargetChanged, now);
            Log($"Target acquired: client={acquired.ClientId} order={acquired.OrderNo} target={acquired.Id} expires={acquired.LeaseExpiresAt:O}.");
            return TargetLeaseManager.ToView(acquired);
        }
    }

    public TargetView HeartbeatTarget(TargetHeartbeatRequest req)
    {
        if (req == null) throw new ApiException(400, "bad_request", "Missing heartbeat request.");
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            RefreshLeaseLocked(now);
            var target = _leases.Heartbeat(req.ClientId, req.TargetId, req.LeaseSeconds, now, out var expired);
            if (expired != null) CancelAutoDeliveriesLocked(expired.Id, PhotoReasons.TargetChanged, now);
            return TargetLeaseManager.ToView(target);
        }
    }

    public TargetView? ReleaseTarget(TargetReleaseRequest req)
    {
        if (req == null || string.IsNullOrWhiteSpace(req.ClientId) || string.IsNullOrWhiteSpace(req.TargetId))
            throw new ApiException(400, "bad_request", "Missing clientId or targetId.");
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            RefreshLeaseLocked(now);
            var released = _leases.Release(req.ClientId, req.TargetId, now, out var expired);
            if (expired != null) CancelAutoDeliveriesLocked(expired.Id, PhotoReasons.TargetChanged, now);
            if (!string.IsNullOrEmpty(released.Id))
            {
                CancelAutoDeliveriesLocked(released.Id, PhotoReasons.TargetChanged, now);
                Log($"Target released: client={released.ClientId} order={released.OrderNo} target={released.Id} reason={req.Reason ?? "released"}.");
                return TargetLeaseManager.ToView(released);
            }
            return null;
        }
    }

    public void PollLeaseExpiry()
    {
        lock (_gate) RefreshLeaseLocked(DateTimeOffset.UtcNow);
    }

    public OrderCatalogEntry[] SyncOrderCatalog(OrderCatalogRequest req)
    {
        if (req?.Orders == null) throw new ApiException(400, "bad_request", "Missing orders.");
        if (req.Orders.Count > 1000) throw new ApiException(413, "too_many_orders", "Order catalog exceeds 1000 entries.");
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var clean = new List<OrderCatalogEntry>();
        foreach (var raw in req.Orders)
        {
            if (raw == null) throw new ApiException(400, "bad_order", "Order entry is missing.");
            string order = (raw.OrderNo ?? "").Trim();
            if (order.Length is < 1 or > 80 || order.Any(char.IsControl))
                throw new ApiException(400, "bad_order", "Invalid order number in catalog.");
            if (!seen.Add(order)) throw new ApiException(400, "duplicate_order", "Duplicate order number in catalog: " + order);
            string? instance = string.IsNullOrWhiteSpace(raw.OrderInstanceId) ? null : raw.OrderInstanceId.Trim();
            if (instance != null && instance.Length > 120) throw new ApiException(400, "bad_order", "Order instance ID is too long.");
            string? customer = string.IsNullOrWhiteSpace(raw.Customer) ? null : raw.Customer.Trim();
            string? model = string.IsNullOrWhiteSpace(raw.Model) ? null : raw.Model.Trim();
            if ((customer?.Length ?? 0) > 200 || (model?.Length ?? 0) > 200)
                throw new ApiException(400, "bad_order", "Customer/model field is too long.");
            clean.Add(new OrderCatalogEntry { OrderNo = order, OrderInstanceId = instance, Customer = customer, Model = model, UpdatedAt = raw.UpdatedAt });
        }
        lock (_gate)
        {
            _state.OrderCatalog = clean;
            _state.OrderCatalogUpdatedAt = DateTimeOffset.UtcNow;
            SaveState();
            Log($"Order catalog synced: {clean.Count} order(s).");
            return clean.ToArray();
        }
    }

    public OrderCatalogEntry[] GetOrderCatalog()
    {
        lock (_gate) return _state.OrderCatalog.ToArray();
    }

    public DeliveryInfo[] ListDeliveries(string? status = null)
    {
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            RefreshLeaseLocked(now);
            IEnumerable<DeliveryRecord> q = _state.Deliveries.Values;
            if (!string.IsNullOrWhiteSpace(status) && !status.Equals("all", StringComparison.OrdinalIgnoreCase))
            {
                string s = status.Trim().ToLowerInvariant();
                if (s == "pending")
                    q = q.Where(d => d.State == DeliveryStates.Pending
                                     || (d.State == DeliveryStates.Claimed && (!d.ClaimExpiresAt.HasValue || d.ClaimExpiresAt.Value <= now)));
                else
                    q = q.Where(d => string.Equals(d.State, s, StringComparison.OrdinalIgnoreCase));
            }
            return q.OrderBy(d => d.CreatedAt).Select(BuildDeliveryInfoLocked).ToArray();
        }
    }

    public DeliveryInfo? GetDelivery(string deliveryId)
    {
        lock (_gate)
        {
            RefreshLeaseLocked(DateTimeOffset.UtcNow);
            return _state.Deliveries.TryGetValue(deliveryId, out var rec) ? BuildDeliveryInfoLocked(rec) : null;
        }
    }

    public DeliveryInfo ClaimDelivery(string deliveryId, DeliveryClaimRequest? req = null)
    {
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            var rec = RequireDelivery(deliveryId);
            var photo = FindPhotoLocked(rec.DeviceId, rec.PhotoId)
                        ?? throw new ApiException(404, "unknown_photo", "Photo for this delivery is missing.");

            if (rec.State == DeliveryStates.Acked)
                throw new ApiException(409, "delivery_completed", "Delivery was already acknowledged.", new { delivery = BuildDeliveryInfoLocked(rec), duplicateAck = true });
            if (rec.State is DeliveryStates.Failed or DeliveryStates.Cancelled)
                throw new ApiException(409, "delivery_closed", "Delivery is no longer pending (failed or cancelled).", new { delivery = BuildDeliveryInfoLocked(rec) });
            if (rec.State == DeliveryStates.Claimed && rec.ClaimExpiresAt.HasValue && rec.ClaimExpiresAt.Value > now)
                throw new ApiException(409, "delivery_claimed", "Delivery is already claimed by an adapter attempt.", new { claimExpiresAt = rec.ClaimExpiresAt });

            if (rec.Kind == DeliveryKinds.Auto)
            {
                if (string.IsNullOrWhiteSpace(req?.AdapterId))
                    throw new ApiException(400, "adapter_id_required", "adapterId is required when claiming an automatic delivery.");
                if (active == null || !string.Equals(active.ClientId, req.AdapterId.Trim(), StringComparison.OrdinalIgnoreCase))
                    throw new ApiException(409, "target_conflict", "Only the client instance that owns the active target may claim this automatic delivery.",
                        new { activeTarget = active == null ? null : TargetLeaseManager.ToView(active), ownerClientId = active?.ClientId });
                bool targetMatches = active != null
                    && string.Equals(active.Id, rec.TargetId, StringComparison.Ordinal)
                    && string.Equals(active.OrderNo, rec.OrderNo, StringComparison.Ordinal)
                    && (rec.OrderInstanceId == null || string.Equals(active.OrderInstanceId, rec.OrderInstanceId, StringComparison.Ordinal));
                if (!targetMatches)
                {
                    if (!string.IsNullOrEmpty(rec.TargetId)) CancelAutoDeliveriesLocked(rec.TargetId, PhotoReasons.TargetChanged, now);
                    photo.Reason = PhotoReasons.TargetChanged;
                    photo.UpdatedAt = now;
                    SaveState();
                    throw new ApiException(409, "target_changed", "Active target changed or expired before delivery claim.",
                        new { delivery = BuildDeliveryInfoLocked(rec) });
                }
            }

            var claimed = _deliveries.Claim(deliveryId, req?.AdapterId, now);
            Log($"Delivery claimed: {claimed.DeliveryId} kind={claimed.Kind} order={claimed.OrderNo} attempt={claimed.Attempts}.");
            return BuildDeliveryInfoLocked(claimed);
        }
    }

    public DeliveryContentInfo GetDeliveryContent(string deliveryId, string attemptId)
    {
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            var rec = RequireDelivery(deliveryId);
            var photo = FindPhotoLocked(rec.DeviceId, rec.PhotoId)
                        ?? throw new ApiException(404, "unknown_photo", "Photo for this delivery is missing.");

            if (rec.State == DeliveryStates.Acked)
                throw new ApiException(409, "delivery_completed", "Delivery was already acknowledged.");
            if (rec.State != DeliveryStates.Claimed)
                throw new ApiException(409, "delivery_not_claimed", "Delivery is not currently claimed.");
            if (string.IsNullOrWhiteSpace(attemptId) || !string.Equals(rec.AttemptId, attemptId, StringComparison.Ordinal))
                throw new ApiException(409, "stale_attempt", "Delivery attempt is no longer current.");
            if (!rec.ClaimExpiresAt.HasValue || rec.ClaimExpiresAt.Value <= now)
                throw new ApiException(409, "claim_expired", "Delivery claim lease has expired; claim it again.");

            if (rec.Kind == DeliveryKinds.Auto)
            {
                bool targetMatches = active != null
                    && string.Equals(active.Id, rec.TargetId, StringComparison.Ordinal)
                    && string.Equals(active.OrderNo, rec.OrderNo, StringComparison.Ordinal);
                if (!targetMatches)
                {
                    if (!string.IsNullOrEmpty(rec.TargetId)) CancelAutoDeliveriesLocked(rec.TargetId, PhotoReasons.TargetChanged, now);
                    photo.Reason = PhotoReasons.TargetChanged;
                    photo.UpdatedAt = now;
                    SaveState();
                    throw new ApiException(409, "target_changed", "Active target changed before content delivery.",
                        new { delivery = BuildDeliveryInfoLocked(rec) });
                }
            }

            string? file = FindPhotoFileLocked(photo);
            if (file == null) throw new ApiException(404, "photo_file_missing", "Original JPEG file is missing.");
            return new DeliveryContentInfo
            {
                DeliveryId = rec.DeliveryId,
                DeviceId = rec.DeviceId,
                PhotoId = rec.PhotoId,
                Sha256 = (photo.ReceivedSha256 ?? photo.Sha256).ToLowerInvariant(),
                Size = photo.Size,
                FilePath = file,
            };
        }
    }

    public DeliveryAckResult AckDelivery(string deliveryId, DeliveryAckRequest req)
    {
        if (req == null) throw new ApiException(400, "bad_request", "Missing ACK request.");
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            var rec = RequireDelivery(deliveryId);
            var photo = FindPhotoLocked(rec.DeviceId, rec.PhotoId)
                        ?? throw new ApiException(404, "unknown_photo", "Photo for this delivery is missing.");

            string expectedOrder = rec.OrderNo;
            if (rec.State == DeliveryStates.Acked)
            {
                if (!string.Equals(req.OrderNo, expectedOrder, StringComparison.Ordinal))
                    throw new ApiException(409, "delivery_conflict", "Delivery was already acknowledged for a different order.");
                if (!string.IsNullOrWhiteSpace(req.Sha256) && !string.Equals(req.Sha256, photo.Sha256, StringComparison.OrdinalIgnoreCase))
                    throw new ApiException(409, "delivery_conflict", "Delivery was already acknowledged with a different SHA-256.");
                return new DeliveryAckResult { Ok = true, DuplicateAck = true, Delivery = BuildDeliveryInfoLocked(rec), Photo = BuildPhotoViewLocked(photo, duplicateAck: true) };
            }
            if (rec.State != DeliveryStates.Claimed)
                throw new ApiException(409, rec.State == DeliveryStates.Failed ? "delivery_failed" : rec.State == DeliveryStates.Cancelled ? "delivery_cancelled" : "delivery_not_claimed",
                    "Delivery is not in a claimed state.");
            if (string.IsNullOrWhiteSpace(req.AttemptId) || !string.Equals(rec.AttemptId, req.AttemptId, StringComparison.Ordinal))
                throw new ApiException(409, "stale_attempt", "Delivery attempt is no longer current.");
            if (!rec.ClaimExpiresAt.HasValue || rec.ClaimExpiresAt.Value <= now)
                throw new ApiException(409, "claim_expired", "Delivery claim lease has expired; claim it again.");
            if (!string.Equals(req.OrderNo, expectedOrder, StringComparison.Ordinal))
                throw new ApiException(409, "order_mismatch", "ACK order does not match the queued delivery order.");
            if (rec.OrderInstanceId != null && !string.Equals(req.OrderInstanceId, rec.OrderInstanceId, StringComparison.Ordinal))
                throw new ApiException(409, "order_mismatch", "ACK order instance does not match the queued delivery.");
            if (rec.Kind == DeliveryKinds.Auto)
            {
                bool targetMatches = active != null
                    && string.Equals(active.Id, rec.TargetId, StringComparison.Ordinal)
                    && string.Equals(active.OrderNo, rec.OrderNo, StringComparison.Ordinal)
                    && (rec.OrderInstanceId == null || string.Equals(active.OrderInstanceId, rec.OrderInstanceId, StringComparison.Ordinal));
                if (!targetMatches)
                {
                    if (!string.IsNullOrEmpty(rec.TargetId)) CancelAutoDeliveriesLocked(rec.TargetId, PhotoReasons.TargetChanged, now);
                    photo.Reason = PhotoReasons.TargetChanged;
                    photo.UpdatedAt = now;
                    SaveState();
                    throw new ApiException(409, "target_changed", "Active target changed before ACK; automatic delivery is not accepted.",
                        new { delivery = BuildDeliveryInfoLocked(rec) });
                }
            }
            if (!string.IsNullOrWhiteSpace(req.Sha256) && !string.Equals(req.Sha256, photo.Sha256, StringComparison.OrdinalIgnoreCase))
                throw new ApiException(422, "hash_mismatch", "ACK SHA-256 does not match the received original.");

            // Update photo and delivery in memory, then one atomic state save (inside DeliveryQueue.Acked).
            photo.State = PhotoStates.Assigned;
            photo.OrderNo = rec.OrderNo;
            photo.AssignedTargetId = rec.TargetId;
            photo.AssignmentSource = rec.Kind == DeliveryKinds.Auto ? "ekspertiza_active_order" : "ekspertiza_manual";
            photo.AssignedAt = now;
            photo.Reason = null;
            photo.UpdatedAt = now;
            _deliveries.Acked(rec, expectedOrder, req.AlreadyPresent, now);
            Log($"Delivery acknowledged: {rec.DeliveryId} kind={rec.Kind} order={expectedOrder} alreadyPresent={req.AlreadyPresent}.");
            return new DeliveryAckResult { Ok = true, DuplicateAck = false, Delivery = BuildDeliveryInfoLocked(rec), Photo = BuildPhotoViewLocked(photo, duplicateAck: false) };
        }
    }

    public DeliveryInfo NackDelivery(string deliveryId, DeliveryNackRequest req)
    {
        if (req == null) throw new ApiException(400, "bad_request", "Missing NACK request.");
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            RefreshLeaseLocked(now);
            var rec = RequireDelivery(deliveryId);
            var photo = FindPhotoLocked(rec.DeviceId, rec.PhotoId)
                        ?? throw new ApiException(404, "unknown_photo", "Photo for this delivery is missing.");

            if (rec.State == DeliveryStates.Acked)
                throw new ApiException(409, "delivery_completed", "Delivery was already acknowledged.");
            if (rec.State is DeliveryStates.Failed or DeliveryStates.Cancelled)
                return BuildDeliveryInfoLocked(rec); // idempotent repeated NACK
            if (rec.State != DeliveryStates.Claimed)
                throw new ApiException(409, "delivery_not_claimed", "Delivery is not in a claimed state.");
            if (string.IsNullOrWhiteSpace(req.AttemptId) || !string.Equals(rec.AttemptId, req.AttemptId, StringComparison.Ordinal))
                throw new ApiException(409, "stale_attempt", "Delivery attempt is no longer current.");

            string reason = string.IsNullOrWhiteSpace(req.Reason) ? "adapter_error" : req.Reason.Trim().ToLowerInvariant();
            if (reason.Length > 80) reason = reason[..80];
            bool retryable = reason is "storage_error" or "transient_error" or "adapter_error" or "internal_error";
            photo.State = PhotoStates.Unassigned;
            photo.OrderNo = null;
            photo.AssignedTargetId = null;
            photo.AssignmentSource = null;
            photo.AssignedAt = null;
            photo.UpdatedAt = now;
            if (retryable)
            {
                photo.Reason = PhotoReasons.AwaitingEkspertiza;
            }
            else if (rec.Kind == DeliveryKinds.Auto)
            {
                photo.Reason = reason is PhotoReasons.TargetChanged or PhotoReasons.NoActiveTarget or PhotoReasons.TargetExpiredRestart
                    ? reason
                    : PhotoReasons.TargetChanged;
            }
            else
            {
                photo.Reason = reason is PhotoReasons.OrderMissing or PhotoReasons.TargetChanged ? reason : PhotoReasons.AwaitingEkspertiza;
            }
            _deliveries.Nack(rec, reason, req.Detail, retryable, now);
            Log($"Delivery nacked: {rec.DeliveryId} reason={reason} retryable={retryable}.");
            return BuildDeliveryInfoLocked(rec);
        }
    }

    public ManualAssignResult ManualAssign(ManualAssignRequest req)
    {
        if (req == null) throw new ApiException(400, "bad_request", "Missing manual assignment request.");
        string orderNo = (req.OrderNo ?? "").Trim();
        if (orderNo.Length is < 1 or > 80 || orderNo.Any(char.IsControl))
            throw new ApiException(400, "bad_order", "Invalid order number.");
        if (string.IsNullOrWhiteSpace(req.PhotoId)) throw new ApiException(400, "bad_photo_id", "Missing photo ID.");

        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            RefreshLeaseLocked(now);
            PhotoRecord? photo;
            if (!string.IsNullOrWhiteSpace(req.DeviceId))
            {
                photo = FindPhotoLocked(req.DeviceId.Trim(), req.PhotoId.Trim());
            }
            else
            {
                var matches = _state.Photos.Values.Where(p => string.Equals(p.PhotoId, req.PhotoId.Trim(), StringComparison.Ordinal)).ToList();
                if (matches.Count > 1) throw new ApiException(409, "ambiguous_photo", "Multiple devices have this photoId; supply deviceId.");
                photo = matches.FirstOrDefault();
            }
            if (photo == null) throw new ApiException(404, "unknown_photo", "Photo is unknown.");
            if (photo.State == PhotoStates.Uploading) throw new ApiException(409, "upload_incomplete", "Photo upload is not complete.");
            if (photo.State == PhotoStates.Rejected) throw new ApiException(409, "photo_rejected", "Photo was rejected and cannot be assigned.");
            var existing = _deliveries.FindByPhoto(photo.DeviceId, photo.PhotoId);
            if (photo.State == PhotoStates.Assigned)
            {
                if (string.Equals(photo.OrderNo, orderNo, StringComparison.Ordinal))
                    return MakeManualResult(photo, existing, duplicate: true);
                throw new ApiException(409, "already_assigned", "Photo is already assigned to a different order.",
                    new { orderNo = photo.OrderNo });
            }
            if (photo.State != PhotoStates.Unassigned)
                throw new ApiException(409, "invalid_state", "Photo is not in an assignable state.");

            if (existing != null && existing.State is DeliveryStates.Pending or DeliveryStates.Claimed)
            {
                if (existing.Kind == DeliveryKinds.Manual && string.Equals(existing.OrderNo, orderNo, StringComparison.Ordinal))
                    return MakeManualResult(photo, existing, duplicate: true);
                if (existing.Kind == DeliveryKinds.Auto)
                    throw new ApiException(409, "auto_delivery_pending", "Automatic delivery is still pending; wait for it to complete or be cancelled by target change.");
                throw new ApiException(409, "delivery_in_progress", "A different manual delivery is already pending for this photo.");
            }

            string? instance = string.IsNullOrWhiteSpace(req.OrderInstanceId) ? null : req.OrderInstanceId.Trim();
            photo.State = PhotoStates.Unassigned;
            photo.OrderNo = null;
            photo.AssignedTargetId = null;
            photo.AssignmentSource = null;
            photo.AssignedAt = null;
            photo.Reason = PhotoReasons.AwaitingEkspertiza;
            photo.UpdatedAt = now;
            var rec = _deliveries.Enqueue(photo, DeliveryKinds.Manual, orderNo, instance, null, now);
            Log($"Manual delivery queued: {rec.DeliveryId} photo={photo.PhotoId} order={orderNo}.");
            return MakeManualResult(photo, rec, duplicate: false);
        }
    }

    private ManualAssignResult MakeManualResult(PhotoRecord photo, DeliveryRecord? rec, bool duplicate)
    {
        var info = rec == null ? null : BuildDeliveryInfoLocked(rec);
        return new ManualAssignResult
        {
            Ok = true,
            DeliveryId = rec?.DeliveryId ?? DeliveryQueue.DeliveryIdFor(photo.DeviceId, photo.PhotoId),
            State = rec?.State ?? PhotoStates.Assigned,
            OrderNo = rec?.OrderNo ?? photo.OrderNo ?? "",
            Delivery = info ?? new DeliveryInfo { DeliveryId = DeliveryQueue.DeliveryIdFor(photo.DeviceId, photo.PhotoId), DeviceId = photo.DeviceId, PhotoId = photo.PhotoId, OrderNo = photo.OrderNo ?? "", State = DeliveryStates.Acked, AckedAt = photo.AssignedAt },
            Photo = BuildPhotoViewLocked(photo, duplicateAck: duplicate),
        };
    }

    public ManualAssignResult AdminAssign(AssignRequest req)
    {
        if (req == null || string.IsNullOrWhiteSpace(req.PhotoId)) throw new ApiException(400, "bad_request", "Missing photoId.");
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            string? orderNo = req.OrderNo;
            string? instance = req.OrderInstanceId;
            if (string.IsNullOrWhiteSpace(orderNo))
            {
                if (active == null) throw new ApiException(409, "no_active_target", "No active target exists on the PC.");
                orderNo = active.OrderNo;
                instance ??= active.OrderInstanceId;
            }
            return ManualAssign(new ManualAssignRequest(req.DeviceId, req.PhotoId, orderNo, instance));
        }
    }

    // ---------------- legacy console/admin target simulation (still never bypasses adapter ACK) ----------------

    public TargetView OpenTarget(string orderNo)
    {
        if (string.IsNullOrWhiteSpace(orderNo) || orderNo.Length > 40)
            throw new ApiException(400, "bad_order", "Order number is missing or too long.");
        return AcquireTarget(new TargetAcquireRequest("legacy-admin", orderNo.Trim(), null, null));
    }

    public TargetView? CloseTarget()
    {
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            if (active == null) return null;
            if (!string.Equals(active.ClientId, "legacy-admin", StringComparison.OrdinalIgnoreCase))
                throw new ApiException(409, "target_conflict", "Active target is owned by another client instance.");
            var released = _leases.Release("legacy-admin", active.Id, now, out var expired);
            if (expired != null) CancelAutoDeliveriesLocked(expired.Id, PhotoReasons.TargetChanged, now);
            if (!string.IsNullOrEmpty(released.Id)) CancelAutoDeliveriesLocked(released.Id, PhotoReasons.TargetChanged, now);
            return TargetLeaseManager.ToView(released);
        }
    }

    // ---------------- state views for admin/GUI ----------------

    public string? GetPhotoFile(string deviceId, string photoId)
    {
        lock (_gate)
        {
            var rec = FindPhotoLocked(deviceId, photoId);
            return rec == null ? null : FindPhotoFileLocked(rec);
        }
    }

    public AdminStateView AdminState()
    {
        lock (_gate)
        {
            DateTimeOffset now = DateTimeOffset.UtcNow;
            var active = RefreshLeaseLocked(now);
            var devices = _state.Devices.Values.OrderBy(d => d.PairedAt).Select(ToDeviceInfo).ToArray();
            var photos = _state.Photos.Values.OrderBy(p => p.CreatedAt).Select(p => BuildPhotoViewLocked(p, duplicateAck: false)).ToArray();
            var deliveries = _state.Deliveries.Values.OrderBy(d => d.CreatedAt).Select(BuildDeliveryInfoLocked).ToArray();
            return new AdminStateView
            {
                BridgeId = _identity.BridgeId,
                Version = BridgeOptions.ProductVersion,
                ServerPin = _identity.ServerSpkiSha256Hex,
                ActiveTarget = active == null ? null : TargetLeaseManager.ToView(active),
                Devices = devices,
                Photos = photos,
                Deliveries = deliveries,
                OrderCatalog = _state.OrderCatalog.ToArray(),
                OrderCatalogUpdatedAt = _state.OrderCatalogUpdatedAt,
                DeliveryCounts = _deliveries.Counts(),
                DataDir = _options.DataDir,
                Port = _options.Port,
                MdnsPort = _options.MdnsPort,
                AdapterPort = _options.AdapterPort,
                AdapterEnabled = _options.AdapterEnabled,
                MdnsEnabled = _options.EnableMdns,
                BindAddresses = _options.BindAddresses.Select(a => a.ToString()).ToArray(),
                AdvertiseAddresses = _options.AdvertiseAddresses.Select(a => a.ToString()).ToArray(),
            };
        }
    }

    public AdapterStatusView AdapterStatus()
    {
        var s = AdminState();
        return new AdapterStatusView
        {
            BridgeId = s.BridgeId,
            Version = s.Version,
            AdapterPort = s.AdapterPort,
            Port = s.Port,
            AdapterEnabled = s.AdapterEnabled,
            MdnsEnabled = s.MdnsEnabled,
            MdnsPort = s.MdnsPort,
            BindAddresses = s.BindAddresses,
            AdvertiseAddresses = s.AdvertiseAddresses,
            ActiveTarget = s.ActiveTarget,
            Devices = s.Devices,
            DeliveryCounts = s.DeliveryCounts,
            OrderCatalog = s.OrderCatalog,
            OrderCatalogUpdatedAt = s.OrderCatalogUpdatedAt,
            PhotoCount = s.Photos.Length,
        };
    }

    private DeviceInfo ToDeviceInfo(PairedDevice d) => new()
    {
        DeviceId = d.DeviceId,
        Name = d.Name,
        PairedAt = d.PairedAt,
        Spki = d.PublicKeySpkiSha256,
        LastSeenAt = _lastSeen.TryGetValue(d.DeviceId, out var seen) ? seen : null,
    };
}
