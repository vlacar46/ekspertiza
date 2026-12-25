import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { EXE, PROJECT_ROOT, makeTemp, createApp, writeConfig, cleanTemp } from '../phase3/launcher-helpers.mjs';

const CAMERA_POC = path.resolve(PROJECT_ROOT, 'camera');
const BRIDGE_DLL = path.join(CAMERA_POC, 'bridge', 'EkspertizaCameraBridge', 'bin', 'Release', 'net10.0-windows', 'EkspertizaCameraBridge.dll');
const DOTNET = process.env.DOTNET_EXE || path.join(os.homedir(), '.dotnet', 'dotnet.exe');
const OPENSSL = process.env.OPENSSL_EXE || 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
const SMALL_JPEG = fs.readFileSync(path.join(CAMERA_POC, 'testdata', 'test-photo-320x240.jpg'));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function waitUntil(fn, timeout, msg) {
  const end = Date.now() + timeout; let lastErr = null;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; } await sleep(100); }
  throw new Error('Timeout: ' + msg + (lastErr ? ' :: ' + lastErr.message : ''));
}
function httpsReq(port, method, reqPath, { headers = {}, body = null, cert = null, key = null } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers }; const buf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(body));
    if (buf != null && !('Content-Length' in h)) h['Content-Length'] = buf.length;
    const req = https.request({ host: '127.0.0.1', port, method, path: reqPath, rejectUnauthorized: false, agent: false,
      headers: h, ...(cert ? { cert } : {}), ...(key ? { key } : {}) }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject); req.setTimeout(30000, () => req.destroy(new Error('https timeout')));
    if (buf != null) req.write(buf); req.end();
  });
}
function makeCert(dir, name) {
  const keyPath = path.join(dir, name + '.key.pem'); const certPath = path.join(dir, name + '.cert.pem');
  execFileSync(OPENSSL, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', keyPath], { stdio: 'ignore' });
  execFileSync(OPENSSL, ['req', '-new', '-x509', '-key', keyPath, '-out', certPath, '-days', '2',
    '-subj', '/CN=EkspertizaCameraWebView2Test', '-addext', 'extendedKeyUsage=clientAuth'], { stdio: 'ignore' });
  return { key: fs.readFileSync(keyPath, 'utf8'), cert: fs.readFileSync(certPath, 'utf8') };
}
function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
    setTimeout(resolve, 2000);
  });
}
function spawnGui(args) {
  return spawn(EXE, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

test('WebView2 real window: launcher opens app with camera token, page publishes target to real Bridge, phone upload lands in WebView2 IndexedDB', { timeout: 120000 }, async (t) => {
  assert.ok(fs.existsSync(BRIDGE_DLL), 'Bridge build missing: ' + BRIDGE_DLL);
  assert.ok(fs.existsSync(EXE), 'Launcher exe missing: ' + EXE);
  const temp = await makeTemp('ekp-p4-webview2-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app'); await createApp(app, { version: '5.2.0' });
  const state = path.join(temp, 'state');
  await fsp.mkdir(path.join(state, 'migration'), { recursive: true });
  await fsp.writeFile(path.join(state, 'migration', 'completed.json'), '{"skipped":true}\n', 'utf8');
  const bridgeData = path.join(temp, 'bridge-data');
  const credsDir = path.join(temp, 'certs'); await fsp.mkdir(credsDir, { recursive: true });
  const port = await freePort(); const lanPort = await freePort(); const adapterPort = await freePort();
  const adminToken = 'wv2-admin-' + crypto.randomBytes(12).toString('hex');
  const cameraToken = 'wv2-camera-' + crypto.randomBytes(24).toString('hex');
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, { StateDir: state, Port: port, UpdateManifestUrl: '', AutoDownloadUpdates: false });

  const bridge = spawn(DOTNET, [BRIDGE_DLL, '--headless', '--data-dir', bridgeData, '--port', String(lanPort), '--adapter-port', String(adapterPort),
    '--host', '127.0.0.1', '--no-mdns', '--admin-token', adminToken, '--target-lease-seconds', '15', '--claim-lease-seconds', '10'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let launcher = null;
  t.after(async () => { try { if (launcher) await killTree(launcher); } catch {} await killTree(bridge); });

  const admin = async (method, reqPath, obj = null) => {
    const body = obj == null ? null : Buffer.from(JSON.stringify(obj), 'utf8');
    const r = await httpsReq(lanPort, method, reqPath, { headers: { 'X-Admin-Token': adminToken, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body });
    let json = null; try { json = JSON.parse(r.body.toString('utf8')); } catch {}
    return { status: r.status, json, text: r.body.toString('utf8') };
  };
  await waitUntil(async () => { const r = await admin('GET', '/admin/state').catch(() => null); return r && r.status === 200; }, 15000, 'Bridge start');

  const resultPath = path.join(temp, 'result.json');
  const probePath = path.join(temp, 'probe.json');
  const scriptPath = path.join(temp, 'wv2-camera-test.js');
  const script = `(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    try {
      for (let i = 0; i < 300; i++) {
        if (window.EkspertizaDB && window.EkspertizaCamera && window.EkspertizaCamera.getState().started && typeof DASH === 'object' && typeof Nal === 'object') break;
        await sleep(100);
      }
      if (!window.EkspertizaCamera || !window.EkspertizaCamera.getState().started) throw new Error('camera integration did not start');
      try { const ds = document.getElementById('dSetup'); if (ds && ds.open) ds.close(); } catch (e) {}
      await EkspertizaDB.init();
      await Nal.put('1-24', { f_id_br: '1-24', f_korisnik: 'WEBVIEW TEST', f_model: 'VARTA TEST P0 60', f_d_prijem: '24.12.2026.' });
      renderDash();
      const o = DASH.map.get('1-24') || orderBy('1-24');
      if (!o) throw new Error('order not built');
      openOrder(o.key, 'EKSPERTIZA');
      for (let i = 0; i < 200; i++) {
        const st = window.EkspertizaCamera.getState();
        if (st.published && st.published.orderNo === '1-24') break;
        if (i === 1) { try { await window.EkspertizaCamera.tick(); } catch (e) {} }
        await sleep(100);
      }
      const st0 = window.EkspertizaCamera.getState();
      if (!st0.published || st0.published.orderNo !== '1-24') throw new Error('target not published: ' + JSON.stringify(st0));
      for (let i = 0; i < 500; i++) {
        const photos = await EkspertizaDB.getPhotos('nalog:1-24');
        if (photos.length) {
          const p = photos[0];
          const bin = atob(String(p.d || '').split(',')[1] || '');
          const bytes = new Uint8Array(bin.length);
          for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
          const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
          window.__EKS_TEST_RESULT = { ok: true, len: bytes.length, sha: h, w: p.w, h: p.h, orderNo: document.getElementById('f_id_br').value,
            href: location.href, state: window.EkspertizaCamera.getState(), photosInMemory: PHOTOS.length };
          return;
        }
        await sleep(100);
      }
      window.__EKS_TEST_RESULT = { ok: false, error: 'timeout waiting for IndexedDB photo', state: window.EkspertizaCamera.getState() };
    } catch (e) { window.__EKS_TEST_RESULT = { ok: false, error: String(e && e.stack || e) }; }
  })()`;
  await fsp.writeFile(scriptPath, script, 'utf8');

  launcher = spawnGui(['--root', app, '--state', state, '--config', cfg, '--port', String(port), '--no-desktop-shortcut', '--no-startup-update',
    '--bridge-url', `http://127.0.0.1:${adapterPort}`, '--bridge-data-dir', bridgeData, '--camera-token', cameraToken,
    '--webview2-probe', probePath, '--webview2-test-script', scriptPath, '--webview2-test-result', resultPath]);

  // Wait until the WebView2 page opened the saved order and the real Bridge has its target lease.
  const target = await waitUntil(async () => {
    if (fs.existsSync(resultPath)) {
      const r = JSON.parse(await fsp.readFile(resultPath, 'utf8'));
      if (r && r.ok === false) throw new Error('WebView2 test script failed early: ' + JSON.stringify(r));
    }
    const st = await admin('GET', '/admin/state');
    return st.json && st.json.activeTarget && st.json.activeTarget.orderNo === '1-24' ? st.json.activeTarget : null;
  }, 60000, 'WebView2 page target lease in real Bridge');
  assert.match(target.clientId, /^ekspertiza-launcher-/);

  // Pair and upload from a separate client identity (Android 1.0.0 protocol) into the real Bridge.
  const creds = makeCert(credsDir, 'phoneWv2');
  const offer = await admin('POST', '/admin/pairing/offer');
  const pair = await httpsReq(lanPort, 'POST', '/v1/pair', { headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: offer.json.token, deviceName: 'WebView2 Test Phone', clientCertPem: creds.cert }) });
  assert.equal(pair.status, 200, pair.body.toString('utf8'));
  const deviceId = JSON.parse(pair.body.toString('utf8')).deviceId;
  const photoId = 'webview2-photo-001'; const hash = sha256(SMALL_JPEG);
  const init = await httpsReq(lanPort, 'POST', '/v1/uploads', { cert: creds.cert, key: creds.key, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ photoId, size: SMALL_JPEG.length, sha256: hash, width: 320, height: 240, targetId: target.id, orderNo: '1-24' }) });
  assert.equal(init.status, 200, init.body.toString('utf8'));
  const put = await httpsReq(lanPort, 'PUT', `/v1/uploads/${photoId}?offset=0`, { cert: creds.cert, key: creds.key,
    headers: { 'Content-Type': 'application/octet-stream' }, body: SMALL_JPEG });
  assert.equal(put.status, 200, put.body.toString('utf8'));
  const comp = await httpsReq(lanPort, 'POST', `/v1/uploads/${photoId}/complete`, { cert: creds.cert, key: creds.key,
    headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(comp.status, 200, comp.body.toString('utf8'));
  assert.equal(JSON.parse(comp.body.toString('utf8')).state, 'unassigned', 'complete must wait for IndexedDB ACK');

  // Wait for the WebView2 page script result (verifies IndexedDB in the real WebView2 profile).
  let raw = null;
  for (let i = 0; i < 600; i++) {
    if (fs.existsSync(resultPath)) { raw = await fsp.readFile(resultPath, 'utf8'); break; }
    await sleep(100);
  }
  assert.ok(raw, 'WebView2 result file not produced');
  const res = JSON.parse(raw);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.len, SMALL_JPEG.length);
  assert.equal(res.sha, hash);
  assert.equal(res.w, 320); assert.equal(res.h, 240);
  assert.equal(res.orderNo, '1-24');
  assert.equal(res.href, `http://127.0.0.1:${port}/`, 'camera token must be removed from the visible URL');
  assert.equal(res.photosInMemory, 1);
  assert.equal(res.state.published.orderNo, '1-24');

  const st = await waitUntil(async () => {
    const r = await admin('GET', '/admin/state');
    const p = r.json.photos.find((x) => x.photoId === photoId);
    return p && p.state === 'assigned' && p.orderNo === '1-24' ? r.json : null;
  }, 15000, 'Bridge photo assigned after WebView2 commit + ACK');
  assert.equal(st.photos.find((x) => x.photoId === photoId).assignmentSource, 'ekspertiza_active_order');
  const bridgeSha = sha256(fs.readFileSync(path.join(bridgeData, 'photos', deviceId, photoId + '.jpg')));
  assert.equal(bridgeSha, hash);
});
