// Physical Android 1.0.0 -> real Windows Bridge -> real Ekspertiza launcher/page -> IndexedDB -> ACK test.
// Requires a connected, already-paired Android test device and an existing local copy of the Phase 2
// bridge-data folder (it contains local pairing/material state and must never be committed).
// Required environment variables:
//   ANDROID_SERIAL (or EKS_TEST_SERIAL)  adb serial of the test device
//   CAMERA_TEST_HOST                     private LAN/RNDIS IPv4 address of the PC
//   CAMERA_PHASE2_BRIDGE_DATA            path to the local Phase 2 bridge-data copy
// Optional environment variables:
//   CAMERA_TEST_PORT (default 9443), CAMERA_TEST_ADAPTER_PORT (default port+100)
//   CAMERA_E2E_EVIDENCE (default camera/artifacts/real-phone-e2e; ignored by Git)
//   DOTNET_EXE, ADB_EXE
// Run manually from the repository root after stopping other launcher tests:
//   node camera/tests/real-phone-e2e.mjs
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAMERA = path.resolve(HERE, '..');
const WORK = path.resolve(CAMERA, '..');
const DOTNET = process.env.DOTNET_EXE || path.join(os.homedir(), '.dotnet', 'dotnet.exe');
const ADB = process.env.ADB_EXE || (process.platform === 'win32' && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe')
  : 'adb');
const BRIDGE_DLL = path.join(CAMERA, 'bridge', 'EkspertizaCameraBridge', 'bin', 'Release', 'net10.0-windows', 'EkspertizaCameraBridge.dll');
const LAUNCHER = path.join(WORK, 'launcher', 'bin', 'EkspertizaLauncher.exe');
const PHASE2_DATA = path.resolve(String(process.env.CAMERA_PHASE2_BRIDGE_DATA || '').trim() || path.join(os.tmpdir(), '__missing_phase2_bridge_data__'));
const EVIDENCE = path.resolve(process.env.CAMERA_E2E_EVIDENCE || path.join(CAMERA, 'artifacts', 'real-phone-e2e'));
const HOST = String(process.env.CAMERA_TEST_HOST || '').trim();
const LAN_PORT = Number(process.env.CAMERA_TEST_PORT || 9443);
const ADAPTER_PORT = Number(process.env.CAMERA_TEST_ADAPTER_PORT || (LAN_PORT + 100));
const DEVICE_ID = String(process.env.ANDROID_SERIAL || process.env.EKS_TEST_SERIAL || '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

const { BrowserSession } = await import(pathToFileURL(path.join(WORK, 'tests', 'support', 'browser.mjs')).href);
const { prepareDeterministicPage, seedFixture, waitAppReady } = await import(pathToFileURL(path.join(WORK, 'tests', 'support', 'app.mjs')).href);

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function waitUntil(fn, timeout, msg) {
  const end = Date.now() + timeout; let lastErr = null;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; } await sleep(150); }
  throw new Error('Timeout: ' + msg + (lastErr ? ' :: ' + lastErr.message : ''));
}
function httpsReq(port, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const buf = body == null ? null : Buffer.from(body);
    const h = { ...headers }; if (buf && !('Content-Length' in h)) h['Content-Length'] = buf.length;
    const req = https.request({ host: '127.0.0.1', port, method, path: reqPath, rejectUnauthorized: false, agent: false, headers: h }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject); req.setTimeout(30000, () => req.destroy(new Error('https timeout')));
    if (buf) req.write(buf); req.end();
  });
}
async function admin(adminToken, method, p, obj = null) {
  const body = obj == null ? null : JSON.stringify(obj);
  const r = await httpsReq(LAN_PORT, method, p, { 'X-Admin-Token': adminToken, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body);
  let json = null; try { json = JSON.parse(r.body.toString('utf8')); } catch {}
  return { status: r.status, json, text: r.body.toString('utf8') };
}
function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    setTimeout(resolve, 1500);
  });
}
function adb(args, opts = {}) {
  const o = { maxBuffer: 64 * 1024 * 1024, timeout: opts.timeout || 30000 };
  if (!opts.binary) o.encoding = 'utf8';
  return spawnSync(ADB, ['-s', DEVICE_ID, ...args], o);
}
function adbShell(cmd) { return adb(['shell', cmd]); }
function uiDump() {
  const r = adb(['exec-out', 'uiautomator', 'dump', '/dev/tty']);
  const s = String(r.stdout || '');
  const i = s.indexOf('<?xml'), j = s.indexOf('</hierarchy>');
  if (i < 0 || j < 0) throw new Error('uiautomator dump failed: ' + s.slice(0, 300));
  return s.slice(i, j + 12);
}
function nodes(ui) {
  const out = [];
  const re = /<node\b([^>]*)>/g; let m;
  while ((m = re.exec(ui))) {
    const attrs = {};
    const ar = /([A-Za-z0-9_-]+)="([^"]*)"/g; let a;
    while ((a = ar.exec(m[1]))) attrs[a[1]] = a[2];
    out.push(attrs);
  }
  return out;
}
function findBounds(ui, pred, label) {
  const n = nodes(ui).find(pred);
  if (!n) throw new Error('UI node not found: ' + label + '\n' + nodes(ui).filter((x) => x.text || x['content-desc']).map((x) => `${x.class} text=${x.text} desc=${x['content-desc']}`).join('\n'));
  const m = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(n.bounds || '');
  if (!m) throw new Error('Bad bounds for ' + label + ': ' + n.bounds);
  return { x: Math.round((+m[1] + +m[3]) / 2), y: Math.round((+m[2] + +m[4]) / 2), raw: n.bounds };
}

async function main() {
  if (!process.env.CAMERA_PHASE2_BRIDGE_DATA) throw new Error('CAMERA_PHASE2_BRIDGE_DATA env var is required (local Phase 2 bridge-data copy; never commit it).');
  if (!HOST) throw new Error('CAMERA_TEST_HOST env var is required (the PC host/IP the test phone connects to).');
  if (!DEVICE_ID) throw new Error('ANDROID_SERIAL (or EKS_TEST_SERIAL) env var is required.');
  for (const p of [BRIDGE_DLL, LAUNCHER, PHASE2_DATA]) { if (!fs.existsSync(p)) throw new Error('Missing required path: ' + p); }
  if (path.isAbsolute(ADB) && !fs.existsSync(ADB)) throw new Error('ADB executable not found: ' + ADB);
  await fsp.mkdir(EVIDENCE, { recursive: true });
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ekp-real-phone-'));
  const bridgeData = path.join(temp, 'bridge-data');
  await fsp.cp(PHASE2_DATA, bridgeData, { recursive: true });
  const adminToken = 'real-phone-admin-' + crypto.randomBytes(12).toString('hex');
  const cameraToken = 'real-phone-camera-' + crypto.randomBytes(24).toString('hex');
  const launcherPort = await freePort();
  const launcherState = path.join(temp, 'launcher-state');

  // Ensure phone is reachable and awake.
  const devs = adb(['devices', '-l']);
  const devOut = String(devs.stdout || '');
  if (!devOut.includes(DEVICE_ID) || !/\bdevice\b/.test(devOut)) throw new Error('Test phone not connected: ' + devOut);
  adbShell('input keyevent KEYCODE_WAKEUP');

  const bridge = spawn(DOTNET, [BRIDGE_DLL, '--headless', '--data-dir', bridgeData, '--port', String(LAN_PORT), '--adapter-port', String(ADAPTER_PORT),
    '--host', HOST + ',127.0.0.1', '--no-mdns', '--admin-token', adminToken, '--target-lease-seconds', '15', '--claim-lease-seconds', '15'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let bridgeErr = ''; bridge.stderr.on('data', (d) => { bridgeErr += d.toString(); }); bridge.stdout.on('data', (d) => { bridgeErr += d.toString(); });
  let launcher = null, browser = null;
  try {
    await waitUntil(async () => { const r = await admin(adminToken, 'GET', '/admin/state').catch(() => null); return r && r.status === 200; }, 15000, 'real Bridge start');
    const resultFile = path.join(temp, 'launcher-result.json');
    launcher = spawn(LAUNCHER, ['--serve', '--root', WORK, '--state', launcherState, '--port', String(launcherPort), '--no-desktop-shortcut', '--no-startup-update',
      '--bridge-url', `http://127.0.0.1:${ADAPTER_PORT}`, '--bridge-data-dir', bridgeData, '--camera-token', cameraToken, '--result', resultFile], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    await waitUntil(() => fs.existsSync(resultFile), 15000, 'launcher serve start');
    const result = JSON.parse(await fsp.readFile(resultFile, 'utf8'));
    if (!result.ok) throw new Error('Launcher failed: ' + JSON.stringify(result));

    browser = await new BrowserSession({}).launch();
    const page = browser.page;
    await prepareDeterministicPage(page, { freeze: false });
    const origin = `http://127.0.0.1:${launcherPort}`;
    const serverLike = { origin, url: (p = '/') => origin + (p.startsWith('/') ? p : '/' + p) };
    await seedFixture(page, serverLike, 'small');
    await page.navigate(`${origin}/index.html#camera=${cameraToken}`);
    await waitAppReady(page);
    await page.waitFor('!!(window.EkspertizaCamera && window.EkspertizaCamera.getState().started)', { timeout: 12000 });
    await page.evaluate(`(() => { const o = DASH.map.get('1-24') || orderBy('1-24'); openOrder(o.key, 'EKSPERTIZA'); })()`);
    const target = await waitUntil(async () => { const st = await admin(adminToken, 'GET', '/admin/state'); return st.json && st.json.activeTarget && st.json.activeTarget.orderNo === '1-24' ? st.json.activeTarget : null; }, 15000, 'page target lease in Bridge');
    if (!/^ekspertiza-launcher-/.test(target.clientId)) throw new Error('Unexpected target owner: ' + target.clientId);
    const before = await admin(adminToken, 'GET', '/admin/state');
    const baselineIds = new Set(before.json.photos.map((p) => p.photoId));

    // Drive the real installed Android 1.0.0 app: start -> home -> camera -> shutter.
    adbShell('am force-stop com.ekspertizacamera.poc');
    adbShell('am start -n com.ekspertizacamera.poc/.MainActivity');
    await sleep(4500);
    let ui = uiDump(); await fsp.writeFile(path.join(EVIDENCE, 'phone-home-before-capture.xml'), ui, 'utf8');
    let shutter = null;
    for (let attempt = 0; attempt < 8 && !shutter; attempt++) {
      const cameraIcon = findBounds(ui, (n) => /Otvori kameru i fotografi/.test(n['content-desc'] || ''), 'Otvori kameru i fotografiši');
      adbShell(`input tap ${cameraIcon.x} ${cameraIcon.y}`);
      for (let i = 0; i < 12; i++) {
        await sleep(300);
        ui = uiDump();
        if (ui.includes('Snimi fotografiju')) { shutter = findBounds(ui, (n) => /Snimi fotografiju/.test(n['content-desc'] || ''), 'Snimi fotografiju'); break; }
      }
      if (!shutter) await sleep(500);
    }
    if (!shutter) throw new Error('Camera screen with shutter did not open');
    await fsp.writeFile(path.join(EVIDENCE, 'phone-camera-screen.xml'), ui, 'utf8');
    adbShell(`input tap ${shutter.x} ${shutter.y}`);

    const assigned = await waitUntil(async () => {
      const st = await admin(adminToken, 'GET', '/admin/state');
      const p = st.json.photos.find((x) => !baselineIds.has(x.photoId));
      return p && p.state === 'assigned' ? { photo: p, state: st.json } : null;
    }, 40000, 'real phone photo assigned in Bridge/IndexedDB');
    const photo = assigned.photo.photoId, deviceId = assigned.photo.deviceId;
    if (assigned.photo.orderNo !== '1-24') throw new Error('Assigned to wrong order: ' + assigned.photo.orderNo);
    const idx = await page.evaluate(`(async () => {
      const photos = await EkspertizaDB.getPhotos('nalog:1-24');
      const out = [];
      for (const p of photos) {
        const bin = atob(String(p.d || '').split(',')[1] || '');
        const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
        out.push({ sha: h, len: bytes.length, w: p.w, h: p.h, sourceId: p.sourceId, source: p.source });
      }
      return { photos: out, key: photoKey(), count: PHOTOS.length };
    })()`);
    const targetEntry = idx.photos.find((p) => p.sourceId === `${deviceId}:${photo}`);
    if (!targetEntry) throw new Error('Photo not found in IndexedDB nalog:1-24: ' + JSON.stringify(idx));
    const bridgeFile = path.join(bridgeData, 'photos', deviceId, photo + '.jpg');
    const bridgeBytes = await fsp.readFile(bridgeFile);
    const adbPhoto = adb(['exec-out', 'run-as', 'com.ekspertizacamera.poc', 'cat', `files/photos/${photo}.jpg`], { binary: true });
    const phoneBytes = Buffer.isBuffer(adbPhoto.stdout) ? adbPhoto.stdout : Buffer.from(adbPhoto.stdout || '');
    if (phoneBytes.length !== bridgeBytes.length) throw new Error(`Phone/Bridge byte length mismatch: ${phoneBytes.length} vs ${bridgeBytes.length}`);
    const phoneSha = sha256(phoneBytes), bridgeSha = sha256(bridgeBytes);
    if (phoneSha !== bridgeSha || bridgeSha !== targetEntry.sha) throw new Error(`SHA chain mismatch phone=${phoneSha} bridge=${bridgeSha} idb=${targetEntry.sha}`);
    if (targetEntry.len !== bridgeBytes.length) throw new Error('IndexedDB byte length mismatch');

    // Phone UI after upload: back to home, confirm connected + active order in real UI.
    adbShell('input keyevent 4');
    await sleep(1500);
    ui = uiDump(); await fsp.writeFile(path.join(EVIDENCE, 'phone-home-after-upload.xml'), ui, 'utf8');
    const textNodes = nodes(ui).map((n) => n.text || '').filter(Boolean);
    const connected = textNodes.some((t) => /Povezano sa računarom/.test(t));
    const showOrder = textNodes.some((t) => /1-24/.test(t));
    if (!connected || !showOrder) throw new Error('Phone home UI did not show connected + order 1-24: ' + JSON.stringify(textNodes));
    // Screenshot as visual evidence.
    const shot = adb(['exec-out', 'screencap', '-p'], { binary: true });
    if (Buffer.isBuffer(shot.stdout) && shot.stdout.length > 8) await fsp.writeFile(path.join(EVIDENCE, 'phone-home-after-upload.png'), shot.stdout);

    const phoneStatus = await httpsReq(LAN_PORT, 'GET', `/v1/uploads/${photo}`, {});
    const finalState = await admin(adminToken, 'GET', '/admin/state');
    await fsp.writeFile(path.join(EVIDENCE, 'bridge-state-after-phone-upload.json'), JSON.stringify(finalState.json, null, 2), 'utf8');
    await fsp.writeFile(path.join(EVIDENCE, 'indexeddb-summary.json'), JSON.stringify(idx, null, 2), 'utf8');
    await fsp.writeFile(path.join(EVIDENCE, 'sha256-phone-bridge-indexeddb.txt'), [
      'Real Android test device (Ekspertiza Camera 1.0.0) -> real Bridge 1.1.0 -> real Ekspertiza 5.2.0 launcher/page -> IndexedDB -> ACK',
      `orderNo: 1-24`,
      `photoId: ${photo}`,
      `deviceId: ${deviceId}`,
      `phone bytes: ${phoneBytes.length}`,
      `bridge bytes: ${bridgeBytes.length}`,
      `indexeddb bytes: ${targetEntry.len}`,
      `phone sha256: ${phoneSha}`,
      `bridge sha256: ${bridgeSha}`,
      `indexeddb sha256: ${targetEntry.sha}`,
      `dimensions: ${targetEntry.w}x${targetEntry.h}`,
      `assigned-order: ${assigned.photo.orderNo}`,
      `assignmentSource: ${assigned.photo.assignmentSource}`,
      `phone-home-connected: ${connected}`,
      `phone-home-order-visible: ${showOrder}`,
      '',
    ].join('\n'), 'utf8');
    // Optional legacy phone status check (phone client not required to respond here).
    console.log(JSON.stringify({ ok: true, photoId: photo, deviceId, bytes: phoneBytes.length, sha256: phoneSha, orderNo: assigned.photo.orderNo, indexedDbPhotos: idx.photos.length, phoneUiConnected: connected, phoneUiOrder: showOrder }, null, 2));
  } catch (e) {
    await fsp.writeFile(path.join(EVIDENCE, 'failure.log'), String(e && e.stack || e) + '\n--- bridge output ---\n' + bridgeErr, 'utf8').catch(() => {});
    throw e;
  } finally {
    try { if (browser) await browser.close(); } catch {}
    await killTree(launcher); await killTree(bridge);
    try { await fsp.rm(temp, { recursive: true, force: true }); } catch {}
  }
}

await main();
