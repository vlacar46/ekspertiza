using System.Text.Json.Serialization;

namespace EkspertizaCameraBridge;

public sealed class BridgeStateData
{
    public string BridgeId { get; set; } = "";
    public Dictionary<string, PairedDevice> Devices { get; set; } = new(StringComparer.Ordinal);
    public Dictionary<string, PhotoRecord> Photos { get; set; } = new(StringComparer.Ordinal);
    public Dictionary<string, DeliveryRecord> Deliveries { get; set; } = new(StringComparer.Ordinal);
    public List<OrderCatalogEntry> OrderCatalog { get; set; } = new();
    public DateTimeOffset? OrderCatalogUpdatedAt { get; set; }
}

public sealed class ActiveTarget
{
    public string Id { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string? OrderInstanceId { get; set; }
    public string ClientId { get; set; } = "";
    public DateTimeOffset OpenedAt { get; set; }
    public DateTimeOffset LeaseExpiresAt { get; set; }
    public DateTimeOffset LastHeartbeatAt { get; set; }
}

public sealed class PairedDevice
{
    public string DeviceId { get; set; } = "";
    public string Name { get; set; } = "";
    public string PublicKeySpkiSha256 { get; set; } = "";
    public DateTimeOffset PairedAt { get; set; }
}

public sealed class PhotoRecord
{
    public string DeviceId { get; set; } = "";
    public string PhotoId { get; set; } = "";
    public string Sha256 { get; set; } = "";
    /// <summary>SHA-256 computed by the bridge over the received bytes.</summary>
    public string? ReceivedSha256 { get; set; }
    public long Size { get; set; }
    public long Offset { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public string? CaptureTargetId { get; set; }
    public string? CaptureOrderNo { get; set; }
    public string? OrderNo { get; set; }
    public string? AssignedTargetId { get; set; }
    public string? AssignmentSource { get; set; }
    public string State { get; set; } = PhotoStates.Uploading;
    public string? Reason { get; set; }
    public string RelativePath { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public DateTimeOffset? AssignedAt { get; set; }
}

public static class PhotoStates
{
    public const string Uploading = "uploading";
    public const string Unassigned = "unassigned";
    public const string Assigned = "assigned";
    public const string Rejected = "rejected";
}

public static class PhotoReasons
{
    public const string TargetChanged = "target_changed";
    public const string NoActiveTarget = "no_active_target";
    public const string HashMismatch = "hash_mismatch";
    public const string AwaitingEkspertiza = "awaiting_ekspertiza";
    public const string TargetExpiredRestart = "target_expired_restart";
    public const string OrderMissing = "order_missing";
    public const string StorageError = "storage_error";
}

public static class DeliveryKinds
{
    public const string Auto = "auto";
    public const string Manual = "manual";
}

public static class DeliveryStates
{
    public const string Pending = "pending";
    public const string Claimed = "claimed";
    public const string Acked = "acked";
    public const string Failed = "failed";
    public const string Cancelled = "cancelled";
}

/// <summary>Durable delivery-queue entry. It records the intended order, target lease binding and adapter claim/ack history.</summary>
public sealed class DeliveryRecord
{
    public string DeliveryId { get; set; } = "";
    public string DeviceId { get; set; } = "";
    public string PhotoId { get; set; } = "";
    public string Kind { get; set; } = DeliveryKinds.Auto;
    public string OrderNo { get; set; } = "";
    public string? OrderInstanceId { get; set; }
    public string? TargetId { get; set; }
    public string State { get; set; } = DeliveryStates.Pending;
    public string? AttemptId { get; set; }
    public string? ClaimedBy { get; set; }
    public DateTimeOffset? ClaimedAt { get; set; }
    public DateTimeOffset? ClaimExpiresAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public int Attempts { get; set; }
    public string? LastError { get; set; }
    public string? LastReason { get; set; }
    public DateTimeOffset? AckedAt { get; set; }
    public string? StoredOrderNo { get; set; }
    public bool AlreadyPresent { get; set; }
}

public sealed class OrderCatalogEntry
{
    public string OrderNo { get; set; } = "";
    public string? OrderInstanceId { get; set; }
    public string? Customer { get; set; }
    public string? Model { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
}

public sealed class PairingOfferInfo
{
    [JsonPropertyName("token")] public string Token { get; set; } = "";
    [JsonPropertyName("uri")] public string Uri { get; set; } = "";
    [JsonPropertyName("host")] public string Host { get; set; } = "";
    [JsonPropertyName("port")] public int Port { get; set; }
    [JsonPropertyName("expiresAt")] public DateTimeOffset ExpiresAt { get; set; }
    [JsonPropertyName("qrPngBase64")] public string QrPngBase64 { get; set; } = "";
}

public sealed class PhotoView
{
    public string PhotoId { get; set; } = "";
    public string DeviceId { get; set; } = "";
    public string State { get; set; } = PhotoStates.Uploading;
    public long Offset { get; set; }
    public long Size { get; set; }
    public string ExpectedSha256 { get; set; } = "";
    public string? Sha256 { get; set; }
    public string? ReceivedSha256 { get; set; }
    public string? OrderNo { get; set; }
    public string? TargetId { get; set; }
    public string? CaptureTargetId { get; set; }
    public string? CaptureOrderNo { get; set; }
    public string? AssignedTargetId { get; set; }
    public string? AssignmentSource { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public string? Reason { get; set; }
    public bool DuplicateAck { get; set; }
    public string? DeliveryState { get; set; }
    public string? DeliveryKind { get; set; }
    public string? DeliveryOrderNo { get; set; }
    public int DeliveryAttempts { get; set; }
    public string? DeliveryLastError { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
}

public sealed class DeliveryInfo
{
    public string DeliveryId { get; set; } = "";
    public string DeviceId { get; set; } = "";
    public string PhotoId { get; set; } = "";
    public string Kind { get; set; } = DeliveryKinds.Auto;
    public string State { get; set; } = DeliveryStates.Pending;
    public string OrderNo { get; set; } = "";
    public string? OrderInstanceId { get; set; }
    public string? TargetId { get; set; }
    public string? AttemptId { get; set; }
    public string? ClaimedBy { get; set; }
    public DateTimeOffset? ClaimedAt { get; set; }
    public DateTimeOffset? ClaimExpiresAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public int Attempts { get; set; }
    public string? LastError { get; set; }
    public string? LastReason { get; set; }
    public DateTimeOffset? AckedAt { get; set; }
    public string? StoredOrderNo { get; set; }
    public bool AlreadyPresent { get; set; }
    public PhotoView? Photo { get; set; }
}

public sealed class DeviceInfo
{
    public string DeviceId { get; set; } = "";
    public string Name { get; set; } = "";
    public DateTimeOffset PairedAt { get; set; }
    public string Spki { get; set; } = "";
    public DateTimeOffset? LastSeenAt { get; set; }
}

public sealed class TargetView
{
    public string Id { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string? OrderInstanceId { get; set; }
    public string ClientId { get; set; } = "";
    public DateTimeOffset OpenedAt { get; set; }
    public DateTimeOffset LeaseExpiresAt { get; set; }
    public DateTimeOffset LastHeartbeatAt { get; set; }
}

public sealed class ApiException : Exception
{
    public int Status { get; }
    public string Code { get; }
    public object? Extra { get; }

    public ApiException(int status, string code, string message, object? extra = null) : base(message)
    {
        Status = status;
        Code = code;
        Extra = extra;
    }
}

public sealed class BridgeDeliveryCounts
{
    public int Pending { get; set; }
    public int Claimed { get; set; }
    public int Acked { get; set; }
    public int Failed { get; set; }
    public int Cancelled { get; set; }
}

public sealed class AdapterStatusView
{
    public string BridgeId { get; set; } = "";
    public string Version { get; set; } = "";
    public int AdapterPort { get; set; }
    public int Port { get; set; }
    public bool AdapterEnabled { get; set; }
    public bool MdnsEnabled { get; set; }
    public int MdnsPort { get; set; }
    public string[] BindAddresses { get; set; } = Array.Empty<string>();
    public string[] AdvertiseAddresses { get; set; } = Array.Empty<string>();
    public TargetView? ActiveTarget { get; set; }
    public DeviceInfo[] Devices { get; set; } = Array.Empty<DeviceInfo>();
    public BridgeDeliveryCounts DeliveryCounts { get; set; } = new();
    public OrderCatalogEntry[] OrderCatalog { get; set; } = Array.Empty<OrderCatalogEntry>();
    public DateTimeOffset? OrderCatalogUpdatedAt { get; set; }
    public int PhotoCount { get; set; }
}

public sealed class AdminStateView
{
    public string BridgeId { get; set; } = "";
    public string Version { get; set; } = "";
    public string ServerPin { get; set; } = "";
    public TargetView? ActiveTarget { get; set; }
    public DeviceInfo[] Devices { get; set; } = Array.Empty<DeviceInfo>();
    public PhotoView[] Photos { get; set; } = Array.Empty<PhotoView>();
    public DeliveryInfo[] Deliveries { get; set; } = Array.Empty<DeliveryInfo>();
    public OrderCatalogEntry[] OrderCatalog { get; set; } = Array.Empty<OrderCatalogEntry>();
    public DateTimeOffset? OrderCatalogUpdatedAt { get; set; }
    public BridgeDeliveryCounts DeliveryCounts { get; set; } = new();
    public string DataDir { get; set; } = "";
    public int Port { get; set; }
    public int MdnsPort { get; set; }
    public int AdapterPort { get; set; }
    public bool AdapterEnabled { get; set; }
    public bool MdnsEnabled { get; set; }
    public string[] BindAddresses { get; set; } = Array.Empty<string>();
    public string[] AdvertiseAddresses { get; set; } = Array.Empty<string>();
}

public sealed class DeliveryAckResult
{
    public bool Ok { get; set; } = true;
    public bool DuplicateAck { get; set; }
    public DeliveryInfo Delivery { get; set; } = new();
    public PhotoView Photo { get; set; } = new();
}

public sealed class ManualAssignResult
{
    public bool Ok { get; set; } = true;
    public string DeliveryId { get; set; } = "";
    public string State { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public DeliveryInfo Delivery { get; set; } = new();
    public PhotoView Photo { get; set; } = new();
}

public sealed class DeliveryContentInfo
{
    public string DeliveryId { get; set; } = "";
    public string PhotoId { get; set; } = "";
    public string DeviceId { get; set; } = "";
    public string Sha256 { get; set; } = "";
    public long Size { get; set; }
    public string FilePath { get; set; } = "";
}

public sealed class BridgePublicStatus
{
    public string BridgeId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Version { get; set; } = "";
    public DateTimeOffset ServerTime { get; set; }
    public TargetView? ActiveTarget { get; set; }
}

// ---------------- API contracts ----------------

public sealed record PairRequest(string Token, string DeviceName, string ClientCertPem);
public sealed record InitUploadRequest(string PhotoId, long Size, string Sha256, int Width, int Height, string? TargetId, string? OrderNo);
public sealed record TargetRequest(string OrderNo);
public sealed record AssignRequest(string? PhotoId = null, string? DeviceId = null, string? OrderNo = null, string? OrderInstanceId = null);
public sealed record RevokeRequest(string DeviceId);

public sealed record TargetAcquireRequest(string ClientId, string OrderNo, string? OrderInstanceId = null, int? LeaseSeconds = null);
public sealed record TargetHeartbeatRequest(string ClientId, string TargetId, int? LeaseSeconds = null);
public sealed record TargetReleaseRequest(string ClientId, string TargetId, string? Reason = null);
public sealed record OrderCatalogRequest(string? Revision = null, List<OrderCatalogEntry>? Orders = null);
public sealed record DeliveryClaimRequest(string? AdapterId = null);
public sealed record DeliveryAckRequest(
    string AttemptId,
    string OrderNo,
    string? OrderInstanceId = null,
    string? PhotoKey = null,
    string? Sha256 = null,
    bool AlreadyPresent = false,
    string? StoredAtUtc = null);
public sealed record DeliveryNackRequest(string AttemptId, string Reason, string? Detail = null);
public sealed record ManualAssignRequest(string? DeviceId, string PhotoId, string OrderNo, string? OrderInstanceId = null);
