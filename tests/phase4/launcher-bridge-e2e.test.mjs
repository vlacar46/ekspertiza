import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import https from 'node:https';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';
import { EXE, PROJECT_ROOT, makeTemp, cleanTemp, spawnServe, stopChild, waitPortFree } from '../phase3/launcher-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAMERA_POC = path.resolve(PROJECT_ROOT, 'camera');
const BRIDGE_DLL = path.join(CAMERA_POC, 'bridge', 'EkspertizaCameraBridge', 'bin', 'Release', 'net10.0-windows', 'EkspertizaCameraBridge.dll');
const DOTNET = process.env.DOTNET_EXE || path.join(os.homedir(), '.dotnet', 'dotnet.exe');
const OPENSSL = process.env.OPENSSL_EXE || 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
const SMALL_JPEG = fs.readFileSync(path.join(CAMERA_POC, 'testdata', 'test-photo-320x240.jpg'));
const SMALL_JPEG_B = fs.readFileSync(path.join(CAMERA_POC, 'testdata', 'test-photo-320x240-b.jpg'));
const JPEG_12MP = fs.readFileSync(path.join(CAMERA_POC, 'testdata', 'test-photo-12mp.jpg'));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ORDER_1_24 = { orderNo: '1-24', instance: '2024-03-14T10:00:00.000Z' };
const ORDER_2_24 = { orderNo: '2-24', instance: '2024-11-02T09:00:00.000Z' };
const ORDER_5_25 = { orderNo: '5-25', instance: '2025-09-03T08:00:00.000Z' };

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function waitUntil(fn, timeout, msg) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(80);
  }
  throw new Error('Timeout: ' + msg + (lastErr ? ' :: ' + lastErr.message : ''));
}

function httpsReq(port, method, reqPath, { headers = {}, body = null, cert = null, key = null, timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    const buf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(body));
    if (buf != null && !('Content-Length' in h) && !('content-length' in h)) h['Content-Length'] = buf.length;
    const req = https.request({
      host: '127.0.0.1', port, method, path: reqPath, rejectUnauthorized: false, agent: false,
      headers: h, ...(cert ? { cert } : {}), ...(key ? { key } : {}),
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('HTTPS timeout ' + method + ' ' + reqPath)));
    if (buf != null) req.write(buf);
    req.end();
  });
}

function httpReq(port, method, reqPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const buf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(body));
    const h = { ...headers };
    if (buf != null && !('Content-Length' in h)) h['Content-Length'] = buf.length;
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('HTTP timeout ' + method + ' ' + reqPath)));
    if (buf != null) req.write(buf);
    req.end();
  });
}

function makeCert(dir, name) {
  const keyPath = path.join(dir, name + '.key.pem');
  const certPath = path.join(dir, name + '.cert.pem');
  execFileSync(OPENSSL, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', keyPath], { stdio: 'ignore' });
  execFileSync(OPENSSL, ['req', '-new', '-x509', '-key', keyPath, '-out', certPath, '-days', '2',
    '-subj', '/CN=EkspertizaCameraTest-' + name, '-addext', 'extendedKeyUsage=clientAuth'], { stdio: 'ignore' });
  return { key: fs.readFileSync(keyPath, 'utf8'), cert: fs.readFileSync(certPath, 'utf8'), certPath, keyPath };
}

class BridgeHarness {
  constructor({ dataDir, lanPort, adapterPort, adminToken, log }) {
    this.dataDir = dataDir; this.lanPort = lanPort; this.adapterPort = adapterPort; this.adminToken = adminToken; this.log = log;
    this.stderr = '';
  }
  async start() {
    const args = [BRIDGE_DLL, '--headless', '--data-dir', this.dataDir, '--port', String(this.lanPort), '--adapter-port', String(this.adapterPort),
      '--host', '127.0.0.1', '--no-mdns', '--admin-token', this.adminToken, '--target-lease-seconds', '15', '--claim-lease-seconds', '4'];
    this.child = spawn(DOTNET, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child.stdout.on('data', (d) => { this.stderr += d.toString(); });
    this.child.stderr.on('data', (d) => { this.stderr += d.toString(); });
    await waitUntil(async () => {
      const r = await this.admin('GET', '/admin/state').catch(() => null);
      return r && r.status === 200;
    }, 15000, 'Bridge did not start');
  }
  async stop() {
    const c = this.child; this.child = null;
    if (!c || c.exitCode !== null) return;
    await new Promise((resolve) => {
      c.once('exit', resolve);
      try { spawnSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { try { c.kill(); } catch {} }
      setTimeout(resolve, 3000);
    });
  }
  async admin(method, reqPath, obj = null) {
    const body = obj == null ? null : Buffer.from(JSON.stringify(obj), 'utf8');
    const r = await httpsReq(this.lanPort, method, reqPath, { headers: { 'X-Admin-Token': this.adminToken, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body });
    let json = null; try { json = JSON.parse(r.body.toString('utf8')); } catch {}
    return { status: r.status, json, text: r.body.toString('utf8') };
  }
  async state() {
    const r = await this.admin('GET', '/admin/state');
    assert.equal(r.status, 200, 'admin state failed: ' + r.text);
    return r.json;
  }
}

class PhoneClient {
  constructor(harness, creds, name) { this.h = harness; this.creds = creds; this.name = name; }
  async pair() {
    const offer = await this.h.admin('POST', '/admin/pairing/offer');
    assert.equal(offer.status, 200, offer.text);
    const r = await httpsReq(this.h.lanPort, 'POST', '/v1/pair', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: offer.json.token, deviceName: this.name, clientCertPem: this.creds.cert }),
    });
    assert.equal(r.status, 200, 'pair failed: ' + r.body.toString('utf8'));
    this.deviceId = JSON.parse(r.body.toString('utf8')).deviceId;
    return this.deviceId;
  }
  async call(method, reqPath, { json = null, raw = null, headers = {} } = {}) {
    const h = { ...headers };
    let body = raw;
    if (json != null) { body = Buffer.from(JSON.stringify(json), 'utf8'); h['Content-Type'] = 'application/json'; }
    const r = await httpsReq(this.h.lanPort, method, reqPath, { headers: h, body, cert: this.creds.cert, key: this.creds.key, timeout: 60000 });
    let parsed = null; const ct = String(r.headers['content-type'] || '');
    if (ct.includes('json')) { try { parsed = JSON.parse(r.body.toString('utf8')); } catch {} }
    return { status: r.status, headers: r.headers, text: r.body.toString('utf8'), json: parsed, raw: r.body };
  }
  async upload({ photoId, bytes, width, height, targetId, orderNo }) {
    const hash = sha256(bytes);
    const init = await this.call('POST', '/v1/uploads', { json: { photoId, size: bytes.length, sha256: hash, width, height, targetId, orderNo } });
    assert.equal(init.status, 200, 'init failed: ' + init.text);
    assert.equal(init.json.offset, 0);
    const chunk = 512 * 1024;
    for (let off = 0; off < bytes.length; off += chunk) {
      const part = bytes.subarray(off, Math.min(bytes.length, off + chunk));
      const put = await this.call('PUT', `/v1/uploads/${encodeURIComponent(photoId)}?offset=${off}`, { raw: part, headers: { 'Content-Type': 'application/octet-stream' } });
      assert.equal(put.status, 200, 'chunk failed: ' + put.text);
    }
    const complete = await this.call('POST', `/v1/uploads/${encodeURIComponent(photoId)}/complete`, { json: {} });
    return { init: init.json, complete };
  }
  async photo(photoId) {
    const r = await this.call('GET', `/v1/uploads/${encodeURIComponent(photoId)}`);
    return { status: r.status, json: r.json, text: r.text };
  }
}

async function storedSummary(page, key, index = 0) {
  return await page.evaluate(`(async () => {
    const photos = await EkspertizaDB.getPhotos(${JSON.stringify(key)});
    if (!photos[${index}]) return { count: photos.length, missing: true };
    const p = photos[${index}];
    const bin = atob(String(p.d || '').split(',')[1] || '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
    return { count: photos.length, len: bytes.length, sha: h, w: p.w, h: p.h, sourceId: p.sourceId };
  })()`);
}

test('E2E: real Ekspertiza launcher + real Windows Bridge + page/IndexedDB + phone protocol (auto, target switch, manual, two phones, failures)', { timeout: 180000 }, async (t) => {
  await waitPortFree(8080, 3000);
  assert.ok(fs.existsSync(EXE), 'launcher exe missing: ' + EXE);
  assert.ok(fs.existsSync(BRIDGE_DLL), 'bridge dll missing: ' + BRIDGE_DLL);
  const temp = await makeTemp('ekp-phase4-e2e-');
  t.after(() => cleanTemp(temp));
  const bridgeData = path.join(temp, 'bridge-data');
  const launcherState = path.join(temp, 'launcher-state');
  const credsDir = path.join(temp, 'certs'); await fsp.mkdir(credsDir, { recursive: true });

  const lanPort = await freePort();
  const adapterPort = await freePort();
  const launcherPort = await freePort();
  const adminToken = 'phase4-admin-' + crypto.randomBytes(16).toString('hex');
  const cameraToken = 'phase4-camera-' + crypto.randomBytes(24).toString('hex');
  const bridge = new BridgeHarness({ dataDir: bridgeData, lanPort, adapterPort, adminToken, log: () => {} });
  let launcher = null, browser = null;
  t.after(async () => {
    try { if (browser) await browser.close(); } catch {}
    await bridge.stop();
    try { if (launcher) await stopChild(launcher.child); } catch {}
    try { if (launcher && launcher.resultPath) await fsp.unlink(launcher.resultPath); } catch {}
  });

  await bridge.start();
  const bridgeOrigin = `http://127.0.0.1:${launcherPort}`;
  const commonServe = ['--root', PROJECT_ROOT, '--state', launcherState, '--port', String(launcherPort), '--no-desktop-shortcut',
    '--bridge-url', `http://127.0.0.1:${adapterPort}`, '--bridge-data-dir', bridgeData, '--camera-token', cameraToken, '--no-startup-update'];
  launcher = await spawnServe(commonServe, { timeout: 25000 });
  assert.equal(launcher.result.ok, true, JSON.stringify(launcher.result));
  assert.equal(launcher.result.code, 'listening');
  assert.equal(launcher.result.port, launcherPort);

  // --- camera API auth/loopback boundary through the real launcher ---
  const noTok = await httpReq(launcherPort, 'GET', '/api/camera/status');
  assert.equal(noTok.status, 403);
  assert.equal(JSON.parse(noTok.body.toString()).error.code, 'forbidden-token');
  const badTok = await httpReq(launcherPort, 'GET', '/api/camera/status', { headers: { 'X-Camera-Token': 'wrong-token' } });
  assert.equal(badTok.status, 403);
  const foreignOrigin = await fetch(`${bridgeOrigin}/api/camera/status`, { headers: { 'X-Camera-Token': cameraToken, 'Origin': 'http://evil.example' } });
  assert.equal(foreignOrigin.status, 403);
  const statusRes = await fetch(`${bridgeOrigin}/api/camera/status`, { headers: { 'X-Camera-Token': cameraToken } });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.headers.get('cache-control'), 'no-store');
  assert.equal(statusRes.headers.get('access-control-allow-origin'), null);
  const status = await statusRes.json();
  assert.equal(status.ok, true);
  assert.equal(status.bridgeConnected, true, 'launcher must decrypt DPAPI adapter.token and reach real Bridge: ' + JSON.stringify(status));
  assert.equal(status.devicesCount, 0);
  assert.equal(status.pendingCount, 0);
  const bridgeIdentity = await bridge.state();
  assert.equal(status.bridgeId, bridgeIdentity.bridgeId);

  // --- browser page opened by the launcher-style URL; seed fixture on launcher origin ---
  browser = await new BrowserSession({}).launch();
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: false });
  const serverLike = { origin: bridgeOrigin, url: (p = '/') => bridgeOrigin + (p.startsWith('/') ? p : '/' + p) };
  await seedFixture(page, serverLike, 'small');
  await page.navigate(`${bridgeOrigin}/index.html#camera=${cameraToken}`);
  await waitAppReady(page);
  await page.waitFor('!!(window.EkspertizaCamera && window.EkspertizaCamera.getState().started)', { timeout: 12000 });
  assert.equal(await page.evaluate('location.hash'), '', 'camera token must be removed from URL');
  // saved order catalog synced from page -> launcher -> Bridge
  await waitUntil(async () => {
    const st = await bridge.state();
    return st.orderCatalog.some((o) => o.orderNo === ORDER_1_24.orderNo && o.orderInstanceId === ORDER_1_24.instance);
  }, 15000, 'order catalog sync to real Bridge');
  // open saved order -> real target lease in Bridge owned by this launcher process
  await page.evaluate(`(() => { const o = DASH.map.get(${JSON.stringify(ORDER_1_24.orderNo)}) || orderBy(${JSON.stringify(ORDER_1_24.orderNo)}); openOrder(o.key, 'EKSPERTIZA'); })()`);
  await page.waitFor(`VIEW === 'form' && document.getElementById('f_id_br').value === ${JSON.stringify(ORDER_1_24.orderNo)}`, { timeout: 10000 });
  const target1 = await waitUntil(async () => {
    const st = await bridge.state();
    return st.activeTarget && st.activeTarget.orderNo === ORDER_1_24.orderNo ? st.activeTarget : null;
  }, 15000, 'target lease in real Bridge');
  assert.match(target1.clientId, /^ekspertiza-launcher-/);
  assert.equal(target1.orderInstanceId, ORDER_1_24.instance);

  // --- two independent phone identities (Android 1.0.0 protocol) ---
  const phoneA = new PhoneClient(bridge, makeCert(credsDir, 'phoneA'), 'Test Phone A');
  const phoneB = new PhoneClient(bridge, makeCert(credsDir, 'phoneB'), 'Test Phone B');
  await phoneA.pair(); await phoneB.pair();
  assert.notEqual(phoneA.deviceId, phoneB.deviceId);

  // --- 1) automatic delivery: phone -> Bridge -> launcher -> page -> IndexedDB -> ACK -> phone ---
  const photo1 = 'e2e-auto-photo-001';
  const up1 = await phoneA.upload({ photoId: photo1, bytes: SMALL_JPEG, width: 320, height: 240, targetId: target1.id, orderNo: ORDER_1_24.orderNo });
  assert.equal(up1.complete.json.state, 'unassigned', 'Android 1.0.0 compatibility: complete waits for IndexedDB ACK');
  assert.equal(up1.complete.json.reason, 'awaiting_ekspertiza');
  assert.equal(up1.complete.json.orderNo, null);
  await waitUntil(async () => {
    const st = await bridge.state();
    const p = st.photos.find((x) => x.photoId === photo1);
    return p && p.state === 'assigned' && p.orderNo === ORDER_1_24.orderNo;
  }, 25000, 'automatic photo assigned after real IndexedDB commit + ACK');
  const idx1 = await storedSummary(page, 'nalog:1-24');
  assert.equal(idx1.count, 1);
  assert.equal(idx1.sha, sha256(SMALL_JPEG));
  assert.equal(idx1.len, SMALL_JPEG.length);
  assert.equal(idx1.w, 320); assert.equal(idx1.h, 240);
  const phone1 = await phoneA.photo(photo1);
  assert.equal(phone1.json.state, 'assigned');
  assert.equal(phone1.json.orderNo, ORDER_1_24.orderNo);
  const bridgeOrig1 = path.join(bridgeData, 'photos', phoneA.deviceId, photo1 + '.jpg');
  assert.equal(sha256(fs.readFileSync(bridgeOrig1)), sha256(SMALL_JPEG), 'Bridge original SHA must equal phone bytes/IndexedDB');

  // --- 2) photo captured without target: stays unassigned, then manual assignment to another order -> ACK -> phone ---
  const photo2 = 'e2e-manual-photo-002';
  const up2 = await phoneB.upload({ photoId: photo2, bytes: SMALL_JPEG, width: 320, height: 240, targetId: null, orderNo: null });
  assert.equal(up2.complete.json.state, 'unassigned');
  assert.equal(up2.complete.json.reason, 'no_active_target');
  await sleep(700);
  assert.equal((await storedSummary(page, 'nalog:1-24', 1)).count, 1, 'unassigned manual candidate must not be auto-written');
  const assign2 = await bridge.admin('POST', '/admin/assign', { photoId: photo2, deviceId: phoneB.deviceId, orderNo: ORDER_2_24.orderNo, orderInstanceId: ORDER_2_24.instance });
  assert.equal(assign2.status, 200, assign2.text);
  assert.equal(assign2.json.state, 'pending');
  await waitUntil(async () => {
    const st = await bridge.state();
    const d = st.deliveries.find((x) => x.photoId === photo2);
    const p = st.photos.find((x) => x.photoId === photo2);
    return p && p.state === 'assigned' && p.orderNo === ORDER_2_24.orderNo && d && d.state === 'acked' && d.kind === 'manual';
  }, 25000, 'manual delivery assigned via page after explicit assignment');
  const idx2 = await storedSummary(page, 'nalog:2-24');
  assert.equal(idx2.count, 1); assert.equal(idx2.sha, sha256(SMALL_JPEG));
  const phone2 = await phoneB.photo(photo2);
  assert.equal(phone2.json.state, 'assigned'); assert.equal(phone2.json.orderNo, ORDER_2_24.orderNo);
  assert.equal((await storedSummary(page, 'nalog:1-24', 1)).count, 1, 'manual photo must not land in the currently open order');

  // --- 3) target change during upload: complete sees stale target -> unassigned/target_changed, no wrong-order write ---
  const photo3 = 'e2e-target-change-003';
  const hash3 = sha256(SMALL_JPEG);
  const init3 = await phoneA.call('POST', '/v1/uploads', { json: { photoId: photo3, size: SMALL_JPEG.length, sha256: hash3, width: 320, height: 240, targetId: target1.id, orderNo: ORDER_1_24.orderNo } });
  assert.equal(init3.status, 200, init3.text);
  assert.equal(init3.json.offset, 0);
  const put3 = await phoneA.call('PUT', `/v1/uploads/${photo3}?offset=0`, { raw: SMALL_JPEG, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(put3.status, 200, put3.text);
  // switch the page to order 2-24 before phone calls complete
  await page.evaluate(`(() => { const o = DASH.map.get(${JSON.stringify(ORDER_2_24.orderNo)}) || orderBy(${JSON.stringify(ORDER_2_24.orderNo)}); openOrder(o.key, 'EKSPERTIZA'); })()`);
  const target2 = await waitUntil(async () => {
    const st = await bridge.state();
    return st.activeTarget && st.activeTarget.orderNo === ORDER_2_24.orderNo ? st.activeTarget : null;
  }, 15000, 'new target lease for order 2-24');
  assert.notEqual(target2.id, target1.id);
  const comp3 = await phoneA.call('POST', `/v1/uploads/${photo3}/complete`, { json: {} });
  assert.equal(comp3.status, 200, comp3.text);
  assert.equal(comp3.json.state, 'unassigned');
  assert.equal(comp3.json.reason, 'target_changed');
  await sleep(900);
  assert.equal((await storedSummary(page, 'nalog:1-24')).count, 1, 'stale photo must not be written to old order');
  assert.equal((await storedSummary(page, 'nalog:2-24')).count, 1, 'stale photo must not be auto-retargeted to new order');
  // Later explicit manual assignment to a third saved order works and preserves SHA.
  const assign3 = await bridge.admin('POST', '/admin/assign', { photoId: photo3, deviceId: phoneA.deviceId, orderNo: ORDER_5_25.orderNo, orderInstanceId: ORDER_5_25.instance });
  assert.equal(assign3.status, 200, assign3.text);
  await waitUntil(async () => {
    const st = await bridge.state();
    const p = st.photos.find((x) => x.photoId === photo3);
    return p && p.state === 'assigned' && p.orderNo === ORDER_5_25.orderNo;
  }, 25000, 'manual assignment of stale-target photo to 5-25');
  const idx3 = await storedSummary(page, 'nalog:5-25');
  assert.equal(idx3.count, 1); assert.equal(idx3.sha, sha256(SMALL_JPEG));
  const phone3 = await phoneA.photo(photo3);
  assert.equal(phone3.json.state, 'assigned'); assert.equal(phone3.json.orderNo, ORDER_5_25.orderNo);

  // --- 4) second phone automatic upload of a different 12MP original into currently open order 2-24 ---
  const photo4 = 'e2e-second-phone-004';
  const up4 = await phoneB.upload({ photoId: photo4, bytes: JPEG_12MP, width: 4000, height: 3000, targetId: target2.id, orderNo: ORDER_2_24.orderNo });
  assert.equal(up4.complete.json.state, 'unassigned');
  assert.equal(up4.complete.json.reason, 'awaiting_ekspertiza');
  await waitUntil(async () => {
    const st = await bridge.state();
    const p = st.photos.find((x) => x.photoId === photo4);
    return p && p.state === 'assigned' && p.orderNo === ORDER_2_24.orderNo;
  }, 30000, 'second phone delivery assigned');
  const idx4 = await storedSummary(page, 'nalog:2-24');
  assert.equal(idx4.count, 2, 'two different photos from two phones in order 2-24');
  const idx4b = await storedSummary(page, 'nalog:2-24', 1);
  assert.equal(idx4b.sha, sha256(JPEG_12MP));
  assert.equal(idx4b.len, JPEG_12MP.length);
  assert.equal(idx4b.w, 4000); assert.equal(idx4b.h, 3000);
  const all2 = await page.evaluate("EkspertizaDB.getPhotos('nalog:2-24').then(ps => ps.map(p => p.sourceId).sort())");
  assert.deepEqual(all2, [`${phoneB.deviceId}:${photo2}`, `${phoneB.deviceId}:${photo4}`].sort());

  // --- 5) Bridge restart while launcher/page are running: pairings/state survive, page reacquires a fresh target ---
  await bridge.stop();
  await bridge.start();
  const target2b = await waitUntil(async () => {
    const st = await bridge.state();
    return st.activeTarget && st.activeTarget.orderNo === ORDER_2_24.orderNo ? st.activeTarget : null;
  }, 20000, 'page did not reacquire target after Bridge restart');
  assert.notEqual(target2b.id, target2.id, 'restart must not reuse old target id');
  assert.match(target2b.clientId, /^ekspertiza-launcher-/);
  const stAfterRestart = await bridge.state();
  assert.ok(stAfterRestart.orderCatalog.some((o) => o.orderNo === ORDER_2_24.orderNo), 'order catalog persists across Bridge restart');
  const photo5 = 'e2e-after-bridge-restart-005';
  const up5 = await phoneA.upload({ photoId: photo5, bytes: SMALL_JPEG_B, width: 320, height: 240, targetId: target2b.id, orderNo: ORDER_2_24.orderNo });
  assert.equal(up5.complete.json.state, 'unassigned');
  assert.equal(up5.complete.json.reason, 'awaiting_ekspertiza');
  await waitUntil(async () => {
    const st = await bridge.state();
    const p = st.photos.find((x) => x.photoId === photo5);
    return p && p.state === 'assigned' && p.orderNo === ORDER_2_24.orderNo;
  }, 25000, 'delivery after Bridge restart');
  assert.equal((await storedSummary(page, 'nalog:2-24')).count, 3, 'three distinct photos in order 2-24 after Bridge restart');
  const idx5 = await storedSummary(page, 'nalog:2-24', 2);
  assert.equal(idx5.sha, sha256(SMALL_JPEG_B));

  // --- 6) Bridge unavailable: launcher status degrades cleanly, page does not mark assigned ---
  await bridge.stop();
  const stDown = await waitUntil(async () => {
    const r = await fetch(`${bridgeOrigin}/api/camera/status`, { headers: { 'X-Camera-Token': cameraToken } });
    const j = await r.json();
    return j.bridgeConnected === false ? j : null;
  }, 10000, 'launcher reports bridgeConnected=false');
  assert.equal(stDown.ok, true);
  assert.match(String(stDown.lastError), /bridge|adapter/);
  const pendingDown = await fetch(`${bridgeOrigin}/api/camera/pending`, { headers: { 'X-Camera-Token': cameraToken } });
  assert.equal(pendingDown.status, 503);
  const pd = await pendingDown.json();
  assert.equal(pd.ok, false);
  assert.equal(pd.error.code, 'bridge_unavailable');
  await page.waitFor('window.EkspertizaCamera.getState().bridgeConnected === false', { timeout: 10000 });
  // existing IndexedDB data stays intact through the outage
  assert.equal((await storedSummary(page, 'nalog:1-24')).count, 1);
  assert.equal((await storedSummary(page, 'nalog:2-24')).count, 3);
  assert.equal((await storedSummary(page, 'nalog:5-25')).count, 1);
});
