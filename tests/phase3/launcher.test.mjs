import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import {
  EXE, PORT, PROJECT_ROOT, makeTemp, createApp, makeKeys, writeConfig, runCli, spawnServe, stopChild,
  waitPortFree, fetchText, listSiblingTempDirs, cleanTemp, waitFileJson, readShortcut,
} from './launcher-helpers.mjs';
import { startServer } from '../support/server.mjs';
import { createRelease, collectAppFiles, buildZipBuffer, sha256, verifyManifestBytes } from '../../launcher/release-lib.mjs';
import { BrowserSession } from '../support/browser.mjs';

async function setupScenario(t, { installed = '5.0.0', candidate = '5.1.0', configOverrides = {} } = {}) {
  const temp = await makeTemp('ekp-p3-scn-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: installed, marker: 'v' + installed.replace(/\./g, '') });
  const state = path.join(temp, 'state');
  const keys = await makeKeys(path.join(temp, 'keys'));
  const server = await startServer({ root: temp, port: 0, quiet: true });
  let serverClosed = false;
  t.after(async () => { if (!serverClosed) { try { await server.close(); } catch {} } });
  const relDir = path.join(temp, 'release');
  let release = null;
  async function buildCandidate(version, opts = {}) {
    const src = path.join(temp, 'src-' + version + '-' + Math.random().toString(16).slice(2));
    await createApp(src, { version, marker: 'v' + version.replace(/\./g, '') });
    if (fs.existsSync(relDir)) await fsp.rm(relDir, { recursive: true, force: true });
    release = await createRelease({ root: src, outDir: relDir, privateKeyPem: keys.privateKey, baseUrl: server.url('/release'), ...opts });
    return release;
  }
  if (candidate) await buildCandidate(candidate);
  const cfgPath = path.join(temp, 'launcher.config.json');
  await writeConfig(cfgPath, {
    UpdateManifestUrl: server.url('/release/latest.json'),
    TrustedPublicKeyPath: keys.pubXmlPath, StateDir: state, Port: PORT, ...configOverrides,
  });
  const common = ['--root', app, '--state', state, '--config', cfgPath, '--port', String(PORT)];
  return {
    temp, app, state, keys, server, relDir, cfgPath, common,
    buildCandidate,
    get release() { return release; },
    closeServer: async () => { if (!serverClosed) { serverClosed = true; await server.close(); } },
    version: async () => JSON.parse(await fsp.readFile(path.join(app, 'version.json'), 'utf8')).version,
    appJs: async () => fsp.readFile(path.join(app, 'js/app.js'), 'utf8'),
  };
}

function makeStoredZip(entries) {
  const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
  const crc32 = (buf) => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const locals = [], centrals = []; let off = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8'); const data = Buffer.from(e.data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x5A21, 12); lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, data);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x031E, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x5A21, 14); ch.writeUInt32LE(crc32(data), 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(0, 42); ch.writeUInt32LE(off, 42); centrals.push(ch, name);
    off += lh.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals); const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test('Phase 3 launcher: serves app on stable 127.0.0.1:8080 origin, prevents duplicate instances, handles port conflicts and startup failures', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const s = await setupScenario(t, { candidate: null });
  let serve = null;
  try {
    serve = await spawnServe(s.common);
    assert.equal(serve.result.ok, true);
    assert.equal(serve.result.code, 'listening');
    assert.equal(serve.result.url, 'http://127.0.0.1:8080/');
    assert.equal(serve.result.installedVersion, '5.0.0');
    const index = await fetchText('http://127.0.0.1:8080/');
    assert.equal(index.status, 200);
    assert.match(index.text, /<title>BATTERY SERVIS<\/title>/);
    assert.match(index.headers['content-type'], /text\/html/);
    const ver = await fetchText('http://127.0.0.1:8080/version.json');
    assert.equal(ver.status, 200);
    assert.equal(JSON.parse(ver.text).version, '5.0.0');
    // traversal attempt against the static server must not expose files outside app root
    const trav = await fetchText('http://127.0.0.1:8080/..%2f..%2fwindows%2fwin.ini');
    assert.ok(trav.status === 403 || trav.status === 404);
    // duplicate launcher process while first server is running
    const dup = await runCli(s.common, ['--serve']);
    assert.equal(dup.result.ok, false, JSON.stringify(dup.result));
    assert.equal(dup.result.code, 'already-running');
    assert.equal(dup.code, 3);
    const still = await fetchText('http://127.0.0.1:8080/index.html');
    assert.equal(still.status, 200);
  } finally {
    await stopChild(serve && serve.child);
    await waitPortFree(PORT, 5000);
  }
  // missing application root -> clear startup failure
  const missing = await runCli(['--root', path.join(s.temp, 'does-not-exist'), '--state', s.state, '--config', s.cfgPath, '--port', String(PORT)], ['--serve']);
  assert.equal(missing.result.ok, false);
  assert.equal(missing.result.code, 'app-not-found');
  assert.equal(missing.code, 1);

  // foreign server occupying port 8080 -> refuse alternate port (stable origin/data protection)
  const foreign = http.createServer((req, res) => { res.statusCode = 404; res.end('not ekspertiza'); });
  await new Promise((resolve) => foreign.listen(PORT, '127.0.0.1', resolve));
  try {
    const conflict = await runCli(s.common, ['--serve']);
    assert.equal(conflict.result.ok, false);
    assert.equal(conflict.result.code, 'port-in-use');
    assert.match(conflict.result.message, /8080/);
  } finally { await new Promise((resolve) => foreign.close(resolve)); }
  await waitPortFree(PORT, 5000);
  // existing x.bat-style app server already serving the same app at the same origin
  const existing = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>BATTERY SERVIS</title><script src="js/app.js"></script>');
  });
  await new Promise((resolve) => existing.listen(PORT, '127.0.0.1', resolve));
  try {
    const ex = await runCli(s.common, ['--serve']);
    assert.equal(ex.result.ok, true);
    assert.equal(ex.result.code, 'existing-app-server');
  } finally { await new Promise((resolve) => existing.close(resolve)); }
  await waitPortFree(PORT, 5000);
});

test('Phase 3 updater: no update, new version stage/install (postponed until install), offline launch, rollback', { timeout: 120000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const s = await setupScenario(t, { installed: '5.0.0', candidate: '5.0.0' });
  // 1) no update available
  let r = await runCli(s.common, ['--check-update']);
  assert.equal(r.code, 0);
  assert.equal(r.result.ok, true);
  assert.equal(r.result.code, 'up-to-date');
  assert.equal(r.result.updateAvailable, false);
  assert.equal(r.result.upToDate, true);
  // 2) new release 5.1.0
  const rel = await s.buildCandidate('5.1.0');
  r = await runCli(s.common, ['--check-update']);
  assert.equal(r.code, 0);
  assert.equal(r.result.code, 'update-available');
  assert.equal(r.result.installedVersion, '5.0.0');
  assert.equal(r.result.availableVersion, '5.1.0');
  assert.equal(r.result.staged, false);
  // 3) background download/stage: verifies, does not install (postpone semantics: user later installs)
  r = await runCli(s.common, ['--check-update', '--download']);
  assert.equal(r.code, 0);
  assert.equal(r.result.code, 'update-staged');
  assert.equal(r.result.staged, true);
  assert.equal(await s.version(), '5.0.0', 'download/stage must not modify active application files');
  assert.match(await s.appJs(), /window\.__EKS_TEST_MARKER = "v500"/);
  assert.ok(fs.existsSync(path.join(s.state, 'updates', 'staging', '5.1.0', 'files', 'version.json')));
  const stagedVer = JSON.parse(await fsp.readFile(path.join(s.state, 'updates', 'staging', '5.1.0', 'files', 'version.json'), 'utf8'));
  assert.equal(stagedVer.version, '5.1.0');
  // 4) install later
  r = await runCli(s.common, ['--install-update']);
  assert.equal(r.code, 0, JSON.stringify(r.result));
  assert.equal(r.result.ok, true);
  assert.equal(r.result.code, 'updated');
  assert.equal(r.result.installed, true);
  assert.equal(r.result.fromVersion, '5.0.0');
  assert.equal(r.result.toVersion, '5.1.0');
  assert.equal(r.result.installedVersion, '5.1.0');
  assert.equal(await s.version(), '5.1.0');
  assert.match(await s.appJs(), /window\.__EKS_TEST_MARKER = "v510"/);
  assert.ok(fs.existsSync(path.join(r.result.backupDir, 'files', 'version.json')));
  assert.equal(JSON.parse(await fsp.readFile(path.join(r.result.backupDir, 'files', 'version.json'), 'utf8')).version, '5.0.0');
  assert.equal(fs.existsSync(path.join(s.state, 'updates', 'install-progress.json')), false);
  assert.deepEqual(listSiblingTempDirs(s.app), []);
  // 5) offline launch after update (update source stopped): local app still starts
  await s.closeServer();
  const serve = await spawnServe(s.common);
  try {
    assert.equal(serve.result.ok, true);
    assert.equal(serve.result.installedVersion, '5.1.0');
    const idx = await fetchText('http://127.0.0.1:8080/index.html');
    assert.equal(idx.status, 200);
    const ver = await fetchText('http://127.0.0.1:8080/version.json');
    assert.equal(JSON.parse(ver.text).version, '5.1.0');
  } finally { await stopChild(serve.child); await waitPortFree(PORT, 5000); }
  // 6) successful explicit rollback to previous version
  r = await runCli(s.common, ['--rollback']);
  assert.equal(r.code, 0, JSON.stringify(r.result));
  assert.equal(r.result.ok, true);
  assert.equal(r.result.rolledBack, true);
  assert.equal(r.result.fromVersion, '5.1.0');
  assert.equal(r.result.toVersion, '5.0.0');
  assert.equal(await s.version(), '5.0.0');
  assert.match(await s.appJs(), /window\.__EKS_TEST_MARKER = "v500"/);
});

test('Phase 3 updater security: rejects bad signature, bad SHA-256, corrupted ZIP, unsafe archive paths, insufficient disk space', { timeout: 120000 }, async (t) => {
  const s = await setupScenario(t, { installed: '5.0.0', candidate: null });
  const assertAppUntouched = async () => {
    assert.equal(await s.version(), '5.0.0');
    assert.match(await s.appJs(), /window\.__EKS_TEST_MARKER = "v500"/);
    assert.deepEqual(listSiblingTempDirs(s.app), []);
    assert.equal(fs.existsSync(path.join(s.state, 'updates', 'install-progress.json')), false);
  };
  const stagingVersionDir = path.join(s.state, 'updates', 'staging', '5.1.0');

  // invalid signature (valid JSON/package, tampered signature)
  await s.buildCandidate('5.1.0');
  await fsp.writeFile(path.join(s.relDir, 'latest.json.sig'), Buffer.from('A'.repeat(344), 'ascii'));
  let r = await runCli(s.common, ['--check-update', '--download']);
  assert.equal(r.code, 1);
  assert.equal(r.result.code, 'signature-invalid');
  await assertAppUntouched();
  assert.equal(fs.existsSync(stagingVersionDir), false);

  // invalid SHA-256: signed manifest claims a different package hash
  await s.buildCandidate('5.1.0', { manifestMutator: (m) => { m.package.sha256 = '0'.repeat(64); } });
  r = await runCli(s.common, ['--check-update', '--download']);
  assert.equal(r.code, 1);
  assert.equal(r.result.code, 'sha256-mismatch');
  await assertAppUntouched();
  assert.equal(fs.existsSync(stagingVersionDir), false);

  // corrupted ZIP whose SHA-256 matches the signed manifest
  const corrupt = Buffer.from('PK\u0003\u0004 this is not a valid zip archive', 'binary');
  await s.buildCandidate('5.1.0', { packageBufferOverride: corrupt });
  r = await runCli(s.common, ['--check-update', '--download']);
  assert.equal(r.code, 1);
  assert.equal(r.result.code, 'archive-invalid');
  await assertAppUntouched();
  assert.equal(fs.existsSync(stagingVersionDir), false);

  // unexpected/traversal ZIP path (signed manifest + matching SHA, malicious archive content)
  const evilZip = makeStoredZip([
    { name: '../evil.txt', data: 'EVIL' },
    { name: 'index.html', data: 'x' },
    { name: 'version.json', data: JSON.stringify({ app: 'ekspertiza', version: '5.1.0' }) },
  ]);
  const srcEvil = path.join(s.temp, 'src-evil');
  await createApp(srcEvil, { version: '5.1.0', marker: 'v510' });
  if (fs.existsSync(s.relDir)) await fsp.rm(s.relDir, { recursive: true, force: true });
  await createRelease({ root: srcEvil, outDir: s.relDir, privateKeyPem: s.keys.privateKey, baseUrl: s.server.url('/release'), packageBufferOverride: evilZip });
  r = await runCli(s.common, ['--check-update', '--download']);
  assert.equal(r.code, 1);
  assert.equal(r.result.code, 'archive-invalid');
  await assertAppUntouched();
  assert.equal(fs.existsSync(path.join(s.temp, 'evil.txt')), false, 'path traversal file must never be created');
  assert.equal(fs.existsSync(path.join(path.dirname(s.app), 'evil.txt')), false);

  // insufficient disk space (configured reserve bigger than available free space)
  await s.buildCandidate('5.1.0');
  const cfgReserve = path.join(s.temp, 'launcher-reserve.config.json');
  await writeConfig(cfgReserve, {
    UpdateManifestUrl: s.server.url('/release/latest.json'), TrustedPublicKeyPath: s.keys.pubXmlPath,
    StateDir: s.state, Port: PORT, MinFreeSpaceReserveBytes: 1000000000000000,
  });
  r = await runCli(['--root', s.app, '--state', s.state, '--config', cfgReserve, '--port', String(PORT)], ['--check-update', '--download']);
  assert.equal(r.code, 1);
  assert.equal(r.result.code, 'insufficient-space');
  await assertAppUntouched();
  assert.equal(fs.existsSync(stagingVersionDir), false);
});

test('Phase 3 updater recovery: failed installation rolls back; interrupted installs recover; rollback works', { timeout: 120000 }, async (t) => {
  const s = await setupScenario(t, { installed: '5.0.0', candidate: '5.1.0' });
  // failed installation after swap -> automatic rollback restores previous files
  let r = await runCli(s.common, ['--install-update', '--simulate-failure', 'after-swap']);
  assert.equal(r.code, 1);
  assert.equal(r.result.ok, false);
  assert.equal(r.result.code, 'install-failed');
  assert.match(r.result.message, /Prethodna verzija je vraćena/);
  assert.equal(await s.version(), '5.0.0');
  assert.match(await s.appJs(), /window\.__EKS_TEST_MARKER = "v500"/);
  assert.equal(fs.existsSync(path.join(s.state, 'updates', 'install-progress.json')), false);
  assert.deepEqual(listSiblingTempDirs(s.app), []);

  // interrupted installation at old-moved (app root absent, old dir beside it) -> recovery restores old version
  r = await runCli(s.common, ['--install-update', '--simulate-crash', 'old-moved']);
  assert.equal(r.code, 99);
  assert.equal(r.result, null);
  const progressPath = path.join(s.state, 'updates', 'install-progress.json');
  assert.equal(JSON.parse(await fsp.readFile(progressPath, 'utf8')).phase, 'old-moved');
  assert.equal(fs.existsSync(path.join(s.app, 'index.html')), false);
  assert.ok(listSiblingTempDirs(s.app).some((n) => n.startsWith('.ekspertiza-old-')));
  let st = await runCli(s.common, ['--status']);
  assert.equal(st.code, 0);
  assert.equal(st.result.ok, true);
  assert.equal(st.result.recovered, true);
  assert.equal(st.result.installedVersion, '5.0.0');
  assert.equal(await s.version(), '5.0.0');
  assert.match(await s.appJs(), /window\.__EKS_TEST_MARKER = "v500"/);
  assert.equal(fs.existsSync(progressPath), false);
  assert.deepEqual(listSiblingTempDirs(s.app), []);

  // interrupted installation at new-moved -> recovery verifies new version and completes it
  r = await runCli(s.common, ['--install-update', '--simulate-crash', 'new-moved']);
  assert.equal(r.code, 99);
  assert.equal(JSON.parse(await fsp.readFile(progressPath, 'utf8')).phase, 'new-moved');
  assert.equal(await s.version(), '5.1.0');
  st = await runCli(s.common, ['--status']);
  assert.equal(st.code, 0);
  assert.equal(st.result.recovered, true);
  assert.equal(st.result.installedVersion, '5.1.0');
  assert.equal(await s.version(), '5.1.0');
  assert.equal(fs.existsSync(progressPath), false);
  assert.deepEqual(listSiblingTempDirs(s.app), []);
  const lastInstall = JSON.parse(await fsp.readFile(path.join(s.state, 'updates', 'last-install.json'), 'utf8'));
  assert.equal(lastInstall.result, 'recovered-completed');
  assert.equal(lastInstall.toVersion, '5.1.0');

  // explicit rollback behind the recovered update restores 5.0.0
  r = await runCli(s.common, ['--rollback']);
  assert.equal(r.code, 0, JSON.stringify(r.result));
  assert.equal(r.result.toVersion, '5.0.0');
  assert.equal(await s.version(), '5.0.0');
  assert.match(await s.appJs(), /window\.__EKS_TEST_MARKER = "v500"/);
});

test('Phase 3 updater: interrupted download leaves app untouched; only update metadata/package is requested (no customer data)', { timeout: 90000 }, async (t) => {
  const temp = await makeTemp('ekp-p3-priv-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.0.0', marker: 'v500' });
  await fsp.writeFile(path.join(app, 'customer-secret-local.txt'), 'CUSTOMER SECRET MUST NEVER LEAVE THIS FOLDER', 'utf8');
  const state = path.join(temp, 'state');
  const keys = await makeKeys(path.join(temp, 'keys'));
  const relDir = path.join(temp, 'release');
  const requests = [];
  const upd = http.createServer(async (req, res) => {
    requests.push({ method: req.method, url: req.url });
    try {
      if (req.method !== 'GET') { res.statusCode = 405; res.end('method'); return; }
      const u = new URL(req.url, 'http://127.0.0.1');
      if (!u.pathname.startsWith('/release/')) { res.statusCode = 404; res.end('not found'); return; }
      const name = u.pathname.slice('/release/'.length);
      if (!/^[A-Za-z0-9._-]+$/.test(name)) { res.statusCode = 404; res.end(); return; }
      const p = path.join(relDir, name);
      if (!fs.existsSync(p)) { res.statusCode = 404; res.end('missing'); return; }
      const data = await fsp.readFile(p);
      res.setHeader('Content-Length', String(data.length));
      res.end(data);
    } catch { res.statusCode = 500; res.end('err'); }
  });
  await new Promise((resolve) => upd.listen(0, '127.0.0.1', resolve));
  const upPort = upd.address().port;
  t.after(() => new Promise((resolve) => { try { upd.close(() => resolve()); } catch { resolve(); } }));
  const src = path.join(temp, 'src510');
  await createApp(src, { version: '5.1.0', marker: 'v510' });
  await createRelease({ root: src, outDir: relDir, privateKeyPem: keys.privateKey, baseUrl: `http://127.0.0.1:${upPort}/release` });
  const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, { UpdateManifestUrl: `http://127.0.0.1:${upPort}/release/latest.json`, TrustedPublicKeyPath: keys.pubXmlPath, StateDir: state, Port: PORT });
  const common = ['--root', app, '--state', state, '--config', cfg, '--port', String(PORT)];
  const r = await runCli(common, ['--check-update', '--download']);
  assert.equal(r.code, 0, JSON.stringify(r.result));
  assert.equal(r.result.code, 'update-staged');
  assert.ok(requests.length >= 3);
  for (const req of requests) {
    assert.equal(req.method, 'GET');
    assert.ok(!req.url.includes('?'), 'no query data sent to update source');
    assert.ok(['/release/latest.json', '/release/latest.json.sig', '/release/Ekspertiza-5.1.0.zip'].includes(req.url), 'unexpected request: ' + req.url);
    assert.ok(!/secret|customer|ekspertiza-v5|indexeddb/i.test(req.url));
  }
  assert.ok(requests.some((x) => x.url === '/release/Ekspertiza-5.1.0.zip'), 'package downloaded');
  assert.ok(!JSON.stringify(requests).includes('CUSTOMER SECRET'));
  assert.equal(await JSON.parse(await fsp.readFile(path.join(app, 'version.json'), 'utf8')).version, '5.0.0');

  // interrupted download: server announces full Content-Length but closes mid-package -> no install, app untouched
  const rel = JSON.parse(await fsp.readFile(path.join(relDir, 'latest.json'), 'utf8'));
  const pkg = await fsp.readFile(path.join(relDir, rel.package.filename));
  const truncSrv = http.createServer((req, res) => {
    if (req.url === '/latest.json') { res.setHeader('Content-Length', String(fs.statSync(path.join(relDir, 'latest.json')).size)); fs.createReadStream(path.join(relDir, 'latest.json')).pipe(res); return; }
    if (req.url === '/latest.json.sig') { fs.createReadStream(path.join(relDir, 'latest.json.sig')).pipe(res); return; }
    if (req.url === '/Ekspertiza-5.1.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': String(pkg.length) });
      res.write(pkg.slice(0, Math.floor(pkg.length / 2)));
      setTimeout(() => { try { req.socket.destroy(); } catch {} }, 30);
      return;
    }
    res.statusCode = 404; res.end();
  });
  await new Promise((resolve) => truncSrv.listen(0, '127.0.0.1', resolve));
  const tport = truncSrv.address().port;
  t.after(() => new Promise((resolve) => { try { truncSrv.close(() => resolve()); } catch { resolve(); } }));
  const manifest = JSON.parse(await fsp.readFile(path.join(relDir, 'latest.json'), 'utf8'));
  manifest.package.url = `http://127.0.0.1:${tport}/Ekspertiza-5.1.0.zip`;
  const { writeSignedManifest } = await import('../../launcher/release-lib.mjs');
  const truncDir = path.join(temp, 'trunc');
  await writeSignedManifest(truncDir, manifest, keys.privateKey);
  // reuse manifest/sig from truncDir with a tiny static server
  const tsrv = await startServer({ root: temp, port: 0, quiet: true });
  t.after(() => tsrv.close().catch(() => {}));
  const cfg2 = path.join(temp, 'cfg-trunc.json');
  await writeConfig(cfg2, { UpdateManifestUrl: tsrv.url('/trunc/latest.json'), TrustedPublicKeyPath: keys.pubXmlPath, StateDir: path.join(temp, 'state-trunc'), Port: PORT });
  const r2 = await runCli(['--root', app, '--state', path.join(temp, 'state-trunc'), '--config', cfg2, '--port', String(PORT)], ['--check-update', '--download']);
  assert.equal(r2.code, 1);
  assert.ok(['size-mismatch', 'download-failed'].includes(r2.result.code), 'code ' + r2.result.code);
  assert.equal(JSON.parse(await fsp.readFile(path.join(app, 'version.json'), 'utf8')).version, '5.0.0');
  const stageDir = path.join(temp, 'state-trunc', 'updates', 'staging', '5.1.0');
  assert.equal(fs.existsSync(stageDir), false, 'partial download/stage removed');
});


test('Phase 3 launcher + real browser: application update preserves IndexedDB origin, orders, settings, signatures, photos and backups', { timeout: 180000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const s = await setupScenario(t, { installed: '5.0.0', candidate: '5.1.0' });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); await waitPortFree(PORT, 5000); });
  let serve = null;
  try {
    serve = await spawnServe(s.common);
    assert.equal(serve.result.ok, true);
    const page = browser.page;
    await page.navigate('http://127.0.0.1:8080/index.html');
    await page.waitFor("typeof DASH === 'object' && typeof Nal === 'object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva')", { timeout: 30000 });
    const created = await page.evaluate(`(async () => {
      const skip = document.getElementById('stSkip'); if (skip) skip.click();
      newNalog();
      document.getElementById('f_korisnik').value = 'KUPAC FIKSTURA';
      document.getElementById('f_model').value = 'VARTA TEST P0 60';
      document.getElementById('f_adresa').value = 'TEST ADRESA 1';
      document.getElementById('f_telefon').value = '0600000099';
      refresh();
      const broj = document.getElementById('f_id_br').value;
      await saveNalog();
      try { document.getElementById('dOrder').close(); } catch (e) {}
      Sig.set('PETAR TEST', 'data:image/png;base64,AAAA');
      await EkspertizaDB.savePhotos('nalog:' + broj, [{ d: 'data:image/jpeg;base64,BBBB', w: 2, h: 2 }]);
      LS.set('ekspertiza_podesavanja_servisa', { naziv: 'PERSIST SERVIS', adresa: 'TEST ADRESA 1', mesto: 'ZEMUN', tel: '011', email: 'a@b.c', serviseri: 'PETAR TEST', tema: 'light', akcent: 'plava', izgled: 'modern', efekti: false, logoPdf: true, logoData: '', tx: {}, reversRok: '', oprema: '', vansud: '', granice: {} });
      await EkspertizaDB.autoBackup(true);
      await EkspertizaDB.flush();
      return { broj, origin: location.origin, version: (await (await fetch('/version.json')).json()).version, marker: window.__EKS_TEST_MARKER, backups: (await EkspertizaDB.listBackups()).length };
    })()`);
    assert.equal(created.origin, 'http://127.0.0.1:8080');
    assert.equal(created.version, '5.0.0');
    assert.equal(created.marker, 'v500');
    const orderNumber = created.broj;
    assert.ok(created.backups >= 1);
    // stop server, install update via launcher CLI (health-checked on same port), then restart launcher server
    await stopChild(serve.child); serve = null;
    await waitPortFree(PORT, 5000);
    const upd = await runCli(s.common, ['--install-update']);
    assert.equal(upd.code, 0, JSON.stringify(upd.result));
    assert.equal(upd.result.installedVersion, '5.1.0');
    await s.closeServer(); // update source offline for the post-update launch
    serve = await spawnServe(s.common);
    assert.equal(serve.result.ok, true);
    assert.equal(serve.result.installedVersion, '5.1.0');
    // same browser profile + same origin: new version loads and IndexedDB data is intact
    await page.navigate('http://127.0.0.1:8080/index.html');
    await page.waitFor("typeof DASH === 'object' && typeof Nal === 'object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva')", { timeout: 30000 });
    const after = await page.evaluate(`(async () => {
      const id = ${JSON.stringify(orderNumber)};
      const backups = await EkspertizaDB.listBackups();
      const first = backups.length ? await EkspertizaDB.getBackup(backups[backups.length - 1].id) : null;
      return {
        origin: location.origin, version: (await (await fetch('/version.json')).json()).version, marker: window.__EKS_TEST_MARKER,
        order: Nal.get(id)?.f?.f_korisnik || null, orderModel: Nal.get(id)?.f?.f_model || null,
        sig: Sig.get('PETAR TEST'), photos: await EkspertizaDB.getPhotos('nalog:' + id), settings: LS.get('ekspertiza_podesavanja_servisa', null)?.naziv || null,
        backups: backups.length, backupHasSnapshot: !!(first && first.snapshot && Array.isArray(first.snapshot.kv) && first.snapshot.kv.length > 0),
        dbs: (await indexedDB.databases()).map(d => d.name).sort(), schema: await new Promise((res, rej) => { const r = indexedDB.open('ekspertiza-v5'); r.onsuccess = () => { const d = r.result; const o = { v: d.version, names: [...d.objectStoreNames].sort() }; d.close(); res(o); }; r.onerror = () => rej(r.error); })
      };
    })()`);
    assert.equal(after.origin, 'http://127.0.0.1:8080', 'origin must not change');
    assert.equal(after.version, '5.1.0');
    assert.equal(after.marker, 'v510');
    assert.equal(after.order, 'KUPAC FIKSTURA');
    assert.equal(after.orderModel, 'VARTA TEST P0 60');
    assert.equal(after.sig, 'data:image/png;base64,AAAA');
    assert.deepEqual(after.photos, [{ d: 'data:image/jpeg;base64,BBBB', w: 2, h: 2 }]);
    assert.equal(after.settings, 'PERSIST SERVIS');
    assert.ok(after.backups >= 1);
    assert.equal(after.backupHasSnapshot, true);
    assert.deepEqual(after.dbs, ['ekspertiza-v5']);
    assert.deepEqual(after.schema, { v: 1, names: ['fotografije', 'podaci', 'rezervne_kopije'] });
    assert.deepEqual(page.exceptions, []);
  } finally {
    await stopChild(serve && serve.child);
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3 launcher UX: desktop shortcut created on first start from actual exe, existing shortcut untouched, failure does not block server', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-p3-ux-shortcut-');
  t.after(() => cleanTemp(temp));
  const installDir = path.join(temp, 'install');
  await fsp.mkdir(installDir, { recursive: true });
  const copiedExe = path.join(installDir, 'EkspertizaLauncher.exe');
  await fsp.copyFile(EXE, copiedExe);
  const app = path.join(installDir, 'app');
  await createApp(app, { version: '5.0.0' });
  const state = path.join(temp, 'state');
  const desktop = path.join(temp, 'desktop');
  await fsp.mkdir(desktop, { recursive: true });
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '', AutoOpenBrowser: true });
  const common = ['--root', app, '--state', state, '--config', cfg, '--port', String(PORT)];

  let serve = null;
  try {
    serve = await spawnServe(common, { exe: copiedExe, desktopDir: desktop });
    assert.equal(serve.result.ok, true, JSON.stringify(serve.result));
    assert.equal(serve.result.code, 'listening');
    const lnk = path.join(desktop, 'Ekspertiza.lnk');
    assert.ok(fs.existsSync(lnk), 'shortcut must be created when missing');
    assert.deepEqual(fs.readdirSync(desktop).filter((n) => /^Ekspertiza.*\.lnk$/i.test(n)), ['Ekspertiza.lnk']);
    const sc = await readShortcut(lnk);
    assert.equal(String(sc.TargetPath).toLowerCase(), path.resolve(copiedExe).toLowerCase());
    assert.equal(String(sc.WorkingDirectory).toLowerCase(), path.resolve(installDir).toLowerCase());
    const expectedIcon = path.join(installDir, 'app', 'icon.ico');
    assert.equal(String(sc.IconLocation).replace(/,0$/, '').toLowerCase(), expectedIcon.toLowerCase());
    assert.equal(sc.Arguments || '', '');
    assert.equal(Number(sc.WindowStyle), 1);
    const idx = await fetchText('http://127.0.0.1:8080/index.html');
    assert.equal(idx.status, 200);
    const log1 = await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8');
    assert.match(log1, /Desktop shortcut created/);
    assert.match(log1, /AutoOpenBrowser=true in configuration is ignored/);
  } finally {
    await stopChild(serve && serve.child); serve = null;
    await waitPortFree(PORT, 5000);
  }

  // existing (unrelated) shortcut file must be left byte-for-byte untouched
  const desktop2 = path.join(temp, 'desktop2');
  await fsp.mkdir(desktop2, { recursive: true });
  const sentinel = Buffer.from('UNRELATED EXISTING SHORTCUT - MUST NOT BE OVERWRITTEN', 'utf8');
  await fsp.writeFile(path.join(desktop2, 'Ekspertiza.lnk'), sentinel);
  const state2 = path.join(temp, 'state2');
  let serve2 = null;
  try {
    serve2 = await spawnServe(['--root', app, '--state', state2, '--config', cfg, '--port', String(PORT)], { exe: copiedExe, desktopDir: desktop2 });
    assert.equal(serve2.result.ok, true, JSON.stringify(serve2.result));
    const after = await fsp.readFile(path.join(desktop2, 'Ekspertiza.lnk'));
    assert.ok(after.equals(sentinel), 'existing shortcut must not be overwritten');
    assert.deepEqual(fs.readdirSync(desktop2).filter((n) => n.startsWith('Ekspertiza.tmp-')), []);
    const log2 = await fsp.readFile(path.join(state2, 'logs', 'launcher.log'), 'utf8');
    assert.match(log2, /Desktop shortcut already exists; left untouched/);
  } finally {
    await stopChild(serve2 && serve2.child); serve2 = null;
    await waitPortFree(PORT, 5000);
  }

  // failure to create shortcut must be logged but must not prevent server startup
  const badDesktop = path.join(temp, 'desktop-is-a-file');
  await fsp.writeFile(badDesktop, 'not a directory', 'utf8');
  const state3 = path.join(temp, 'state3');
  let serve3 = null;
  try {
    serve3 = await spawnServe(['--root', app, '--state', state3, '--config', cfg, '--port', String(PORT)], { exe: copiedExe, desktopDir: badDesktop });
    assert.equal(serve3.result.ok, true, JSON.stringify(serve3.result));
    assert.equal(serve3.result.code, 'listening');
    const idx = await fetchText('http://127.0.0.1:8080/index.html');
    assert.equal(idx.status, 200);
    const log3 = await fsp.readFile(path.join(state3, 'logs', 'launcher.log'), 'utf8');
    assert.match(log3, /Desktop shortcut creation failed/);
  } finally {
    await stopChild(serve3 && serve3.child); serve3 = null;
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3 launcher UX: GUI startup with legacy AutoOpenBrowser=true starts server, creates shortcut and does not invoke browser', { timeout: 60000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-p3-ux-gui-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.0.0' });
  const state = path.join(temp, 'state');
  const desktop = path.join(temp, 'desktop');
  await fsp.mkdir(desktop, { recursive: true });
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '', CheckIntervalHours: 6, AutoOpenBrowser: true });
  const probe = path.join(temp, 'browser-probe.txt');
  const child = spawn(EXE, ['--root', app, '--state', state, '--config', cfg, '--port', String(PORT), '--desktop-dir', desktop, '--browser-probe', probe], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => { await stopChild(child); await waitPortFree(PORT, 5000); });
  let ready = false;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch('http://127.0.0.1:8080/index.html');
      if (r.status === 200) { ready = true; break; }
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  assert.ok(ready, 'GUI launcher server must start on 127.0.0.1:8080');
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(fs.existsSync(probe), false, 'browser opening must not be invoked automatically on startup');
  assert.ok(fs.existsSync(path.join(desktop, 'Ekspertiza.lnk')), 'GUI startup must create missing desktop shortcut');
  const log = await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8');
  assert.match(log, /GUI static server listening/);
  assert.match(log, /AutoOpenBrowser=true in configuration is ignored/);
});

test('Phase 3 launcher UX: example config disables automatic browser opening', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'launcher', 'launcher.config.example.json'), 'utf8'));
  assert.equal(cfg.AutoOpenBrowser, false);
});

test('Phase 3.1 shortcut: missing icon warns, failed final move cleans temp and preserves blocker, server stays up', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-p31-shortcut-');
  t.after(() => cleanTemp(temp));
  const installDir = path.join(temp, 'install');
  await fsp.mkdir(installDir, { recursive: true });
  const copiedExe = path.join(installDir, 'EkspertizaLauncher.exe');
  await fsp.copyFile(EXE, copiedExe);
  const app = path.join(installDir, 'app');
  await createApp(app, { version: '5.0.0' });
  await fsp.rm(path.join(app, 'icon.ico'), { force: true });
  const state = path.join(temp, 'state');
  const desktop = path.join(temp, 'desktop');
  await fsp.mkdir(desktop, { recursive: true });
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, { StateDir: state, Port: PORT, UpdateManifestUrl: '', AutoOpenBrowser: false });
  const common = ['--root', app, '--state', state, '--config', cfg, '--port', String(PORT)];

  let serve = null;
  try {
    serve = await spawnServe(common, { exe: copiedExe, desktopDir: desktop });
    assert.equal(serve.result.ok, true, JSON.stringify(serve.result));
    const lnk = path.join(desktop, 'Ekspertiza.lnk');
    assert.ok(fs.existsSync(lnk), 'shortcut must still be created when icon is missing');
    const sc = await readShortcut(lnk);
    const expectedIcon = path.join(installDir, 'app', 'icon.ico');
    assert.equal(String(sc.IconLocation).replace(/,0$/, '').toLowerCase(), expectedIcon.toLowerCase());
    assert.deepEqual(fs.readdirSync(desktop).filter((n) => n.startsWith('Ekspertiza.tmp-')), []);
    const log1 = await fsp.readFile(path.join(state, 'logs', 'launcher.log'), 'utf8');
    assert.match(log1, /Desktop shortcut icon is missing \(default icon will be used\)/);
  } finally {
    await stopChild(serve && serve.child); serve = null;
    await waitPortFree(PORT, 5000);
  }

  // Make final publication fail: Ekspertiza.lnk is an existing directory (File.Exists is false, File.Move fails).
  const desktopBlocked = path.join(temp, 'desktop-blocked');
  await fsp.mkdir(desktopBlocked, { recursive: true });
  const blockedFinal = path.join(desktopBlocked, 'Ekspertiza.lnk');
  await fsp.mkdir(blockedFinal);
  const state2 = path.join(temp, 'state2');
  let serve2 = null;
  try {
    serve2 = await spawnServe(['--root', app, '--state', state2, '--config', cfg, '--port', String(PORT)], { exe: copiedExe, desktopDir: desktopBlocked });
    assert.equal(serve2.result.ok, true, JSON.stringify(serve2.result));
    assert.equal(serve2.result.code, 'listening');
    assert.ok(fs.statSync(blockedFinal).isDirectory(), 'existing blocking path must remain untouched');
    assert.deepEqual(fs.readdirSync(desktopBlocked).filter((n) => n.startsWith('Ekspertiza.tmp-')), [], 'temporary shortcut must be cleaned after failed move');
    const idx = await fetchText('http://127.0.0.1:8080/index.html');
    assert.equal(idx.status, 200, 'server must start despite failed shortcut move');
    const log2 = await fsp.readFile(path.join(state2, 'logs', 'launcher.log'), 'utf8');
    assert.match(log2, /Desktop shortcut creation failed/);
  } finally {
    await stopChild(serve2 && serve2.child); serve2 = null;
    await waitPortFree(PORT, 5000);
  }

  // Failed temporary shortcut save: desktop path is a file, not a directory.
  const badDesktop = path.join(temp, 'desktop-is-a-file');
  await fsp.writeFile(badDesktop, 'not a directory', 'utf8');
  const state3 = path.join(temp, 'state3');
  let serve3 = null;
  try {
    serve3 = await spawnServe(['--root', app, '--state', state3, '--config', cfg, '--port', String(PORT)], { exe: copiedExe, desktopDir: badDesktop });
    assert.equal(serve3.result.ok, true, JSON.stringify(serve3.result));
    assert.equal(fs.existsSync(path.join(badDesktop, 'Ekspertiza.lnk')), false);
    assert.equal(fs.existsSync(path.join(temp, 'Ekspertiza.tmp-')), false);
    const idx = await fetchText('http://127.0.0.1:8080/index.html');
    assert.equal(idx.status, 200);
    const log3 = await fsp.readFile(path.join(state3, 'logs', 'launcher.log'), 'utf8');
    assert.match(log3, /Desktop shortcut creation failed/);
  } finally {
    await stopChild(serve3 && serve3.child); serve3 = null;
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3.1 shortcut: two concurrent creation attempts preserve one final shortcut and clean temp files', { timeout: 90000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-p31-concurrent-');
  t.after(() => cleanTemp(temp));
  const desktop = path.join(temp, 'desktop');
  await fsp.mkdir(desktop, { recursive: true });
  const mkInstall = async (name) => {
    const dir = path.join(temp, name);
    await fsp.mkdir(dir, { recursive: true });
    const exe = path.join(dir, 'EkspertizaLauncher.exe');
    await fsp.copyFile(EXE, exe);
    const app = path.join(dir, 'app');
    await createApp(app, { version: '5.0.0' });
    const state = path.join(temp, 'state-' + name);
    return { dir, exe, app, state };
  };
  const a = await mkInstall('install-a');
  const b = await mkInstall('install-b');
  const commonA = ['--root', a.app, '--state', a.state, '--port', String(PORT), '--desktop-dir', desktop, '--shortcut-test-delay-ms', '1200'];
  const commonB = ['--root', b.app, '--state', b.state, '--port', String(PORT), '--desktop-dir', desktop, '--shortcut-test-delay-ms', '1200'];
  const [ra, rb] = await Promise.all([
    runCli(commonA, ['--status'], { exe: a.exe, desktopDir: desktop }),
    runCli(commonB, ['--status'], { exe: b.exe, desktopDir: desktop }),
  ]);
  assert.equal(ra.code, 0, JSON.stringify(ra.result));
  assert.equal(rb.code, 0, JSON.stringify(rb.result));
  assert.equal(ra.result.ok, true);
  assert.equal(rb.result.ok, true);
  const lnk = path.join(desktop, 'Ekspertiza.lnk');
  assert.ok(fs.existsSync(lnk), 'one concurrent attempt must publish the final shortcut');
  assert.deepEqual(fs.readdirSync(desktop), ['Ekspertiza.lnk'], 'no temporary shortcut files may remain');
  const sc = await readShortcut(lnk);
  const target = String(sc.TargetPath).toLowerCase();
  const candidates = [path.resolve(a.exe).toLowerCase(), path.resolve(b.exe).toLowerCase()];
  assert.ok(candidates.includes(target), 'final shortcut must point to one of the running launchers: ' + sc.TargetPath);
  const logA = await fsp.readFile(path.join(a.state, 'logs', 'launcher.log'), 'utf8');
  const logB = await fsp.readFile(path.join(b.state, 'logs', 'launcher.log'), 'utf8');
  const allLogs = logA + '\n' + logB;
  assert.equal((allLogs.match(/Desktop shortcut created:/g) || []).length, 1, 'exactly one attempt must create the shortcut');
  assert.equal((allLogs.match(/Desktop shortcut already exists; left untouched/g) || []).length, 1, 'other attempt must preserve the winner shortcut');
});

test('Phase 3.1 updater size limits: oversized declared package rejected before download; streamed data over limit aborted and cleaned', { timeout: 120000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-p31-size-');
  t.after(() => cleanTemp(temp));
  const app = path.join(temp, 'app');
  await createApp(app, { version: '5.0.0', marker: 'v500' });
  const state = path.join(temp, 'state');
  const keys = await makeKeys(path.join(temp, 'keys'));
  const relDir = path.join(temp, 'release');
  const requests = [];
  let floodPackage = false;
  const MAX_PACKAGE = 1024 * 1024;
  const upd = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    try {
      if (req.method !== 'GET') { res.statusCode = 405; res.end('method'); return; }
      if (req.url === '/release/Ekspertiza-5.1.0.zip' && floodPackage) {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        const chunk = Buffer.alloc(65536, 0x41);
        let sent = 0;
        const pump = () => {
          if (res.destroyed) return;
          while (sent < 3 * 1024 * 1024) {
            sent += chunk.length;
            if (!res.write(chunk)) { res.once('drain', pump); return; }
          }
          try { res.end(); } catch {}
        };
        res.on('error', () => {});
        pump();
        return;
      }
      const prefix = '/release/';
      if (!req.url.startsWith(prefix)) { res.statusCode = 404; res.end('not found'); return; }
      const name = req.url.slice(prefix.length);
      if (!/^[A-Za-z0-9._-]+$/.test(name)) { res.statusCode = 404; res.end(); return; }
      const p = path.join(relDir, name);
      if (!fs.existsSync(p)) { res.statusCode = 404; res.end('missing'); return; }
      const data = fs.readFileSync(p);
      res.setHeader('Content-Length', String(data.length));
      res.end(data);
    } catch { try { res.statusCode = 500; res.end('err'); } catch {} }
  });
  await new Promise((resolve) => upd.listen(0, '127.0.0.1', resolve));
  const upPort = upd.address().port;
  t.after(() => new Promise((resolve) => { try { upd.closeAllConnections?.(); upd.close(() => resolve()); } catch { resolve(); } }));

  const src = path.join(temp, 'src510');
  await createApp(src, { version: '5.1.0', marker: 'v510' });
  const normalRelease = await createRelease({ root: src, outDir: relDir, privateKeyPem: keys.privateKey, baseUrl: `http://127.0.0.1:${upPort}/release` });
  assert.ok(normalRelease.size > MAX_PACKAGE, 'normal package must exceed 1 MB for declared-size test');
  const cfg = path.join(temp, 'cfg.json');
  await writeConfig(cfg, {
    UpdateManifestUrl: `http://127.0.0.1:${upPort}/release/latest.json`, TrustedPublicKeyPath: keys.pubXmlPath,
    StateDir: state, Port: PORT, MaxPackageBytes: MAX_PACKAGE,
  });
  const common = ['--root', app, '--state', state, '--config', cfg, '--port', String(PORT)];

  // 1) declared package size > MaxPackageBytes: rejected before any package download request.
  requests.length = 0;
  let r = await runCli(common, ['--check-update', '--download']);
  assert.equal(r.code, 1, JSON.stringify(r.result));
  assert.equal(r.result.code, 'manifest-invalid');
  assert.match(r.result.message, /maksimuma/i);
  assert.ok(!requests.some((x) => x.url.endsWith('/Ekspertiza-5.1.0.zip')), 'package URL must not be requested when declared size exceeds limit');
  assert.equal(fs.existsSync(path.join(state, 'updates', 'staging', '5.1.0')), false);
  assert.equal(JSON.parse(await fsp.readFile(path.join(app, 'version.json'), 'utf8')).version, '5.0.0');

  // 2) declared size is exactly the allowed max, but server streams more data than declared/allowed.
  await fsp.rm(relDir, { recursive: true, force: true });
  const maxBuffer = Buffer.alloc(MAX_PACKAGE, 0x41);
  await createRelease({ root: src, outDir: relDir, privateKeyPem: keys.privateKey, baseUrl: `http://127.0.0.1:${upPort}/release`, packageBufferOverride: maxBuffer });
  floodPackage = true;
  requests.length = 0;
  r = await runCli(common, ['--check-update', '--download']);
  assert.equal(r.code, 1, JSON.stringify(r.result));
  assert.equal(r.result.code, 'size-mismatch');
  assert.match(r.result.message, /dozvoljene veli|deklarisanog/i);
  assert.ok(requests.some((x) => x.url.endsWith('/Ekspertiza-5.1.0.zip')), 'package URL was requested and aborted during stream');
  assert.equal(fs.existsSync(path.join(state, 'updates', 'staging', '5.1.0')), false, 'oversized partial download must be cleaned up');
  assert.equal(JSON.parse(await fsp.readFile(path.join(app, 'version.json'), 'utf8')).version, '5.0.0');
  assert.match(await fsp.readFile(path.join(app, 'js', 'app.js'), 'utf8'), /window\.__EKS_TEST_MARKER = "v500"/);
});

test('Phase 3.2 shortcut icon priority: app icon wins, dev root icon fallback, both missing warns and server starts', { timeout: 120000 }, async (t) => {
  await waitPortFree(PORT, 5000);
  const temp = await makeTemp('ekp-p32-icon-');
  t.after(() => cleanTemp(temp));
  const root = path.join(temp, 'project');
  await fsp.mkdir(root, { recursive: true });
  await createApp(root, { version: '5.0.0' }); // root index.html + root icon.ico (dev project root)
  const exeDir = path.join(root, 'launcher', 'bin');
  await fsp.mkdir(exeDir, { recursive: true });
  const exe = path.join(exeDir, 'EkspertizaLauncher.exe');
  await fsp.copyFile(EXE, exe);
  const cfg = path.join(temp, 'launcher.config.json');
  await writeConfig(cfg, { StateDir: path.join(temp, 'state-default'), Port: PORT, UpdateManifestUrl: '', AutoOpenBrowser: false });

  // 1) Development layout: exeDir\app\icon.ico absent, project root\icon.ico exists -> root icon is selected.
  const stateDev = path.join(temp, 'state-dev');
  const desktopDev = path.join(temp, 'desktop-dev');
  await fsp.mkdir(desktopDev, { recursive: true });
  let serve = null;
  try {
    serve = await spawnServe(['--root', root, '--state', stateDev, '--config', cfg, '--port', String(PORT)], { exe, desktopDir: desktopDev });
    assert.equal(serve.result.ok, true, JSON.stringify(serve.result));
    const sc = await readShortcut(path.join(desktopDev, 'Ekspertiza.lnk'));
    const expectedDevIcon = path.join(root, 'icon.ico');
    assert.equal(String(sc.IconLocation).replace(/,0$/, '').toLowerCase(), expectedDevIcon.toLowerCase());
    const log = await fsp.readFile(path.join(stateDev, 'logs', 'launcher.log'), 'utf8');
    assert.doesNotMatch(log, /Desktop shortcut icon is missing/);
  } finally {
    await stopChild(serve && serve.child); serve = null;
    await waitPortFree(PORT, 5000);
  }

  // 2) Installed/canonical layout: exeDir\app\icon.ico exists and wins even when project root\icon.ico also exists.
  const installedApp = path.join(exeDir, 'app');
  await createApp(installedApp, { version: '5.0.0' });
  const stateInstalled = path.join(temp, 'state-installed');
  const desktopInstalled = path.join(temp, 'desktop-installed');
  await fsp.mkdir(desktopInstalled, { recursive: true });
  let serve2 = null;
  try {
    serve2 = await spawnServe(['--root', root, '--state', stateInstalled, '--config', cfg, '--port', String(PORT)], { exe, desktopDir: desktopInstalled });
    assert.equal(serve2.result.ok, true, JSON.stringify(serve2.result));
    const sc = await readShortcut(path.join(desktopInstalled, 'Ekspertiza.lnk'));
    const expectedInstalledIcon = path.join(exeDir, 'app', 'icon.ico');
    assert.equal(String(sc.IconLocation).replace(/,0$/, '').toLowerCase(), expectedInstalledIcon.toLowerCase());
    const log = await fsp.readFile(path.join(stateInstalled, 'logs', 'launcher.log'), 'utf8');
    assert.doesNotMatch(log, /Desktop shortcut icon is missing/);
  } finally {
    await stopChild(serve2 && serve2.child); serve2 = null;
    await waitPortFree(PORT, 5000);
  }

  // 3) Both icons missing: warn, still create shortcut using canonical path, and start server.
  await fsp.rm(path.join(installedApp, 'icon.ico'), { force: true });
  await fsp.rm(path.join(root, 'icon.ico'), { force: true });
  const stateMissing = path.join(temp, 'state-missing');
  const desktopMissing = path.join(temp, 'desktop-missing');
  await fsp.mkdir(desktopMissing, { recursive: true });
  let serve3 = null;
  try {
    serve3 = await spawnServe(['--root', root, '--state', stateMissing, '--config', cfg, '--port', String(PORT)], { exe, desktopDir: desktopMissing });
    assert.equal(serve3.result.ok, true, JSON.stringify(serve3.result));
    assert.equal(serve3.result.code, 'listening');
    const sc = await readShortcut(path.join(desktopMissing, 'Ekspertiza.lnk'));
    const expectedCanonicalIcon = path.join(exeDir, 'app', 'icon.ico');
    assert.equal(String(sc.IconLocation).replace(/,0$/, '').toLowerCase(), expectedCanonicalIcon.toLowerCase());
    const idx = await fetchText('http://127.0.0.1:8080/index.html');
    assert.equal(idx.status, 200);
    const log = await fsp.readFile(path.join(stateMissing, 'logs', 'launcher.log'), 'utf8');
    assert.match(log, /Desktop shortcut icon is missing \(default icon will be used\)/);
  } finally {
    await stopChild(serve3 && serve3.child); serve3 = null;
    await waitPortFree(PORT, 5000);
  }
});

test('Phase 3 launcher UX: embedded PerMonitorV2 DPI manifest and offline vendor assets', () => {
  const exeText = fs.readFileSync(EXE).toString('latin1');
  assert.match(exeText, /PerMonitorV2/);
  assert.match(exeText, /dpiAwareness/);
  const html = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(PROJECT_ROOT, 'sw.js'), 'utf8');
  assert.doesNotMatch(html, /https?:\/\/(?:unpkg\.com|cdnjs\.cloudflare\.com)/);
  for (const f of ['js/vendor_docx.js', 'js/vendor_FileSaver.min.js', 'js/vendor_xlsx.full.min.js']) {
    assert.ok(html.includes(f), 'index.html must load ' + f);
    assert.ok(sw.includes(f), 'sw.js must cache ' + f);
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, f)), 'missing local asset ' + f);
  }
});

import { registerWebView2Tests } from './webview2-cases.mjs';
registerWebView2Tests(test);
