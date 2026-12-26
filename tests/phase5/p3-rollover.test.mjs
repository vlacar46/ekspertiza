import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';
import {
  APORT, makeArchiveEnv, startArchiveServer, stopArchiveServer, api, sleep,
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
function serverLike() { const base = `http://127.0.0.1:${APORT}`; return { origin: base, url: (p = '/') => base + (p.startsWith('/') ? p : '/' + p) }; }
function listEkpz(dir) { try { return fs.readdirSync(dir).filter((n) => n.endsWith('.ekpz')).sort(); } catch { return []; } }
function archiveNames(env, year) { return listEkpz(path.join(env.backupDir, 'Archives', String(year))); }
async function status(env) { const r = await api(APORT, 'GET', '/api/archive/status', { token: env.token }); assert.equal(r.status, 200, r.text); return r.json; }
async function listArchives(env) { const r = await api(APORT, 'GET', '/api/archive/list', { token: env.token }); assert.equal(r.status, 200, r.text); return r.json.archives || []; }

async function prepareOldEnv(t) {
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-tick-ms', '10000'] });
  await fsp.mkdir(env.state, { recursive: true });
  await fsp.writeFile(path.join(env.state, 'backup-settings.json'), JSON.stringify({
    enabled: false, directory: env.backupDir, keep: 30, includePhotos: true, autoRotate: true,
    categories: { daily: { enabled: false, keep: 30 }, weekly: { enabled: false, keep: 4 }, monthly: { enabled: false, keep: 12 }, annual: { enabled: false, years: 5 } },
  }), 'utf8');
  return env;
}
async function openLauncher(t, env) {
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  const server = serverLike();
  await seedFixture(page, server, 'small');
  await page.navigate(server.url('/index.html') + '#backup=' + encodeURIComponent(env.token));
  await waitAppReady(page);
  await waitFor(() => page.evaluate(`!!(window.EkspertizaBackupAgent && EkspertizaBackupAgent.launcherActive && EkspertizaBackupAgent.launcherActive())`), 25000, 'launcher active');
  return { browser, page, server };
}

const OLD_DATA = {
  nalozi: {
    '12-25': { broj: '12-25', vreme: '2025-03-10T09:00:00.000Z', f: { f_korisnik: 'MARKO TESIC', f_model: 'VARTA P0 60', f_serijski: 'S1', f_d_prijem: '15.03.2025.', f_d_prodaja: '01.01.2024.' } },
    '13-25': { broj: '13-25', vreme: '2025-04-10T09:00:00.000Z', f: { f_korisnik: 'ANA ANIC', f_model: 'EXIDE 70', f_serijski: 'S2', f_d_prijem: '16.04.2025.', f_d_prodaja: '01.02.2024.' } },
    '40-25': { broj: '40-25', vreme: '2025-01-10T09:00:00.000Z', f: { f_korisnik: 'AMBIGUOUS', f_model: 'LONG 60', f_serijski: 'S3', f_d_prijem: '15.03.2024.' } },
    '7-25': { broj: '7-25', vreme: '2025-05-10T09:00:00.000Z', f: { f_korisnik: 'OTVOREN', f_model: 'VARTA 55', f_serijski: 'S4', f_d_prijem: '10.05.2025.' } },
    '12-26': { broj: '12-26', vreme: '2026-01-10T09:00:00.000Z', f: { f_korisnik: 'TEKUCA', f_model: 'VARTA 60', f_serijski: 'S5', f_d_prijem: '05.01.2026.' } },
    '9-25': { broj: '9-25', vreme: '2025-06-10T09:00:00.000Z', f: { f_korisnik: 'VRACEN', f_model: 'VARTA 60', f_serijski: 'S6', f_d_prijem: '01.06.2025.' } },
  },
  history: [
    { id: 101, doc: 'EKSPERTIZA', broj: '12-25', vreme: '2025-03-11T10:00:00.000Z', korisnik: 'MARKO TESIC', model: 'VARTA P0 60', zakljucak: 'ISPRAVAN', f: { f_korisnik: 'MARKO TESIC', f_model: 'VARTA P0 60', f_d_prijem: '15.03.2025.' } },
    { id: 102, doc: 'SERVISNI IZVESTAJ', broj: '12-25', vreme: '2025-03-12T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '15.03.2025.' } },
    { id: 103, doc: 'EKSPERTIZA', broj: '13-25', vreme: '2025-04-11T10:00:00.000Z', korisnik: 'ANA ANIC', model: 'EXIDE 70', zakljucak: 'ISPRAVAN', f: { f_korisnik: 'ANA ANIC', f_model: 'EXIDE 70', f_d_prijem: '16.04.2025.' } },
    { id: 104, doc: 'EKSPERTIZA', broj: '40-25', vreme: '2025-01-11T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '15.03.2024.' } },
    { id: 105, doc: 'REVERS', broj: '7-25', vreme: '2025-05-10T10:00:00.000Z', f: { f_d_prijem: '10.05.2025.' } },
    { id: 106, doc: 'EKSPERTIZA', broj: '12-26', vreme: '2026-01-10T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '05.01.2026.' } },
    { id: 107, doc: 'EKSPERTIZA', broj: '9-25', vreme: '2025-06-10T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '01.06.2025.' } },
    { id: 108, doc: 'EKSPERTIZA', broj: '5-24', vreme: '2024-06-10T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '01.06.2024.', f_korisnik: 'HIST ONLY', f_model: 'LONG 60' } },
  ],
  closed: { '12-25': true },
  prez: { '12-25': { dat: '20.03.2025.', nap: '' } },
  photos: {
    'nalog:12-25': [{ d: 'data:image/jpeg;base64,' + 'A'.repeat(40), w: 10, h: 10 }, { d: 'data:image/jpeg;base64,' + 'B'.repeat(40), w: 11, h: 11 }],
    'nalog:13-25': [{ d: 'data:image/jpeg;base64,' + 'C'.repeat(40), w: 12, h: 12 }],
    'nalog:9-25': [{ d: 'data:image/jpeg;base64,' + 'D'.repeat(40), w: 13, h: 13 }],
  },
};
async function seedOldData(page, data) {
  await page.evaluate(`(async () => {
    const D = ${JSON.stringify(data)};
    await EkspertizaDB.setLocals([
      { key: 'nalozi', value: D.nalozi },
      { key: 'istorija_ekspertiza', value: D.history },
      { key: 'nalozi_zatvoreni', value: D.closed || {} },
      { key: 'preuzimanje', value: D.prez || {} },
      { key: 'arhiva_indeks_v1', value: { schema: 1, archives: [], restoredKeys: ['9-25'] } },
    ]);
    for (const [k, ph] of Object.entries(D.photos || {})) await EkspertizaDB.savePhotos(k, ph);
    await EkspertizaDB.flush();
    return true;
  })()`);
}

test('P3 rollover: preview, decline (no changes), confirm 2025 archive, IDB deletions, auto 2024, part -p02, restored skip + explicit re-archive', { timeout: 180000 }, async (t) => {
  const env = await prepareOldEnv(t);
  const serve = await startArchiveServer(t, env);
  const { page } = await openLauncher(t, env);
  await seedOldData(page, OLD_DATA);
  await page.reload();
  await waitAppReady(page);
  // first rollover preview modal appears automatically at app-ready
  await waitFor(() => page.evaluate(`!!document.getElementById('archConfirmBtn') && !document.getElementById('archPreview').hidden`), 20000, 'first rollover preview');
  const previewText = await page.evaluate(`document.getElementById('archPreview').textContent`);
  assert.match(previewText, /Godina 2025/);
  assert.match(previewText, /Godina 2024/);
  assert.match(previewText, /40-25/); // ambiguous shown
  assert.match(previewText, /vraćeni iz arhive 1/i);
  // decline -> no changes, no archive, journal absent, audit rollover-declined + declinedYear stored
  await page.evaluate(`document.getElementById('archDeclineBtn').click()`);
  await waitFor(() => page.evaluate(`!document.getElementById('dArchive').open`), 15000, 'dialog closed after decline');
  assert.deepEqual(archiveNames(env, 2025), []);
  assert.deepEqual(archiveNames(env, 2024), []);
  const afterDecline = await page.evaluate(`(async () => {
    const n = EkspertizaDB.getLocal('nalozi', {});
    const idx = EkspertizaDB.getLocal('arhiva_indeks_v1', {});
    const j = EkspertizaDB.getLocal('arhiva_journal_v1', null);
    return { has1225: !!n['12-25'], has924: true, idxKeys: Object.keys(n).sort(), declinedYear: idx.declinedYear, first: idx.firstRolloverConfirmed === true, journal: j };
  })()`);
  assert.equal(afterDecline.has1225, true);
  assert.equal(afterDecline.first, false);
  assert.equal(afterDecline.journal, null);
  assert.equal(afterDecline.declinedYear, 2025);
  const auditDecline = (await fsp.readFile(path.join(env.state, 'archive-audit.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(auditDecline.some((e) => e.event === 'rollover-declined'));

  // explicit ARHIVA action for 2025 via UI plan button + confirm
  await page.evaluate(`document.getElementById('bArhiva').click()`);
  await waitFor(() => page.evaluate(`document.getElementById('dArchive').open`), 10000, 'archive dialog open');
  await page.evaluate(`(() => { const s = document.getElementById('archYear'); s.value = '2025'; document.getElementById('archPlanBtn').click(); })()`);
  await waitFor(() => page.evaluate(`!!document.getElementById('archConfirmBtn') && /Godina 2025/.test(document.getElementById('archPreview').textContent) && !/Godina 2024/.test(document.getElementById('archPreview').textContent)`), 15000, '2025 preview');
  await page.evaluate(`document.getElementById('archConfirmBtn').click()`);
  await waitFor(() => fs.existsSync(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025.ekpz')), 30000, '2025 archive file');
  await waitFor(() => page.evaluate(`!EkspertizaDB.getLocal('nalozi', {})['12-25'] && !EkspertizaDB.getLocal('nalozi', {})['13-25']`), 20000, 'archived 2025 orders removed from IDB');
  await sleep(400);

  // verify archive via launcher
  let archives = await listArchives(env);
  const a2025 = archives.find((x) => Number(x.year) === 2025 && Number(x.archivePart || 1) === 1);
  assert.ok(a2025, '2025 archive indexed');
  assert.match(a2025.fileName, /Ekspertiza-archive-2025\.ekpz$/);
  const ver = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(a2025.fileId)}`, { token: env.token });
  assert.equal(ver.json.valid, true, JSON.stringify(ver.json.errors));
  const manRes = await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(a2025.fileId)}`, { token: env.token });
  const m = manRes.json.manifest;
  assert.equal(m.scope, 'annual-archive');
  assert.equal(m.kind, 'annual-archive');
  assert.equal(m.year, 2025);
  assert.deepEqual(m.orders.map(o => o.key), ['12-25', '13-25']);
  assert.equal(m.counts.orders, 2);
  assert.equal(m.counts.historySnapshots, 3);
  assert.equal(m.counts.photos, 3);
  assert.equal(m.counts.photoRecords, 2);
  assert.equal(m.retention.years, 5);
  assert.equal(m.retention.expiresAt, new Date(2031, 0, 1, 0, 0, 0).toISOString());
  for (const os of m.orders) {
    assert.equal(os.status, 'done');
    assert.equal(os.orderYear, 2025);
    assert.equal(os.year, 2025);
    assert.ok(typeof os.shard === 'string' && os.shard.startsWith('payload/orders/'));
    assert.equal(os.korisnik === undefined || !/email|telefon|adresa|komentar/i.test(JSON.stringify(os)), true);
  }
  assert.ok(m.orderShards.length >= 1);
  assert.ok(m.entries.some((e) => e.path === 'payload/format.json' && e.type === 'format'));
  assert.ok(m.entries.some((e) => e.type === 'order-shard'));

  // IDB state after phase 2
  const after = await page.evaluate(`(async () => {
    const n = EkspertizaDB.getLocal('nalozi', {});
    const h = EkspertizaDB.getLocal('istorija_ekspertiza', []);
    const c = EkspertizaDB.getLocal('nalozi_zatvoreni', {});
    const p = EkspertizaDB.getLocal('preuzimanje', {});
    const idx = EkspertizaDB.getLocal('arhiva_indeks_v1', {});
    const j = EkspertizaDB.getLocal('arhiva_journal_v1', null);
    const ph12 = await EkspertizaDB.readPhotoRecord('nalog:12-25');
    const ph9 = await EkspertizaDB.readPhotoRecord('nalog:9-25');
    return { nKeys: Object.keys(n).sort(), histKeys: [...new Set(h.map(x => x.broj))].sort(), closed: Object.keys(c).sort(), prez: Object.keys(p).sort(), idx, j, ph12, ph9 };
  })()`);
  assert.equal(after.nKeys.includes('12-25'), false);
  assert.equal(after.nKeys.includes('13-25'), false);
  for (const k of ['40-25', '7-25', '12-26', '9-25', '5-24']) assert.ok(after.nKeys.includes(k), 'kept active ' + k);
  assert.equal(after.histKeys.includes('12-25'), false);
  assert.equal(after.histKeys.includes('13-25'), false);
  assert.ok(after.histKeys.includes('40-25'));
  assert.ok(after.histKeys.includes('5-24'));
  assert.deepEqual(after.closed, []);
  assert.deepEqual(after.prez, []);
  assert.equal(after.ph12, null);
  assert.ok(after.ph9 && after.ph9.photos.length === 1);
  assert.equal(after.j, null);
  const rec2025 = after.idx.archives.find((a) => Number(a.year) === 2025 && Number(a.part || 1) === 1);
  assert.ok(rec2025, 'local archive index record');
  assert.deepEqual(rec2025.orderKeys, ['12-25', '13-25']);
  assert.equal(after.idx.firstRolloverConfirmed, true);

  const audit = (await fsp.readFile(path.join(env.state, 'archive-audit.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(audit.some((e) => e.event === 'archive-created' && Number(e.year) === 2025));
  assert.ok(audit.some((e) => e.event === 'rollover-completed' && Number(e.year) === 2025));
  const stateFile = JSON.parse(await fsp.readFile(path.join(env.state, 'backup-state.json'), 'utf8'));
  assert.equal(stateFile.rollover.lastCompletedYear, 2025);

  // later auto rollover for remaining 2024 year (firstRolloverConfirmed is now true, no blocking preview)
  const autoRes = await page.evaluate(`EK.storage.annual.initRollover()`);
  assert.equal(autoRes.ok, true, JSON.stringify(autoRes));
  assert.equal(autoRes.auto, true, JSON.stringify(autoRes));
  await waitFor(() => fs.existsSync(path.join(env.backupDir, 'Archives', '2024', 'Ekspertiza-archive-2024.ekpz')), 25000, 'auto 2024 archive');
  await waitFor(() => page.evaluate(`!EkspertizaDB.getLocal('nalozi', {})['5-24'] && !EkspertizaDB.getLocal('istorija_ekspertiza', []).some(x => x.broj === '5-24')`), 20000, '2024 history-only order deleted');
  const a2024 = (await listArchives(env)).find((x) => Number(x.year) === 2024);
  assert.ok(a2024);
  const v24 = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(a2024.fileId)}`, { token: env.token });
  assert.equal(v24.json.valid, true, JSON.stringify(v24.json.errors));
  const m24 = (await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(a2024.fileId)}`, { token: env.token })).json.manifest;
  assert.deepEqual(m24.orders.map(o => o.key), ['5-24']);
  assert.equal(m24.counts.historySnapshots, 1);

  // later closed 2025 order -> automatic new part -p02; original part1 bytes unchanged
  const part1Buf = await fsp.readFile(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025.ekpz'));
  const part1Sha = a2025.archiveSha256;
  await page.evaluate(`(async () => {
    const n = EkspertizaDB.getLocal('nalozi', {});
    n['20-25'] = { broj: '20-25', vreme: '2025-09-01T09:00:00.000Z', f: { f_korisnik: 'NOVI STARI', f_model: 'VARTA 70', f_serijski: 'S7', f_d_prijem: '02.09.2025.' } };
    const h = EkspertizaDB.getLocal('istorija_ekspertiza', []);
    h.push({ id: 201, doc: 'EKSPERTIZA', broj: '20-25', vreme: '2025-09-02T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '02.09.2025.', f_korisnik: 'NOVI STARI', f_model: 'VARTA 70' } });
    await EkspertizaDB.setLocals([{ key: 'nalozi', value: n }, { key: 'istorija_ekspertiza', value: h }]);
    await EkspertizaDB.savePhotos('nalog:20-25', [{ d: 'data:image/jpeg;base64,' + 'E'.repeat(40), w: 14, h: 14 }]);
    await EkspertizaDB.flush();
    return true;
  })()`);
  const auto2 = await page.evaluate(`EK.storage.annual.initRollover()`);
  assert.equal(auto2.ok, true, JSON.stringify(auto2));
  await waitFor(() => fs.existsSync(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025-p02.ekpz')), 25000, '2025 part p02');
  await waitFor(() => page.evaluate(`!EkspertizaDB.getLocal('nalozi', {})['20-25']`), 20000, 'new old order deleted');
  assert.equal((await fsp.readFile(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025.ekpz'))).equals(part1Buf), true, 'part1 immutable');
  const a2025p2 = (await listArchives(env)).find((x) => Number(x.year) === 2025 && Number(x.archivePart || 1) === 2);
  assert.ok(a2025p2, 'index has part 2');
  assert.equal(a2025p2.archiveSha256 !== part1Sha, true);
  const mP2 = (await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(a2025p2.fileId)}`, { token: env.token })).json.manifest;
  assert.deepEqual(mP2.orders.map(o => o.key), ['20-25']);
  assert.equal(mP2.archivePart, 2);

  // restored key auto-skip, then explicit re-archive into new part -p03
  await page.evaluate(`(async () => {
    await EK.storage.annual.addRestoredKey('13-25', ${JSON.stringify(a2025.archiveId)});
    const n = EkspertizaDB.getLocal('nalozi', {});
    n['13-25'] = ${JSON.stringify(OLD_DATA.nalozi['13-25'])};
    const h = EkspertizaDB.getLocal('istorija_ekspertiza', []);
    h.push(${JSON.stringify(OLD_DATA.history[2])});
    await EkspertizaDB.setLocals([{ key: 'nalozi', value: n }, { key: 'istorija_ekspertiza', value: h }]);
    await EkspertizaDB.savePhotos('nalog:13-25', ${JSON.stringify(OLD_DATA.photos['nalog:13-25'])});
    await EkspertizaDB.flush();
    return true;
  })()`);
  const skipRes = await page.evaluate(`EK.storage.annual.initRollover()`);
  assert.equal(skipRes.ok, true, JSON.stringify(skipRes));
  assert.equal(skipRes.empty, true, 'restored key is skipped by auto rollover: ' + JSON.stringify(skipRes));
  assert.equal(fs.existsSync(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025-p03.ekpz')), false);
  assert.equal(await page.evaluate(`!!EkspertizaDB.getLocal('nalozi', {})['13-25']`), true, 'restored key remains active after auto skip');
  const rearchive = await page.evaluate(`EK.storage.annual.archiveYear(2025, { includeRestored: true, confirmed: true })`);
  assert.equal(rearchive.ok, true, JSON.stringify(rearchive));
  await waitFor(() => fs.existsSync(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025-p03.ekpz')), 25000, 'explicit re-archive p03');
  await waitFor(() => page.evaluate(`!EkspertizaDB.getLocal('nalozi', {})['13-25']`), 20000, 're-archived restored key deleted');
  assert.equal((await fsp.readFile(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025.ekpz'))).equals(part1Buf), true, 'part1 immutable after p03');
  const aP3 = (await listArchives(env)).find((x) => Number(x.year) === 2025 && Number(x.archivePart || 1) === 3);
  assert.ok(aP3);
  const mP3 = (await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(aP3.fileId)}`, { token: env.token })).json.manifest;
  assert.deepEqual(mP3.orders.map(o => o.key), ['9-25', '13-25']);
  const v3 = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(aP3.fileId)}`, { token: env.token });
  assert.equal(v3.json.valid, true, JSON.stringify(v3.json.errors));
  await stopArchiveServer(serve);
});

test('P3 planHash race abort, dashboard year filter + returned filter, history no trim and 45k/50k warning', { timeout: 180000 }, async (t) => {
  const env = await prepareOldEnv(t);
  const serve = await startArchiveServer(t, env);
  const { page } = await openLauncher(t, env);
  await seedOldData(page, OLD_DATA);
  await page.evaluate(`(async () => { await EkspertizaDB.setLocals([{ key: 'arhiva_indeks_v1', value: { schema: 1, archives: [], restoredKeys: ['9-25'] } }]); await EkspertizaDB.flush(); return true; })()`);
  const race = await page.evaluate(`(async () => {
    const res = await EK.storage.annual.buildPreview({ year: 2025 });
    const plan = res.plans.find(p => p.year === 2025);
    const n = EkspertizaDB.getLocal('nalozi', {});
    n['12-25'].f.f_korisnik = 'IZMENJENO';
    await EkspertizaDB.setLocals([{ key: 'nalozi', value: n }]);
    await EkspertizaDB.flush();
    let err = '';
    try { await EK.storage.annual.executeRollover(plan, { confirmed: true }); } catch (e) { err = String(e && e.message || e); }
    return { err, hasOrder: !!EkspertizaDB.getLocal('nalozi', {})['12-25'], journal: EkspertizaDB.getLocal('arhiva_journal_v1', null), idx: EkspertizaDB.getLocal('arhiva_indeks_v1', {}) };
  })()`);
  assert.match(race.err, /izmenjeni|planHash/i);
  assert.equal(race.hasOrder, true);
  assert.equal(race.journal, null);
  // restore changed field to original for dashboard tests
  await page.evaluate(`(async () => { const n = EkspertizaDB.getLocal('nalozi', {}); n['12-25'].f.f_korisnik = 'MARKO TESIC'; await EkspertizaDB.setLocals([{ key: 'nalozi', value: n }]); await EkspertizaDB.flush(); return true; })()`);
  assert.deepEqual(archiveNames(env, 2025), []);
  // dashboard year filter + returned-from-archive filter mark
  await page.evaluate(`(async () => { await EK.storage.annual.addRestoredKey('12-25', ''); return true; })()`);
  const dash = await page.evaluate(`(async () => {
    if (typeof renderDash === 'function') renderDash();
    const y = document.getElementById('dYear');
    const opts = [...y.options].map(o => o.value);
    y.value = '2025'; if (typeof renderDash === 'function') renderDash();
    const rows2025 = [...document.querySelectorAll('#dList .ord')].map(e => e.dataset.k).filter(Boolean);
    const returnedTag = document.getElementById('dList').textContent.includes('arhiva');
    y.value = ''; const ret = document.getElementById('dReturned'); ret.checked = true;
    if (typeof renderDash === 'function') renderDash();
    const rowsRet = [...document.querySelectorAll('#dList .ord')].map(e => e.dataset.k).filter(Boolean);
    ret.checked = false; if (typeof renderDash === 'function') renderDash();
    return { opts, rows2025, returnedTag, rowsRet };
  })()`);
  assert.ok(dash.opts.includes('2025'));
  assert.ok(dash.rows2025.length >= 2);
  assert.equal(dash.rows2025.every((k) => ['12-25', '13-25', '40-25', '7-25', '9-25'].includes(k)), true, JSON.stringify(dash.rows2025));
  assert.equal(dash.rowsRet.includes('12-25'), true, JSON.stringify(dash.rowsRet));

  // 50.001 history records -> no silent trim in Hist.save, visible warning
  const histRes = await page.evaluate(`(async () => {
    const large = Array.from({ length: 50001 }, (_, i) => ({ id: 900000 + i, doc: 'EKSPERTIZA', broj: '9-25', vreme: '2025-01-01T00:00:00.000Z', zakljucak: 'X', f: { f_d_prijem: '01.01.2025.' } }));
    await EkspertizaDB.setLocals([{ key: 'istorija_ekspertiza', value: large }]);
    await EkspertizaDB.flush();
    if (typeof renderDash === 'function') renderDash();
    const banner = document.getElementById('archiveBanner');
    const warnText = banner && !banner.hidden ? banner.textContent : '';
    const origSnap = Hist.snap, origSet = LS.setManyOwned, origHas = Hist.hasContent;
    let captured = null;
    LS.setManyOwned = (u) => { captured = u; return Promise.resolve(true); };
    Hist.snap = () => ({ doc: 'EKSPERTIZA', broj: '', korisnik: 'X', model: '', vreme: new Date().toISOString(), f: { f_korisnik: 'X' }, c: {} });
    let saveOk = false, saveErr = '';
    try { saveOk = Hist.save(true); } catch (e) { saveErr = String(e && e.message || e); }
    LS.setManyOwned = origSet; Hist.snap = origSnap; Hist.hasContent = origHas;
    return { warnText, saveOk, saveErr, capturedLen: captured && captured[0] && Array.isArray(captured[0].value) ? captured[0].value.length : null };
  })()`);
  assert.match(histRes.warnText, /50\.001|50\.000|45\.000/);
  assert.equal(histRes.saveOk, true, histRes.saveErr);
  assert.equal(histRes.capturedLen, 50002, 'Hist.save keeps all records (no slice(-50000))');
  await stopArchiveServer(serve);
});
