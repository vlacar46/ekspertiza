import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  PORT, PROJECT_ROOT, makeTemp, writeConfig, spawnServe, stopChild, waitPortFree, cleanTemp,
} from '../phase3/launcher-helpers.mjs';
import { BrowserSession } from '../support/browser.mjs';
import { seedFixture, waitAppReady } from '../support/app.mjs';

const GOLDEN_DIR = path.join(PROJECT_ROOT, 'tests', 'golden', 'outputs', 'small');
const GOLDEN_FULL_PATH = path.join(GOLDEN_DIR, 'Ekspertiza-v5-backup-2026-12-23.json');
const GOLDEN_NO_PHOTOS_PATH = path.join(GOLDEN_DIR, 'Ekspertiza-v5-backup-bez-fotografija-2026-12-23.json');
const GOLDEN_FULL_BUF = fs.readFileSync(GOLDEN_FULL_PATH);
const GOLDEN_FULL_TEXT = GOLDEN_FULL_BUF.toString('utf8');
const GOLDEN_NO_PHOTOS_BUF = fs.readFileSync(GOLDEN_NO_PHOTOS_PATH);

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function waitFor(fn, timeout = 15000, msg = 'condition', interval = 80) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(interval);
  }
  throw new Error('Timeout waiting for ' + msg + (lastErr ? ' :: ' + lastErr.message : ''));
}

function listFiles(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}
function listBackupJson(dir) {
  return listFiles(dir).filter((n) => /^Ekspertiza.*\.json$/i.test(n)).sort();
}
function listParts(dir) {
  return listFiles(dir).filter((n) => /^\.ekspertiza-backup-.*\.part$/i.test(n));
}

async function makeEnv(t, { config = {}, backupDirName = 'backups', extraArgs = [] } = {}) {
  const temp = await makeTemp('ekp-bk-');
  t.after(() => cleanTemp(temp));
  const state = path.join(temp, 'state');
  const backupDir = path.join(temp, backupDirName);
  const cfg = path.join(temp, 'launcher.config.json');
  const token = 'bk-' + crypto.randomBytes(12).toString('hex');
  await writeConfig(cfg, {
    UpdateManifestUrl: '', TrustedPublicKeyPath: '', StateDir: state, Port: PORT,
    BridgeUrl: 'http://127.0.0.1:9', BridgeDataDir: path.join(temp, 'bridge-data'),
    BackupDirectory: backupDir, AutoBackup: true, BackupKeep: 30, BackupIncludePhotos: true, BackupAutoRotate: true,
    ...config,
  });
  const common = [
    '--root', PROJECT_ROOT, '--state', state, '--config', cfg, '--port', String(PORT),
    '--no-desktop-shortcut', '--no-startup-update',
    '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data'),
    '--backup-token', token,
    '--backup-tick-ms', '200', '--backup-retry-seconds', '1', '--backup-timeout-seconds', '25',
    ...extraArgs,
  ];
  return { temp, state, backupDir, cfg, token, common };
}

async function startServer(t, env) {
  await waitPortFree(PORT, 5000);
  const serve = await spawnServe(env.common, { timeout: 25000 });
  assert.equal(serve.result.ok, true, JSON.stringify(serve.result));
  assert.equal(serve.result.code, 'listening', JSON.stringify(serve.result));
  t.after(async () => { try { await stopChild(serve.child); } catch {} try { await fsp.unlink(serve.resultPath); } catch {} await waitPortFree(PORT, 5000); });
  return serve;
}

async function stopServer(serve) {
  if (!serve) return;
  await stopChild(serve.child);
  try { await fsp.unlink(serve.resultPath); } catch {}
  await waitPortFree(PORT, 5000);
}

async function api(port, method, apiPath, { token, body = null, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h['X-Backup-Token'] = token;
  let b = body;
  if (body != null && typeof body !== 'string' && !Buffer.isBuffer(body)) {
    b = JSON.stringify(body);
    if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}${apiPath}`, { method, headers: h, body: b });
  } catch (e) {
    throw new Error(`API fetch failed ${method} ${apiPath}: ${e.message}`, { cause: e });
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

async function waitNextRequest(port, token, { excludeId = '', timeout = 12000 } = {}) {
  return await waitFor(async () => {
    const r = await api(port, 'GET', '/api/backup/next', { token });
    if (r.status === 200 && r.json && r.json.request && r.json.request.id && r.json.request.id !== excludeId) return r.json.request;
    return null;
  }, timeout, 'backup /next request');
}

async function uploadSnapshot(port, token, id, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/api/backup/upload?id=${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: { 'X-Backup-Token': token, 'Content-Type': 'application/json', ...headers },
      body: buf,
    });
  } catch (e) {
    throw new Error(`upload fetch failed id=${id}: ${e.message}`, { cause: e });
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

async function seedSmallAndOpen(page, token, hashSuffix = '') {
  const base = `http://127.0.0.1:${PORT}`;
  const serverLike = { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) };
  await seedFixture(page, serverLike, 'small');
  await page.navigate(`${base}/index.html#backup=${encodeURIComponent(token)}${hashSuffix}`);
  await waitAppReady(page, { timeout: 30000 });
}

async function waitAutoFile(backupDir, date = localDate()) {
  return await waitFor(async () => {
    const files = listBackupJson(backupDir).filter((n) => n.startsWith('Ekspertiza-auto-' + date + '_'));
    return files.length ? path.join(backupDir, files[0]) : null;
  }, 20000, 'auto backup file for ' + date);
}

function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); } catch {}
    const t = setTimeout(resolve, 2500);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  });
}

test('Launcher backup: first start creates one daily full v5 file; same-day restart skips; next day creates new; manual backup works', { timeout: 180000 }, async (t) => {
  const env = await makeEnv(t);
  let serve = await startServer(t, env);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;

  // 1) first start / first auto backup using real app exportSnapshot()
  await seedSmallAndOpen(page, env.token);
  const todayFile = await waitAutoFile(env.backupDir);
  const todayName = path.basename(todayFile);
  assert.match(todayName, /^Ekspertiza-auto-\d{4}-\d{2}-\d{2}_\d{6}\.json$/);
  const snapBuf = await fsp.readFile(todayFile);
  const snap = JSON.parse(snapBuf.toString('utf8'));
  assert.equal(snap.format, 'ekspertiza-backup');
  assert.equal(snap.version, 5);
  assert.equal(snap.photosIncluded, true);
  assert.ok(snap.kv.length >= 10, 'full kv snapshot');
  assert.ok(snap.kv.some((x) => x.key === 'nalozi' && x.value && x.value['12-26']), 'orders included');
  const photoRec = snap.photos.find((x) => x.key === 'nalog:12-26');
  assert.ok(photoRec && photoRec.photos.length === 2, 'photos included');
  assert.equal(await page.evaluate('location.hash'), '', 'backup token removed from URL hash');
  let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.status, 200);
  assert.equal(st.json.lastAutoSuccessDate, localDate());
  assert.equal(st.json.lastAttemptStatus, 'success');
  assert.equal(st.json.backupCount, 1);
  assert.equal(st.json.files[0].fileName, todayName);
  assert.deepEqual(listParts(env.backupDir), [], 'no temp files remain after success');
  const mtimeBefore = (await fsp.stat(todayFile)).mtimeMs;

  // 2) same-day restart: existing daily backup is recognized; no duplicate is created
  await stopServer(serve); serve = null;
  serve = await startServer(t, env);
  await page.navigate(`http://127.0.0.1:${PORT}/index.html#backup=${encodeURIComponent(env.token)}`);
  await waitAppReady(page, { timeout: 30000 });
  await sleep(1400);
  let autosToday = listBackupJson(env.backupDir).filter((n) => n.startsWith('Ekspertiza-auto-' + localDate() + '_'));
  assert.equal(autosToday.length, 1, 'same-day restart must not create a second automatic backup');
  assert.equal((await fsp.stat(todayFile)).mtimeMs, mtimeBefore, 'existing backup file untouched');

  // 3) next calendar day: rename today's file/state to yesterday, relaunch -> new today's backup is created
  await stopServer(serve); serve = null;
  await browser.close();
  const yDate = localDate(-1);
  const oldName = 'Ekspertiza-auto-' + yDate + '_120000.json';
  const oldPath = path.join(env.backupDir, oldName);
  await fsp.rename(todayFile, oldPath);
  const yTime = new Date(Date.now() - 24 * 3600 * 1000);
  await fsp.utimes(oldPath, yTime, yTime);
  const statePath = path.join(env.state, 'backup-state.json');
  const stateObj = JSON.parse(await fsp.readFile(statePath, 'utf8'));
  for (const k of ['lastSuccessDate', 'lastAutoSuccessDate']) stateObj[k] = yDate;
  for (const k of ['lastSuccessName', 'lastAutoSuccessName']) stateObj[k] = oldName;
  for (const k of ['lastSuccessPath', 'lastAutoSuccessPath']) stateObj[k] = oldPath;
  await fsp.writeFile(statePath, JSON.stringify(stateObj, null, 2), 'utf8');
  serve = await startServer(t, env);
  let browser2Session = null;
  try {
    browser2Session = await new BrowserSession({}).launch();
    const page2 = browser2Session.page;
    const base = `http://127.0.0.1:${PORT}`;
    await seedFixture(page2, { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) }, 'small');
    await page2.navigate(`${base}/index.html#backup=${encodeURIComponent(env.token)}`);
    await waitAppReady(page2, { timeout: 30000 });
    const newToday = await waitAutoFile(env.backupDir);
    assert.notEqual(newToday, oldPath);
    assert.ok(fs.existsSync(oldPath), 'yesterday backup retained');
    assert.equal(listBackupJson(env.backupDir).filter((n) => n.startsWith('Ekspertiza-auto-' + localDate() + '_')).length, 1);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastAutoSuccessDate, localDate());
    assert.equal(st.json.backupCount, 2);

    // 4) manual backup while app is open: immediate manual file with existing export format, auto state untouched
    const manual = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', includePhotos: true } });
    assert.equal(manual.status, 200, manual.text);
    assert.equal(manual.json.ok, true, manual.text);
    assert.match(manual.json.fileName, /^Ekspertiza-manual-\d{4}-\d{2}-\d{2}_\d{6}\.json$/);
    assert.equal(manual.json.kind, 'manual');
    assert.equal(manual.json.photosIncluded, true);
    assert.ok(manual.json.photoCount >= 2);
    const manualPath = path.join(env.backupDir, manual.json.fileName);
    assert.ok(fs.existsSync(manualPath), 'manual backup file exists');
    assert.equal(sha256(await fsp.readFile(manualPath)), manual.json.sha256, 'saved manual file SHA-256 matches upload hash');
    const manualSnap = JSON.parse(await fsp.readFile(manualPath, 'utf8'));
    assert.equal(manualSnap.format, 'ekspertiza-backup');
    assert.equal(manualSnap.version, 5);
    assert.equal(manualSnap.photosIncluded, true);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.backupCount, 3);
    assert.equal(st.json.lastAutoSuccessDate, localDate(), 'manual backup does not change daily automatic state');
    assert.equal(st.json.files.filter((f) => f.kind === 'auto').length, 2);
    assert.equal(st.json.files.filter((f) => f.kind === 'manual').length, 1);
  } finally {
    if (browser2Session) await browser2Session.close().catch(() => {});
  }
});

test('Launcher backup: failed upload is rejected and retried automatically; duplicate request/upload are rejected; integrity verified', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t);
  await startServer(t, env);
  const r0 = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  assert.equal(r0.status, 200, r0.text);
  const firstReq = await waitNextRequest(PORT, env.token);
  assert.equal(firstReq.kind, 'auto');

  // invalid/truncated upload: rejected, no final file, no temp file, failure recorded
  const bad = await uploadSnapshot(PORT, env.token, firstReq.id, '{"format":"ekspertiza-backup","version":5,"kv":');
  assert.equal(bad.status, 400, bad.text);
  assert.equal(bad.json.ok, false);
  assert.equal(bad.json.error.code, 'invalid_backup');
  assert.deepEqual(listBackupJson(env.backupDir), []);
  assert.deepEqual(listParts(env.backupDir), [], 'failed upload temp cleaned');
  let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.lastAttemptStatus, 'failed');
  assert.match(st.json.lastError, /JSON|format|kv/i);
  assert.match(st.json.nextExpectedText, /ponovni/i, 'retry scheduled: ' + st.json.nextExpectedText);

  // automatic retry (backup-retry-seconds=1, tick=200ms) creates a new request
  const retryReq = await waitNextRequest(PORT, env.token, { excludeId: firstReq.id, timeout: 8000 });
  assert.equal(retryReq.kind, 'auto');

  // while retry request is active: duplicate manual request and wrong id upload are rejected
  const dupWait = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: true } });
  assert.equal(dupWait.status, 409, dupWait.text);
  assert.equal(dupWait.json.code, 'busy');
  const dupAsync = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
  assert.equal(dupAsync.status, 409, dupAsync.text);
  const wrongId = await uploadSnapshot(PORT, env.token, 'wrong-request-id', GOLDEN_FULL_TEXT);
  assert.equal(wrongId.status, 409);
  assert.equal(wrongId.json.error.code, 'wrong-request');

  // valid upload for retry: exact bytes saved, hash and validation recorded
  const ok = await uploadSnapshot(PORT, env.token, retryReq.id, GOLDEN_FULL_BUF);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.ok, true);
  assert.match(ok.json.fileName, /^Ekspertiza-auto-/);
  const savedPath = path.join(env.backupDir, ok.json.fileName);
  const savedBuf = await fsp.readFile(savedPath);
  assert.ok(savedBuf.equals(GOLDEN_FULL_BUF), 'saved backup is byte-identical to uploaded export');
  assert.equal(sha256(savedBuf), ok.json.sha256);
  assert.equal(ok.json.kvEntries, 17);
  assert.equal(ok.json.photoRecords, 1);
  assert.equal(ok.json.photoCount, 2);
  assert.deepEqual(listParts(env.backupDir), []);
  st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.lastAttemptStatus, 'success');
  assert.equal(st.json.lastError, '');
  assert.equal(st.json.lastAutoSuccessDate, localDate());
  assert.match(st.json.nextExpectedText, /sutra/i);
  assert.equal(st.json.backupCount, 1);

  // duplicate notification/ready and duplicate upload do not create another backup or file
  const dupUpload = await uploadSnapshot(PORT, env.token, retryReq.id, GOLDEN_FULL_BUF);
  assert.equal(dupUpload.status, 409);
  assert.equal(dupUpload.json.error.code, 'no-active-request');
  await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  await sleep(900);
  const nextAfter = await api(PORT, 'GET', '/api/backup/next', { token: env.token });
  assert.equal(nextAfter.json.request, null, 'no duplicate auto request same day');
  assert.equal(listBackupJson(env.backupDir).length, 1);

  // auth/security boundary: missing/wrong token and foreign origin rejected
  const noTok = await api(PORT, 'GET', '/api/backup/status', { token: '' });
  assert.equal(noTok.status, 403);
  assert.equal(noTok.json.error.code, 'forbidden-token');
  const badTok = await api(PORT, 'GET', '/api/backup/status', { token: 'nope' });
  assert.equal(badTok.status, 403);
  const foreign = await api(PORT, 'GET', '/api/backup/status', { token: env.token, headers: { Origin: 'http://evil.example' } });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.json.error.code, 'forbidden-host');
});

test('Launcher backup: low disk reserve fails without partial files; settings change folder/disable auto/options and persist', { timeout: 120000 }, async (t) => {
  // low disk reserve: no export request is ever dispatched and manual request gets 507 disk_full
  const low = await makeEnv(t, { backupDirName: 'backups-low', extraArgs: ['--backup-free-reserve-mb', '1000000000'] });
  let lowServe = await startServer(t, low);
  await api(PORT, 'POST', '/api/backup/ready', { token: low.token, body: {} });
  await waitFor(async () => {
    const st = await api(PORT, 'GET', '/api/backup/status', { token: low.token });
    return st.json.lastAttemptStatus === 'failed' ? st.json : null;
  }, 8000, 'low disk failure status');
  let st = await api(PORT, 'GET', '/api/backup/status', { token: low.token });
  assert.equal(st.json.lastAttemptStatus, 'failed');
  assert.match(st.json.lastError, /prostora|disku/i);
  assert.deepEqual(listBackupJson(low.backupDir), []);
  assert.deepEqual(listParts(low.backupDir), []);
  const nextLow = await api(PORT, 'GET', '/api/backup/next', { token: low.token });
  assert.equal(nextLow.json.request, null, 'no request dispatched when disk reserve is insufficient');
  const manualLow = await api(PORT, 'POST', '/api/backup/request', { token: low.token, body: { kind: 'manual', wait: true } });
  assert.equal(manualLow.status, 507, manualLow.text);
  assert.equal(manualLow.json.ok, false);
  assert.equal(manualLow.json.code, 'disk_full');
  assert.deepEqual(listBackupJson(low.backupDir), []);
  await stopServer(lowServe); lowServe = null;

  // settings: disable auto -> ready does not dispatch request; then enable + change folder + options -> backup goes to new folder with no photos
  const env = await makeEnv(t, { backupDirName: 'backups-old' });
  const newDir = path.join(env.temp, 'backups-new');
  let serve = await startServer(t, env);
  const off = await api(PORT, 'POST', '/api/backup/settings', {
    token: env.token,
    body: { enabled: false, directory: newDir, keep: 5, includePhotos: false, autoRotate: false },
  });
  assert.equal(off.status, 200, off.text);
  assert.equal(off.json.settings.enabled, false);
  assert.equal(off.json.settings.directory, newDir);
  assert.equal(off.json.settings.keep, 5);
  assert.equal(off.json.settings.includePhotos, false);
  assert.equal(off.json.settings.autoRotate, false);
  const persisted = JSON.parse(await fsp.readFile(path.join(env.state, 'backup-settings.json'), 'utf8'));
  assert.deepEqual(persisted, { enabled: false, directory: newDir, keep: 5, includePhotos: false, autoRotate: false });
  await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  await sleep(1000);
  const nextDisabled = await api(PORT, 'GET', '/api/backup/next', { token: env.token });
  assert.equal(nextDisabled.json.request, null, 'disabled automatic backup must not dispatch');
  assert.deepEqual(listBackupJson(env.backupDir), [], 'old folder untouched');
  assert.deepEqual(listBackupJson(newDir), [], 'no auto backup while disabled');
  st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.match(st.json.nextExpectedText, /isključen/i);

  const on = await api(PORT, 'POST', '/api/backup/settings', {
    token: env.token,
    body: { enabled: true, directory: newDir, keep: 5, includePhotos: false, autoRotate: false },
  });
  assert.equal(on.status, 200, on.text);
  assert.equal(on.json.settings.enabled, true);
  const req = await waitNextRequest(PORT, env.token);
  assert.equal(req.includePhotos, false, 'request uses includePhotos=false setting');
  const up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_NO_PHOTOS_BUF);
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.ok, true);
  assert.equal(up.json.photosIncluded, false);
  const savedName = up.json.fileName;
  assert.ok(fs.existsSync(path.join(newDir, savedName)), 'new backup saved in changed folder');
  assert.deepEqual(listBackupJson(env.backupDir), [], 'old folder still untouched');
  const noPhotoSnap = JSON.parse(await fsp.readFile(path.join(newDir, savedName), 'utf8'));
  assert.equal(noPhotoSnap.photosIncluded, false);
  assert.deepEqual(noPhotoSnap.photos, []);
  st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.directory, newDir);
  assert.equal(st.json.backupCount, 1);

  // restart: settings persist and same-day folder change does not create a duplicate automatic backup
  await stopServer(serve); serve = null;
  serve = await startServer(t, env);
  const stRestart = await api(PORT, 'GET', '/api/backup/settings', { token: env.token });
  assert.equal(stRestart.json.settings.directory, newDir);
  assert.equal(stRestart.json.settings.keep, 5);
  assert.equal(stRestart.json.settings.includePhotos, false);
  assert.equal(stRestart.json.settings.autoRotate, false);
  await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  await sleep(1000);
  const nextAfter = await api(PORT, 'GET', '/api/backup/next', { token: env.token });
  assert.equal(nextAfter.json.request, null, 'same-day existing automatic backup prevents duplicate after folder change/restart');
  assert.equal(listBackupJson(newDir).length, 1);
});

test('Launcher backup: killed process mid-upload leaves no final file; restart cleans stale .part and preserves existing backups', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t, { backupDirName: 'backups-int' });
  await fsp.mkdir(env.backupDir, { recursive: true });
  const existingName = 'Ekspertiza-manual-2025-01-01_010101.json';
  const existingPath = path.join(env.backupDir, existingName);
  await fsp.copyFile(GOLDEN_FULL_PATH, existingPath);
  const existingHash = sha256(await fsp.readFile(existingPath));

  let serve = await startServer(t, env);
  await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  const req = await waitNextRequest(PORT, env.token);
  // build a valid large snapshot and send only half of its body, then kill the launcher process mid-upload
  const bigValue = 'X'.repeat(250 * 1024);
  const bigSnap = { format: 'ekspertiza-backup', version: 5, createdAt: new Date().toISOString(), photosIncluded: true, kv: [{ key: 'nalozi', value: { big: bigValue } }], photos: [] };
  const bigBuf = Buffer.from(JSON.stringify(bigSnap), 'utf8');
  await new Promise((resolve, reject) => {
    const sock = net.connect(PORT, '127.0.0.1', () => {
      const head = `POST /api/backup/upload?id=${encodeURIComponent(req.id)} HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nX-Backup-Token: ${env.token}\r\nContent-Type: application/json\r\nContent-Length: ${bigBuf.length}\r\nConnection: close\r\n\r\n`;
      sock.write(head);
      sock.write(bigBuf.subarray(0, Math.floor(bigBuf.length / 2)));
      setTimeout(resolve, 350);
    });
    sock.on('error', () => resolve());
    setTimeout(resolve, 1500);
  });
  await killTree(serve.child);
  try { await fsp.unlink(serve.resultPath); } catch {}
  await waitPortFree(PORT, 5000);
  const partsAfterKill = listParts(env.backupDir);
  assert.ok(partsAfterKill.length >= 1, 'killed upload leaves a temporary .part file, got: ' + JSON.stringify(listFiles(env.backupDir)));
  assert.deepEqual(listBackupJson(env.backupDir), [existingName], 'no invalid final backup created');

  // restart: stale .part cleaned, existing backup preserved; new valid backup succeeds afterwards
  serve = await startServer(t, env);
  assert.deepEqual(listParts(env.backupDir), [], 'stale .part cleaned on launcher start');
  assert.equal(sha256(await fsp.readFile(existingPath)), existingHash, 'existing manual backup untouched');
  await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  const req2 = await waitNextRequest(PORT, env.token);
  const up = await uploadSnapshot(PORT, env.token, req2.id, bigBuf);
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.ok, true);
  assert.equal(up.json.size, bigBuf.length);
  const files = listBackupJson(env.backupDir);
  assert.equal(files.length, 2, JSON.stringify(files));
  assert.ok(files.includes(existingName));
  assert.match(up.json.fileName, /^Ekspertiza-auto-/);
  const saved = await fsp.readFile(path.join(env.backupDir, up.json.fileName));
  assert.ok(saved.equals(bigBuf));
  assert.deepEqual(listParts(env.backupDir), []);
  const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.backupCount, 2);
  assert.equal(st.json.files.find((f) => f.fileName === existingName).kind, 'manual');
});

test('Launcher backup: real app with large photos/attachments exports complete valid snapshot', { timeout: 180000 }, async (t) => {
  const env = await makeEnv(t, { backupDirName: 'backups-large' });
  await startServer(t, env);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;
  const base = `http://127.0.0.1:${PORT}`;
  const serverLike = { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) };
  await seedFixture(page, serverLike, 'small');
  // Add large attachment data in kv and several large photos in IndexedDB before loading the app.
  const seeded = await page.evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('ekspertiza-v5'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const big = 'A'.repeat(700000);
    const attachments = [{ name: 'prilog-1.txt', data: big }, { name: 'prilog-2.txt', data: 'B'.repeat(500000) }];
    const photos = Array.from({ length: 7 }, (_, i) => ({ d: 'data:image/jpeg;base64,' + ('C'.repeat(1200000) + String(i)), w: 4000, h: 3000 }));
    await new Promise((res, rej) => {
      const tx = db.transaction(['podaci', 'fotografije'], 'readwrite');
      tx.objectStore('podaci').put({ key: 'dodatni_prilozi', value: attachments });
      tx.objectStore('fotografije').put({ key: 'nalog:12-26', photos, updated: 1797768000000 });
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
    });
    db.close();
    return { attachments: 2, photoItems: photos.length };
  })()`);
  assert.deepEqual(seeded, { attachments: 2, photoItems: 7 });
  await page.navigate(`${base}/index.html#backup=${encodeURIComponent(env.token)}`);
  await waitAppReady(page, { timeout: 45000 });
  const file = await waitAutoFile(env.backupDir);
  const buf = await fsp.readFile(file);
  assert.ok(buf.length > 8 * 1024 * 1024, 'large backup > 8 MB, got ' + buf.length);
  const snap = JSON.parse(buf.toString('utf8'));
  assert.equal(snap.format, 'ekspertiza-backup');
  assert.equal(snap.version, 5);
  assert.equal(snap.photosIncluded, true);
  const att = snap.kv.find((x) => x.key === 'dodatni_prilozi');
  assert.ok(att && att.value.length === 2 && att.value[0].data.length === 700000);
  const ph = snap.photos.find((x) => x.key === 'nalog:12-26');
  assert.ok(ph && ph.photos.length === 7 && ph.photos.every((p) => p.d.startsWith('data:image/jpeg;base64,')));
  const valid = await page.evaluate('(async () => EkspertizaDB.validateSnapshot(await EkspertizaDB.exportSnapshot(true)).ok)()');
  assert.equal(valid, true);
  const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.lastAttemptStatus, 'success');
  assert.equal(st.json.lastSize, buf.length);
  assert.equal(st.json.lastError, '');
  assert.deepEqual(listParts(env.backupDir), []);
});

test('Launcher backup: rotation keeps 30 auto backups and never touches manual/safety/existing; autoRotate=false and compatibility with existing backups', { timeout: 150000 }, async (t) => {
  const env = await makeEnv(t, { backupDirName: 'backups-rot' });
  await fsp.mkdir(env.backupDir, { recursive: true });
  const oldAutos = [];
  for (let i = 0; i < 35; i++) {
    const name = 'Ekspertiza-auto-2026-01-01_0000' + String(i).padStart(2, '0') + '.json';
    const p = path.join(env.backupDir, name);
    await fsp.copyFile(GOLDEN_FULL_PATH, p);
    const when = new Date(Date.UTC(2026, 0, 1, 0, i, 0));
    await fsp.utimes(p, when, when);
    oldAutos.push(name);
  }
  const manualName = 'Ekspertiza-manual-2025-05-05_050505.json';
  const safetyName = 'Ekspertiza-safety-2025-05-05_050505.json';
  const existingName = 'Ekspertiza-v5-backup-2026-12-23.json';
  await fsp.copyFile(GOLDEN_FULL_PATH, path.join(env.backupDir, manualName));
  await fsp.copyFile(GOLDEN_NO_PHOTOS_PATH, path.join(env.backupDir, safetyName));
  await fsp.copyFile(GOLDEN_FULL_PATH, path.join(env.backupDir, existingName));
  await fsp.writeFile(path.join(env.backupDir, 'unrelated.json'), '{"x":1}', 'utf8');

  let serve = await startServer(t, env);
  await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
  const req = await waitNextRequest(PORT, env.token);
  const up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.ok, true);
  const autos = listBackupJson(env.backupDir).filter((n) => n.startsWith('Ekspertiza-auto-'));
  assert.equal(autos.length, 30, 'auto rotation keeps exactly 30 (29 old + current)');
  assert.ok(autos.includes(up.json.fileName), 'current valid backup preserved');
  for (const kept of oldAutos.slice(6)) assert.ok(autos.includes(kept), 'newest old auto kept: ' + kept);
  for (const removed of oldAutos.slice(0, 6)) assert.ok(!autos.includes(removed), 'oldest auto rotated out: ' + removed);
  for (const untouched of [manualName, safetyName, existingName, 'unrelated.json']) assert.ok(fs.existsSync(path.join(env.backupDir, untouched)), 'not deleted: ' + untouched);
  let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.files.filter((f) => f.kind === 'manual').length, 1);
  assert.equal(st.json.files.filter((f) => f.kind === 'safety').length, 1);
  assert.equal(st.json.files.filter((f) => f.kind === 'existing').length, 1);
  assert.equal(st.json.files.filter((f) => f.kind === 'auto').length, 30);
  assert.equal(st.json.backupCount, 33, 'all Ekspertiza*.json listed, unrelated.json ignored');
  await stopServer(serve); serve = null;

  // autoRotate disabled: keep 3 but do not delete old auto backups
  const envNoRot = await makeEnv(t, { backupDirName: 'backups-norot', config: { BackupKeep: 3, BackupAutoRotate: false }, extraArgs: ['--backup-keep', '3', '--backup-no-rotate'] });
  await fsp.mkdir(envNoRot.backupDir, { recursive: true });
  const noRotOld = [];
  for (let i = 0; i < 5; i++) {
    const name = 'Ekspertiza-auto-2026-01-02_00000' + i + '.json';
    await fsp.copyFile(GOLDEN_FULL_PATH, path.join(envNoRot.backupDir, name));
    noRotOld.push(name);
  }
  await fsp.copyFile(GOLDEN_FULL_PATH, path.join(envNoRot.backupDir, manualName));
  const serveNoRot = await startServer(t, envNoRot);
  await api(PORT, 'POST', '/api/backup/ready', { token: envNoRot.token, body: {} });
  const reqNoRot = await waitNextRequest(PORT, envNoRot.token);
  const upNoRot = await uploadSnapshot(PORT, envNoRot.token, reqNoRot.id, GOLDEN_FULL_BUF);
  assert.equal(upNoRot.status, 200, upNoRot.text);
  const autosNoRot = listBackupJson(envNoRot.backupDir).filter((n) => n.startsWith('Ekspertiza-auto-'));
  assert.equal(autosNoRot.length, 6, 'autoRotate=false keeps all old automatic backups');
  for (const n of noRotOld) assert.ok(autosNoRot.includes(n));
  assert.ok(fs.existsSync(path.join(envNoRot.backupDir, manualName)));
  st = await api(PORT, 'GET', '/api/backup/status', { token: envNoRot.token });
  assert.equal(st.json.settings.autoRotate, false);
  assert.equal(st.json.settings.keep, 3);
  await stopServer(serveNoRot);

  // compatibility: existing valid automatic backup for today (with an invalid newer decoy) is recognized; no duplicate auto; manual still works
  const envCompat = await makeEnv(t, { backupDirName: 'backups-existing' });
  await fsp.mkdir(envCompat.backupDir, { recursive: true });
  const todayAuto = 'Ekspertiza-auto-' + localDate() + '_000001.json';
  await fsp.copyFile(GOLDEN_FULL_PATH, path.join(envCompat.backupDir, todayAuto));
  const decoy = 'Ekspertiza-auto-' + localDate() + '_000003.json';
  await fsp.writeFile(path.join(envCompat.backupDir, decoy), '{"format":"ekspertiza-backup"', 'utf8');
  const future = new Date(Date.now() + 5000); await fsp.utimes(path.join(envCompat.backupDir, decoy), future, future);
  await fsp.copyFile(GOLDEN_FULL_PATH, path.join(envCompat.backupDir, manualName));
  const serveCompat = await startServer(t, envCompat);
  await api(PORT, 'POST', '/api/backup/ready', { token: envCompat.token, body: {} });
  await sleep(1200);
  const nextCompat = await api(PORT, 'GET', '/api/backup/next', { token: envCompat.token });
  assert.equal(nextCompat.json.request, null, 'existing valid today auto backup recognized; invalid decoy ignored');
  st = await api(PORT, 'GET', '/api/backup/status', { token: envCompat.token });
  assert.equal(st.json.lastAutoSuccessDate, localDate());
  assert.equal(st.json.files.filter((f) => f.kind === 'auto').length, 2, 'existing valid + invalid decoy both listed as files, no new auto');
  assert.ok(!listBackupJson(envCompat.backupDir).some((n) => n !== todayAuto && n !== decoy && n.startsWith('Ekspertiza-auto-' + localDate() + '_')), 'no duplicate auto created');
  const manualCompat = await api(PORT, 'POST', '/api/backup/request', { token: envCompat.token, body: { kind: 'manual', wait: false } });
  assert.equal(manualCompat.status, 200, manualCompat.text);
  assert.equal(manualCompat.json.accepted, true);
  const mreq = await waitNextRequest(PORT, envCompat.token);
  const mup = await uploadSnapshot(PORT, envCompat.token, mreq.id, GOLDEN_FULL_BUF);
  assert.equal(mup.status, 200, mup.text);
  assert.match(mup.json.fileName, /^Ekspertiza-manual-/);
  assert.ok(fs.existsSync(path.join(envCompat.backupDir, todayAuto)), 'existing compatible auto backup untouched');
  await stopServer(serveCompat);
});

test('Launcher backup: restore entry opens existing Settings restore section with warning; launcher-created backup restores through existing app restore', { timeout: 150000 }, async (t) => {
  const env = await makeEnv(t, { backupDirName: 'backups-restore' });
  await startServer(t, env);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;
  const base = `http://127.0.0.1:${PORT}`;
  const serverLike = { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) };
  await seedFixture(page, serverLike, 'small');
  await page.navigate(`${base}/index.html#backup=${encodeURIComponent(env.token)}&restore=1`);
  await waitAppReady(page, { timeout: 30000 });
  await page.waitFor("document.getElementById('dSet')?.open && document.querySelector('#setTabs button.on')?.dataset.tab === 'podaci'", { timeout: 10000 });
  const intent = await page.evaluate(`({
    hash: location.hash,
    dSetOpen: document.getElementById('dSet').open,
    tab: document.querySelector('#setTabs button.on')?.dataset.tab || '',
    restoreVisible: !document.getElementById('bkRestore')?.closest('[data-pane]')?.hidden,
    toast: document.getElementById('toast')?.textContent || '',
    restoreFocused: document.activeElement && document.activeElement.id === 'bkRestore'
  })`);
  assert.equal(intent.hash, '', 'launcher backup/restore hash params consumed');
  assert.equal(intent.dSetOpen, true);
  assert.equal(intent.tab, 'podaci');
  assert.equal(intent.restoreVisible, true);
  assert.match(intent.toast, /Vraćanje backup-a/);
  assert.equal(intent.restoreFocused, true, 'restore button focused');

  const autoPath = await waitAutoFile(env.backupDir);
  const restoreSnap = JSON.parse(await fsp.readFile(autoPath, 'utf8'));
  for (const kv of restoreSnap.kv) {
    if (kv.key === 'ekspertiza_podesavanja_servisa') kv.value = { ...kv.value, naziv: 'RESTORE LAUNCHER TEST' };
  }
  restoreSnap.kv.push({ key: 'restore_marker', value: 'restored-from-launcher-backup' });
  const restoreText = JSON.stringify(restoreSnap);
  // Existing app restore code (validation + confirmation + camera suspend + saveImportedBackup + reload).
  const reloaded = new Promise((resolve) => {
    const off = page.conn.on('Page.loadEventFired', () => { clearTimeout(timer); off(); resolve(true); });
    const timer = setTimeout(() => { off(); resolve(false); }, 15000);
  });
  await page.evaluate(`(async () => {
    window.confirm = () => true;
    const file = new File([${JSON.stringify(restoreText)}], 'Ekspertiza-backup.json', { type: 'application/json' });
    await restoreFullBackup(file);
    return true;
  })()`);
  assert.equal(await reloaded, true, 'restore reloaded app');
  await waitAppReady(page, { timeout: 30000 });
  const restored = await page.evaluate(`(async () => ({
    naziv: (LS.get('ekspertiza_podesavanja_servisa', {}) || {}).naziv || '',
    marker: EkspertizaDB.peekLocal('restore_marker', null),
    orders: Object.keys(Nal.all()).length,
    photos: (await EkspertizaDB.getPhotos('nalog:12-26')).length
  }))()`);
  assert.equal(restored.naziv, 'RESTORE LAUNCHER TEST');
  assert.equal(restored.marker, 'restored-from-launcher-backup');
  assert.equal(restored.orders, 12);
  assert.equal(restored.photos, 2);
});
