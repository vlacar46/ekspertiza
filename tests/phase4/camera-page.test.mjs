import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { startCameraTestServer, MockCameraBackend } from './camera-test-helpers.mjs';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SMALL_JPEG = fs.readFileSync(path.resolve(HERE, '..', '..', 'camera', 'testdata', 'test-photo-320x240.jpg'));
const JPEG_12MP = fs.readFileSync(path.resolve(HERE, '..', '..', 'camera', 'testdata', 'test-photo-12mp.jpg'));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ORDER_1_24 = { orderNo: '1-24', instance: '2024-03-14T10:00:00.000Z' };
const ORDER_2_24 = { orderNo: '2-24', instance: '2024-11-02T09:00:00.000Z' };
const ORDER_5_25 = { orderNo: '5-25', instance: '2025-09-03T08:00:00.000Z' };
const ORDER_7_26 = { orderNo: '7-26', instance: '2026-01-05T09:00:00.000Z' };

async function waitUntil(fn, timeout, msg) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(60);
  }
  throw new Error('Timeout: ' + msg + (lastErr ? ' :: ' + lastErr.message : ''));
}

async function openSession(t, backend) {
  const server = await startCameraTestServer(backend);
  t.after(async () => { try { await server.close(); } catch {} });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { try { await browser.close(); } catch {} });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: false });
  await seedFixture(page, server, 'small');
  await page.navigate(server.url('/index.html#camera=' + backend.token));
  await waitAppReady(page);
  await page.waitFor('!!(window.EkspertizaCamera && window.EkspertizaCamera.getState().started)', { timeout: 12000 });
  return { server, browser, page };
}

async function openOrder(page, o, doc = 'EKSPERTIZA') {
  await page.evaluate(`(() => {
    const o = DASH.map.get(${JSON.stringify(o.orderNo)}) || orderBy(${JSON.stringify(o.orderNo)});
    if (!o) throw new Error('Nema naloga ' + ${JSON.stringify(o.orderNo)});
    openOrder(o.key, ${JSON.stringify(doc)});
  })()`);
  await page.waitFor(`VIEW === 'form' && DOC === ${JSON.stringify(doc)} && document.getElementById('f_id_br').value === ${JSON.stringify(o.orderNo)}`, { timeout: 10000 });
}

async function waitPublished(page, o) {
  await page.waitFor(`(() => {
    const s = window.EkspertizaCamera.getState();
    const a = window.EkspertizaCamera.getActiveOrder();
    return a && a.orderNo === ${JSON.stringify(o.orderNo)} && s.published && s.published.orderNo === ${JSON.stringify(o.orderNo)} && s.published.leaseExpiresAt > Date.now() + 1000;
  })()`, { timeout: 12000 });
  return await page.evaluate('window.EkspertizaCamera.getState().published');
}

async function storedPhotoSummary(page, key, index = 0) {
  return await page.evaluate(`(async () => {
    const photos = await EkspertizaDB.getPhotos(${JSON.stringify(key)});
    const p = photos[${index}];
    if (!p) return { count: photos.length, missing: true };
    const b64 = String(p.d || '').split(',')[1] || '';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
    return {
      count: photos.length, len: bytes.length, actualSha: h, w: p.w, h: p.h, recordSha: p.sha256,
      sourceId: p.sourceId, source: p.source, prefix: String(p.d || '').slice(0, 30),
      photoCount: (typeof PHOTOS !== 'undefined' ? PHOTOS.length : null),
      photoKey: (typeof PHOTO_KEY !== 'undefined' ? PHOTO_KEY : null),
      thumbs: document.querySelectorAll('#thumbs img').length,
      currentKey: (typeof photoKey === 'function' ? photoKey() : null),
    };
  })()`);
}

test('camera page: automatic delivery writes exact JPEG bytes into IndexedDB, refreshes UI, ACKs only after commit', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  // Token is read from the fragment and removed from the URL (in-memory only).
  assert.equal(await page.evaluate('location.hash'), '');
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  assert.ok(target.targetId.startsWith('target-'));
  await waitUntil(() => backend.catalog.some((o) => o.orderNo === ORDER_1_24.orderNo && o.orderInstanceId === ORDER_1_24.instance), 10000, 'catalog sync');
  const sha = sha256(SMALL_JPEG);
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: target.targetId,
    photoId: 'camera-auto-happy-001', deviceId: 'device-happy', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(async () => (await page.evaluate('window.EkspertizaCamera.getState().lastAck && window.EkspertizaCamera.getState().lastAck.orderNo')) === ORDER_1_24.orderNo, 25000, 'camera auto delivery ACK');
  const sum = await storedPhotoSummary(page, 'nalog:1-24');
  assert.equal(sum.count, 1);
  assert.equal(sum.len, SMALL_JPEG.length);
  assert.equal(sum.actualSha, sha, 'stored bytes SHA-256 must equal original JPEG');
  assert.equal(sum.w, 320);
  assert.equal(sum.h, 240);
  assert.equal(sum.recordSha, sha);
  assert.equal(sum.sourceId, 'device-happy:camera-auto-happy-001');
  assert.equal(sum.source, 'camera');
  assert.ok(sum.prefix.startsWith('data:image/jpeg;base64,'), 'stored photo must be a JPEG data URL');
  assert.equal(sum.photoCount, 1);
  assert.equal(sum.photoKey, 'nalog:1-24');
  assert.equal(sum.thumbs, 1);
  assert.equal(backend.acks.length, 1);
  assert.equal(backend.acks[0].deliveryId, 'device-happy:camera-auto-happy-001');
  assert.equal(backend.acks[0].alreadyPresent, false);
  assert.equal(backend.byId.get('device-happy:camera-auto-happy-001').state, 'acked');
  assert.equal(backend.byId.get('device-happy:camera-auto-happy-001').photo.state, 'assigned');
  assert.ok(backend.requests.every((r) => !r.path.includes(backend.token)), 'token must never appear in request URLs');
});

test('camera page: real 12MP JPEG original bytes/SHA-256 preserved and included in backup snapshot', { timeout: 120000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  await openOrder(page, ORDER_7_26);
  const target = await waitPublished(page, ORDER_7_26);
  const sha = sha256(JPEG_12MP);
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_7_26.orderNo, orderInstanceId: ORDER_7_26.instance, targetId: target.targetId,
    photoId: 'camera-12mp-002', deviceId: 'device-12mp', bytes: JPEG_12MP, width: 4000, height: 3000,
  });
  await waitUntil(async () => (await page.evaluate('window.EkspertizaCamera.getState().lastAck && window.EkspertizaCamera.getState().lastAck.orderNo')) === ORDER_7_26.orderNo, 40000, '12MP delivery ACK');
  const sum = await storedPhotoSummary(page, 'nalog:7-26');
  assert.equal(sum.len, JPEG_12MP.length);
  assert.equal(sum.actualSha, sha);
  assert.equal(sum.w, 4000);
  assert.equal(sum.h, 3000);
  // Backup snapshot contains the camera photo unchanged and still uses the old v5 format.
  const snap = await page.evaluate(`(async () => {
    const s = await EkspertizaDB.exportSnapshot(true);
    const rec = s.photos.find(x => x.key === 'nalog:7-26');
    const p = rec && rec.photos && rec.photos[0];
    const b64 = p ? String(p.d).split(',')[1] : '';
    const bin = atob(b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
    return { format: s.format, version: s.version, photosIncluded: s.photosIncluded, n: rec ? rec.photos.length : 0, sha: h, len: bytes.length, w: p && p.w, hh: p && p.h, hasShaField: !!(p && p.sha256) };
  })()`);
  assert.deepEqual({ format: snap.format, version: snap.version, photosIncluded: snap.photosIncluded, n: snap.n, sha: snap.sha, len: snap.len, w: snap.w, hh: snap.hh, hasShaField: snap.hasShaField },
    { format: 'ekspertiza-backup', version: 5, photosIncluded: true, n: 1, sha, len: JPEG_12MP.length, w: 4000, hh: 3000, hasShaField: true });
});

test('camera page: order change during content download is rejected by the atomic guard (0 wrong-order writes)', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  // Wrap fetch in the page: just before the content response resolves, switch to another saved order.
  await page.evaluate(`(() => {
    const orig = window.fetch.bind(window);
    window.fetch = async function(input, init) {
      const res = await orig(input, init);
      const url = String(input);
      if (url.includes('/content?') && !window.__ekpSwitchedOrder) {
        window.__ekpSwitchedOrder = true;
        const o = DASH.map.get(${JSON.stringify(ORDER_2_24.orderNo)}) || orderBy(${JSON.stringify(ORDER_2_24.orderNo)});
        openOrder(o.key, 'EKSPERTIZA');
      }
      return res;
    };
  })()`);
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: target.targetId,
    photoId: 'camera-race-003', deviceId: 'device-race', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(() => backend.nacks.some((n) => n.deliveryId === 'device-race:camera-race-003' && n.reason === 'target_changed'), 20000, 'guard NACK target_changed');
  assert.equal(await page.evaluate('window.__ekpSwitchedOrder'), true);
  const oldPhotos = await page.evaluate("EkspertizaDB.getPhotos('nalog:1-24')");
  const newPhotos = await page.evaluate("EkspertizaDB.getPhotos('nalog:2-24')");
  assert.equal(oldPhotos.length, 0, 'old order must not receive the in-flight photo');
  assert.equal(newPhotos.length, 0, 'new order must not receive a photo captured for the old order');
  assert.equal(backend.acks.length, 0, 'failed guard must never produce an ACK');
  const d = backend.byId.get('device-race:camera-race-003');
  assert.equal(d.state, 'cancelled');
  assert.equal(d.photo.state, 'unassigned');
  assert.equal(d.photo.reason, 'target_changed');
  // A new target for the newly opened order is published, with a new id.
  const newTarget = await waitPublished(page, ORDER_2_24);
  assert.notEqual(newTarget.targetId, target.targetId);
});

test('camera page: lost ACK and retry are idempotent (alreadyPresent=true, one IndexedDB photo, one ACK)', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  backend.simulateLostAckOnce = true;
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: target.targetId,
    photoId: 'camera-lost-ack-004', deviceId: 'device-lost', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(async () => (await page.evaluate('window.EkspertizaCamera.getState().lastAck && window.EkspertizaCamera.getState().lastAck.orderNo')) === ORDER_1_24.orderNo, 25000, 'retry ACK after lost ACK');
  const sum = await storedPhotoSummary(page, 'nalog:1-24');
  assert.equal(sum.count, 1, 'exactly one photo after duplicate attempt');
  assert.equal(sum.actualSha, sha256(SMALL_JPEG));
  assert.equal(backend.claims.length, 2, 'delivery should be claimed twice after lost ACK');
  assert.equal(backend.acks.length, 1);
  assert.equal(backend.acks[0].alreadyPresent, true, 'retry must ACK with alreadyPresent=true');
  assert.equal(backend.acks[0].sha256, sha256(SMALL_JPEG));
  assert.equal(backend.byId.get('device-lost:camera-lost-ack-004').state, 'acked');
});

test('camera page: manual delivery writes to the explicitly chosen order; missing/renamed order is NACKed order_missing', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  // Manual delivery for another saved order: explicit and allowed, must not disturb current open order photos.
  backend.addDelivery({
    kind: 'manual', orderNo: ORDER_5_25.orderNo, orderInstanceId: ORDER_5_25.instance, targetId: null,
    photoId: 'camera-manual-005', deviceId: 'device-manual', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(async () => backend.acks.some((a) => a.deliveryId === 'device-manual:camera-manual-005' && a.orderNo === ORDER_5_25.orderNo), 25000, 'manual ACK');
  const manualSum = await storedPhotoSummary(page, 'nalog:5-25');
  assert.equal(manualSum.count, 1);
  assert.equal(manualSum.actualSha, sha256(SMALL_JPEG));
  assert.equal(manualSum.sourceId, 'device-manual:camera-manual-005');
  assert.equal(await page.evaluate("EkspertizaDB.getPhotos('nalog:1-24').then(x => x.length)"), 0, 'open order must stay untouched by explicit manual delivery to another order');
  assert.equal((await page.evaluate('window.EkspertizaCamera.getState().published')).orderNo, ORDER_1_24.orderNo);
  // Missing order: claim then NACK order_missing, no write.
  backend.addDelivery({
    kind: 'manual', orderNo: 'NEPOSTOJI-1', orderInstanceId: null, targetId: null,
    photoId: 'camera-manual-missing-006', deviceId: 'device-manual', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(() => backend.nacks.some((n) => n.deliveryId === 'device-manual:camera-manual-missing-006' && n.reason === 'order_missing'), 20000, 'NACK order_missing');
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:NEPOSTOJI-1')")).length, 0);
  assert.equal(backend.byId.get('device-manual:camera-manual-missing-006').state, 'failed');
  // Renamed order between claim and guard: NACK order_missing, no write to old or new number.
  await page.evaluate(`(() => {
    const orig = window.fetch.bind(window);
    window.fetch = async function(input, init) {
      const res = await orig(input, init);
      if (String(input).includes('/content?') && !window.__ekpRenamed) {
        window.__ekpRenamed = true;
        await Nal.rename(${JSON.stringify(ORDER_2_24.orderNo)}, '99-24');
      }
      return res;
    };
  })()`);
  backend.addDelivery({
    kind: 'manual', orderNo: ORDER_2_24.orderNo, orderInstanceId: ORDER_2_24.instance, targetId: null,
    photoId: 'camera-manual-renamed-007', deviceId: 'device-manual', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(() => backend.nacks.some((n) => n.deliveryId === 'device-manual:camera-manual-renamed-007' && n.reason === 'order_missing'), 25000, 'NACK order_missing after rename');
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:2-24')")).length, 0);
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:99-24')")).length, 0);
  assert.equal(backend.byId.get('device-manual:camera-manual-renamed-007').state, 'failed');
});

test('camera page: storage write failure NACKs storage_error (no false ACK), retry succeeds once and avoids duplicates', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  await page.evaluate(`(() => {
    const orig = EkspertizaDB.appendCameraPhoto;
    window.__ekpAppendCalls = 0;
    EkspertizaDB.appendCameraPhoto = async function(key, photo, guard, meta) {
      window.__ekpAppendCalls++;
      if (window.__ekpAppendCalls === 1) {
        const e = new Error('QuotaExceededError (simulirano)');
        e.name = 'QuotaExceededError';
        throw e;
      }
      return await orig.call(EkspertizaDB, key, photo, guard, meta);
    };
  })()`);
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: target.targetId,
    photoId: 'camera-storage-008', deviceId: 'device-storage', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(() => backend.nacks.some((n) => n.deliveryId === 'device-storage:camera-storage-008' && n.reason === 'storage_error'), 20000, 'NACK storage_error');
  assert.equal(backend.acks.length, 0, 'failed storage write must never be ACKed');
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:1-24')")).length, 0);
  await waitUntil(() => backend.acks.some((a) => a.deliveryId === 'device-storage:camera-storage-008'), 25000, 'retry ACK');
  const sum = await storedPhotoSummary(page, 'nalog:1-24');
  assert.equal(sum.count, 1);
  assert.equal(sum.actualSha, sha256(SMALL_JPEG));
  assert.equal(await page.evaluate('window.__ekpAppendCalls'), 2);
  assert.equal(backend.acks[0].alreadyPresent, false);
  assert.equal(backend.byId.get('device-storage:camera-storage-008').state, 'acked');
});

test('camera page: suspend releases target and blocks auto deliveries; resume publishes a new target lease', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: target.targetId,
    photoId: 'camera-suspend-009', deviceId: 'device-suspend', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await page.evaluate("window.EkspertizaCamera.suspend('restore')");
  await page.waitFor('window.EkspertizaCamera.getState().published === null', { timeout: 10000 });
  assert.equal(backend.target, null, 'target released on suspend');
  await sleep(1200);
  assert.equal(backend.claims.length, 0, 'no delivery may be claimed while suspended');
  assert.equal(backend.acks.length, 0);
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:1-24')")).length, 0);
  await page.evaluate("window.EkspertizaCamera.resume()");
  const next = await waitPublished(page, ORDER_1_24);
  assert.notEqual(next.targetId, target.targetId);
  // Old auto delivery was cancelled by opening the new target; nothing was written.
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:1-24')")).length, 0);
  assert.equal(backend.acks.length, 0);
});

test('camera page: unsaved new NALOG never publishes a target; deleting the open order releases target and blocks old deliveries', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  // New unsaved NALOG form has no active target.
  await page.evaluate('newNalog()');
  await page.waitFor("VIEW === 'form' && DOC === 'NALOG' && document.getElementById('f_id_br').value.length > 0", { timeout: 10000 });
  await sleep(1000);
  const st0 = await page.evaluate('window.EkspertizaCamera.getState()');
  assert.equal(st0.published, null);
  assert.equal(backend.targetOpens.length, 0, 'unsaved NALOG must never open a target lease');
  // Open saved order -> target; then simulate deleting the active order while its form is open.
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  await page.evaluate(`Nal.remove(${JSON.stringify(ORDER_1_24.orderNo)})`);
  await page.waitFor('window.EkspertizaCamera.getState().published === null', { timeout: 12000 });
  // State clears before the asynchronous release request reaches the Bridge; wait for the backend release.
  await waitUntil(() => backend.target === null, 5000, 'backend target released after order removal');
  assert.equal(backend.target, null, 'target released after active order removal');
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: target.targetId,
    photoId: 'camera-deleted-order-012', deviceId: 'device-deleted', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await sleep(1200);
  assert.equal(backend.claims.filter((id) => id === 'device-deleted:camera-deleted-order-012').length, 0);
  assert.equal(backend.acks.length, 0);
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:1-24')")).length, 0, 'deleted order must not receive a photo');
});

test('camera page: auto delivery does not claim without active order; manual removal does not overwrite camera photos', { timeout: 90000 }, async (t) => {
  const backend = new MockCameraBackend();
  const { page } = await openSession(t, backend);
  // Stay on dashboard (no active order), add a stale auto delivery without target; nothing may be written.
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: 'stale-target',
    photoId: 'camera-no-order-010', deviceId: 'device-none', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await sleep(1200);
  assert.equal(backend.claims.length, 0);
  assert.equal(backend.acks.length, 0);
  assert.equal((await page.evaluate("EkspertizaDB.getPhotos('nalog:1-24')")).length, 0);
  // Open order, deliver camera photo, then add a manual photo through the existing UI path and remove it.
  await openOrder(page, ORDER_1_24);
  const target = await waitPublished(page, ORDER_1_24);
  backend.addDelivery({
    kind: 'auto', orderNo: ORDER_1_24.orderNo, orderInstanceId: ORDER_1_24.instance, targetId: target.targetId,
    photoId: 'camera-ui-011', deviceId: 'device-ui', bytes: SMALL_JPEG, width: 320, height: 240,
  });
  await waitUntil(() => backend.acks.some((a) => a.deliveryId === 'device-ui:camera-ui-011'), 25000, 'camera ACK');
  // Create a small PNG File in page and add it through EK.documents.photos.addPhotos.
  await page.evaluate(`(async () => {
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const x = c.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 8, 8);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const f = new File([blob], 'manual.png', { type: 'image/png' });
    await EK.documents.photos.addPhotos([f]);
  })()`);
  await page.waitFor('PHOTOS.length === 2', { timeout: 10000 });
  const both = await storedPhotoSummary(page, 'nalog:1-24', 0);
  assert.equal(both.count, 2);
  assert.equal(both.actualSha, sha256(SMALL_JPEG), 'camera photo at index 0 unchanged after manual add');
  // Remove manual photo (index 1) via the exported UI helper; camera photo must stay.
  await page.evaluate('EK.documents.photos.removePhotoAt(1)');
  await page.waitFor('PHOTOS.length === 1 && document.querySelectorAll("#thumbs img").length === 1', { timeout: 10000 });
  const after = await storedPhotoSummary(page, 'nalog:1-24');
  assert.equal(after.count, 1);
  assert.equal(after.actualSha, sha256(SMALL_JPEG));
  assert.equal(after.photoCount, 1);
});
