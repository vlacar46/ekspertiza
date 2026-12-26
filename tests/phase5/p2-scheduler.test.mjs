import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';
import {
  APORT, makeArchiveEnv, startArchiveServer, stopArchiveServer, api, sleep, sha256,
  formatEntry, beginArchive, putEntry, putMeta, finishArchive, createMinimalFullBackup,
  injectIndexItem,
} from './helpers/archive-test-helpers.mjs';

async function waitFor(fn, timeout = 30000, msg = 'condition', interval = 120) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(interval);
  }
  throw new Error('Timeout waiting for ' + msg + (lastErr ? ' :: ' + lastErr.message : ''));
}
function serverLike() {
  const base = `http://127.0.0.1:${APORT}`;
  return { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) };
}
async function openLauncherApp(t, env, { dataset = 'small', requireActive = true } = {}) {
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  const server = serverLike();
  await seedFixture(page, server, dataset);
  await page.navigate(server.url('/index.html') + '#backup=' + encodeURIComponent(env.token));
  await waitAppReady(page);
  if (requireActive) {
    await waitFor(() => page.evaluate(`!!(window.EkspertizaBackupAgent && EkspertizaBackupAgent.launcherActive && EkspertizaBackupAgent.launcherActive())`), 25000, 'launcher backup agent active');
  }
  return { browser, page, server };
}
function listEkpz(dir) {
  try { return fs.readdirSync(dir).filter((n) => n.endsWith('.ekpz')).sort(); } catch { return []; }
}
async function status(env) {
  const r = await api(APORT, 'GET', '/api/archive/status', { token: env.token });
  assert.equal(r.status, 200, r.text);
  return r.json;
}
async function listBackups(env) {
  const r = await api(APORT, 'GET', '/api/archive/list', { token: env.token });
  assert.equal(r.status, 200, r.text);
  return r.json.backups || [];
}
async function manifestFor(env, fileName) {
  const list = await listBackups(env);
  const it = list.find((x) => x.fileName === fileName);
  assert.ok(it, 'index entry exists for ' + fileName);
  const mr = await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(it.fileId)}`, { token: env.token });
  assert.equal(mr.status, 200, mr.text);
  return { item: it, manifest: mr.json.manifest };
}

test('P2 scheduler: daily/weekly/monthly/annual due backups (one per slot, photos policy, expiry, state, verify)', { timeout: 120000 }, async (t) => {
  const env = await makeArchiveEnv(t, { config: { AutoBackup: true }, extraArgs: ['--archive-now', '2026-12-26T09:00:00', '--archive-tick-ms', '120'] });
  const serve = await startArchiveServer(t, env);
  const { page } = await openLauncherApp(t, env);
  const stats = await page.evaluate(`EkspertizaDB.stats().then(s => ({ photos: s.photoCount, records: s.photoRecords }))`);
  assert.ok(stats.photos > 0, 'fixture must contain photos for photo-inclusion tests');
  await waitFor(() => listEkpz(env.backupDir).length >= 4, 45000, '4 scheduled backups');
  await sleep(400);
  const files = listEkpz(env.backupDir);
  assert.deepEqual(files, [
    'Ekspertiza-annual-2026.ekpz',
    'Ekspertiza-daily-2026-12-26.ekpz',
    'Ekspertiza-monthly-2026-12.ekpz',
    'Ekspertiza-weekly-2026-W52.ekpz',
  ]);
  const list = await listBackups(env);
  assert.equal(list.length, 4);
  for (const it of list) {
    const ver = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(it.fileId)}`, { token: env.token });
    assert.equal(ver.status, 200, ver.text);
    assert.equal(ver.json.valid, true, JSON.stringify(ver.json.errors));
  }
  const daily = await manifestFor(env, 'Ekspertiza-daily-2026-12-26.ekpz');
  assert.equal(daily.manifest.category, 'daily');
  assert.equal(daily.manifest.slot, '2026-12-26');
  assert.equal(daily.manifest.year, null);
  assert.equal(daily.manifest.source.photosIncluded, false);
  assert.equal(daily.manifest.photos.included, false);
  assert.deepEqual(daily.manifest.photos.batches, []);
  assert.equal(daily.manifest.entries.some((e) => e.path.startsWith('payload/photos/')), false);
  assert.equal(daily.manifest.counts.photoRecords, 0);
  assert.equal(daily.manifest.counts.photos, 0);
  assert.deepEqual(daily.manifest.retention, { years: null, permanent: false, expiresAt: null });
  assert.equal(daily.manifest.counts.orders > 0, true);
  assert.equal(daily.manifest.counts.kvEntries > 0, true);

  const weekly = await manifestFor(env, 'Ekspertiza-weekly-2026-W52.ekpz');
  assert.equal(weekly.manifest.category, 'weekly');
  assert.equal(weekly.manifest.slot, '2026-W52');
  assert.equal(weekly.manifest.source.photosIncluded, true);
  assert.equal(weekly.manifest.photos.included, true);
  assert.ok(weekly.manifest.entries.some((e) => e.path.startsWith('payload/photos/')), 'weekly has photos');
  assert.equal(weekly.manifest.counts.photos, stats.photos);
  assert.equal(weekly.manifest.counts.photoRecords, stats.records);

  const monthly = await manifestFor(env, 'Ekspertiza-monthly-2026-12.ekpz');
  assert.equal(monthly.manifest.category, 'monthly');
  assert.equal(monthly.manifest.slot, '2026-12');
  assert.equal(monthly.manifest.photos.included, true);
  assert.equal(monthly.manifest.counts.photos, stats.photos);

  const annual = await manifestFor(env, 'Ekspertiza-annual-2026.ekpz');
  assert.equal(annual.manifest.category, 'annual');
  assert.equal(annual.manifest.slot, '2026');
  assert.equal(annual.manifest.year, 2026);
  assert.equal(annual.manifest.photos.included, true);
  assert.equal(annual.manifest.retention.years, 5);
  assert.equal(annual.manifest.retention.permanent, false);
  assert.equal(annual.manifest.retention.expiresAt, new Date(2032, 0, 1, 0, 0, 0).toISOString());
  assert.equal(annual.manifest.counts.photos, stats.photos);

  const st = await status(env);
  assert.equal(st.categories.daily.keep, 30);
  assert.equal(st.categories.weekly.keep, 4);
  assert.equal(st.categories.monthly.keep, 12);
  assert.equal(st.state.daily.lastSlot, '2026-12-26');
  assert.equal(st.state.weekly.lastSlot, '2026-W52');
  assert.equal(st.state.monthly.lastSlot, '2026-12');
  assert.equal(st.state.annual.lastSlot, '2026');
  assert.equal(st.counts.backups, 4);
  assert.equal(st.counts.daily, 1); assert.equal(st.counts.weekly, 1); assert.equal(st.counts.monthly, 1); assert.equal(st.counts.annual, 1);
  assert.equal(st.pending, null);
  const stateFile = JSON.parse(await fsp.readFile(path.join(env.state, 'backup-state.json'), 'utf8'));
  assert.equal(stateFile.categories.daily.lastSlot, '2026-12-26');
  assert.equal(stateFile.categories.weekly.lastSlot, '2026-W52');
  const auditLines = (await fsp.readFile(path.join(env.state, 'archive-audit.jsonl'), 'utf8')).trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.ok(auditLines.filter((e) => e.event === 'archive-created').length >= 4);
  assert.ok(auditLines.some((e) => e.event === 'backup-scheduled'));
  assert.equal(await page.evaluate(`document.getElementById('bkInfo').textContent.includes('v5.4 .ekpz')`), true);
  await stopArchiveServer(serve);
});

test('P2 scheduler: ISO weekly/monthly/daily slots at boundary dates via fixed local clock', { timeout: 120000 }, async (t) => {
  const cases = [
    ['2025-12-29T08:00:00', '2025-12-29', '2026-W01', '2025-12', '2025'],
    ['2026-01-01T08:00:00', '2026-01-01', '2026-W01', '2026-01', '2026'],
    ['2026-01-04T23:59:00', '2026-01-04', '2026-W01', '2026-01', '2026'],
    ['2026-01-05T00:00:00', '2026-01-05', '2026-W02', '2026-01', '2026'],
    ['2024-12-30T12:00:00', '2024-12-30', '2025-W01', '2024-12', '2024'],
    ['2020-12-31T12:00:00', '2020-12-31', '2020-W53', '2020-12', '2020'],
  ];
  for (const [nowLocal, daily, weekly, monthly, annual] of cases) {
    const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', nowLocal] });
    const serve = await startArchiveServer(t, env);
    const st = await status(env);
    assert.deepEqual(st.currentSlots, { daily, weekly, monthly, annual }, 'slots for ' + nowLocal);
    assert.equal(st.nowLocal, nowLocal);
    await stopArchiveServer(serve);
  }
});

test('P2 scheduler: manual and safety backups via launcher API (photos, never rotated, do not change lastSlot)', { timeout: 120000 }, async (t) => {
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', '2026-12-26T10:11:12', '--archive-tick-ms', '120'] });
  const serve = await startArchiveServer(t, env);
  const { page } = await openLauncherApp(t, env);
  const stats = await page.evaluate(`EkspertizaDB.stats().then(s => ({ photos: s.photoCount, records: s.photoRecords }))`);
  // manual via /api/backup/request (launcher UI path), wait:true
  const req = await api(APORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'manual', includePhotos: true, wait: true } });
  assert.equal(req.status, 200, req.text);
  assert.equal(req.json.ok, true, req.text);
  assert.equal(req.json.kind, 'manual');
  assert.match(req.json.fileName, /^Ekspertiza-manual-2026-12-26_101112\.ekpz$/);
  // safety
  const saf = await api(APORT, 'POST', '/api/backup/request', { token: env.token, body: { kind: 'safety', includePhotos: true, wait: true } });
  assert.equal(saf.status, 200, saf.text);
  assert.equal(saf.json.ok, true, saf.text);
  assert.match(saf.json.fileName, /^Ekspertiza-safety-2026-12-26_101112\.ekpz$/);
  const files = listEkpz(env.backupDir);
  assert.deepEqual(files, ['Ekspertiza-manual-2026-12-26_101112.ekpz', 'Ekspertiza-safety-2026-12-26_101112.ekpz']);
  const man = await manifestFor(env, req.json.fileName);
  assert.equal(man.manifest.category, 'manual');
  assert.equal(man.manifest.slot, null);
  assert.equal(man.manifest.photos.included, true);
  assert.equal(man.manifest.counts.photos, stats.photos);
  assert.deepEqual(man.manifest.retention, { years: null, permanent: true, expiresAt: null });
  const safety = await manifestFor(env, saf.json.fileName);
  assert.equal(safety.manifest.category, 'safety');
  assert.equal(safety.manifest.slot, null);
  assert.equal(safety.manifest.photos.included, true);
  assert.equal(safety.manifest.counts.photos, stats.photos);
  assert.deepEqual(safety.manifest.retention, { years: null, permanent: true, expiresAt: null });
  const st = await status(env);
  assert.equal(st.state.daily.lastSlot, '');
  assert.equal(st.state.weekly.lastSlot, '');
  assert.equal(st.counts.manual, 1); assert.equal(st.counts.safety, 1);
  for (const it of await listBackups(env)) {
    const v = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(it.fileId)}`, { token: env.token });
    assert.equal(v.json.valid, true, JSON.stringify(v.json.errors));
  }
  await stopArchiveServer(serve);
  // disk full manual preflight returns 507 and writes nothing
  const envFull = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-free-reserve-mb', '1000000000'] });
  await startArchiveServer(t, envFull);
  const full = await api(APORT, 'POST', '/api/archive/begin', { token: envFull.token, body: { scope: 'full-backup', kind: 'backup', category: 'manual', photosIncluded: true, createdAt: '2026-12-26T10:11:12.000Z' } });
  assert.equal(full.status, 507, full.text);
  assert.equal(full.json.error.code, 'disk_full');
  assert.deepEqual(listEkpz(envFull.backupDir), []);
});

test('P2 in-page concurrency and retention: autoBackup skipped when launcher active; legacy retention trims only kind auto', { timeout: 120000 }, async (t) => {
  // A) launcher active -> in-page autoBackup skipped
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', '2026-12-26T09:00:00', '--archive-tick-ms', '120'] });
  // disable scheduler categories so only agent active check is exercised
  await fsp.mkdir(env.state, { recursive: true });
  await fsp.writeFile(path.join(env.state, 'backup-settings.json'), JSON.stringify({
    enabled: false, directory: env.backupDir, keep: 30, includePhotos: true, autoRotate: true,
  }), 'utf8');
  const serve = await startArchiveServer(t, env);
  const { page } = await openLauncherApp(t, env);
  const res = await page.evaluate(`EkspertizaDB.autoBackup(true)`);
  assert.equal(res.skipped, true);
  assert.equal(res.reason, 'launcher');
  await stopArchiveServer(serve);

  // B) pure browser (no token): seed 13 auto + manual/safety/import records, reload -> auto trimmed to 12 only auto, others intact
  const env2 = await makeArchiveEnv(t, { config: { AutoBackup: false } });
  const serve2 = await startArchiveServer(t, env2);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page2 = browser.page;
  await prepareDeterministicPage(page2, { freeze: true });
  const server = serverLike();
  await seedFixture(page2, server, 'small');
  await page2.navigate(server.url('/index.html'));
  await waitAppReady(page2);
  // clear any auto backup created by init and seed records directly
  await page2.evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('ekspertiza-v5'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => {
      const tx = db.transaction(['rezervne_kopije','podaci'], 'readwrite');
      tx.objectStore('rezervne_kopije').clear();
      const snap = { format: 'ekspertiza-backup', version: 5, photosIncluded: false, kv: [], photos: [] };
      for (let i = 0; i < 13; i++) tx.objectStore('rezervne_kopije').put({ id: 'auto-2026-01-' + String(i + 1).padStart(2, '0') + 'T00:00:0' + (i % 10) + 'Z', createdAt: '2026-01-' + String(i + 1).padStart(2, '0') + 'T00:00:00.000Z', kind: 'auto', snapshot: snap });
      tx.objectStore('rezervne_kopije').put({ id: 'manual-1', createdAt: '2025-12-01T00:00:00.000Z', kind: 'manual', snapshot: snap });
      tx.objectStore('rezervne_kopije').put({ id: 'safety-1', createdAt: '2025-12-02T00:00:00.000Z', kind: 'safety', snapshot: snap });
      tx.objectStore('rezervne_kopije').put({ id: 'import-1', createdAt: '2025-12-03T00:00:00.000Z', kind: 'import', snapshot: snap });
      tx.objectStore('podaci').delete('v5_last_auto_backup');
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
    db.close();
    try { localStorage.removeItem('ekp_backup_meta_v1'); } catch(e) {}
    return true;
  })()`);
  await page2.reload();
  await waitAppReady(page2);
  // init autoBackup may skip if dirty? force one explicit autoBackup to trigger retention
  const autoRes = await page2.evaluate(`EkspertizaDB.autoBackup(true)`);
  assert.equal(autoRes.created, true, JSON.stringify(autoRes));
  const kinds = await waitFor(() => page2.evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('ekspertiza-v5'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rows = await new Promise((res, rej) => { const tx = db.transaction('rezervne_kopije','readonly'); const r = tx.objectStore('rezervne_kopije').getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); });
    db.close();
    const counts = {}; for (const x of rows) counts[x.kind] = (counts[x.kind] || 0) + 1;
    return counts;
  })()`), 15000, 'backup kinds').catch(() => null);
  assert.ok(kinds, 'backup kinds read');
  assert.equal(kinds.auto, 12, 'auto records capped at 12: ' + JSON.stringify(kinds));
  assert.equal(kinds.manual, 1); assert.equal(kinds.safety, 1); assert.equal(kinds.import, 1);
  await stopArchiveServer(serve2);
});

test('P2 rotation: keep=30 trims only daily category oldest after new valid backup; keep=1; manual/safety/legacy untouched; failed backup never rotates', { timeout: 180000 }, async (t) => {
  // A) keep=1 with direct category daily backups + manual/safety/legacy
  const env1 = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', '2026-12-26T09:00:00'] });
  await fsp.mkdir(env1.state, { recursive: true });
  await fsp.writeFile(path.join(env1.state, 'backup-settings.json'), JSON.stringify({
    enabled: true, directory: env1.backupDir, keep: 1, includePhotos: true, autoRotate: true,
    categories: {
      daily: { enabled: true, keep: 1 }, weekly: { enabled: false, keep: 4 },
      monthly: { enabled: false, keep: 12 }, annual: { enabled: false, years: 5 },
    },
  }), 'utf8');
  const serve1 = await startArchiveServer(t, env1);
  await createMinimalFullBackup(APORT, env1.token, { category: 'manual', slot: 'manual-keep', createdAt: '2026-12-01T00:00:00.000Z' });
  await createMinimalFullBackup(APORT, env1.token, { category: 'safety', slot: 'safety-keep', createdAt: '2026-12-01T00:00:01.000Z' });
  await fsp.writeFile(path.join(env1.backupDir, 'Ekspertiza-auto-2026-01-01_000000.json'), '{}', 'utf8');
  await fsp.writeFile(path.join(env1.backupDir, 'Ekspertiza-manual-2026-01-01_000000.json'), '{}', 'utf8');
  await createMinimalFullBackup(APORT, env1.token, { category: 'daily', slot: '2026-12-01' });
  await createMinimalFullBackup(APORT, env1.token, { category: 'daily', slot: '2026-12-02' });
  await createMinimalFullBackup(APORT, env1.token, { category: 'daily', slot: '2026-12-03' });
  let ek = listEkpz(env1.backupDir);
  assert.ok(ek.includes('Ekspertiza-daily-2026-12-03.ekpz'), 'newest daily kept: ' + JSON.stringify(ek));
  assert.equal(ek.filter((n) => n.startsWith('Ekspertiza-daily-')).length, 1, 'keep=1 leaves only newest daily: ' + JSON.stringify(ek));
  assert.ok(ek.includes('Ekspertiza-manual-manual-keep.ekpz'));
  assert.ok(ek.includes('Ekspertiza-safety-safety-keep.ekpz'));
  assert.ok(fs.existsSync(path.join(env1.backupDir, 'Ekspertiza-auto-2026-01-01_000000.json')));
  assert.ok(fs.existsSync(path.join(env1.backupDir, 'Ekspertiza-manual-2026-01-01_000000.json')));
  const idx1 = JSON.parse(await fsp.readFile(path.join(env1.state, 'archive-index.json'), 'utf8'));
  assert.equal(idx1.backups.filter((x) => x.category === 'daily').length, 1);
  const audit1 = (await fsp.readFile(path.join(env1.state, 'archive-audit.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(audit1.filter((e) => e.event === 'backup-rotated-out').length, 2);
  await stopArchiveServer(serve1);

  // B) keep=30 with 30 valid daily backups + failed/aborted new backup -> nothing rotated
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', '2026-12-26T09:00:00'] });
  await fsp.mkdir(env.state, { recursive: true });
  await fsp.writeFile(path.join(env.state, 'backup-settings.json'), JSON.stringify({
    enabled: true, directory: env.backupDir, keep: 30, includePhotos: true, autoRotate: true,
    categories: {
      daily: { enabled: true, keep: 30 }, weekly: { enabled: false, keep: 4 },
      monthly: { enabled: false, keep: 12 }, annual: { enabled: false, years: 5 },
    },
  }), 'utf8');
  const serve = await startArchiveServer(t, env);
  const start = new Date(2026, 10, 1); // local 2026-11-01
  for (let i = 0; i < 30; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const slot = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await createMinimalFullBackup(APORT, env.token, { category: 'daily', slot, createdAt: d.toISOString() });
  }
  assert.equal(listEkpz(env.backupDir).filter((n) => n.startsWith('Ekspertiza-daily-')).length, 30);
  // failed/aborted new backup: begin then cancel -> no file, no rotation, 30 remain
  const b = await beginArchive(APORT, env.token, { scope: 'full-backup', kind: 'backup', category: 'daily', slot: '2026-12-26', photosIncluded: false });
  await putEntry(APORT, env.token, b.operationId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
  const cancel = await api(APORT, 'POST', '/api/archive/cancel', { token: env.token, body: { operationId: b.operationId } });
  assert.equal(cancel.status, 200, cancel.text);
  assert.equal(listEkpz(env.backupDir).filter((n) => n.startsWith('Ekspertiza-daily-')).length, 30, 'cancel produces no new archive and no rotation');
  // malformed finish (duplicate JSON key) also must not rotate
  const bad = await beginArchive(APORT, env.token, { scope: 'full-backup', kind: 'backup', category: 'daily', slot: '2026-12-26', photosIncluded: false });
  await putEntry(APORT, env.token, bad.operationId, 'payload/format.json', 'format', formatEntry('full-backup', { photosIncluded: false }));
  await putEntry(APORT, env.token, bad.operationId, 'payload/kv/0001.json', 'kv-entry', '{"kind":"entry","key":"x","key":"y","value":1}', 'store');
  await putMeta(APORT, env.token, bad.operationId, 'counts', { orders: 0, historySnapshots: 0, kvEntries: 1, photoRecords: 0, photos: 0 });
  await putMeta(APORT, env.token, bad.operationId, 'kv', [{ key: 'x', mode: 'entry', chunks: [{ path: 'payload/kv/0001.json' }] }]);
  const badFin = await finishArchive(APORT, env.token, bad.operationId);
  assert.equal(badFin.status, 409, badFin.text);
  assert.equal(listEkpz(env.backupDir).filter((n) => n.startsWith('Ekspertiza-daily-')).length, 30, 'failed finish must not rotate');
  // settings endpoint updates categories/retention and persists
  const gs = await api(APORT, 'GET', '/api/archive/settings', { token: env.token });
  assert.equal(gs.status, 200, gs.text);
  assert.equal(gs.json.categories.weekly.keep, 4);
  const ps = await api(APORT, 'POST', '/api/archive/settings', { token: env.token, body: { categories: { weekly: { keep: 2, enabled: false }, daily: { keep: 31 } }, retention: { years: 7, permanent: true } } });
  assert.equal(ps.status, 200, ps.text);
  assert.equal(ps.json.categories.weekly.keep, 2);
  assert.equal(ps.json.categories.weekly.enabled, false);
  assert.equal(ps.json.retention.years, 7);
  assert.equal(ps.json.retention.permanent, true);
  const persisted = JSON.parse(await fsp.readFile(path.join(env.state, 'backup-settings.json'), 'utf8'));
  assert.equal(persisted.categories.weekly.keep, 2);
  assert.equal(persisted.categories.daily.keep, 31);
  assert.equal(persisted.retention.years, 7);
  assert.equal(persisted.retention.permanent, true);
  assert.equal(persisted.keep, 31);
  await stopArchiveServer(serve);
});

test('P2 Settings summary UI and manual button: launcher-active text, #bkNow creates launcher .ekpz manual backup; cancel button hidden idle', { timeout: 120000 }, async (t) => {
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', '2026-12-26T12:34:56', '--archive-tick-ms', '120'] });
  await fsp.mkdir(env.state, { recursive: true });
  await fsp.writeFile(path.join(env.state, 'backup-settings.json'), JSON.stringify({
    enabled: false, directory: env.backupDir, keep: 30, includePhotos: true, autoRotate: true,
  }), 'utf8');
  const serve = await startArchiveServer(t, env);
  const { page } = await openLauncherApp(t, env);
  await waitFor(() => page.evaluate(`/v5\.4 \.ekpz/.test(document.getElementById('bkInfo').textContent)`), 15000, 'v5.4 summary in Settings');
  assert.equal(await page.evaluate(`document.getElementById('bkCancel').hidden`), true);
  await page.evaluate(`document.getElementById('bkNow').click()`);
  await waitFor(() => listEkpz(env.backupDir).some((n) => /^Ekspertiza-manual-.*\.ekpz$/.test(n)), 30000, 'manual .ekpz from UI');
  const ek = listEkpz(env.backupDir);
  assert.equal(ek.length, 1, JSON.stringify(ek));
  const st = await status(env);
  assert.equal(st.counts.manual, 1);
  assert.equal(st.state.daily.lastSlot, '');
  const toast = await page.evaluate(`document.getElementById('toast')?.textContent || ''`);
  assert.match(toast, /Rucni \.ekpz backup je sacuvan/);
  await stopArchiveServer(serve);
});

test('P2 recovery/missed slots: existing valid backup for current slot is not duplicated; missed slots recorded without backfill', { timeout: 180000 }, async (t) => {
  // A) existing valid file for slot, state lastSlot missing -> recover, no duplicate
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', '2026-12-26T09:00:00', '--archive-tick-ms', '120'] });
  await fsp.mkdir(env.state, { recursive: true });
  const settings = (dir) => JSON.stringify({
    enabled: true, directory: dir, keep: 30, includePhotos: true, autoRotate: true,
    categories: { daily: { enabled: true, keep: 30 }, weekly: { enabled: false, keep: 4 }, monthly: { enabled: false, keep: 12 }, annual: { enabled: false, years: 5 } },
  });
  await fsp.writeFile(path.join(env.state, 'backup-settings.json'), settings(env.backupDir), 'utf8');
  let serve = await startArchiveServer(t, env);
  await createMinimalFullBackup(APORT, env.token, { category: 'daily', slot: '2026-12-26' });
  await stopArchiveServer(serve);
  // clear state lastSlot (simulate crash before state write) while file/index remain
  const statePath = path.join(env.state, 'backup-state.json');
  let stFile = fs.existsSync(statePath) ? JSON.parse(await fsp.readFile(statePath, 'utf8')) : {};
  stFile.categories = stFile.categories || {};
  stFile.categories.daily = { ...(stFile.categories.daily || {}), lastSlot: '' };
  await fsp.writeFile(statePath, JSON.stringify(stFile), 'utf8');
  serve = await startArchiveServer(t, env);
  const app1 = await openLauncherApp(t, env);
  await waitFor(async () => (await status(env)).state.daily.lastSlot === '2026-12-26', 20000, 'slot recovered');
  await sleep(1000);
  let ek = listEkpz(env.backupDir).filter((n) => n.startsWith('Ekspertiza-daily-'));
  assert.deepEqual(ek, ['Ekspertiza-daily-2026-12-26.ekpz'], 'no duplicate for existing valid slot');
  assert.equal((await status(env)).pending, null);
  await app1.browser.close().catch(() => {});
  await stopArchiveServer(serve);

  // B) missed daily slots 21..25 -> creates only current slot 26; missedSlots recorded, audit slots-missed
  const envB = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-now', '2026-12-26T09:00:00', '--archive-tick-ms', '120'] });
  await fsp.mkdir(envB.state, { recursive: true });
  await fsp.writeFile(path.join(envB.state, 'backup-settings.json'), settings(envB.backupDir), 'utf8');
  await fsp.writeFile(path.join(envB.state, 'backup-state.json'), JSON.stringify({
    categories: { daily: { lastSlot: '2026-12-20', lastSuccessAtUtc: '2026-12-20T08:00:00.000Z', lastFileName: 'old.ekpz', lastArchiveSha256: '', missedSlots: [] } },
  }), 'utf8');
  const serveB = await startArchiveServer(t, envB);
  const app2 = await openLauncherApp(t, envB);
  await waitFor(() => listEkpz(envB.backupDir).includes('Ekspertiza-daily-2026-12-26.ekpz'), 30000, 'current daily backup for missed test');
  await sleep(600);
  ek = listEkpz(envB.backupDir);
  assert.deepEqual(ek, ['Ekspertiza-daily-2026-12-26.ekpz'], 'no backfill files for missed slots');
  const stB = await status(envB);
  assert.equal(stB.state.daily.lastSlot, '2026-12-26');
  assert.deepEqual(stB.state.daily.missedSlots, ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
  const audB = (await fsp.readFile(path.join(envB.state, 'archive-audit.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const missed = audB.find((e) => e.event === 'slots-missed');
  assert.ok(missed, 'slots-missed audit');
  assert.equal(missed.category, 'daily');
  assert.equal(missed.count, 5);
  await app2.browser.close().catch(() => {});
  await stopArchiveServer(serveB);
});
