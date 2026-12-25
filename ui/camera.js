'use strict';
/* Ekspertiza Camera integration page controller.
 * Runs only when the launcher opens the app with #camera=<one-time launcher token>.
 * The token is kept in memory only, never in localStorage/logs. This script never talks to a phone
 * and never accesses the Bridge directly: all calls go through the launcher's loopback /api/camera/* API.
 * The page is the only writer to IndexedDB (fotografije store), using EkspertizaDB.appendCameraPhoto. */
(function () {
  const HEARTBEAT_MS = 5000;
  const TARGET_LEASE_SECONDS = 15;
  const PENDING_POLL_MS = 650;
  const TICK_MS = 250;
  const MAX_JPEG_BYTES = 64 * 1024 * 1024;
  let token = '';
  let started = false;
  let targetTimer = null;
  let deliveryTimer = null;
  let statusTimer = null;
  let statusInFlight = false;
  let deliveryInFlight = false;
  let deliveryAgain = false;
  let targetInFlight = false;
  let catalogInFlight = false;
  let lastHeartbeatAt = 0;
  let targetFailures = 0, targetRetryAt = 0;
  let catalogFailures = 0, catalogRetryAt = 0;
  let lastCatalogRef = null, lastCatalogAt = 0, catalogDirty = true;
  let processing = new Set();
  const state = {
    bridgeConnected: false,
    lastError: '',
    suspended: '',
    published: null,
    activeOrder: null,
    catalogCount: 0,
    lastDelivery: '',
    lastNack: '',
    lastAck: null,
    processedCount: 0,
    pendingCount: 0,
    devicesCount: 0,
    bridgeVersion: '',
    bridgeId: '',
    statusUpdatedAt: 0,
  };

  function takeTokenFromHash() {
    try {
      const params = new URLSearchParams((location.hash || '').replace(/^#/, ''));
      const fromHash = (params.get('camera') || '').trim();
      if (!fromHash) return '';
      params.delete('camera');
      const rest = params.toString();
      if (window.history && history.replaceState) {
        history.replaceState(null, '', location.pathname + location.search + (rest ? '#' + rest : ''));
      }
      return fromHash;
    } catch (e) { return ''; }
  }

  function makeError(code, message, status, transient) {
    const e = new Error(message || code || 'Greška');
    e.code = code || 'error';
    if (status !== undefined) e.status = status;
    if (transient) e.transient = true;
    return e;
  }

  async function callApi(path, init) {
    if (!token) throw makeError('camera_no_token', 'Nedostaje token kamera sesije.', 403, false);
    init = init || {};
    const headers = Object.assign({}, init.headers || {});
    if (init.body !== undefined && !headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
    headers['X-Camera-Token'] = token;
    let res;
    try {
      res = await fetch(path, Object.assign({ cache: 'no-store', credentials: 'same-origin' }, init, { headers }));
    } catch (e) {
      throw makeError('network_error', 'Lokalna Ekspertiza/launcher veza nije dostupna.', 0, true);
    }
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (ct.indexOf('application/json') >= 0) {
      let j = null;
      try { j = await res.json(); } catch (e) { j = null; }
      if (!res.ok || (j && j.ok === false)) {
        const err = j && j.error && typeof j.error === 'object' ? j.error : null;
        const code = (err && err.code) || (typeof (j && j.error) === 'string' ? j.error : '') || (j && j.code) || ('http_' + res.status);
        const msg = (err && err.message) || (j && j.message) || ('HTTP ' + res.status);
        throw makeError(code, msg, res.status, res.status >= 500 || res.status === 429 || code === 'bridge_unavailable');
      }
      return j || {};
    }
    if (!res.ok) throw makeError('http_' + res.status, 'HTTP ' + res.status, res.status, res.status >= 500);
    return res;
  }

  function orderInstanceOf(rec) {
    return rec && typeof rec.vreme === 'string' ? rec.vreme : (rec && rec.vreme != null ? String(rec.vreme) : '');
  }

  function getActiveOrder() {
    if (state.suspended) return null;
    if (typeof VIEW === 'undefined' || VIEW !== 'form') return null;
    const input = document.getElementById('f_id_br');
    const orderNo = String((input && input.value) || '').trim();
    if (!orderNo) return null;
    if (typeof DOC === 'undefined' || typeof Nal === 'undefined' || !Nal || typeof Nal.peek !== 'function') return null;
    if (DOC === 'NALOG') {
      if (typeof NAL_EDIT === 'undefined' || !NAL_EDIT || orderNo !== NAL_EDIT) return null;
    }
    const rec = Nal.peek(orderNo);
    if (!rec) return null;
    const instance = orderInstanceOf(rec);
    return { orderNo, orderInstanceId: instance, document: DOC, key: orderNo + '|' + instance };
  }

  function autoTargetMatches(delivery) {
    if (state.suspended) return false;
    const active = getActiveOrder();
    if (!active) return false;
    if (String(delivery.orderNo || '') !== active.orderNo) return false;
    if (delivery.orderInstanceId && String(delivery.orderInstanceId) !== active.orderInstanceId) return false;
    const pub = state.published;
    if (!pub) return false;
    if (pub.targetId !== delivery.targetId || pub.orderNo !== delivery.orderNo) return false;
    if (delivery.orderInstanceId && pub.orderInstanceId && String(delivery.orderInstanceId) !== String(pub.orderInstanceId)) return false;
    return Date.now() < pub.leaseExpiresAt;
  }

  function manualOrderCheck(delivery) {
    if (typeof Nal === 'undefined' || !Nal || typeof Nal.peek !== 'function') return { ok: false, code: 'order_missing' };
    const rec = Nal.peek(delivery.orderNo);
    if (!rec) return { ok: false, code: 'order_missing' };
    if (delivery.orderInstanceId && orderInstanceOf(rec) !== String(delivery.orderInstanceId)) return { ok: false, code: 'order_missing' };
    return { ok: true, rec };
  }

  async function releasePublished(reason) {
    const t = state.published;
    state.published = null;
    lastHeartbeatAt = 0;
    if (!t) return;
    try {
      await callApi('/api/camera/target', { method: 'POST', body: JSON.stringify({ state: 'closed', targetId: t.targetId, reason: reason || 'closed' }) });
    } catch (e) {
      if (!(e && e.status === 409)) {
        state.lastError = (e && (e.code || e.message)) || 'release_failed';
        if (e && (e.code === 'bridge_unavailable' || e.transient)) state.bridgeConnected = false;
      }
    }
  }

  async function tickTarget() {
    if (!started || !token || targetInFlight) return;
    const desired = getActiveOrder();
    state.activeOrder = desired ? { orderNo: desired.orderNo, orderInstanceId: desired.orderInstanceId, document: desired.document } : null;
    if (state.suspended || !desired) {
      if (state.published) {
        targetInFlight = true;
        try { await releasePublished(state.suspended ? 'suspended' : 'closed'); }
        finally { targetInFlight = false; }
      }
      return;
    }
    const pub = state.published;
    const same = pub && pub.orderNo === desired.orderNo && String(pub.orderInstanceId || '') === String(desired.orderInstanceId || '');
    if (!same) {
      if (Date.now() < targetRetryAt) return;
      targetInFlight = true;
      try {
        if (pub) await releasePublished('order_changed');
        // Recompute after awaits: a quick UI switch must never publish an older order.
        const d2 = getActiveOrder();
        if (state.suspended || !d2 || d2.key !== desired.key) return;
        const res = await callApi('/api/camera/target', {
          method: 'POST',
          body: JSON.stringify({ state: 'open', orderNo: d2.orderNo, orderInstanceId: d2.orderInstanceId || null, contextRevision: Date.now() }),
        });
        const d3 = getActiveOrder();
        if (state.suspended || !d3 || d3.key !== d2.key) {
          try {
            await callApi('/api/camera/target', { method: 'POST', body: JSON.stringify({ state: 'closed', targetId: res.targetId, reason: 'order_changed' }) });
          } catch (ignore) {}
          state.published = null;
          return;
        }
        const targetId = String(res.targetId || res.id || '');
        if (!targetId) throw makeError('target_missing', 'Bridge nije vratio target ID.', 502, false);
        const lease = Date.parse(res.leaseExpiresAt || '');
        state.published = {
          targetId: targetId,
          orderNo: res.orderNo || d2.orderNo,
          orderInstanceId: res.orderInstanceId != null ? res.orderInstanceId : (d2.orderInstanceId || null),
          leaseExpiresAt: Number.isFinite(lease) ? lease : Date.now() + TARGET_LEASE_SECONDS * 1000,
          clientId: res.clientId || '',
        };
        lastHeartbeatAt = Date.now();
        targetFailures = 0; targetRetryAt = 0;
        state.bridgeConnected = true; state.lastError = '';
      } catch (e) {
        state.published = null;
        const code = (e && (e.code || e.message)) || 'target_error';
        state.lastError = code;
        targetFailures++;
        targetRetryAt = Date.now() + Math.min(5000, 250 * Math.pow(2, Math.min(4, targetFailures - 1)));
        if (e && (e.code === 'bridge_unavailable' || e.transient || e.code === 'network_error')) state.bridgeConnected = false;
      } finally { targetInFlight = false; }
      wakeDeliveries(80);
      return;
    }
    if (!(Date.now() < pub.leaseExpiresAt)) { state.published = null; lastHeartbeatAt = 0; return; }
    if (Date.now() - lastHeartbeatAt >= HEARTBEAT_MS) {
      targetInFlight = true;
      try {
        const res = await callApi('/api/camera/target/heartbeat', {
          method: 'POST',
          body: JSON.stringify({ targetId: pub.targetId, orderNo: pub.orderNo, leaseSeconds: TARGET_LEASE_SECONDS }),
        });
        const lease = Date.parse(res.leaseExpiresAt || '');
        if (state.published && state.published.targetId === pub.targetId) {
          state.published.leaseExpiresAt = Number.isFinite(lease) ? lease : Date.now() + TARGET_LEASE_SECONDS * 1000;
          state.published.orderNo = res.orderNo || state.published.orderNo;
        }
        lastHeartbeatAt = Date.now();
        state.bridgeConnected = true; state.lastError = '';
      } catch (e) {
        const code = (e && (e.code || e.message)) || 'heartbeat_error';
        state.lastError = code;
        if (code === 'target_expired' || code === 'target_mismatch' || code === 'target_conflict' || e.status === 404) {
          if (state.published && state.published.targetId === pub.targetId) state.published = null;
          lastHeartbeatAt = 0;
        }
        if (e && (e.code === 'bridge_unavailable' || e.transient || e.code === 'network_error')) state.bridgeConnected = false;
      } finally { targetInFlight = false; }
    }
  }

  function buildCatalog() {
    if (typeof Nal === 'undefined' || !Nal) return [];
    const all = typeof Nal.peekAll === 'function' ? Nal.peekAll() : Nal.all();
    const orders = [];
    Object.keys(all || {}).forEach((orderNo) => {
      const n = all[orderNo];
      if (!n) return;
      const f = n.f || {};
      orders.push({
        orderNo,
        orderInstanceId: orderInstanceOf(n) || null,
        customer: f.f_korisnik || null,
        model: f.f_model || null,
        updatedAt: orderInstanceOf(n) || null,
      });
    });
    orders.sort((a, b) => String(a.orderNo).localeCompare(String(b.orderNo), 'sr', { numeric: true }));
    return orders;
  }

  async function tickCatalog(force) {
    if (!started || !token || catalogInFlight) return;
    const now = Date.now();
    if (!force && now < catalogRetryAt) return;
    const ref = (typeof Nal !== 'undefined' && Nal && typeof Nal.peekAll === 'function') ? Nal.peekAll() : null;
    if (!force && !catalogDirty && ref === lastCatalogRef && now - lastCatalogAt < 60000) return;
    const orders = buildCatalog();
    catalogInFlight = true;
    try {
      const res = await callApi('/api/camera/orders/sync', {
        method: 'POST',
        body: JSON.stringify({ revision: String(now), orders }),
      });
      lastCatalogRef = ref; lastCatalogAt = Date.now(); catalogDirty = false;
      catalogFailures = 0; catalogRetryAt = 0;
      state.catalogCount = typeof res.count === 'number' ? res.count : orders.length;
      state.bridgeConnected = true;
      if (state.lastError === 'bridge_unavailable') state.lastError = '';
    } catch (e) {
      state.lastError = (e && (e.code || e.message)) || 'catalog_error';
      catalogFailures++;
      catalogRetryAt = Date.now() + Math.min(5000, 300 * Math.pow(2, Math.min(4, catalogFailures - 1)));
      if (e && (e.code === 'bridge_unavailable' || e.transient || e.code === 'network_error')) state.bridgeConnected = false;
    } finally { catalogInFlight = false; }
  }

  /* Read-only status refresh for the UI (Bridge/phone/pending/error visibility); uses the existing status endpoint. */
  async function pollStatus() {
    if (!started || !token || statusInFlight) return;
    statusInFlight = true;
    try {
      const res = await callApi('/api/camera/status');
      state.bridgeConnected = res.bridgeConnected !== false;
      if (typeof res.devicesCount === 'number') state.devicesCount = res.devicesCount;
      if (typeof res.pendingCount === 'number' && !deliveryInFlight) state.pendingCount = res.pendingCount;
      state.bridgeVersion = String(res.bridgeVersion || state.bridgeVersion || '');
      state.bridgeId = String(res.bridgeId || state.bridgeId || '');
      state.statusUpdatedAt = Date.now();
      if (res.lastError) state.lastError = String(res.lastError);
      else if (state.bridgeConnected && (state.lastError === 'bridge_unavailable' || state.lastError === 'network_error')) state.lastError = '';
    } catch (e) {
      const code = (e && (e.code || e.message)) || 'status_error';
      if (code === 'bridge_unavailable' || code === 'network_error' || (e && e.transient) || e.status >= 500) {
        state.bridgeConnected = false;
        if (!state.lastError) state.lastError = code;
      }
    } finally { statusInFlight = false; }
  }

  function hexBytes(buf) {
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function sha256Hex(bytes) {
    if (!(window.crypto && crypto.subtle && crypto.subtle.digest)) throw makeError('webcrypto_missing', 'WebCrypto SHA-256 nije dostupan.');
    return hexBytes(await crypto.subtle.digest('SHA-256', bytes));
  }

  function bytesToBase64(bytes) {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + CHUNK))));
    }
    return btoa(parts.join(''));
  }

  function parseJpegSize(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
    let i = 2;
    while (i + 3 < bytes.length) {
      if (bytes[i] !== 0xFF) return null;
      while (i < bytes.length && bytes[i] === 0xFF) i++;
      if (i >= bytes.length) return null;
      const marker = bytes[i++];
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
      if (marker === 0xD9 || marker === 0xDA) break;
      if (i + 1 >= bytes.length) return null;
      const len = (bytes[i] << 8) | bytes[i + 1];
      if (len < 2 || i + len > bytes.length) return null;
      const isSof = (marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) || (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF);
      if (isSof) {
        if (len < 7) return null;
        const h = (bytes[i + 3] << 8) | bytes[i + 4];
        const w = (bytes[i + 5] << 8) | bytes[i + 6];
        return (w > 0 && h > 0) ? { w, h } : null;
      }
      i += len;
    }
    return null;
  }

  async function nackDelivery(delivery, attemptId, reason, detail) {
    state.lastNack = reason;
    try {
      await callApi('/api/camera/deliveries/' + encodeURIComponent(delivery.deliveryId) + '/nack', {
        method: 'POST',
        body: JSON.stringify({ attemptId, reason, detail: detail || null }),
      });
      return 'nacked';
    } catch (e) {
      if (e && (e.code === 'bridge_unavailable' || e.transient || e.code === 'network_error')) state.bridgeConnected = false;
      return 'skipped';
    }
  }

  async function processDelivery(delivery) {
    const kind = String(delivery.kind || 'auto');
    if (!delivery.deliveryId || !delivery.orderNo) return 'skipped';
    const photoMeta = delivery.photo || {};
    const expectedSha = String(delivery.sha256 || photoMeta.sha256 || photoMeta.receivedSha256 || photoMeta.expectedSha256 || '').toLowerCase();
    const expectedW = Number(photoMeta.width != null ? photoMeta.width : (delivery.width || 0)) || 0;
    const expectedH = Number(photoMeta.height != null ? photoMeta.height : (delivery.height || 0)) || 0;
    const expectedSize = Number(photoMeta.size != null ? photoMeta.size : (delivery.size || 0)) || 0;

    if (kind === 'auto') {
      // Stale automatic deliveries are left for the Bridge target-change/lease expiry cleanup; never claim them.
      if (!autoTargetMatches(delivery)) return 'skipped';
    }
    if (!expectedSha || expectedSha.length !== 64) return 'skipped';
    if (state.suspended) return 'skipped';

    let claim;
    try {
      claim = await callApi('/api/camera/deliveries/' + encodeURIComponent(delivery.deliveryId) + '/claim', {
        method: 'POST',
        body: JSON.stringify({ orderNo: delivery.orderNo, orderInstanceId: delivery.orderInstanceId || null, targetId: delivery.targetId || null }),
      });
    } catch (e) {
      const code = e && (e.code || e.message);
      if (e && e.status === 409 && ['delivery_claimed', 'delivery_closed', 'delivery_completed', 'target_changed', 'target_conflict'].includes(code)) return 'skipped';
      if (code === 'bridge_unavailable' || (e && e.transient) || code === 'network_error') { state.bridgeConnected = false; state.lastError = code; return 'skipped'; }
      state.lastError = code || 'claim_error';
      return 'skipped';
    }
    const attemptId = claim && (claim.attemptId || (claim.delivery && claim.delivery.attemptId));
    if (!attemptId) return 'skipped';

    // Validate the live order again after claim and before downloading content.
    if (kind === 'auto') {
      if (!autoTargetMatches(delivery)) return await nackDelivery(delivery, attemptId, 'target_changed', 'Aktivni nalog/target se promenio pre preuzimanja.');
    } else {
      const check = manualOrderCheck(delivery);
      if (!check.ok) return await nackDelivery(delivery, attemptId, 'order_missing', 'Izabrani nalog više ne postoji ili je preimenovan.');
    }

    let contentRes;
    try {
      contentRes = await fetch('/api/camera/deliveries/' + encodeURIComponent(delivery.deliveryId) + '/content?attemptId=' + encodeURIComponent(attemptId), {
        cache: 'no-store', credentials: 'same-origin', headers: { 'X-Camera-Token': token },
      });
    } catch (e) {
      state.bridgeConnected = false; state.lastError = 'network_error';
      return 'skipped'; // claim lease expires; retried safely
    }
    if (!contentRes.ok) {
      let code = 'http_' + contentRes.status;
      try { const j = await contentRes.json(); code = (j && j.error && (j.error.code || j.error)) || (j && j.code) || code; } catch (e) {}
      if (contentRes.status === 409 && ['target_changed', 'stale_attempt', 'claim_expired', 'delivery_completed'].includes(code)) return 'skipped';
      if (contentRes.status >= 500 || contentRes.status === 0) { state.lastError = code; if (code === 'bridge_unavailable') state.bridgeConnected = false; return 'skipped'; }
      return await nackDelivery(delivery, attemptId, 'storage_error', 'Preuzimanje originala nije uspelo: ' + code);
    }
    let bytes;
    try { bytes = new Uint8Array(await contentRes.arrayBuffer()); }
    catch (e) { return await nackDelivery(delivery, attemptId, 'storage_error', 'Prekinuto preuzimanje originala.'); }
    if (!bytes.length || bytes.length > MAX_JPEG_BYTES) return await nackDelivery(delivery, attemptId, 'hash_mismatch', 'Neispravna veličina originala.');

    const headerSha = String(contentRes.headers.get('x-content-sha256') || '').toLowerCase();
    if (headerSha && headerSha !== expectedSha) return await nackDelivery(delivery, attemptId, 'hash_mismatch', 'SHA-256 zaglavlje se ne poklapa.');
    const actualSha = await sha256Hex(bytes);
    if (actualSha !== expectedSha) return await nackDelivery(delivery, attemptId, 'hash_mismatch', 'SHA-256 primljenih bajtova se ne poklapa.');
    if (expectedSize && bytes.length !== expectedSize) return await nackDelivery(delivery, attemptId, 'hash_mismatch', 'Veličina originala se ne poklapa.');
    const dims = parseJpegSize(bytes);
    if (!dims) return await nackDelivery(delivery, attemptId, 'invalid_jpeg', 'Original nije ispravan JPEG.');
    if (expectedW && expectedH && (dims.w !== expectedW || dims.h !== expectedH)) return await nackDelivery(delivery, attemptId, 'invalid_jpeg', 'Dimenzije JPEG-a se ne poklapaju.');

    const key = 'nalog:' + delivery.orderNo;
    const photoRec = {
      d: 'data:image/jpeg;base64,' + bytesToBase64(bytes),
      w: dims.w,
      h: dims.h,
      sha256: actualSha,
      sourceId: delivery.deliveryId,
      source: 'camera',
      addedAt: new Date().toISOString(),
    };
    const guard = () => {
      if (state.suspended) return 'target_changed';
      if (kind === 'auto') {
        if (!autoTargetMatches(delivery)) return 'target_changed';
        const rec = Nal.peek(delivery.orderNo);
        if (!rec) return 'target_changed';
        if (delivery.orderInstanceId && orderInstanceOf(rec) !== String(delivery.orderInstanceId)) return 'target_changed';
        return true;
      }
      const m = manualOrderCheck(delivery);
      return m.ok ? true : m.code;
    };

    let appended;
    try {
      appended = await EkspertizaDB.appendCameraPhoto(key, photoRec, guard, { sourceId: delivery.deliveryId, sha256: actualSha });
    } catch (e) {
      state.lastError = 'storage_error';
      return await nackDelivery(delivery, attemptId, 'storage_error', String((e && e.message) || e));
    }
    if (!appended || !appended.ok) {
      const code = (appended && appended.code) || 'target_changed';
      state.lastError = code;
      return await nackDelivery(delivery, attemptId, code, 'Lokalna provera pre upisa: ' + code);
    }
    try { await EkspertizaDB.flush(); }
    catch (e) {
      state.lastError = 'storage_error';
      return await nackDelivery(delivery, attemptId, 'storage_error', String((e && e.message) || e));
    }
    try {
      const photosApi = (window.Ekspertiza && Ekspertiza.documents && Ekspertiza.documents.photos) || (typeof EK !== 'undefined' && EK.documents && EK.documents.photos);
      if (photosApi && typeof photosApi.applyPhotosRecord === 'function') photosApi.applyPhotosRecord(key, appended.photos);
    } catch (e) { console.warn('Prikaz kamere fotografije nije osvežen:', e); }

    try {
      await callApi('/api/camera/deliveries/' + encodeURIComponent(delivery.deliveryId) + '/ack', {
        method: 'POST',
        body: JSON.stringify({
          attemptId,
          orderNo: delivery.orderNo,
          orderInstanceId: delivery.orderInstanceId || null,
          photoKey: key,
          sha256: actualSha,
          alreadyPresent: !!appended.alreadyPresent,
          storedAtUtc: new Date().toISOString(),
        }),
      });
      state.lastAck = { deliveryId: delivery.deliveryId, orderNo: delivery.orderNo, alreadyPresent: !!appended.alreadyPresent, at: Date.now() };
      state.lastDelivery = delivery.deliveryId;
      state.processedCount++;
      return 'worked';
    } catch (e) {
      const code = (e && (e.code || e.message)) || 'ack_error';
      if (e && (e.code === 'bridge_unavailable' || e.transient || e.code === 'network_error')) {
        // The original is already committed; after claim lease expiry the retry detects alreadyPresent and ACKs again.
        state.bridgeConnected = false; state.lastError = code;
      } else {
        state.lastError = 'ack: ' + code;
      }
      return 'skipped';
    }
  }

  async function processPendingNow() {
    if (!started || !token || deliveryInFlight || state.suspended) return;
    if (deliveryInFlight) { deliveryAgain = true; return; }
    deliveryInFlight = true;
    let worked = false;
    try {
      const res = await callApi('/api/camera/pending');
      state.bridgeConnected = true;
      const list = Array.isArray(res.deliveries) ? res.deliveries : [];
      state.pendingCount = list.length;
      let processedInRound = 0;
      for (const delivery of list) {
        if (!started || state.suspended) break;
        if (!delivery || !delivery.deliveryId || processing.has(delivery.deliveryId)) { processedInRound++; continue; }
        processing.add(delivery.deliveryId);
        try {
          const result = await processDelivery(delivery);
          if (result === 'worked' || result === 'nacked') worked = true;
        } catch (e) {
          const code = (e && (e.code || e.message)) || 'delivery_error';
          state.lastError = code;
          if (code === 'bridge_unavailable' || code === 'network_error' || (e && e.transient)) { state.bridgeConnected = false; break; }
        } finally {
          processing.delete(delivery.deliveryId);
          processedInRound++;
          state.pendingCount = Math.max(0, list.length - processedInRound);
        }
      }
    } catch (e) {
      const code = (e && (e.code || e.message)) || 'pending_error';
      state.lastError = code;
      if (e && (e.code === 'bridge_unavailable' || e.code === 'network_error' || e.transient)) state.bridgeConnected = false;
      if (e && e.code === 'camera_forbidden') state.lastError = 'Autentikacija kamera sesije nije prihvaćena.';
    } finally {
      deliveryInFlight = false;
      if (deliveryAgain) {
        deliveryAgain = false;
        worked = true;
      }
    }
    if (worked) wakeDeliveries(60); else wakeDeliveries(state.bridgeConnected ? PENDING_POLL_MS : 1500);
  }

  function wakeDeliveries(ms) {
    if (!started) return;
    if (deliveryInFlight) { deliveryAgain = true; return; }
    if (deliveryTimer) clearTimeout(deliveryTimer);
    deliveryTimer = setTimeout(() => { deliveryTimer = null; processPendingNow(); }, Math.max(20, ms || PENDING_POLL_MS));
  }

  function start() {
    if (started) return;
    if (!token) token = takeTokenFromHash();
    if (!token) return; // no camera session: zero background work, existing app/tests unchanged
    started = true;
    state.lastError = '';
    targetTimer = setInterval(() => {
      tickTarget().catch(() => {});
      tickCatalog(false).catch(() => {});
    }, TICK_MS);
    tickTarget().catch(() => {});
    tickCatalog(true).catch(() => {});
    pollStatus().catch(() => {});
    if (statusTimer) clearInterval(statusTimer);
    statusTimer = setInterval(() => { pollStatus().catch(() => {}); }, 2000);
    wakeDeliveries(120);
  }

  function stop() {
    started = false;
    if (targetTimer) { clearInterval(targetTimer); targetTimer = null; }
    if (deliveryTimer) { clearTimeout(deliveryTimer); deliveryTimer = null; }
    if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
  }

  function suspend(reason) {
    state.suspended = String(reason || 'suspended');
    return tickTarget().catch(() => {});
  }

  function resume() {
    state.suspended = '';
    return tickTarget().catch(() => {});
  }

  function releaseOnPageHide() {
    const t = state.published;
    if (!t || !token) return;
    state.published = null;
    try {
      fetch('/api/camera/target', {
        method: 'POST', keepalive: true, cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Camera-Token': token },
        body: JSON.stringify({ state: 'closed', targetId: t.targetId, reason: 'pagehide' }),
      }).catch(() => {});
    } catch (e) {}
  }

  function getState() {
    return {
      started,
      hasToken: !!token,
      bridgeConnected: state.bridgeConnected,
      lastError: state.lastError,
      suspended: state.suspended,
      activeOrder: state.activeOrder ? Object.assign({}, state.activeOrder) : null,
      published: state.published ? {
        targetId: state.published.targetId,
        orderNo: state.published.orderNo,
        orderInstanceId: state.published.orderInstanceId,
        leaseExpiresAt: state.published.leaseExpiresAt,
        clientId: state.published.clientId,
      } : null,
      catalogCount: state.catalogCount,
      devicesCount: state.devicesCount,
      pendingCount: state.pendingCount,
      processingCount: processing.size,
      bridgeVersion: state.bridgeVersion,
      lastDelivery: state.lastDelivery,
      lastNack: state.lastNack,
      lastAck: state.lastAck ? Object.assign({}, state.lastAck) : null,
      processedCount: state.processedCount,
      processing: Array.from(processing),
    };
  }

  window.addEventListener('pagehide', releaseOnPageHide);
  window.EkspertizaCamera = {
    start, stop, suspend, resume, tick: tickTarget, tickCatalog, processPending: processPendingNow,
    getState, getActiveOrder, buildCatalog, parseJpegSize, _setTokenForTest: (v) => { token = String(v || ''); },
  };
  token = takeTokenFromHash();
})();
