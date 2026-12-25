// Mock launcher camera API backend for browser tests (loopback HTTP, same response shape as CameraIntegrationService).
import http from 'node:http';
import crypto from 'node:crypto';
import { startServer } from '../support/server.mjs';

const CORS_FREE = true;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

export class MockCameraBackend {
  constructor(token = 'camera-test-' + crypto.randomBytes(16).toString('hex')) {
    this.token = token;
    this.bridgeConnected = true;
    this.target = null;
    this.targetSeq = 0;
    this.attemptSeq = 0;
    this.catalog = [];
    this.catalogUpdatedAt = null;
    this.deliveries = [];
    this.byId = new Map();
    this.requests = [];
    this.acks = [];
    this.nacks = [];
    this.claims = [];
    this.contents = [];
    this.targetOpens = [];
    this.targetCloses = [];
    this.tokenFailures = 0;
    this.failPendingCount = 0;
    this.failContentCount = 0;
    this.failAckTransientCount = 0;
    this.simulateLostAckOnce = false;
    this.clientId = 'launcher-test';
  }

  setBridgeConnected(v) { this.bridgeConnected = !!v; }

  resetTargetState() {
    this.target = null;
  }

  addDelivery(opts) {
    const bytes = Buffer.from(opts.bytes);
    const id = opts.deliveryId || `${opts.deviceId || 'device-test'}:${opts.photoId}`;
    const targetId = opts.targetId !== undefined ? opts.targetId : (this.target ? this.target.id : null);
    const d = {
      deliveryId: id,
      deviceId: opts.deviceId || 'device-test',
      photoId: opts.photoId,
      kind: opts.kind || 'auto',
      state: 'pending',
      orderNo: opts.orderNo,
      orderInstanceId: opts.orderInstanceId || null,
      targetId,
      attemptId: null,
      claimedBy: null,
      claimedAt: null,
      claimExpiresAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      attempts: 0,
      lastError: null,
      lastReason: null,
      ackedAt: null,
      storedOrderNo: null,
      alreadyPresent: false,
      _bytes: bytes,
      sha256: sha256(bytes),
      photo: {
        photoId: opts.photoId,
        deviceId: opts.deviceId || 'device-test',
        state: 'unassigned',
        size: bytes.length,
        expectedSha256: sha256(bytes),
        sha256: sha256(bytes),
        receivedSha256: sha256(bytes),
        width: opts.width,
        height: opts.height,
        orderNo: null,
        captureTargetId: targetId,
        captureOrderNo: opts.orderNo,
        reason: 'awaiting_ekspertiza',
      },
    };
    if (!opts.keepExisting) {
      const old = this.byId.get(id);
      if (old) this.deliveries = this.deliveries.filter((x) => x !== old);
    }
    this.deliveries.push(d);
    this.byId.set(id, d);
    return d;
  }

  readDelivery(d) {
    const out = clone(d);
    delete out._bytes;
    if (d._bytes) out.sha256 = d.sha256;
    return out;
  }

  targetMatchesAuto(d) {
    const t = this.target;
    return !!t && d.targetId === t.id && d.orderNo === t.orderNo
      && (!d.orderInstanceId || String(d.orderInstanceId) === String(t.orderInstanceId || ''));
  }

  cancelAutoForTarget(targetId) {
    for (const d of this.deliveries) {
      if ((d.state === 'pending' || d.state === 'claimed') && d.kind === 'auto' && d.targetId === targetId) {
        d.state = 'cancelled'; d.lastReason = 'target_changed'; d.lastError = 'target_changed';
        d.attemptId = null; d.claimExpiresAt = null; d.updatedAt = new Date().toISOString();
        d.photo.reason = 'target_changed'; d.photo.state = 'unassigned'; d.photo.lastOrderNo = null;
      }
    }
  }

  async handle(req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (!u.pathname.startsWith('/api/camera/')) return false;
    this.requests.push({ method: req.method, path: u.pathname + u.search });
    const send = (status, obj) => {
      const body = Buffer.from(JSON.stringify(obj), 'utf8');
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Connection': 'close' });
      res.end(body);
      return true;
    };
    const error = (status, code, message, extra) => send(status, { ok: false, error: { code, message: message || code }, ...(extra || {}) });
    if (req.headers['x-camera-token'] !== this.token) { this.tokenFailures++; return error(403, 'forbidden-token', 'Nedozvoljena kamera sesija.'); }
    if (!this.bridgeConnected) return error(503, 'bridge_unavailable', 'Bridge nije dostupan.');
    const path = u.pathname;
    let body = null;
    if (req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const text = Buffer.concat(chunks).toString('utf8');
      try { body = text ? JSON.parse(text) : {}; } catch { return error(400, 'invalid-json', 'Neispravan JSON.'); }
    }

    if (path === '/api/camera/status' && req.method === 'GET') {
      return send(200, {
        ok: true, bridgeConnected: true, bridgeId: 'mockbridge12345678', bridgeVersion: 'test', pairingOpen: false,
        devicesCount: 1, activeTarget: this.target ? clone(this.target) : null,
        pendingCount: this.deliveries.filter((d) => d.state === 'pending').length, lastError: '',
      });
    }
    if (path === '/api/camera/target' && req.method === 'POST') {
      if (body.state === 'closed') {
        this.targetCloses.push(clone(body));
        const id = body.targetId || (this.target && this.target.id);
        const was = this.target && id === this.target.id;
        if (was) { this.cancelAutoForTarget(this.target.id); this.target = null; }
        return send(200, { ok: true, released: !!was });
      }
      if (body.state === 'open') {
        this.targetOpens.push(clone(body));
        const old = this.target;
        if (old) this.cancelAutoForTarget(old.id);
        const id = 'target-' + (++this.targetSeq);
        const expires = new Date(Date.now() + 15000).toISOString();
        this.target = {
          id, targetId: id, orderNo: body.orderNo, orderInstanceId: body.orderInstanceId || null,
          clientId: this.clientId, openedAt: new Date().toISOString(),
          leaseExpiresAt: expires, lastHeartbeatAt: new Date().toISOString(),
        };
        return send(200, { ok: true, ...clone(this.target) });
      }
      return error(400, 'bad_request', 'state mora biti open ili closed.');
    }
    if (path === '/api/camera/target/heartbeat' && req.method === 'POST') {
      if (!this.target) return error(409, 'target_expired', 'Target lease je istekao.');
      if (body.targetId !== this.target.id) return error(409, 'target_mismatch', 'Target se ne poklapa.');
      this.target.leaseExpiresAt = new Date(Date.now() + 15000).toISOString();
      this.target.lastHeartbeatAt = new Date().toISOString();
      return send(200, { ok: true, ...clone(this.target) });
    }
    if (path === '/api/camera/orders/sync' && req.method === 'POST') {
      if (!Array.isArray(body.orders)) return error(400, 'bad_request', 'Nedostaje orders niz.');
      this.catalog = clone(body.orders);
      this.catalogUpdatedAt = new Date().toISOString();
      return send(200, { ok: true, count: this.catalog.length, orders: clone(this.catalog), updatedAt: this.catalogUpdatedAt });
    }
    if (path === '/api/camera/pending' && req.method === 'GET') {
      if (this.failPendingCount > 0) { this.failPendingCount--; return error(503, 'bridge_unavailable', 'Simulirani prekid.'); }
      const now = Date.now();
      const list = this.deliveries.filter((d) => d.state === 'pending' || (d.state === 'claimed' && (!d.claimExpiresAt || Date.parse(d.claimExpiresAt) <= now)));
      return send(200, { ok: true, deliveries: list.map((d) => this.readDelivery(d)) });
    }
    const m = path.match(/^\/api\/camera\/deliveries\/([^/]+)\/(claim|content|ack|nack)$/);
    if (m) {
      const deliveryId = decodeURIComponent(m[1]);
      const verb = m[2];
      const d = this.byId.get(deliveryId);
      if (!d) return error(404, 'unknown_delivery', 'Nepoznata isporuka.');
      const now = Date.now();
      const expireClaim = () => {
        if (d.state === 'claimed') { d.state = 'pending'; d.attemptId = null; d.claimExpiresAt = null; }
      };
      if (d.state === 'claimed' && d.claimExpiresAt && Date.parse(d.claimExpiresAt) <= now) expireClaim();
      if (verb === 'claim' && req.method === 'POST') {
        if (d.state === 'acked') return error(409, 'delivery_completed', 'Isporuka je već potvrđena.');
        if (d.state === 'failed' || d.state === 'cancelled') return error(409, 'delivery_closed', 'Isporuka je zatvorena.');
        if (d.state === 'claimed') return error(409, 'delivery_claimed', 'Isporuka je već rezervisana.');
        if (d.kind === 'auto') {
          if (!this.target || !this.targetMatchesAuto(d)) {
            d.photo.reason = 'target_changed';
            this.cancelAutoForTarget(d.targetId || '');
            return error(409, 'target_changed', 'Target se promenio pre claim-a.');
          }
        }
        d.state = 'claimed';
        d.attemptId = 'attempt-' + (++this.attemptSeq);
        d.claimedBy = this.clientId;
        d.claimedAt = new Date().toISOString();
        d.claimExpiresAt = new Date(Date.now() + 30000).toISOString();
        d.attempts++;
        d.updatedAt = new Date().toISOString();
        this.claims.push(deliveryId);
        return send(200, { ok: true, attemptId: d.attemptId, leaseExpiresAt: d.claimExpiresAt, delivery: this.readDelivery(d) });
      }
      if (verb === 'content' && req.method === 'GET') {
        if (d.state !== 'claimed') return error(409, 'delivery_not_claimed', 'Isporuka nije rezervisana.');
        const attemptId = u.searchParams.get('attemptId') || '';
        if (attemptId !== d.attemptId) return error(409, 'stale_attempt', 'Pokušaj više nije aktuelan.');
        if (d.claimExpiresAt && Date.parse(d.claimExpiresAt) <= now) return error(409, 'claim_expired', 'Rezervacija je istekla.');
        if (d.kind === 'auto' && (!this.target || !this.targetMatchesAuto(d))) {
          this.cancelAutoForTarget(d.targetId || '');
          return error(409, 'target_changed', 'Target se promenio pre preuzimanja.');
        }
        if (this.failContentCount > 0) {
          this.failContentCount--;
          return error(503, 'bridge_unavailable', 'Simulirani prekid preuzimanja.');
        }
        this.contents.push(deliveryId);
        res.writeHead(200, {
          'Content-Type': 'image/jpeg', 'Content-Length': d._bytes.length, 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff', 'X-Content-Sha256': d.sha256, 'Connection': 'close',
        });
        res.end(d._bytes);
        return true;
      }
      if (verb === 'ack' && req.method === 'POST') {
        if (d.state === 'acked') {
          if (body.orderNo !== (d.storedOrderNo || d.orderNo)) return error(409, 'delivery_conflict', 'ACK za drugi nalog.');
          return send(200, { ok: true, duplicateAck: true, delivery: this.readDelivery(d), photo: clone(d.photo) });
        }
        if (d.state !== 'claimed') return error(409, 'delivery_not_claimed', 'Isporuka nije rezervisana.');
        if (body.attemptId !== d.attemptId) return error(409, 'stale_attempt', 'Pokušaj više nije aktuelan.');
        if (body.orderNo !== d.orderNo) return error(409, 'order_mismatch', 'Nalog u ACK-u se ne poklapa.');
        if (d.orderInstanceId && body.orderInstanceId !== d.orderInstanceId) return error(409, 'order_mismatch', 'Instanca naloga se ne poklapa.');
        if (d.kind === 'auto' && (!this.target || !this.targetMatchesAuto(d))) {
          this.cancelAutoForTarget(d.targetId || '');
          return error(409, 'target_changed', 'Target se promenio pre ACK-a.');
        }
        if (body.sha256 && body.sha256.toLowerCase() !== d.sha256) return error(422, 'hash_mismatch', 'SHA-256 se ne poklapa.');
        if (this.failAckTransientCount > 0) { this.failAckTransientCount--; return error(503, 'bridge_unavailable', 'Simulirani prekid ACK-a.'); }
        if (this.simulateLostAckOnce) {
          this.simulateLostAckOnce = false;
          // Simulate the request being lost before the Bridge committed it, and let the claim expire immediately.
          d.claimExpiresAt = new Date(Date.now() - 1000).toISOString();
          return error(503, 'bridge_unavailable', 'Simulirani izgubljen ACK.');
        }
        d.state = 'acked'; d.storedOrderNo = d.orderNo; d.ackedAt = new Date().toISOString();
        d.alreadyPresent = !!body.alreadyPresent; d.attemptId = null; d.claimExpiresAt = null;
        d.updatedAt = new Date().toISOString();
        d.photo.state = 'assigned'; d.photo.orderNo = d.orderNo; d.photo.reason = null;
        d.photo.assignmentSource = d.kind === 'auto' ? 'ekspertiza_active_order' : 'ekspertiza_manual';
        this.acks.push({ deliveryId, orderNo: d.orderNo, alreadyPresent: !!body.alreadyPresent, photoKey: body.photoKey, sha256: body.sha256 });
        return send(200, { ok: true, duplicateAck: false, delivery: this.readDelivery(d), photo: clone(d.photo) });
      }
      if (verb === 'nack' && req.method === 'POST') {
        if (d.state === 'acked') return error(409, 'delivery_completed', 'Isporuka je već potvrđena.');
        if (d.state !== 'claimed') return error(409, 'delivery_not_claimed', 'Isporuka nije rezervisana.');
        if (body.attemptId !== d.attemptId) return error(409, 'stale_attempt', 'Pokušaj više nije aktuelan.');
        const reason = String(body.reason || 'adapter_error').toLowerCase();
        const retryable = ['storage_error', 'transient_error', 'adapter_error', 'internal_error'].includes(reason);
        d.lastReason = reason; d.lastError = body.detail || reason;
        d.attemptId = null; d.claimExpiresAt = null; d.updatedAt = new Date().toISOString();
        if (retryable) { d.state = 'pending'; d.photo.reason = 'awaiting_ekspertiza'; }
        else {
          d.state = d.kind === 'auto' ? 'cancelled' : 'failed';
          d.photo.state = 'unassigned';
          d.photo.reason = reason;
        }
        this.nacks.push({ deliveryId, reason });
        return send(200, { ok: true, delivery: this.readDelivery(d) });
      }
    }
    return error(404, 'unknown_route', 'Nepoznata kamera ruta.');
  }
}

export async function startCameraTestServer(backend) {
  return await startServer({
    root: undefined, port: 0, quiet: true,
    onRequest: async (req, res) => await backend.handle(req, res),
  });
}

export function makeInitScript(token, opts = {}) {
  return `(() => {
    if (location.hash && location.hash.indexOf('camera=') >= 0) return;
    if (!/(^|\\/)index\\.html$/.test(location.pathname) && location.pathname !== '/') return;
    const h = ${JSON.stringify(opts.hash || ('#camera=' + token))};
    if (h) {
      try { history.replaceState(null, '', location.pathname + location.search + h); } catch (e) {}
    }
  })();`;
}
