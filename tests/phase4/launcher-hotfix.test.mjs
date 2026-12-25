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

const GOLDEN_DIR = path.join(PROJECT_ROOT, 'tests', 'golden', 'outputs', 'small');
const GOLDEN_FULL_PATH = path.join(GOLDEN_DIR, 'Ekspertiza-v5-backup-2026-12-23.json');
const GOLDEN_FULL_BUF = fs.readFileSync(GOLDEN_FULL_PATH);
const GOLDEN_FULL_TEXT = GOLDEN_FULL_BUF.toString('utf8');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randomToken = (prefix) => prefix + '-' + crypto.randomBytes(16).toString('hex');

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

function listBackupJson(dir) {
  try { return fs.readdirSync(dir).filter((n) => /^Ekspertiza.*\.json$/i.test(n)).sort(); } catch { return []; }
}
function listParts(dir) {
  try { return fs.readdirSync(dir).filter((n) => /^\.ekspertiza-backup-.*\.part$/i.test(n)); } catch { return []; }
}
async function waitFile(file, timeout = 30000) {
  await waitFor(() => fs.existsSync(file), timeout, 'file ' + file, 100);
}
function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); } catch {}
    const t = setTimeout(resolve, 2500);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  });
}

async function makeEnv(t, { config = {}, backupDirName = 'backups', extraArgs = [] } = {}) {
  const temp = await makeTemp('ekp-hotfix-');
  t.after(() => cleanTemp(temp));
  const state = path.join(temp, 'state');
  const backupDir = path.join(temp, backupDirName);
  const cfg = path.join(temp, 'launcher.config.json');
  const token = randomToken('hotfix-backup');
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
    '--backup-token', token, '--backup-tick-ms', '200', '--backup-retry-seconds', '1', '--backup-timeout-seconds', '25',
    '--backup-session-stale-ms', '60000',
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

async function createBaselineManual(env, kind = 'manual') {
  const rq = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind, wait: false } });
  assert.equal(rq.status, 200, rq.text);
  assert.equal(rq.json.accepted, true, rq.text);
  const req = await waitNextRequest(PORT, env.token);
  assert.equal(req.id, rq.json.id);
  const up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.ok, true);
  const p = path.join(env.backupDir, up.json.fileName);
  assert.ok(fs.existsSync(p));
  return { fileName: up.json.fileName, filePath: p, hash: sha256(await fsp.readFile(p)) };
}

async function startGui(args) {
  const child = spawn(EXE, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

// ============================== H1 ==============================

test('H1 token log protection: WebView2 start URL, migration page and redirect keep camera/backup/migration tokens out of launcher.log', { timeout: 120000 }, async (t) => {
  // Part A: migration pending — BuildAppUrl includes migration + camera + backup tokens in the hash.
  {
    await waitPortFree(PORT, 5000);
    const temp = await makeTemp('ekp-h1-mig-');
    t.after(() => cleanTemp(temp));
    const app = path.join(temp, 'app');
    await createApp(app, { version: '5.2.0' });
    const state = path.join(temp, 'state');
    const backupDir = path.join(temp, 'backups');
    const migToken = randomToken('h1-mig');
    const camToken = randomToken('h1-cam');
    const bakToken = randomToken('h1-bak');
    const cfg = path.join(temp, 'launcher.config.json');
    await writeConfig(cfg, {
      StateDir: state, Port: PORT, UpdateManifestUrl: '', BridgeUrl: 'http://127.0.0.1:9',
      BridgeDataDir: path.join(temp, 'bridge-data'), BackupDirectory: backupDir, AutoBackup: true,
    });
    const script = path.join(temp, 'script.js');
    await fsp.writeFile(script, 'window.__EKS_TEST_RESULT = { ok: true, href: location.href };', 'utf8');
    const result = path.join(temp, 'result.json');
    const child = await startGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT),
      '--no-desktop-shortcut', '--no-startup-update', '--migration-token', migToken,
      '--camera-token', camToken, '--backup-token', bakToken, '--backup-dir', backupDir,
      '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data'),
      '--webview2-test-script', script, '--webview2-test-result', result]);
    try {
      await waitFile(result, 40000);
      const log = await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8');
      assert.ok(log.includes('[INFO] WebView2 initialized; opening http://127.0.0.1:' + PORT + '/ui/migration.html'), 'sanitized migration URL is logged');
      assert.ok(log.includes('[INFO] WebView2 navigation completed: http://127.0.0.1:' + PORT + '/ui/migration.html'), 'sanitized completed migration URL is logged');
      for (const secret of [migToken, camToken, bakToken]) {
        assert.equal(log.includes(secret), false, 'token must not appear in standard/error launcher log: ' + secret);
      }
      assert.equal(/#target=|#camera=|#backup=/.test(log), false, 'sensitive hash fragments must not appear in log');
    } finally {
      await killTree(child);
      await waitPortFree(PORT, 5000);
    }
  }

  // Part B: same-document redirect to a local URL that keeps tokens in query + hash; old logger leaked full URL.
  {
    await waitPortFree(PORT, 5000);
    const temp = await makeTemp('ekp-h1-redir-');
    t.after(() => cleanTemp(temp));
    const app = path.join(temp, 'app');
    await createApp(app, { version: '5.2.0' });
    const state = path.join(temp, 'state');
    await fsp.mkdir(path.join(state, 'migration'), { recursive: true });
    await fsp.writeFile(path.join(state, 'migration', 'completed.json'), '{"skipped":true}\n', 'utf8');
    const backupDir = path.join(temp, 'backups');
    const migToken = randomToken('h1r-mig');
    const camToken = randomToken('h1r-cam');
    const bakToken = randomToken('h1r-bak');
    const target = `/redirected.html?camera=${encodeURIComponent(camToken)}&backup=${encodeURIComponent(bakToken)}&target=${encodeURIComponent(migToken)}#camera=${encodeURIComponent(camToken)}&backup=${encodeURIComponent(bakToken)}&target=${encodeURIComponent(migToken)}`;
    await fsp.writeFile(path.join(app, 'index.html'), `<!doctype html><meta charset="utf-8"><title>H1 redirect</title><script>location.replace(${JSON.stringify(target)});</script>`, 'utf8');
    await fsp.writeFile(path.join(app, 'redirected.html'), '<!doctype html><meta charset="utf-8"><title>H1 redirected</title>ok', 'utf8');
    const cfg = path.join(temp, 'launcher.config.json');
    await writeConfig(cfg, {
      StateDir: state, Port: PORT, UpdateManifestUrl: '', BridgeUrl: 'http://127.0.0.1:9',
      BridgeDataDir: path.join(temp, 'bridge-data'), BackupDirectory: backupDir, AutoBackup: true,
    });
    const child = await startGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT),
      '--no-desktop-shortcut', '--no-startup-update', '--camera-token', camToken, '--backup-token', bakToken,
      '--backup-dir', backupDir, '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data')]);
    try {
      const logPath = path.join(state, 'logs', 'launcher.log');
      await waitFor(async () => {
        try { const s = await fsp.readFile(logPath, 'utf8'); return s.includes('WebView2 navigation completed: http://127.0.0.1:' + PORT + '/redirected.html'); } catch { return false; }
      }, 25000, 'sanitized redirected navigation log');
      const log = await fsp.readFile(logPath, 'utf8');
      for (const secret of [migToken, camToken, bakToken]) assert.equal(log.includes(secret), false, 'redirect token leaked to launcher.log');
      assert.equal(log.includes('/redirected.html?'), false, 'query string must not be logged');
      assert.equal(log.includes('#camera='), false, 'hash must not be logged');
      assert.ok(log.includes('[INFO] WebView2 initialized; opening http://127.0.0.1:' + PORT + '/'), 'sanitized start URL is logged');
    } finally {
      await killTree(child);
      await waitPortFree(PORT, 5000);
    }
  }
});

test('H1 token log protection: API/exception/error paths redact tokens from logs and diagnostic backup state', { timeout: 60000 }, async (t) => {
  const env = await makeEnv(t, { config: { AutoBackup: false } });
  const serve = await startServer(t, env);
  try {
    let r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200, r.text);
    r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const req = await waitNextRequest(PORT, env.token);
    const leaked = `boom ${env.token} X-Backup-Token: ${env.token} http://127.0.0.1:${PORT}/index.html#backup=${env.token}&camera=${env.token}&target=${env.token} "backup":"${env.token}"\nINJECTED-LINE`;
    r = await api(PORT, 'POST', '/api/backup/error', { token: env.token, body: { id: req.id, message: leaked } });
    assert.equal(r.status, 200, r.text);
    const logPath = path.join(env.state, 'logs', 'launcher.log');
    await waitFor(async () => { try { return (await fsp.readFile(logPath, 'utf8')).includes('Backup failed [app_error]'); } catch { return false; } }, 5000, 'backup failure error log');
    const log = await fsp.readFile(logPath, 'utf8');
    assert.equal(log.includes(env.token), false, 'token leaked into INFO/WARN/ERROR log');
    assert.equal(log.includes('\nINJECTED-LINE'), false, 'message newline must be sanitized (no log injection)');
    assert.ok(log.includes('[redacted]'), 'redaction marker expected in sanitized error log');
    assert.ok(log.includes('[INFO]') && log.includes('[WARN]'), 'standard and warning log levels present');
    const stateText = await fsp.readFile(path.join(env.state, 'backup-state.json'), 'utf8');
    assert.equal(stateText.includes(env.token), false, 'token must not be stored in diagnostic backup state');
    const st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(JSON.stringify(st.json).includes(env.token), false, 'token must not be returned via status diagnostics');
    assert.equal(st.json.lastAttemptStatus, 'failed');
    assert.match(st.json.lastError, /\[redacted\]/);
  } finally {
    await stopServer(serve);
  }
});

// ============================== H2 ==============================

test('H2 application session lifecycle: open, close while scheduler waits, close during backup, stale heartbeat, reopen; previous backup preserved and no retry storm', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t, {
    config: { AutoBackup: true },
    extraArgs: ['--backup-session-stale-ms', '700', '--backup-validation-delay-ms', '350'],
  });
  const serve = await startServer(t, env);
  try {
    // 1) App open: /ready starts the daily request; scheduler is waiting for the agent export.
    let r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200, r.text);
    const firstReq = await waitNextRequest(PORT, env.token);
    assert.equal(firstReq.kind, 'auto');
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, true);
    assert.equal(st.json.appSession, 'active');
    assert.equal(st.json.running, true);

    // 2) Close app while scheduler is waiting for export/upload: request is deferred, not failed, no retry loop, no file.
    const logPath = path.join(env.state, 'logs', 'launcher.log');
    const logBeforeClose = await fsp.readFile(logPath, 'utf8');
    r = await api(PORT, 'POST', '/api/backup/unavailable', { token: env.token, body: { reason: 'H2 zatvaranje tokom cekanja' } });
    assert.equal(r.status, 200, r.text);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.equal(st.json.appSession, 'unavailable');
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'deferred');
    assert.equal(st.json.lastError, '');
    assert.equal(st.json.backupCount, 0);
    assert.deepEqual(listBackupJson(env.backupDir), []);
    await sleep(1400);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'deferred');
    assert.equal(st.json.backupCount, 0);
    const logAfterWait = await fsp.readFile(logPath, 'utf8');
    assert.equal((logAfterWait.slice(logBeforeClose.length).match(/Backup requested:/g) || []).length, 0, 'unavailable session must not produce new retry requests');

    // 3) Reopen application: new session becomes ready and deferred daily backup is completed.
    r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200, r.text);
    const reopenedReq = await waitNextRequest(PORT, env.token, { excludeId: firstReq.id });
    assert.equal(reopenedReq.kind, 'auto');
    let up = await uploadSnapshot(PORT, env.token, reopenedReq.id, GOLDEN_FULL_BUF);
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.ok, true);
    const firstFile = up.json.fileName;
    const firstPath = path.join(env.backupDir, firstFile);
    const firstHash = sha256(await fsp.readFile(firstPath));
    assert.equal(listBackupJson(env.backupDir).length, 1);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, true);
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastSuccessName, firstFile);
    assert.equal(st.json.lastAutoSuccessDate, localDate());

    // 4) Close application during an active backup upload/validation: deferred, no new file, previous backup intact.
    r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const duringReq = await waitNextRequest(PORT, env.token);
    const uploadPromise = uploadSnapshot(PORT, env.token, duringReq.id, GOLDEN_FULL_BUF);
    await waitFor(() => listParts(env.backupDir).length > 0, 3000, 'upload temp file while app closes', 20);
    r = await api(PORT, 'POST', '/api/backup/unavailable', { token: env.token, body: { reason: 'H2 zatvaranje tokom backup-a' } });
    assert.equal(r.status, 200, r.text);
    up = await uploadPromise;
    assert.equal(up.status, 409, up.text);
    assert.equal(up.json.error.code, 'backup_canceled');
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.equal(st.json.appSession, 'unavailable');
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'deferred');
    assert.equal(st.json.lastSuccessName, firstFile, 'previous correct backup remains status of last success');
    assert.equal(st.json.backupCount, 1);
    assert.deepEqual(listParts(env.backupDir), []);
    assert.equal(listBackupJson(env.backupDir).length, 1);
    assert.equal(sha256(await fsp.readFile(firstPath)), firstHash);

    // 5) Unavailable/stale session via missing heartbeat: pending request is deferred after stale threshold (no infinite timeout wait).
    r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200, r.text);
    r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const staleReqId = r.json.id;
    assert.ok(staleReqId);
    await waitFor(async () => {
      const q = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
      return q.json.appReady === false && q.json.running === false ? q.json : null;
    }, 5000, 'stale session expiry/defer', 100);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.ok(st.json.appSession === 'expired' || st.json.appSession === 'unavailable', JSON.stringify(st.json.appSession));
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'deferred');
    assert.equal(st.json.lastSuccessName, firstFile);
    assert.equal(st.json.backupCount, 1);
    assert.deepEqual(listParts(env.backupDir), []);

    // 6) Heartbeat/reopen recovers session; manual backup succeeds again without touching the earlier file.
    r = await api(PORT, 'POST', '/api/backup/heartbeat', { token: env.token, body: {} });
    assert.equal(r.status, 200, r.text);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, true);
    assert.equal(st.json.appSession, 'active');
    r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const recoveredReq = await waitNextRequest(PORT, env.token);
    up = await uploadSnapshot(PORT, env.token, recoveredReq.id, GOLDEN_FULL_BUF);
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.ok, true);
    assert.equal(listBackupJson(env.backupDir).length, 2);
    assert.equal(sha256(await fsp.readFile(firstPath)), firstHash, 'first backup untouched');
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastSuccessName, up.json.fileName);
    const log = await fsp.readFile(logPath, 'utf8');
    assert.equal(log.includes(env.token), false, 'H1: backup token never appears in log during lifecycle');
  } finally {
    await stopServer(serve);
  }
});

test('H2 launcher restart scheduler: no backup attempts without application session; deferred backup runs after /ready; same-day restart avoids duplicate', { timeout: 90000 }, async (t) => {
  const env = await makeEnv(t, { config: { AutoBackup: true } });
  let serve = await startServer(t, env);
  try {
    await sleep(1000);
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.equal(st.json.appSession, 'unavailable');
    assert.equal(st.json.running, false);
    assert.equal(st.json.backupCount, 0);
    assert.deepEqual(listBackupJson(env.backupDir), [], 'scheduler must not create backup without application session');
    await stopServer(serve); serve = null;

    // Launcher restart: still no app session -> scheduler remains idle, no failed attempts.
    serve = await startServer(t, env);
    await sleep(900);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'idle');
    assert.deepEqual(listBackupJson(env.backupDir), []);
    // App session becomes available -> daily backup runs.
    let r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200);
    const req = await waitNextRequest(PORT, env.token);
    const up = await uploadSnapshot(PORT, env.token, req.id, GOLDEN_FULL_BUF);
    assert.equal(up.status, 200, up.text);
    assert.equal(listBackupJson(env.backupDir).length, 1);
    await stopServer(serve); serve = null;

    // Another restart: app unavailable -> no request; then same-day /ready does not duplicate automatic backup.
    serve = await startServer(t, env);
    await sleep(800);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.equal(st.json.running, false);
    assert.equal(st.json.backupCount, 1);
    r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200);
    await sleep(900);
    const next = await api(PORT, 'GET', '/api/backup/next', { token: env.token });
    assert.equal(next.json.request, null, 'same-day automatic backup is not duplicated after restart');
    assert.equal(listBackupJson(env.backupDir).length, 1);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastAutoSuccessDate, localDate());
  } finally {
    await stopServer(serve);
  }
});

test('H2 WebView2 FormClosed: real GUI backup succeeds while app is open, then closing app marks session unavailable and stops readiness', { timeout: 120000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-h2-gui-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.2.0' });
  const state = path.join(temp, 'state');
  await fsp.mkdir(path.join(state, 'migration'), { recursive: true });
  await fsp.writeFile(path.join(state, 'migration', 'completed.json'), '{"skipped":true}\n', 'utf8');
  const backupDir = path.join(temp, 'backups');
  const token = randomToken('h2-gui-backup');
  const camToken = randomToken('h2-gui-cam');
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, {
    StateDir: state, Port: PORT, UpdateManifestUrl: '', BridgeUrl: 'http://127.0.0.1:9',
    BridgeDataDir: path.join(temp, 'bridge-data'), BackupDirectory: backupDir, AutoBackup: true,
  });
  const child = await startGui(['--root', app, '--state', state, '--config', cfg, '--port', String(PORT),
    '--no-desktop-shortcut', '--no-startup-update', '--camera-token', camToken, '--backup-token', token,
    '--backup-dir', backupDir, '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data'),
    '--backup-tick-ms', '200', '--backup-retry-seconds', '1', '--backup-session-stale-ms', '60000',
    '--webview2-test-close-ms', '12000']);
  try {
    let st = await waitFor(async () => {
      const r = await api(PORT, 'GET', '/api/backup/status', { token });
      if (r.status !== 200) return null;
      if (r.json.lastAttemptStatus === 'success' && listBackupJson(backupDir).length === 1) return r.json;
      return null;
    }, 25000, 'GUI WebView2 automatic backup success', 150);
    assert.equal(st.appReady, true);
    assert.equal(st.appSession, 'active');
    assert.equal(st.lastAutoSuccessDate, localDate());
    assert.equal(st.running, false);
    assert.deepEqual(listParts(backupDir), []);
    const autoFile = path.join(backupDir, listBackupJson(backupDir)[0]);
    const autoSnap = JSON.parse(await fsp.readFile(autoFile, 'utf8'));
    assert.equal(autoSnap.format, 'ekspertiza-backup');
    assert.equal(autoSnap.version, 5);

    // WebView2 test-close hook closes the app form; FormClosed must notify BackupService immediately.
    st = await waitFor(async () => {
      const r = await api(PORT, 'GET', '/api/backup/status', { token });
      return r.status === 200 && r.json.appReady === false ? r.json : null;
    }, 25000, 'app session unavailable after WebView2 FormClosed', 150);
    assert.equal(st.appReady, false);
    assert.equal(st.appSession, 'unavailable');
    assert.equal(st.running, false);
    assert.equal(st.lastError, '');
    assert.equal(st.lastAttemptStatus, 'success', 'closing after success must not turn completed backup into failure');
    assert.equal(st.backupCount, 1);
    assert.equal(child.exitCode, null, 'launcher remains running after app window closes');
    const after = await api(PORT, 'GET', '/api/backup/status', { token });
    assert.equal(after.status, 200, 'launcher server still responds after app close');
    const log = await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8');
    assert.equal(log.includes(token), false, 'H1: backup token not in GUI launcher log');
    assert.equal(log.includes(camToken), false, 'H1: camera token not in GUI launcher log');
    assert.ok(log.includes('Application session unavailable') || log.includes('Backup deferred'), 'session unavailable transition is logged');
  } finally {
    await killTree(child);
    await waitPortFree(PORT, 5000);
  }
});

// ============================== H3 ==============================

test('H3 upload transaction: interruption during upload and StopServer/app-close during validation leave no orphan; previous backup untouched', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t, {
    config: { AutoBackup: false },
    extraArgs: ['--backup-validation-delay-ms', '400'],
  });
  const serve = await startServer(t, env);
  try {
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    const prev = await createBaselineManual(env);
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastSuccessName, prev.fileName);

    // A) Interruption during network upload (StopServer/app-close path uses MarkAppUnavailable).
    let r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const reqA = await waitNextRequest(PORT, env.token);
    // send partial body on raw socket, then mark app unavailable (same cancellation path as StopServer/update/rollback)
    const sock = net.connect(PORT, '127.0.0.1');
    await new Promise((resolve, reject) => {
      sock.once('connect', () => {
        const head = `POST /api/backup/upload?id=${encodeURIComponent(reqA.id)} HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nX-Backup-Token: ${env.token}\r\nContent-Type: application/json\r\nContent-Length: ${GOLDEN_FULL_BUF.length}\r\nConnection: close\r\n\r\n`;
        sock.write(head);
        sock.write(GOLDEN_FULL_BUF.subarray(0, 100));
        resolve();
      });
      sock.once('error', reject);
    });
    await sleep(100);
    r = await api(PORT, 'POST', '/api/backup/unavailable', { token: env.token, body: { reason: 'H3 StopServer tokom upload-a' } });
    assert.equal(r.status, 200, r.text);
    try { sock.destroy(); } catch {}
    await waitFor(async () => listParts(env.backupDir).length === 0 && (await api(PORT, 'GET', '/api/backup/status', { token: env.token })).json.running === false, 6000, 'partial upload cleanup/defer', 100);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastAttemptStatus, 'deferred');
    assert.equal(st.json.lastSuccessName, prev.fileName);
    assert.equal(st.json.backupCount, 1);
    assert.deepEqual(listBackupJson(env.backupDir), [prev.fileName]);
    assert.equal(sha256(await fsp.readFile(prev.filePath)), prev.hash);

    // B) StopServer/app-close during validation of a fully uploaded file: no final file, no orphan, previous untouched.
    r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200, r.text);
    r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const reqB = await waitNextRequest(PORT, env.token);
    const upPromise = uploadSnapshot(PORT, env.token, reqB.id, GOLDEN_FULL_BUF);
    await waitFor(() => listParts(env.backupDir).length > 0, 3000, 'upload temp file during validation', 20);
    await sleep(60);
    r = await api(PORT, 'POST', '/api/backup/unavailable', { token: env.token, body: { reason: 'H3 StopServer tokom validacije' } });
    assert.equal(r.status, 200, r.text);
    const upB = await upPromise;
    assert.equal(upB.status, 409, upB.text);
    assert.equal(upB.json.error.code, 'backup_canceled');
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'deferred');
    assert.equal(st.json.lastSuccessName, prev.fileName, 'previous successful backup remains last success');
    assert.equal(st.json.backupCount, 1);
    assert.deepEqual(listBackupJson(env.backupDir), [prev.fileName]);
    assert.deepEqual(listParts(env.backupDir), []);
    assert.equal(sha256(await fsp.readFile(prev.filePath)), prev.hash);

    // C) Reopen session and successfully finish a new backup; failed requests did not corrupt earlier file or block next backup.
    r = await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    assert.equal(r.status, 200, r.text);
    const next = await createBaselineManual(env);
    assert.notEqual(next.fileName, prev.fileName);
    const files = listBackupJson(env.backupDir);
    assert.equal(files.length, 2);
    assert.deepEqual(listParts(env.backupDir), []);
    assert.equal(sha256(await fsp.readFile(prev.filePath)), prev.hash);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastSuccessName, next.fileName);
  } finally {
    await stopServer(serve);
  }
});

test('H3 /api/backup/error during validation/finalization and after success: no orphan, consistent final state, previous backup preserved', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t, {
    config: { AutoBackup: false },
    extraArgs: ['--backup-validation-delay-ms', '300', '--backup-finalize-delay-ms', '800'],
  });
  const serve = await startServer(t, env);
  try {
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    const prev = await createBaselineManual(env);

    // A) /error arrives while the upload is in validation: request fails, no final file, previous success untouched.
    let r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const reqA = await waitNextRequest(PORT, env.token);
    const upAPromise = uploadSnapshot(PORT, env.token, reqA.id, GOLDEN_FULL_BUF);
    await waitFor(() => listParts(env.backupDir).length > 0, 3000, 'upload temp file during validation', 20);
    await sleep(60);
    r = await api(PORT, 'POST', '/api/backup/error', { token: env.token, body: { id: reqA.id, message: 'H3 greska tokom validacije' } });
    assert.equal(r.status, 200, r.text);
    const upA = await upAPromise;
    assert.equal(upA.status, 409, upA.text);
    assert.equal(upA.json.error.code, 'backup_canceled');
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'failed');
    assert.match(st.json.lastError, /H3 greska tokom validacije/);
    assert.equal(st.json.lastSuccessName, prev.fileName, 'failed request must not replace previous successful backup metadata');
    assert.equal(st.json.backupCount, 1);
    assert.deepEqual(listBackupJson(env.backupDir), [prev.fileName]);
    assert.deepEqual(listParts(env.backupDir), []);
    assert.equal(sha256(await fsp.readFile(prev.filePath)), prev.hash);

    // B) /error races with finalization (validation delay 300ms + finalize lock delay 800ms):
    // either error wins before final lock (no new file) or finalization wins (valid new file); never an orphan/partial file.
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, true);
    r = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(r.status, 200, r.text);
    const reqB = await waitNextRequest(PORT, env.token);
    const upBPromise = uploadSnapshot(PORT, env.token, reqB.id, GOLDEN_FULL_BUF);
    await waitFor(() => listParts(env.backupDir).length > 0, 3000, 'upload temp file before finalization', 20);
    await sleep(400); // validation delay (300ms) passed; handler should be inside finalization lock/sleep (800ms)
    const errPromise = api(PORT, 'POST', '/api/backup/error', { token: env.token, body: { id: reqB.id, message: 'H3 greska tokom finalizacije' } });
    const [upB, errB] = await Promise.all([upBPromise, errPromise]);
    assert.equal(errB.status, 200, errB.text);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    const filesAfterB = listBackupJson(env.backupDir);
    assert.deepEqual(listParts(env.backupDir), [], 'no stale .part after finalization/error race');
    assert.equal(sha256(await fsp.readFile(prev.filePath)), prev.hash, 'previous backup always intact');
    if (upB.status === 200) {
      assert.equal(upB.json.ok, true);
      assert.ok(filesAfterB.includes(upB.json.fileName), 'committed file exists');
      assert.equal(filesAfterB.length, 2, 'only previous + new valid backup, no orphan');
      assert.equal(st.json.lastAttemptStatus, 'success');
      assert.equal(st.json.lastSuccessName, upB.json.fileName);
      assert.equal(st.json.lastError, '', 'late /error for completed request is idempotent no-op');
      assert.equal(st.json.backupCount, 2);
      const newPath = path.join(env.backupDir, upB.json.fileName);
      const snap = JSON.parse(await fsp.readFile(newPath, 'utf8'));
      assert.equal(snap.format, 'ekspertiza-backup');
      // duplicate /error after success must not change status or create files
      r = await api(PORT, 'POST', '/api/backup/error', { token: env.token, body: { id: reqB.id, message: 'late duplicate error' } });
      assert.equal(r.status, 200, r.text);
      const stAfter = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
      assert.equal(stAfter.json.lastAttemptStatus, 'success');
      assert.equal(stAfter.json.lastSuccessName, upB.json.fileName);
      assert.equal(stAfter.json.backupCount, 2);
    } else {
      assert.equal(upB.status, 409, upB.text);
      assert.equal(upB.json.error.code, 'backup_canceled');
      assert.equal(filesAfterB.length, 1, 'canceled finalization must leave no new/orphan file');
      assert.equal(st.json.lastSuccessName, prev.fileName);
      assert.equal(st.json.lastAttemptStatus, 'failed');
    }
  } finally {
    await stopServer(serve);
  }
});

test('H3 concurrent requests and uploads: exactly one active operation, duplicate request/upload rejected, no extra/orphan files', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t, {
    config: { AutoBackup: false },
    extraArgs: ['--backup-validation-delay-ms', '350'],
  });
  const serve = await startServer(t, env);
  try {
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, body: {} });
    const prev = await createBaselineManual(env);

    // Two simultaneous manual requests: one accepted, one busy (409), never two running requests.
    const [r1, r2] = await Promise.all([
      api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } }),
      api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409], JSON.stringify([r1.text, r2.text]));
    const accepted = r1.status === 200 ? r1 : r2;
    const rejected = r1.status === 409 ? r1 : r2;
    assert.equal(accepted.json.accepted, true);
    assert.ok(accepted.json.id);
    assert.equal(rejected.json.ok, false);
    assert.equal(rejected.json.error.code, 'busy');
    const req1 = await waitNextRequest(PORT, env.token);
    const req2 = await waitNextRequest(PORT, env.token);
    assert.equal(req1.id, accepted.json.id);
    assert.equal(req2.id, accepted.json.id, 'duplicate /next may redeliver only the same single request');

    // Two simultaneous uploads for the same request: first wins, second rejected as upload-in-progress.
    const up1Promise = uploadSnapshot(PORT, env.token, req1.id, GOLDEN_FULL_BUF);
    await waitFor(() => listParts(env.backupDir).length > 0, 3000, 'first upload active during concurrent upload test', 20);
    const up2 = await uploadSnapshot(PORT, env.token, req2.id, GOLDEN_FULL_BUF);
    assert.equal(up2.status, 409, up2.text);
    assert.equal(up2.json.error.code, 'upload-in-progress');
    const up1 = await up1Promise;
    assert.equal(up1.status, 200, up1.text);
    assert.equal(up1.json.ok, true);
    const files = listBackupJson(env.backupDir);
    assert.equal(files.length, 2, JSON.stringify(files));
    assert.ok(files.includes(prev.fileName));
    assert.ok(files.includes(up1.json.fileName));
    assert.deepEqual(listParts(env.backupDir), []);
    assert.equal(sha256(await fsp.readFile(prev.filePath)), prev.hash);
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'success');
    assert.equal(st.json.lastSuccessName, up1.json.fileName);
    assert.equal(st.json.backupCount, 2);

    // Duplicate upload after completion rejected; state/files unchanged.
    const upDup = await uploadSnapshot(PORT, env.token, req1.id, GOLDEN_FULL_BUF);
    assert.equal(upDup.status, 409);
    assert.equal(upDup.json.error.code, 'no-active-request');
    assert.equal(listBackupJson(env.backupDir).length, 2);
    assert.deepEqual(listParts(env.backupDir), []);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.lastSuccessName, up1.json.fileName);
    assert.equal(st.json.backupCount, 2);
  } finally {
    await stopServer(serve);
  }
});
