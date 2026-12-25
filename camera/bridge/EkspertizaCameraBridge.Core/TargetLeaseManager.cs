using System.Security.Cryptography;

namespace EkspertizaCameraBridge;

/// <summary>
/// Owns the single short-lived active-target lease. The lease is intentionally in-memory only:
/// after a Bridge restart there is no valid old target, and pending automatic deliveries tied to it
/// are resolved as unassigned instead of being silently retargeted.
/// </summary>
public sealed class TargetLeaseManager
{
    private readonly object _gate = new();
    private ActiveTarget? _current;

    public int DefaultLeaseSeconds { get; set; } = 15;

    public ActiveTarget? CheckExpiry(DateTimeOffset now, out ActiveTarget? expired)
    {
        lock (_gate)
        {
            expired = null;
            if (_current != null && now >= _current.LeaseExpiresAt)
            {
                expired = Clone(_current);
                _current = null;
            }
            return _current == null ? null : Clone(_current);
        }
    }

    public ActiveTarget? GetActive(DateTimeOffset now)
    {
        lock (_gate)
        {
            if (_current != null && now >= _current.LeaseExpiresAt) _current = null;
            return _current == null ? null : Clone(_current);
        }
    }

    public ActiveTarget Acquire(string clientId, string orderNo, string? orderInstanceId, int? leaseSeconds, DateTimeOffset now,
        out ActiveTarget? replaced, out ActiveTarget? expired)
    {
        if (string.IsNullOrWhiteSpace(clientId) || clientId.Length > 80)
            throw new ApiException(400, "bad_client", "clientId is required and must be at most 80 characters.");
        if (string.IsNullOrWhiteSpace(orderNo) || orderNo.Length > 80)
            throw new ApiException(400, "bad_order", "orderNo is required and must be at most 80 characters.");
        int ttl = Math.Clamp(leaseSeconds ?? DefaultLeaseSeconds, 1, 3600);
        lock (_gate)
        {
            replaced = null;
            expired = null;
            if (_current != null && now >= _current.LeaseExpiresAt)
            {
                expired = Clone(_current);
                _current = null;
            }
            if (_current != null && !string.Equals(_current.ClientId, clientId, StringComparison.OrdinalIgnoreCase))
            {
                var conflict = ToView(_current);
                throw new ApiException(409, "target_conflict",
                    "Another Ekspertiza client instance already owns the active target. Targets are never shared implicitly.",
                    new { activeTarget = conflict, ownerClientId = _current.ClientId });
            }
            if (_current != null)
            {
                replaced = Clone(_current);
            }
            var acquired = new ActiveTarget
            {
                Id = Convert.ToHexString(RandomNumberGenerator.GetBytes(12)).ToLowerInvariant(),
                OrderNo = orderNo.Trim(),
                OrderInstanceId = string.IsNullOrWhiteSpace(orderInstanceId) ? null : orderInstanceId.Trim(),
                ClientId = clientId.Trim(),
                OpenedAt = now,
                LastHeartbeatAt = now,
                LeaseExpiresAt = now.AddSeconds(ttl),
            };
            _current = acquired;
            return Clone(acquired);
        }
    }

    public ActiveTarget Heartbeat(string clientId, string targetId, int? leaseSeconds, DateTimeOffset now, out ActiveTarget? expired)
    {
        int ttl = Math.Clamp(leaseSeconds ?? DefaultLeaseSeconds, 1, 3600);
        lock (_gate)
        {
            expired = null;
            if (_current != null && now >= _current.LeaseExpiresAt)
            {
                expired = Clone(_current);
                _current = null;
            }
            if (_current == null)
                throw new ApiException(409, "target_expired", "The active target lease no longer exists or has expired.");
            if (!string.Equals(_current.ClientId, clientId, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(_current.Id, targetId, StringComparison.Ordinal))
                throw new ApiException(409, "target_mismatch", "The target does not belong to this client instance or is stale.");
            _current.LastHeartbeatAt = now;
            _current.LeaseExpiresAt = now.AddSeconds(ttl);
            return Clone(_current);
        }
    }

    public ActiveTarget Release(string clientId, string targetId, DateTimeOffset now, out ActiveTarget? expired)
    {
        lock (_gate)
        {
            expired = null;
            if (_current != null && now >= _current.LeaseExpiresAt)
            {
                expired = Clone(_current);
                _current = null;
            }
            if (_current == null) return new ActiveTarget();
            if (!string.Equals(_current.ClientId, clientId, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(_current.Id, targetId, StringComparison.Ordinal))
                throw new ApiException(409, "target_mismatch", "The target does not belong to this client instance or is stale.");
            var released = Clone(_current);
            _current = null;
            return released;
        }
    }

    public void Clear()
    {
        lock (_gate) _current = null;
    }

    public static TargetView ToView(ActiveTarget t) => new()
    {
        Id = t.Id,
        OrderNo = t.OrderNo,
        OrderInstanceId = t.OrderInstanceId,
        ClientId = t.ClientId,
        OpenedAt = t.OpenedAt,
        LeaseExpiresAt = t.LeaseExpiresAt,
        LastHeartbeatAt = t.LastHeartbeatAt,
    };

    private static ActiveTarget Clone(ActiveTarget t) => new()
    {
        Id = t.Id,
        OrderNo = t.OrderNo,
        OrderInstanceId = t.OrderInstanceId,
        ClientId = t.ClientId,
        OpenedAt = t.OpenedAt,
        LeaseExpiresAt = t.LeaseExpiresAt,
        LastHeartbeatAt = t.LastHeartbeatAt,
    };
}
