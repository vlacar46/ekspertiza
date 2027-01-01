import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  EXE, PORT, PROJECT_ROOT, makeTemp, createApp, writeConfig, spawnServe, stopChild, waitPortFree, cleanTemp, runCli,
} from '../phase3/launcher-helpers.mjs';
import { BrowserSession } from '../support/browser.mjs';
import { seedFixture, waitAppReady } from '../support/app.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 15000, msg = 'condition', interval = 80) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(interval);
  }
  throw new Error('Timeout waiting for ' + msg + (lastErr ? ' :: ' + lastErr.message : ''));
}

function listParts(dir) {
  try { return fs.readdirSync(dir).filter((n) => /^\.ekspertiza-backup-.*\.part$/i.test(n)); } catch { return []; }
}

async function makeEnv(t, { config = {}, extraArgs = [] } = {}) {
  const temp = await makeTemp('ekp-mc-');
  t.after(() => cleanTemp(temp));
  const state = path.join(temp, 'state');
  const backupDir = path.join(temp, 'backups');
  const cfg = path.join(temp, 'launcher.config.json');
  const token = 'mc-' + crypto.randomBytes(12).toString('hex');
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
    '--backup-token', token, '--backup-tick-ms', '200', '--backup-timeout-seconds', '25',
    '--backup-session-stale-ms', '1500',
    ...extraArgs,
  ];
  return { temp, state, backupDir, cfg, token, common };
}

async function startServer(t, env) {
  await waitPortFree(PORT, 5000);
  const serve = await spawnServe(env.common, { timeout: 25000 });
  assert.equal(serve.result.ok, true, JSON.stringify(serve.result));
  assert.equal(serve.result.code, 'listening', JSON.stringify(serve.result));
  t.after(async () => {
    try { await stopChild(serve.child); } catch {}
    try { await fsp.unlink(serve.resultPath); } catch {}
    await waitPortFree(PORT, 5000);
  });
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

async function makeGuiApp(t) {
  const temp = await makeTemp('ekp-mc-gui-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.2.0' });
  const state = path.join(temp, 'state');
  await fsp.mkdir(path.join(state, 'migration'), { recursive: true });
  await fsp.writeFile(path.join(state, 'migration', 'completed.json'), '{"skipped":true}\n', 'utf8');
  const backupDir = path.join(temp, 'backups');
  const token = 'mcgui-' + crypto.randomBytes(12).toString('hex');
  const camToken = 'mcgui-cam-' + crypto.randomBytes(12).toString('hex');
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, {
    StateDir: state, Port: PORT, UpdateManifestUrl: '', BridgeUrl: 'http://127.0.0.1:9',
    BridgeDataDir: path.join(temp, 'bridge-data'), BackupDirectory: backupDir, AutoBackup: false,
  });
  const common = [
    '--root', app, '--state', state, '--config', cfg, '--port', String(PORT),
    '--no-desktop-shortcut', '--no-startup-update', '--camera-token', camToken,
    '--backup-token', token, '--backup-dir', backupDir,
    '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(temp, 'bridge-data'),
    '--backup-tick-ms', '200', '--backup-timeout-seconds', '25', '--backup-session-stale-ms', '60000',
  ];
  return { temp, app, state, backupDir, cfg, token, camToken, common };
}

function spawnGui(args) {
  const child = spawn(EXE, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}
function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); } catch {}
    const timer = setTimeout(resolve, 2500);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}
function readLog(state) {
  try { return fs.readFileSync(path.join(state, 'logs', 'launcher.log'), 'utf8'); } catch { return ''; }
}
function countOccurrences(text, needle) {
  let n = 0, i = 0;
  while ((i = text.indexOf(needle, i)) >= 0) { n++; i += needle.length; }
  return n;
}

// ============================== H2 ==============================

test('H2 multi-tab session: per-page leases, /next claim handoff, last-page unavailable only; browser focus/visibility heartbeat', { timeout: 120000 }, async (t) => {
  const env = await makeEnv(t, { extraArgs: ['--backup-session-stale-ms', '1200'] });
  let serve = await startServer(t, env);
  try {
    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, headers: { 'X-Backup-Page': 'page-a' }, body: {} });
    let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, true);
    assert.equal(st.json.activePages, 1);

    await api(PORT, 'POST', '/api/backup/ready', { token: env.token, headers: { 'X-Backup-Page': 'page-b' }, body: {} });
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, true);
    assert.equal(st.json.appSession, 'active');
    assert.equal(st.json.activePages, 2);

    const rq = await api(PORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', wait: false } });
    assert.equal(rq.status, 200, rq.text);
    const reqId = rq.json.id;
    const nextA = await api(PORT, 'GET', '/api/backup/next', { token: env.token, headers: { 'X-Backup-Page': 'page-a' } });
    assert.equal(nextA.status, 200, nextA.text);
    assert.equal(nextA.json.request.id, reqId, 'page-a claims pending request');
    const nextB = await api(PORT, 'GET', '/api/backup/next', { token: env.token, headers: { 'X-Backup-Page': 'page-b' } });
    assert.equal(nextB.status, 200, nextB.text);
    assert.equal(nextB.json.request, null, 'page-b must not receive the same claimed request');

    // Closing one tab must not mark the session unavailable nor cancel the pending backup request.
    const closedA = await api(PORT, 'POST', '/api/backup/unavailable', {
      token: env.token, headers: { 'X-Backup-Page': 'page-a' }, body: { reason: 'Tab A zatvoren', pageId: 'page-a' },
    });
    assert.equal(closedA.status, 200, closedA.text);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, true, 'page-b keeps session active');
    assert.equal(st.json.appSession, 'active');
    assert.equal(st.json.activePages, 1);
    assert.equal(st.json.running, true, 'closing non-last tab does not cancel active request');
    assert.equal(st.json.lastAttemptStatus, 'running');

    // Remaining tab can claim the still-pending request because the old claimant page closed.
    const nextB2 = await api(PORT, 'GET', '/api/backup/next', { token: env.token, headers: { 'X-Backup-Page': 'page-b' } });
    assert.equal(nextB2.status, 200, nextB2.text);
    assert.equal(nextB2.json.request && nextB2.json.request.id, reqId, 'page-b takes over abandoned claim');

    // Closing the last tab marks session unavailable and defers the pending request.
    const closedB = await api(PORT, 'POST', '/api/backup/unavailable', {
      token: env.token, headers: { 'X-Backup-Page': 'page-b' }, body: { reason: 'Poslednji tab zatvoren', pageId: 'page-b' },
    });
    assert.equal(closedB.status, 200, closedB.text);
    st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    assert.equal(st.json.appReady, false);
    assert.equal(st.json.appSession, 'unavailable');
    assert.equal(st.json.activePages, 0);
    assert.equal(st.json.running, false);
    assert.equal(st.json.lastAttemptStatus, 'deferred');
  } finally {
    await stopServer(serve); serve = null;
  }

  // Real page: agent sends page header, focus/visibility events trigger immediate heartbeat requests.
  serve = await startServer(t, env);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  try {
    const page = browser.page;
    const base = `http://127.0.0.1:${PORT}`;
    const serverLike = { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) };
    await seedFixture(page, serverLike, 'small');
    await page.navigate(`${base}/index.html#backup=${encodeURIComponent(env.token)}`);
    await waitAppReady(page, { timeout: 30000 });
    await waitFor(async () => {
      const s = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
      return s.json.activePages >= 1 && s.json.appReady === true;
    }, 10000, 'browser page session active');
    // Let the startup heartbeat finish; heartbeat() coalesces events while one request is in flight.
    await sleep(400);

    const beat = await page.evaluate(`(async () => {
      const orig = window.fetch;
      const calls = [];
      window.fetch = function (u) { calls.push(String(u)); return orig.apply(this, arguments); };
      try {
        window.dispatchEvent(new Event('focus'));
        await new Promise(r => setTimeout(r, 250));
        const afterFocus = calls.filter(x => x.includes('/api/backup/heartbeat')).length;
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(r => setTimeout(r, 250));
        const afterVisibility = calls.filter(x => x.includes('/api/backup/heartbeat')).length;
        return { afterFocus, afterVisibility, visibility: document.visibilityState };
      } finally { window.fetch = orig; }
    })()`);
    assert.ok(beat.afterFocus >= 1, 'focus must trigger immediate heartbeat: ' + JSON.stringify(beat));
    if (beat.visibility === 'visible') assert.ok(beat.afterVisibility >= 2, 'visible visibilitychange must trigger heartbeat: ' + JSON.stringify(beat));
  } finally {
    await browser.close().catch(() => {});
    await stopServer(serve);
  }
});

test('H2 minimized WebView2: native minimized state keeps backup session ready beyond stale threshold and restore refreshes heartbeat', { timeout: 120000 }, async (t) => {
  const env = await makeGuiApp(t);
  const probe = path.join(env.temp, 'probe.json');
  const child = spawnGui([
    ...env.common, '--backup-session-stale-ms', '600', '--no-auto-tray',
    '--webview2-probe', probe,
    '--webview2-test-minimize-ms', '600',
    '--webview2-test-restore-ms', '2600',
  ]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  await waitFor(() => fs.existsSync(probe), 40000, 'WebView2 probe');
  await waitFor(async () => {
    const s = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    return s.status === 200 && s.json.appReady === true && s.json.activePages >= 1;
  }, 10000, 'initial active session');
  await waitFor(async () => {
    const s = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    return s.json.windowMinimized === true;
  }, 8000, 'minimized window flag');
  await sleep(1400); // more than 2x sessionStaleMs=600 while minimized
  let st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.windowMinimized, true);
  assert.equal(st.json.appReady, true, 'minimized WebView2 must not expire backup session despite timer throttling');
  assert.equal(st.json.appSession, 'active');
  assert.ok(st.json.activePages >= 1);
  await waitFor(async () => {
    const s = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    return s.json.windowMinimized === false;
  }, 10000, 'restored window flag');
  await sleep(250);
  st = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
  assert.equal(st.json.appReady, true, 'session remains active after restore/focus/visibility heartbeat');
  assert.equal(st.json.appSession, 'active');
  const log = readLog(env.state);
  assert.match(log, /Application window minimized; backup session kept alive/);
  assert.match(log, /Application window restored; backup session grace refreshed/);
  assert.equal(log.includes(env.token), false);
  assert.equal(listParts(env.backupDir).length, 0);
});

test('H2 WebView2 ProcessFailed: BrowserProcessExited marks session unavailable and RenderProcessExited reloads page', { timeout: 150000 }, async (t) => {
  const env = await makeGuiApp(t);
  const probe = path.join(env.temp, 'probe.json');
  let child = spawnGui([
    ...env.common, '--no-auto-tray',
    '--webview2-probe', probe,
    '--webview2-test-process-failed-ms', '800',
    '--webview2-test-process-failed-kind', 'BrowserProcessExited',
  ]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  await waitFor(() => fs.existsSync(probe), 40000, 'WebView2 probe');
  await waitFor(async () => {
    const s = await api(PORT, 'GET', '/api/backup/status', { token: env.token });
    return s.status === 200 && s.json.appReady === false && s.json.appSession === 'unavailable';
  }, 12000, 'session unavailable after BrowserProcessExited');
  await waitFor(() => readLog(env.state).includes('WebView2 proces je prekinut (BrowserProcessExited'), 5000, 'ProcessFailed log');
  const log1 = readLog(env.state);
  assert.match(log1, /WebView2 ProcessFailed callback/);
  assert.ok(child.exitCode === null, 'launcher remains running after app process failure');
  await killTree(child); child = null;
  await waitPortFree(PORT, 5000);

  // Renderer failure path: callback marks unavailable then reloads the page; new page becomes ready again.
  const probe2 = path.join(env.temp, 'probe2.json');
  const state2 = path.join(env.temp, 'state2');
  await fsp.mkdir(path.join(state2, 'migration'), { recursive: true });
  await fsp.writeFile(path.join(state2, 'migration', 'completed.json'), '{"skipped":true}\n', 'utf8');
  const cfg2 = path.join(env.temp, 'launcher2.config.json');
  await writeConfig(cfg2, {
    StateDir: state2, Port: PORT, UpdateManifestUrl: '', BridgeUrl: 'http://127.0.0.1:9',
    BridgeDataDir: path.join(env.temp, 'bridge-data'), BackupDirectory: env.backupDir, AutoBackup: false,
  });
  const token2 = 'mcgui2-' + crypto.randomBytes(12).toString('hex');
  const common2 = [
    '--root', env.app, '--state', state2, '--config', cfg2, '--port', String(PORT),
    '--no-desktop-shortcut', '--no-startup-update', '--backup-token', token2, '--backup-dir', env.backupDir,
    '--bridge-url', 'http://127.0.0.1:9', '--bridge-data-dir', path.join(env.temp, 'bridge-data'),
    '--backup-session-stale-ms', '60000', '--no-auto-tray',
    '--webview2-probe', probe2,
    '--webview2-test-process-failed-ms', '1600',
    '--webview2-test-process-failed-kind', 'RenderProcessExited',
  ];
  child = spawnGui(common2);
  await waitFor(() => fs.existsSync(probe2), 40000, 'WebView2 probe2');
  await waitFor(() => readLog(state2).includes('Reloading WebView2 page after process failure.'), 15000, 'renderer failure reload log');
  await waitFor(async () => {
    const s = await api(PORT, 'GET', '/api/backup/status', { token: token2 });
    return s.status === 200 && s.json.appReady === true && s.json.activePages >= 1;
  }, 15000, 'session ready again after reload');
  await waitFor(() => countOccurrences(readLog(state2), 'WebView2 navigation completed:') >= 2, 10000, 'reloaded page navigation completed log');
  const log2 = readLog(state2);
  assert.match(log2, /WebView2 proces je prekinut \(RenderProcessExited/);
  assert.ok(countOccurrences(log2, 'WebView2 navigation completed:') >= 2, 'page reloaded after renderer failure');
  await killTree(child); child = null;
});

// ============================== M3 ==============================

test('M3 existing-server/x.bat mode: clear backup-unavailable status, no backup/camera tokens in app URL, serve-mode result reports unavailable', { timeout: 90000 }, async (t) => {
  const env = await makeGuiApp(t);
  const existing = http.createServer((req, res) => {
    if (req.url === '/index.html' || req.url === '/') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><title>BATTERY SERVIS</title><script src="js/app.js"></script>');
    } else { res.statusCode = 404; res.end('not found'); }
  });
  await new Promise((resolve) => existing.listen(PORT, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { try { existing.close(() => resolve()); } catch { resolve(); } }));
  const probe = path.join(env.temp, 'browser-probe.txt');
  const child = spawnGui([
    ...env.common, '--external-browser', '--browser-no-launch', '--browser-probe', probe,
  ]);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  await waitFor(() => fs.existsSync(probe), 30000, 'existing-server browser probe');
  const url = (await fsp.readFile(probe, 'utf8')).trim();
  assert.equal(url, 'http://127.0.0.1:8080/', 'existing server mode must not append backup/camera tokens: ' + url);
  await waitFor(() => readLog(env.state).includes('Launcher hidden to tray (no update available).'), 5000, 'no-update auto tray hide');
  const log = readLog(env.state);
  assert.match(log, /Existing application server detected on port 8080/);
  assert.match(log, /Backup unavailable: Backup nije dostupan u režimu postojećeg servera/);
  assert.match(log, /Launcher hidden to tray \(no update available\)/);
  assert.equal(log.includes(env.token), false, 'backup token not logged');
  assert.equal(log.includes(env.camToken), false, 'camera token not logged');
  assert.ok(fs.readFileSync(path.join(PROJECT_ROOT, 'x.bat'), 'utf8').includes('backup API'));

  await killTree(child);
  // CLI --serve against the same existing app server also clearly reports backup availability false.
  const r = await runCli(['--root', env.app, '--state', env.state, '--config', env.cfg, '--port', String(PORT)], ['--serve']);
  assert.equal(r.code, 0);
  assert.equal(r.result.ok, true);
  assert.equal(r.result.code, 'existing-app-server');
  assert.equal(r.result.externalServerMode, true);
  assert.equal(r.result.backupAvailable, false);
  assert.match(r.result.message, /Backup API nije dostupan/);
});

// ============================== Tray / single-instance ==============================

test('Launcher tray: no-update startup hides to tray; second desktop launch exits fast and asks existing launcher to open only WebView2 (not another launcher/server)', { timeout: 150000 }, async (t) => {
  const env = await makeGuiApp(t);
  const probe = path.join(env.temp, 'probe.json');
  const args = [
    ...env.common,
    '--webview2-probe', probe,
    '--webview2-test-close-ms', '1400',
  ];
  const child = spawnGui(args);
  t.after(async () => { await killTree(child); await waitPortFree(PORT, 5000); });
  await waitFor(() => fs.existsSync(probe), 40000, 'first WebView2 probe');
  await waitFor(() => readLog(env.state).includes('Launcher hidden to tray (no update available).'), 10000, 'first launcher hidden to tray');
  await waitFor(() => readLog(env.state).includes('WebView2 aplikacija je zatvorena.'), 15000, 'first WebView2 closed');
  assert.equal(child.exitCode, null, 'launcher stays alive in tray after app window closes');
  const logBefore = readLog(env.state);
  assert.equal(countOccurrences(logBefore, 'GUI static server listening'), 1, 'single launcher server');
  assert.equal(countOccurrences(logBefore, 'WebView2 navigation completed:'), 1, 'first app window opened once');

  // Simulate clicking the desktop shortcut again: second process must only signal the running launcher and exit 0.
  const second = spawnGui([...env.common, '--no-desktop-shortcut']);
  const exitCode = await new Promise((resolve) => {
    const timer = setTimeout(() => { try { second.kill(); } catch {} resolve('timeout'); }, 10000);
    second.once('exit', (code) => { clearTimeout(timer); resolve(code); });
  });
  assert.equal(exitCode, 0, 'second launcher invocation should exit 0 after IPC activation');
  await waitFor(() => {
    const l = readLog(env.state);
    return l.includes('Second launcher invocation received; opening/activating WebView2 only') && countOccurrences(l, 'WebView2 navigation completed:') >= 2;
  }, 20000, 'existing launcher reopens only WebView2 on second invocation');
  const logAfter = readLog(env.state);
  assert.match(logAfter, /Launcher already running; activation sent to existing instance/);
  assert.equal(countOccurrences(logAfter, 'GUI static server listening'), 1, 'second invocation must not start another launcher/server');
  assert.equal(logAfter.includes('showing launcher window'), false, 'second invocation must not show launcher window');
  assert.equal(child.exitCode, null, 'existing launcher still running in tray after activation');
  await waitFor(() => readLog(env.state).includes('WebView2 aplikacija je zatvorena.'), 15000, 'reopened WebView2 closed by test hook');
  assert.equal(child.exitCode, null, 'launcher remains in tray after second close');
});

test('Milestone C release maturity: combined Setup spec includes Launcher + app + Bridge and release procedure has code-signing guard/verification', () => {
  const releaseVersion = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'version.json'), 'utf8')).version;
  const iss = fs.readFileSync(path.join(PROJECT_ROOT, 'camera', 'packaging', 'Ekspertiza-' + releaseVersion + '.iss'), 'utf8');
  assert.ok(iss.includes('Source: "Ekspertiza\\EkspertizaLauncher.exe"'), 'combined installer includes launcher EXE');
  assert.ok(iss.includes('Source: "Ekspertiza\\app\\*"'), 'combined installer includes production app files');
  assert.ok(iss.includes('Source: "Bridge\\EkspertizaCameraBridge.exe"'), 'combined installer includes Bridge EXE');
  const build = fs.readFileSync(path.join(PROJECT_ROOT, 'camera', 'packaging', 'build-release.ps1'), 'utf8');
  for (const needle of ['-SignThumbprint', '-RequireCodeSignature', 'Resolve-SignTool', 'Get-AuthenticodeSignature', 'Sign-AndVerify', 'CODE-SIGNING.json', 'CODE-SIGNING.json']) {
    assert.ok(build.includes(needle), 'build-release.ps1 includes ' + needle);
  }
  assert.ok(build.includes('Staging missing required combined-installer input'), 'build verifies combined payload');
  const policy = fs.readFileSync(path.join(PROJECT_ROOT, 'RELEASE-POLICY.md'), 'utf8');
  assert.ok(policy.includes('Windows code-signing decision and verification'), 'release policy documents code-signing decision');
  assert.ok(policy.includes('unsigned-no-commercial-certificate'), 'release policy records unsigned decision');
  const readme = fs.readFileSync(path.join(PROJECT_ROOT, 'camera', 'packaging', 'README-RELEASE.txt'), 'utf8');
  assert.ok(readme.includes('CODE-SIGNING.json'));
  const uputstvo = fs.readFileSync(path.join(PROJECT_ROOT, 'camera', 'packaging', 'UPUTSTVO-ZA-INSTALACIJU.txt'), 'utf8');
  assert.ok(uputstvo.includes('Get-AuthenticodeSignature'));
});
