using System.Security.Cryptography;

namespace EkspertizaCameraBridge;

/// <summary>
/// Durable delivery queue persisted atomically in state.json. All operations are idempotent:
/// a photo/delivery is never marked assigned before an adapter ACK, and duplicate claims/ACKs cannot
/// create a second logical delivery.
/// </summary>
public sealed class DeliveryQueue
{
    private readonly BridgeStateData _state;
    private readonly Action _persist;
    private readonly int _claimLeaseSeconds;

    public DeliveryQueue(BridgeStateData state, Action persist, int claimLeaseSeconds)
    {
        _state = state;
        _persist = persist;
        _claimLeaseSeconds = Math.Clamp(claimLeaseSeconds, 1, 3600);
        _state.Deliveries ??= new Dictionary<string, DeliveryRecord>(StringComparer.Ordinal);
    }

    public static string DeliveryIdFor(string deviceId, string photoId) => deviceId + ":" + photoId;

    public DeliveryRecord? FindByPhoto(string deviceId, string photoId) =>
        _state.Deliveries.TryGetValue(DeliveryIdFor(deviceId, photoId), out var d) ? d : null;

    public DeliveryRecord? Get(string deliveryId) =>
        _state.Deliveries.TryGetValue(deliveryId, out var d) ? d : null;

    public IReadOnlyList<DeliveryRecord> All() => _state.Deliveries.Values.ToList();

    public DeliveryRecord Enqueue(PhotoRecord photo, string kind, string orderNo, string? orderInstanceId, string? targetId, DateTimeOffset now)
    {
        string id = DeliveryIdFor(photo.DeviceId, photo.PhotoId);
        if (!_state.Deliveries.TryGetValue(id, out var rec))
        {
            rec = new DeliveryRecord
            {
                DeliveryId = id,
                DeviceId = photo.DeviceId,
                PhotoId = photo.PhotoId,
                Kind = kind,
                OrderNo = orderNo.Trim(),
                OrderInstanceId = string.IsNullOrWhiteSpace(orderInstanceId) ? null : orderInstanceId.Trim(),
                TargetId = targetId,
                State = DeliveryStates.Pending,
                CreatedAt = now,
                UpdatedAt = now,
            };
            _state.Deliveries[id] = rec;
        }
        else
        {
            // Explicit manual assignment may reset a failed/cancelled delivery for the same photo.
            rec.Kind = kind;
            rec.OrderNo = orderNo.Trim();
            rec.OrderInstanceId = string.IsNullOrWhiteSpace(orderInstanceId) ? null : orderInstanceId.Trim();
            rec.TargetId = targetId;
            rec.State = DeliveryStates.Pending;
            rec.AttemptId = null;
            rec.ClaimedBy = null;
            rec.ClaimedAt = null;
            rec.ClaimExpiresAt = null;
            rec.LastError = null;
            rec.LastReason = null;
            rec.AckedAt = null;
            rec.StoredOrderNo = null;
            rec.AlreadyPresent = false;
            rec.Attempts = 0;
            rec.UpdatedAt = now;
        }
        _persist();
        return rec;
    }

    public DeliveryRecord Claim(string deliveryId, string? adapterId, DateTimeOffset now)
    {
        if (!_state.Deliveries.TryGetValue(deliveryId, out var rec))
            throw new ApiException(404, "unknown_delivery", "Delivery is unknown.");
        if (rec.State == DeliveryStates.Acked)
            throw new ApiException(409, "delivery_completed", "Delivery was already acknowledged.",
                new { delivery = DeliveryView(rec), duplicateAck = true });
        if (rec.State is DeliveryStates.Failed or DeliveryStates.Cancelled)
            throw new ApiException(409, "delivery_closed", "Delivery is no longer pending (failed or cancelled).",
                new { delivery = DeliveryView(rec) });
        if (rec.State == DeliveryStates.Claimed && rec.ClaimExpiresAt.HasValue && rec.ClaimExpiresAt.Value > now)
            throw new ApiException(409, "delivery_claimed", "Delivery is already claimed by an adapter attempt.",
                new { claimExpiresAt = rec.ClaimExpiresAt });

        rec.State = DeliveryStates.Claimed;
        rec.AttemptId = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        rec.ClaimedBy = string.IsNullOrWhiteSpace(adapterId) ? null : adapterId.Trim();
        rec.ClaimedAt = now;
        rec.ClaimExpiresAt = now.AddSeconds(_claimLeaseSeconds);
        rec.Attempts++;
        rec.LastError = null;
        rec.UpdatedAt = now;
        _persist();
        return rec;
    }

    public DeliveryRecord Acked(DeliveryRecord rec, string orderNo, bool alreadyPresent, DateTimeOffset now)
    {
        rec.State = DeliveryStates.Acked;
        rec.StoredOrderNo = orderNo;
        rec.AlreadyPresent = alreadyPresent;
        rec.AckedAt = now;
        rec.UpdatedAt = now;
        rec.AttemptId = null;
        rec.ClaimedBy = null;
        rec.ClaimedAt = null;
        rec.ClaimExpiresAt = null;
        rec.LastError = null;
        rec.LastReason = null;
        _persist();
        return rec;
    }

    public DeliveryRecord Nack(DeliveryRecord rec, string reason, string? detail, bool retryable, DateTimeOffset now)
    {
        rec.LastReason = reason;
        rec.LastError = string.IsNullOrWhiteSpace(detail) ? reason : detail;
        rec.UpdatedAt = now;
        if (retryable)
        {
            rec.State = DeliveryStates.Pending;
            rec.AttemptId = null;
            rec.ClaimedBy = null;
            rec.ClaimedAt = null;
            rec.ClaimExpiresAt = null;
        }
        else
        {
            rec.State = DeliveryStates.Failed;
            rec.AttemptId = null;
            rec.ClaimedBy = null;
            rec.ClaimedAt = null;
            rec.ClaimExpiresAt = null;
        }
        _persist();
        return rec;
    }

    public int CancelAutoForTarget(string targetId, string reason, DateTimeOffset now)
    {
        int count = 0;
        foreach (var rec in _state.Deliveries.Values)
        {
            if (rec.Kind == DeliveryKinds.Auto && rec.TargetId == targetId
                && rec.State is DeliveryStates.Pending or DeliveryStates.Claimed)
            {
                rec.State = DeliveryStates.Cancelled;
                rec.LastReason = reason;
                rec.LastError = reason;
                rec.AttemptId = null;
                rec.ClaimedBy = null;
                rec.ClaimedAt = null;
                rec.ClaimExpiresAt = null;
                rec.UpdatedAt = now;
                count++;
            }
        }
        if (count > 0) _persist();
        return count;
    }

    /// <summary>On Bridge restart active target is gone; automatic deliveries become explicit/manual-only unassigned photos.</summary>
    public int FailOpenAutoOnRestart(DateTimeOffset now)
    {
        int count = 0;
        foreach (var rec in _state.Deliveries.Values)
        {
            if (rec.Kind == DeliveryKinds.Auto && rec.State is DeliveryStates.Pending or DeliveryStates.Claimed)
            {
                rec.State = DeliveryStates.Failed;
                rec.LastReason = PhotoReasons.TargetExpiredRestart;
                rec.LastError = "Bridge restarted; target lease is gone, manual assignment is required.";
                rec.AttemptId = null;
                rec.ClaimedBy = null;
                rec.ClaimedAt = null;
                rec.ClaimExpiresAt = null;
                rec.UpdatedAt = now;
                count++;
            }
            else if (rec.Kind == DeliveryKinds.Manual && rec.State == DeliveryStates.Claimed)
            {
                // Manual delivery order is explicit; preserve the queue entry and retry after restart.
                rec.State = DeliveryStates.Pending;
                rec.AttemptId = null;
                rec.ClaimedBy = null;
                rec.ClaimedAt = null;
                rec.ClaimExpiresAt = null;
                rec.LastError = "Bridge restarted during an adapter claim; delivery will be retried.";
                rec.UpdatedAt = now;
                count++;
            }
        }
        if (count > 0) _persist();
        return count;
    }

    public BridgeDeliveryCounts Counts()
    {
        var c = new BridgeDeliveryCounts();
        foreach (var rec in _state.Deliveries.Values)
        {
            switch (rec.State)
            {
                case DeliveryStates.Pending: c.Pending++; break;
                case DeliveryStates.Claimed: c.Claimed++; break;
                case DeliveryStates.Acked: c.Acked++; break;
                case DeliveryStates.Failed: c.Failed++; break;
                case DeliveryStates.Cancelled: c.Cancelled++; break;
            }
        }
        return c;
    }

    public static DeliveryInfo DeliveryView(DeliveryRecord r, PhotoView? photo = null) => new()
    {
        DeliveryId = r.DeliveryId,
        DeviceId = r.DeviceId,
        PhotoId = r.PhotoId,
        Kind = r.Kind,
        State = r.State,
        OrderNo = r.OrderNo,
        OrderInstanceId = r.OrderInstanceId,
        TargetId = r.TargetId,
        AttemptId = r.AttemptId,
        ClaimedBy = r.ClaimedBy,
        ClaimedAt = r.ClaimedAt,
        ClaimExpiresAt = r.ClaimExpiresAt,
        CreatedAt = r.CreatedAt,
        UpdatedAt = r.UpdatedAt,
        Attempts = r.Attempts,
        LastError = r.LastError,
        LastReason = r.LastReason,
        AckedAt = r.AckedAt,
        StoredOrderNo = r.StoredOrderNo,
        AlreadyPresent = r.AlreadyPresent,
        Photo = photo,
    };
}
