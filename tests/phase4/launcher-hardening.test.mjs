import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  EXE, PORT, PROJECT_ROOT, makeTemp, createApp, writeConfig, spawnServe, stopChild, waitPortFree, cleanTemp,
} from '../phase3/launcher-helpers.mjs';
import { BrowserSession } from '../support/browser.mjs';
import { seedFixture, waitAppReady } from '../support/app.mjs';

const GOLDEN_DIR = path.join(PROJECT_ROOT, 'tests', 'golden', 'outputs', 'small');
const GOLDEN_FULL_PATH = path.join(GOLDEN_DIR, 'Ekspertiza-v5-backup-2026-12-23.json');
const GOLDEN_FULL_BUF = fs.readFileSync(GOLDEN_FULL_PATH);
const GOLDEN_NO_PHOTOS_PATH = path.join(GOLDEN_DIR, 'Ekspertiza-v5-backup-bez-fotografija-2026-12-23.json');
const GOLDEN_NO_PHOTOS_BUF = fs.readFileSync(GOLDEN_NO_PHOTOS_PATH);

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function waitFor(fn, timeout = 15000, msg = 'condition', interval = 80) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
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
function setReadOnly(file, readOnly) {
  fs.chmodSync(file, readOnly ? 0o444 : 0o666);
}
function readJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function makeEnv(t, { config = {}, backupDirName = 'backups', extraArgs = [] } = {}) {
  const temp = await makeTemp('ekp-hard-');
  t.after(() => cleanTemp(temp));
  const state = path.join(temp, 'state');
  const backupDir = path.join(temp, backupDirName);
  const cfg = path.join(temp, 'launcher.config.json');
  const token = 'hard-' + crypto.randomBytes(12).toString('hex');
  await writeConfig(cfg, {
    UpdateManifestUrl: '', TrustedPublicKeyPath: '', StateDir: state, Port: PORT,
    BridgeUrl: 'http://127.0.0.1:9', BridgeDataDir: path.join(temp, 'bridge-data'),
    BackupDirectory: backupDir, AutoBackup: false, BackupKeep: 30, BackupIncludePhotos: true, BackupAutoRotate: true,
    ...config,
  });
  const common = [
    '--root', PROJECT_ROOT, '--state', state, '--config', cfg, '--port', String(PORT),
    '--no-desktop-shortcut', '--no-startup-update',
    '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data'),
    '--backup-token', token, '--backup-tick-ms', '200', '--backup-retry-seconds', '1', '--backup-timeout-seconds', '25',
    '--backup-session-stale-ms', '60000',
    ...extraArgs,
  ];
  return { temp, state, backupDir, cfg, token, common };
}

async function startServerWith(t, args) {
  await waitPortFree(PORT, 5000);
  const serve = await spawnServe(args, { timeout: 25000 });
  assert.equal(serve.result.ok, true, JSON.stringify(serve.result));
  assert.equal(serve.result.code, 'listening', JSON.stringify(serve.result));
  t.after(async () => {
    try { await stopChild(serve.child); } catch {}
    try { await fsp.unlink(serve.resultPath); } catch {}
    await waitPortFree(PORT, 5000);
  });
  return serve;
}
async function startServer(t, env) {
  return await startServerWith(t, env.common);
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
  const res = await fetch(`http://127.0.0.1:${port}${apiPath}`, { method, headers: h, body: b });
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
  const res = await fetch(`http://127.0.0.1:${port}/api/backup/upload?id=${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'X-Backup-Token': token, 'Content-Type': 'application/json', ...headers },
    body: buf,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

async function createManualRequest(env, { wait = false } = {}) {
  const r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait } });
  assert.equal(r.status, 200, r.text);
  if (wait) return r;
  assert.equal(r.json.accepted, true, r.text);
  const req = await waitNextRequest(PORT, env.token);
  assert.equal(req.id, r.json.id);
  return req;
}

function waitExit(child, timeout = 15000) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve(child ? child.exitCode : null);
    const timer = setTimeout(() => resolve(null), timeout);
    child.once('exit', (code) => { clearTimeout(timer); resolve(code); });
  });
}

function trickleUpload(port, token, id, totalLen, { intervalMs = 120, maxMs = 12000 } = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    const chunks = [];
    let done = false;
    let timer = null;
    let timeout = null;
    let sock;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearInterval(timer);
      if (timeout) clearTimeout(timeout);
      const text = Buffer.concat(chunks).toString('utf8');
      let status = 0, json = null;
      const m = /^HTTP\/1\.1 (\d+)/.exec(text);
      if (m) status = Number(m[1]);
      const idx = text.indexOf('\r\n\r\n');
      if (idx >= 0) { try { json = JSON.parse(text.slice(idx + 4)); } catch {} }
      resolve({ status, json, text, elapsed: Date.now() - start });
    };
    sock = net.connect(port, '127.0.0.1', () => {
      const head = `POST /api/backup/upload?id=${encodeURIComponent(id)} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-Backup-Token: ${token}\r\nContent-Type: application/json\r\nContent-Length: ${totalLen}\r\nConnection: close\r\n\r\n`;
      try {
        sock.write(head);
        sock.write('{');
        let sent = 1;
        timer = setInterval(() => {
          if (done) return;
          if (sent >= totalLen) return;
          try { sock.write(' '); sent++; } catch {}
        }, intervalMs);
      } catch {}
    });
    sock.on('data', (d) => { chunks.push(d); });
    sock.on('close', finish);
    sock.on('error', () => {});
    timeout = setTimeout(() => { try { sock.destroy(); } catch {} finish(); }, maxMs);
  });
}

// ============================== M1 / M2 ==============================

test('M1 persistence errors propagate and atomic writes preserve previous settings/state; M2 disable works with unavailable folder', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t);
  const serve = await startServer(t, env);
  const settingsPath = path.join(env.state, 'backup-settings.json');
  const statePath = path.join(env.state, 'backup-state.json');
  let roSettings = false, roState = false;
  try {
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });

    // Successful settings update creates the file.
    let r = await api(PORT, 'POST', '/api/backup/settings', {
      token: env.token,
      body: { enabled: false, directory: env.backupDir, keep: 4, includePhotos: true, autoRotate: true },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.settings.keep, 4);
    const oldSettingsText = await fsp.readFile(settingsPath, 'utf8');

    // M1: read-only settings target makes atomic replace fail; error propagates and previous in-memory/file settings stay intact.
    setReadOnly(settingsPath, true); roSettings = true;
    r = await api(PORT, 'POST', '/api/backup/settings', {
      token: env.token,
      body: { enabled: true, directory: env.backupDir, keep: 9, includePhotos: false, autoRotate: false },
    });
    assert.equal(r.status, 500, r.text);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.error.code, 'settings_save_failed');
    assert.equal(await fsp.readFile(settingsPath, 'utf8'), oldSettingsText, 'old settings file must remain intact after failed atomic replace');
    assert.equal(listFiles(env.state).filter((n) => n.includes('.tmp-')).length, 0, 'no temp settings file left behind');
    const settingsAfterFail = await api(PORT, 'GET', '/api/backup/settings', { token: env.token });
    assert.equal(settingsAfterFail.status, 200);
    assert.equal(settingsAfterFail.json.settings.enabled, false);
    assert.equal(settingsAfterFail.json.settings.keep, 4);
    assert.equal(settingsAfterFail.json.settings.includePhotos, true);
    setReadOnly(settingsPath, false); roSettings = false;

    // M2: disabling/keeping disabled must succeed even when the chosen/old folder is unavailable (path component is a file).
    const blocked = path.join(env.temp, 'blocked-parent');
    await fsp.writeFile(blocked, 'not a directory', 'utf8');
    const invalidDir = path.join(blocked, 'nested-backups');
    r = await api(PORT, 'POST', '/api/backup/settings', {
      token: env.token,
      body: { enabled: false, directory: invalidDir, keep: 5, includePhotos: true, autoRotate: true },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.settings.enabled, false);
    assert.equal(r.json.settings.directory, invalidDir);
    assert.equal(readJsonFile(settingsPath).enabled, false);
    assert.equal(readJsonFile(settingsPath).directory, invalidDir);
    // Enabling with an invalid folder must still be rejected and keep the persisted disabled settings unchanged.
    const disabledText = await fsp.readFile(settingsPath, 'utf8');
    r = await api(PORT, 'POST', '/api/backup/settings', {
      token: env.token,
      body: { enabled: true, directory: invalidDir, keep: 5 },
    });
    assert.equal(r.status, 409, r.text);
    assert.equal(r.json.error.code, 'invalid-settings');
    assert.equal(await fsp.readFile(settingsPath, 'utf8'), disabledText);
    // Return to a usable disabled configuration for the state tests.
    r = await api(PORT, 'POST', '/api/backup/settings', {
      token: env.token,
      body: { enabled: false, directory: env.backupDir, keep: 4, includePhotos: true, autoRotate: true },
    });
    assert.equal(r.status, 200, r.text);

    // Baseline successful manual backup so state/backup files exist.
    let req = await createManualRequest(env);
    let up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
    assert.equal(up.status, 200, up.text);
    const baselineName = up.json.fileName;
    const baselinePath = path.join(env.backupDir, baselineName);
    const baselineHash = sha256(await fsp.readFile(baselinePath));
    const committedStateText = await fsp.readFile(statePath, 'utf8');
    assert.equal(readJsonFile(statePath).lastSuccessName, baselineName);

    // M1: read-only state target prevents starting a new request; error propagates, old state unchanged, no active request.
    setReadOnly(statePath, true); roState = true;
    r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 500, r.text);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.code, 'state_save_failed');
    assert.equal(await fsp.readFile(statePath, 'utf8'), committedStateText, 'state file unchanged when start state cannot be saved');
    assert.equal(listFiles(env.state).filter((n) => n.includes('.tmp-')).length, 0, 'no temp state file left behind');
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastSuccessName, baselineName);
    assert.equal(st.json.backupCount, 1);
    assert.equal((await api(PORT, 'GET', '/api/backup/next', { token: env.token })).json.request, null);

    // M1: failure to save success state after upload must not report success or leave an orphan final/journal; previous file stays.
    setReadOnly(statePath, false); roState = false;
    req = await createManualRequest(env);
    const runningStateText = await fsp.readFile(statePath, 'utf8');
    assert.equal(readJsonFile(statePath).lastAttemptStatus, 'running');
    setReadOnly(statePath, true); roState = true;
    up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
    assert.equal(up.status, 500, up.text);
    assert.equal(up.json.ok, false);
    assert.equal(up.json.error.code, 'state_save_failed');
    assert.equal(await fsp.readFile(statePath, 'utf8'), runningStateText, 'state file preserved when success state cannot be saved');
    assert.deepEqual(listBackupJson(env.backupDir), [baselineName], 'uncommitted final archive must be removed');
    assert.deepEqual(listParts(env.backupDir), []);
    assert.equal(fs.existsSync(path.join(env.state, 'backup-journal.json')), false, 'journal cleaned after failed finalization');
    assert.equal(sha256(await fsp.readFile(baselinePath)), baselineHash);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.running, false);
    assert.notEqual(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastSuccessName, baselineName);
    assert.equal(st.json.backupCount, 1);
    setReadOnly(statePath, false); roState = false;

    // State becomes writable again: next manual backup succeeds while preserving the old baseline.
    req = await createManualRequest(env);
    up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.ok, true);
    assert.equal(listBackupJson(env.backupDir).length, 2);
    assert.equal(sha256(await fsp.readFile(baselinePath)), baselineHash);
    assert.equal(readJsonFile(statePath).lastSuccessName, up.json.fileName);
  } finally {
    if (roSettings) { try { setReadOnly(settingsPath, false); } catch {} }
    if (roState) { try { setReadOnly(statePath, false); } catch {} }
    await stopServer(serve);
  }
});

// ============================== M5 ==============================

test('M5 absolute upload timeout applies to trickle read/waiter, validation and finalization with clean .part/final files', { timeout: 120000 }, async (t) => {
  // A) Trickle upload + waiter: absolute deadline expires even while bytes keep arriving.
  {
    const env = await makeEnv(t, { extraArgs: ['--backup-upload-timeout-seconds', '1'] });
    const serve = await startServer(t, env);
    try {
      await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
      const waitPromise = api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: true } });
      const req = await waitNextRequest(PORT, env.token);
      const tricklePromise = trickleUpload(PORT, env.token, req.id, GOLDEN_FULL_BUF.length);
      const [waitRes, upRes] = await Promise.all([waitPromise, tricklePromise]);
      assert.equal(upRes.status, 408, upRes.text);
      assert.equal(upRes.json.ok, false);
      assert.equal(upRes.json.error.code, 'upload_timeout');
      assert.equal(waitRes.status, 408, waitRes.text);
      assert.equal(waitRes.json.ok, false);
      assert.equal(waitRes.json.code, 'upload_timeout');
      assert.ok(upRes.elapsed >= 900 && upRes.elapsed < 8000, 'timeout fired near absolute deadline, elapsed=' + upRes.elapsed);
      const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
      assert.equal(st.json.running, false);
      assert.equal(st.json.lastAttemptStatus, 'failed');
      assert.match(st.json.lastError, /prekoračio|vreme|timeout/i);
      assert.equal(st.json.backupCount, 0);
      assert.deepEqual(listBackupJson(env.backupDir), []);
      assert.deepEqual(listParts(env.backupDir), []);
      assert.equal(fs.existsSync(path.join(env.state, 'backup-journal.json')), false);
      // Session remains ready; a normal upload works after the timeout failure.
      const req2 = await createManualRequest(env);
      const up2 = await uploadSnapshot(PORT, env.token, req2.id, GOLDEN_FULL_BUF);
      assert.equal(up2.status, 200, up2.text);
      assert.equal(listBackupJson(env.backupDir).length, 1);
    } finally {
      await stopServer(serve);
    }
  }

  // B) Timeout during validation phase.
  {
    const env = await makeEnv(t, { extraArgs: ['--backup-upload-timeout-seconds', '2', '--backup-validation-delay-ms', '3500'] });
    const serve = await startServer(t, env);
    try {
      await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
      const req = await createManualRequest(env);
      const up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
      assert.equal(up.status, 408, up.text);
      assert.equal(up.json.ok, false);
      assert.equal(up.json.error.code, 'upload_timeout');
      assert.deepEqual(listBackupJson(env.backupDir), []);
      assert.deepEqual(listParts(env.backupDir), []);
      assert.equal(fs.existsSync(path.join(env.state, 'backup-journal.json')), false);
      const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
      assert.equal(st.json.running, false);
      assert.equal(st.json.lastAttemptStatus, 'failed');
      assert.match(st.json.lastError, /prekoračio|vreme|timeout/i);
    } finally {
      await stopServer(serve);
    }
  }

  // C) Timeout during finalization phase.
  {
    const env = await makeEnv(t, { extraArgs: ['--backup-upload-timeout-seconds', '2', '--backup-finalize-delay-ms', '3500'] });
    const serve = await startServer(t, env);
    try {
      await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
      const req = await createManualRequest(env);
      const up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
      assert.equal(up.status, 408, up.text);
      assert.equal(up.json.ok, false);
      assert.equal(up.json.error.code, 'upload_timeout');
      assert.deepEqual(listBackupJson(env.backupDir), []);
      assert.deepEqual(listParts(env.backupDir), []);
      assert.equal(fs.existsSync(path.join(env.state, 'backup-journal.json')), false);
      const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
      assert.equal(st.json.running, false);
      assert.equal(st.json.lastAttemptStatus, 'failed');
      assert.match(st.json.lastError, /prekoračio|vreme|timeout/i);
    } finally {
      await stopServer(serve);
    }
  }
});

// ============================== M4 ==============================

test('M4 streaming v5 validation preserves semantic errors/counts and accepts a large snapshot with bounded memory path', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t);
  const serve = await startServer(t, env);
  try {
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    async function reject(snap, expected, includePhotos = true) {
      const rq = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', includePhotos, wait: false } });
      assert.equal(rq.status, 200, rq.text);
      const req = await waitNextRequest(PORT, env.token);
      const text = typeof snap === 'string' ? snap : JSON.stringify(snap);
      const up = await uploadSnapshot(PORT, env.token, req.id, text);
      assert.equal(up.status, 400, 'expected 400 for ' + text.slice(0, 90) + ' :: ' + up.text);
      assert.equal(up.json.ok, false);
      assert.equal(up.json.error.code, 'invalid_backup');
      if (expected instanceof RegExp) assert.match(up.json.error.message, expected);
      else assert.ok(up.json.error.message.includes(expected), 'message "' + up.json.error.message + '" should include "' + expected + '"');
      assert.deepEqual(listBackupJson(env.backupDir), []);
      assert.deepEqual(listParts(env.backupDir), []);
    }
    const base = () => ({ format: 'ekspertiza-backup', version: 5, photosIncluded: true, kv: [{ key: 'a', value: 1 }], photos: [] });

    await reject('[]', 'Backup nije JSON objekat.');
    await reject('{"format":"ekspertiza-backup","version":5,"kv":[', 'Backup nije čitljiv JSON');
    await reject({ ...base(), format: 'nope' }, 'Nepoznat format backup-a');
    const noVersion = base(); delete noVersion.version;
    await reject(noVersion, 'Nedostaje verzija backup formata.');
    await reject({ ...base(), version: 4 }, 'Nepodržana verzija backup formata.');
    await reject({ ...base(), photosIncluded: 'yes' }, 'Polje photosIncluded nije logička vrednost.');
    await reject({ ...base(), photosIncluded: false }, 'Backup ne sadrži fotografije i priloge');
    await reject({ ...base(), photosIncluded: true }, 'Backup sadrži fotografije suprotno izabranoj opciji', false);
    const noKv = base(); delete noKv.kv;
    await reject(noKv, 'Nedostaje niz kv zapisa.');
    await reject({ ...base(), kv: {} }, 'Polje kv nije niz.');
    await reject({ ...base(), kv: [] }, 'Backup nema nijedan kv zapis.');
    await reject({ ...base(), kv: [1] }, 'Neispravan kv zapis u backup-u.');
    await reject({ ...base(), kv: [{ value: 1 }] }, 'Kv zapis nema ispravan ključ.');
    await reject({ ...base(), kv: [{ key: '', value: 1 }] }, 'Kv zapis nema ispravan ključ.');
    await reject({ ...base(), kv: [{ key: 'a' }] }, 'Kv zapis nema vrednost.');
    const noPhotos = base(); delete noPhotos.photos;
    await reject(noPhotos, 'Nedostaje niz fotografija.');
    await reject({ ...base(), photos: {} }, 'Polje photos nije niz.');
    await reject({ ...base(), photos: [1] }, 'Neispravan zapis fotografija u backup-u.');
    await reject({ ...base(), photos: [{ photos: [] }] }, 'Zapis fotografija nema ispravan ključ.');
    await reject({ ...base(), photos: [{ key: 'p' }] }, 'Zapis fotografija nema niz photos.');
    await reject({ ...base(), photos: [{ key: 'p', photos: {} }] }, 'Zapis fotografija nema niz photos.');
    await reject({ ...base(), photos: [{ key: 'p', photos: [1] }] }, 'Neispravna stavka fotografije.');
    await reject({ ...base(), photos: [{ key: 'p', photos: [{}] }] }, 'Fotografija nema podatke slike.');
    await reject({ ...base(), photos: [{ key: 'p', photos: [{ d: '' }] }] }, 'Fotografija nema podatke slike.');
    await reject({ ...base(), photos: [{ key: 'p', photos: [{ d: 5 }] }] }, 'Fotografija nema podatke slike.');

    // Last duplicate key wins, unknown fields are ignored, and scalar/escape syntax matches MiniJson semantics.
    const dupReq = await createManualRequest(env);
    const dupText = '{"format":"nope","format":"ekspertiza-backup","version":4,"version":5,"photosIncluded":false,"photosIncluded":true,"unknown":{"a":[1,true,null,"x\\u0041\\n"]},"kv":[{"key":"","key":"a","value":{"nested":[-1.5,2e3]}}],"photos":[{"key":"p","photos":[{"d":"","d":"data:image/png;base64,AA=="}]}]}';
    const dupUp = await uploadSnapshot(PORT, env.token, dupReq.id, dupText);
    assert.equal(dupUp.status, 200, dupUp.text);
    assert.equal(dupUp.json.kvEntries, 1);
    assert.equal(dupUp.json.photoRecords, 1);
    assert.equal(dupUp.json.photoCount, 1);

    // Large snapshot: streamed validation handles tens of MB without loading the file into one string/DOM in the launcher.
    const bigReq = await createManualRequest(env);
    const bigText = JSON.stringify({
      format: 'ekspertiza-backup', version: 5, photosIncluded: true,
      kv: [{ key: 'large', value: 'X'.repeat(16 * 1024 * 1024) }],
      photos: [{ key: 'p', photos: [{ d: 'data:image/jpeg;base64,' + 'A'.repeat(4 * 1024 * 1024) }] }],
    });
    const bigBuf = Buffer.from(bigText, 'utf8');
    const bigUp = await uploadSnapshot(PORT, env.token, bigReq.id, bigBuf);
    assert.equal(bigUp.status, 200, bigUp.text);
    assert.equal(bigUp.json.ok, true);
    assert.equal(bigUp.json.size, bigBuf.length);
    assert.equal(bigUp.json.kvEntries, 1);
    assert.equal(bigUp.json.photoRecords, 1);
    assert.equal(bigUp.json.photoCount, 1);
    assert.ok(fs.existsSync(path.join(env.backupDir, bigUp.json.fileName)));
    assert.deepEqual(listParts(env.backupDir), []);
  } finally {
    await stopServer(serve);
  }
});

// ============================== Crash journal ==============================

test('Crash journal: valid archive after crash between move and state save is recovered; invalid uncommitted archive is removed without false success', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t);
  const statePath = path.join(env.state, 'backup-state.json');
  const journalPath = path.join(env.state, 'backup-journal.json');
  let serve = null;
  try {
    // Baseline success.
    serve = await startServer(t, env);
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    let req = await createManualRequest(env);
    let up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
    assert.equal(up.status, 200, up.text);
    const baselineName = up.json.fileName;
    const baselineHash = sha256(await fsp.readFile(path.join(env.backupDir, baselineName)));
    await stopServer(serve); serve = null;

    // Hard crash right after File.Move, before state save.
    const crashArgs = [...env.common, '--backup-crash-after-move'];
    serve = await startServerWith(t, crashArgs);
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    req = await createManualRequest(env);
    try { await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF); } catch {}
    const exitCode = await waitExit(serve.child, 15000);
    assert.equal(exitCode, 86, 'crash hook should terminate process after move');
    try { await fsp.unlink(serve.resultPath); } catch {}
    await waitPortFree(PORT, 5000);
    const afterCrashFiles = listBackupJson(env.backupDir);
    assert.equal(afterCrashFiles.length, 2, JSON.stringify(afterCrashFiles));
    const crashedName = afterCrashFiles.find((n) => n !== baselineName);
    assert.ok(crashedName && crashedName.startsWith('Ekspertiza-manual-'));
    assert.ok(fs.existsSync(journalPath), 'journal exists after crash between move and state save');
    assert.equal(fs.existsSync(path.join(env.backupDir, crashedName)), true);
    let stateJson = readJsonFile(statePath);
    assert.equal(stateJson.lastSuccessName, baselineName, 'crashed archive not yet recorded in state');
    assert.equal(stateJson.lastAttemptStatus, 'running');
    serve = null;

    // Restart: journal recovers the valid archive into state and removes journal.
    serve = await startServer(t, env);
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.status, 200);
    assert.equal(st.json.backupCount, 2);
    assert.equal(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastSuccessName, crashedName);
    assert.equal(fs.existsSync(journalPath), false, 'recovered journal removed');
    stateJson = readJsonFile(statePath);
    assert.equal(stateJson.lastAttemptStatus, 'success');
    assert.equal(stateJson.lastSuccessName, crashedName);
    assert.equal(stateJson.lastSuccessPath, path.join(env.backupDir, crashedName));
    assert.equal(sha256(await fsp.readFile(path.join(env.backupDir, crashedName))), sha256(GOLDEN_FULL_BUF));
    assert.equal(sha256(await fsp.readFile(path.join(env.backupDir, baselineName))), baselineHash);
    await stopServer(serve); serve = null;

    // Second crash, but corrupt the uncommitted moved archive before restart: recovery must not record success and must remove the orphan.
    serve = await startServerWith(t, crashArgs);
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    req = await createManualRequest(env);
    try { await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF); } catch {}
    assert.equal(await waitExit(serve.child, 15000), 86);
    try { await fsp.unlink(serve.resultPath); } catch {}
    await waitPortFree(PORT, 5000);
    serve = null;
    const corruptName = listBackupJson(env.backupDir).find((n) => n !== baselineName && n !== crashedName);
    assert.ok(corruptName, 'crashed archive present before corruption');
    const corruptPath = path.join(env.backupDir, corruptName);
    await fsp.writeFile(corruptPath, '{"format":"ekspertiza-backup"', 'utf8');
    assert.ok(fs.existsSync(journalPath));
    assert.equal(readJsonFile(statePath).lastAttemptStatus, 'running');

    serve = await startServer(t, env);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastSuccessName, crashedName, 'corrupt uncommitted archive must not become success');
    assert.equal(st.json.backupCount, 2);
    assert.equal(fs.existsSync(corruptPath), false, 'corrupt uncommitted orphan archive removed');
    assert.equal(fs.existsSync(journalPath), false, 'failed journal no longer active');
    assert.equal(sha256(await fsp.readFile(path.join(env.backupDir, baselineName))), baselineHash);
    assert.equal(sha256(await fsp.readFile(path.join(env.backupDir, crashedName))), sha256(GOLDEN_FULL_BUF));
    stateJson = readJsonFile(statePath);
    assert.equal(stateJson.lastSuccessName, crashedName);
    assert.notEqual(stateJson.lastAttemptStatus, 'success');
  } finally {
    if (serve) await stopServer(serve);
  }
});

// ============================== M6 / M7 ==============================

test('M6 in-page restore entry opens existing Settings restore section without reload; M7 restore invalidates daily auto backup and fresh auto backup contains restored data', { timeout: 180000 }, async (t) => {
  const env = await makeEnv(t, { config: { AutoBackup: true } });
  const serve = await startServer(t, env);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;
  try {
    const base = `http://127.0.0.1:${PORT}`;
    const serverLike = { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) };
    await seedFixture(page, serverLike, 'small');
    await page.navigate(`${base}/index.html#backup=${encodeURIComponent(env.token)}`);
    await waitAppReady(page, { timeout: 30000 });
    const autoFile = await waitFor(async () => {
      const names = listBackupJson(env.backupDir).filter((n) => n.startsWith('Ekspertiza-auto-' + localDate() + '_'));
      return names.length ? path.join(env.backupDir, names[0]) : null;
    }, 20000, 'initial auto backup');
    const oldAutoName = path.basename(autoFile);

    // M6: openRestore on an already loaded page opens Settings > Podaci > Vrati backup without navigation/reload.
    const hrefBefore = await page.evaluate('location.href');
    await page.evaluate(`window.__restoreNoReloadMarker = 'kept-' + Date.now()`);
    await page.evaluate('window.EkspertizaBackupAgent.openRestore()');
    await page.waitFor("document.getElementById('dSet')?.open && document.querySelector('#setTabs button.on')?.dataset.tab === 'podaci'", { timeout: 10000 });
    await page.waitFor("document.activeElement && document.activeElement.id === 'bkRestore'", { timeout: 5000 });
    const m6 = await page.evaluate(`({
      marker: window.__restoreNoReloadMarker || '',
      href: location.href,
      visible: !document.getElementById('bkRestore').closest('[data-pane]').hidden,
      toast: document.getElementById('toast')?.textContent || ''
    })`);
    assert.match(m6.marker, /^kept-\d+$/, 'page must not reload when opening restore entry');
    assert.equal(m6.href, hrefBefore, 'restore entry must not navigate/reload the page');
    assert.equal(m6.visible, true);
    assert.match(m6.toast, /Vraćanje backup-a/);

    // Prepare a modified valid backup and restore through the existing app restore flow.
    const restoreSnap = JSON.parse(await fsp.readFile(autoFile, 'utf8'));
    for (const kv of restoreSnap.kv) {
      if (kv.key === 'ekspertiza_podesavanja_servisa') kv.value = { ...kv.value, naziv: 'RESTORE M6 M7 TEST' };
    }
    restoreSnap.kv.push({ key: 'restore_marker', value: 'restored-from-m6-m7' });
    const restoreText = JSON.stringify(restoreSnap);
    const reloaded = new Promise((resolve) => {
      const off = page.conn.on('Page.loadEventFired', () => { clearTimeout(timer); off(); resolve(true); });
      const timer = setTimeout(() => { off(); resolve(false); }, 20000);
    });
    await page.evaluate(`(async () => {
      window.confirm = () => true;
      const file = new File([${JSON.stringify(restoreText)}], 'Ekspertiza-backup.json', { type: 'application/json' });
      await restoreFullBackup(file);
      return true;
    })()`);
    assert.equal(await reloaded, true, 'restore reloads the app after successful import');
    await waitAppReady(page, { timeout: 30000 });

    const restored = await page.evaluate(`(async () => ({
      naziv: (LS.get('ekspertiza_podesavanja_servisa', {}) || {}).naziv || '',
      marker: EkspertizaDB.peekLocal('restore_marker', null),
      orders: Object.keys(Nal.all()).length
    }))()`);
    assert.equal(restored.naziv, 'RESTORE M6 M7 TEST');
    assert.equal(restored.marker, 'restored-from-m6-m7');
    assert.equal(restored.orders, 12);

    // M7: a fresh automatic backup is created after restore and contains restored data; old archive remains intact.
    const fresh = await waitFor(async () => {
      const names = listBackupJson(env.backupDir).filter((n) => n.startsWith('Ekspertiza-auto-' + localDate() + '_') && n !== oldAutoName);
      for (const n of names) {
        try {
          const snap = JSON.parse(await fsp.readFile(path.join(env.backupDir, n), 'utf8'));
          if ((snap.kv || []).some((x) => x.key === 'restore_marker' && x.value === 'restored-from-m6-m7')) return { name: n, snap };
        } catch {}
      }
      return null;
    }, 30000, 'fresh auto backup after restore', 120);
    assert.ok(fresh.snap.kv.some((x) => x.key === 'ekspertiza_podesavanja_servisa' && x.value && x.value.naziv === 'RESTORE M6 M7 TEST'));
    assert.ok(fs.existsSync(autoFile), 'pre-restore auto backup retained');
    const stateJson = readJsonFile(path.join(env.state, 'backup-state.json'));
    assert.equal(stateJson.lastAutoSuccessName, fresh.name);
    assert.ok(stateJson.autoInvalidatedBeforeUtc && stateJson.autoInvalidatedBeforeUtc.length > 0, 'restore invalidation timestamp persisted');
    const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastAutoSuccessDate, localDate());
    assert.ok(st.json.backupCount >= 2);
  } finally {
    await stopServer(serve);
  }
});

test('M6 launcher restore entry opens restore UI in existing WebView2 page without navigation/reload', { timeout: 120000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-hard-gui-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.2.0' });
  const state = path.join(temp, 'state');
  await fsp.mkdir(path.join(state, 'migration'), { recursive: true });
  await fsp.writeFile(path.join(state, 'migration', 'completed.json'), '{"skipped":true}\n', 'utf8');
  const backupDir = path.join(temp, 'backups');
  const token = 'hardgui-' + crypto.randomBytes(12).toString('hex');
  const camToken = 'hardguicam-' + crypto.randomBytes(12).toString('hex');
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, {
    StateDir: state, Port: PORT, UpdateManifestUrl: '', BridgeUrl: 'http://127.0.0.1:9',
    BridgeDataDir: path.join(temp, 'bridge-data'), BackupDirectory: backupDir, AutoBackup: false,
  });
  const script = path.join(temp, 'restore-script.js');
  await fsp.writeFile(script, `(async () => {
    window.__restoreNoReloadMarker = 'kept-' + Date.now();
    try {
      for (let i = 0; i < 1000; i++) {
        const d = document.getElementById('dSet');
        const b = document.getElementById('bkRestore');
        const tabOn = document.querySelector('#setTabs button.on');
        if (d && d.open && b && tabOn && tabOn.dataset.tab === 'podaci' && document.activeElement && document.activeElement.id === 'bkRestore') {
          window.__EKS_TEST_RESULT = {
            ok: String(window.__restoreNoReloadMarker).startsWith('kept-'),
            marker: window.__restoreNoReloadMarker,
            href: location.href,
            restoreVisible: !b.closest('[data-pane]').hidden
          };
          return;
        }
        await new Promise(r => setTimeout(r, 50));
      }
      window.__EKS_TEST_RESULT = { ok: false, error: 'restore section not opened', href: location.href };
    } catch (e) { window.__EKS_TEST_RESULT = { ok: false, error: String(e && e.stack || e) }; }
  })()`, 'utf8');
  const result = path.join(temp, 'result.json');
  const child = spawn(EXE, [
    '--root', app, '--state', state, '--config', cfg, '--port', String(PORT),
    '--no-desktop-shortcut', '--no-startup-update',
    '--camera-token', camToken, '--backup-token', token,
    '--backup-dir', backupDir, '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data'),
    '--backup-tick-ms', '200', '--backup-timeout-seconds', '25', '--backup-session-stale-ms', '60000',
    '--test-suppress-dialogs', '--test-restore-on-ready',
    '--webview2-test-script', script, '--webview2-test-result', result,
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  try {
    const res = await waitFor(async () => {
      if (!fs.existsSync(result)) return null;
      try { return JSON.parse(await fsp.readFile(result, 'utf8')); } catch { return null; }
    }, 60000, 'GUI restore section result', 100);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.match(String(res.marker), /^kept-\d+$/, 'WebView2 page must not reload when restore entry is opened');
    assert.equal(res.restoreVisible, true);
    assert.equal(res.href.includes('#backup='), false, 'backup token hash consumed/removed');
    const logPath = path.join(state, 'logs', 'launcher.log');
    const log = await fsp.readFile(logPath, 'utf8');
    assert.ok(log.includes('WebView2 restore section opened without navigation.'), 'restore section used in-page agent script');
    assert.equal(log.includes(token), false, 'backup token not logged');
    assert.equal(log.includes(camToken), false, 'camera token not logged');
  } finally {
    await killTree(child);
    await waitPortFree(PORT, 5000);
  }
});

// ============================== M8 ==============================

test('M8 backup directory listing is asynchronous/cached off startup and request paths; status remains correct with slow listing', { timeout: 60000 }, async (t) => {
  const env = await makeEnv(t, { extraArgs: ['--backup-list-delay-ms', '2500'] });
  await fsp.mkdir(env.backupDir, { recursive: true });
  const manualName = 'Ekspertiza-manual-2025-05-05_050505.json';
  await fsp.copyFile(GOLDEN_FULL_PATH, path.join(env.backupDir, manualName));

  const t0 = Date.now();
  const serve = await startServer(t, env);
  const startupMs = Date.now() - t0;
  assert.ok(startupMs < 2300, 'server startup must not block on slow backup listing, elapsed=' + startupMs);
  try {
    // Session requests do not wait for the slow directory listing.
    const t1 = Date.now();
    const ready = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    const readyMs = Date.now() - t1;
    assert.equal(ready.status, 200, ready.text);
    assert.ok(readyMs < 1200, '/ready must not wait for backup listing, elapsed=' + readyMs);
    // Status explicitly waits for the background refresh, then reports the folder contents correctly.
    const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.status, 200, st.text);
    assert.equal(st.json.backupCount, 1);
    assert.equal(st.json.files[0].fileName, manualName);
    assert.equal(st.json.files[0].kind, 'manual');
  } finally {
    await stopServer(serve);
  }
});

function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); } catch {}
    const timer = setTimeout(resolve, 2500);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}
