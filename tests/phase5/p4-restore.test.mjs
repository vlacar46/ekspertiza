import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';
import {
  APORT, makeArchiveEnv, startArchiveServer, stopArchiveServer, api, sleep, sha256,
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
async function launcherOpen(t, env) {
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
async function disabledEnv(t, extraArgs = []) {
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-tick-ms', '120', ...extraArgs] });
  await fsp.mkdir(env.state, { recursive: true });
  await fsp.writeFile(path.join(env.state, 'backup-settings.json'), JSON.stringify({
    enabled: false, directory: env.backupDir, keep: 30, includePhotos: true, autoRotate: true,
    categories: { daily: { enabled: false, keep: 30 }, weekly: { enabled: false, keep: 4 }, monthly: { enabled: false, keep: 12 }, annual: { enabled: false, years: 5 } },
  }), 'utf8');
  return env;
}
async function listItems(env, kind = 'backups') {
  const r = await api(APORT, 'GET', '/api/archive/list', { token: env.token });
  assert.equal(r.status, 200, r.text);
  return r.json[kind] || [];
}
async function manualBackup(env, kind = 'manual') {
  const r = await api(APORT, 'POST', '/api/backup/request', { token: env.token, body: { kind, includePhotos: true, wait: true } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ok, true, r.text);
  const items = await listItems(env, 'backups');
  const it = items.slice().reverse().find(x => x.fileName === r.json.fileName);
  assert.ok(it, 'backup indexed: ' + r.json.fileName);
  return it;
}
async function seedCustom(page, { marker = 'V1', orderKey = '30-25', user = 'RESTORE KORISNIK', photoChar = 'R', photoSize = 160 } = {}) {
  await page.evaluate(`(async () => {
    const ord = { broj: ${JSON.stringify(orderKey)}, vreme: '2025-05-01T09:00:00.000Z', f: { f_korisnik: ${JSON.stringify(user)}, f_model: 'VARTA 60', f_serijski: 'RS1', f_d_prijem: '01.05.2025.' } };
    const hist = [{ id: 301, doc: 'EKSPERTIZA', broj: ${JSON.stringify(orderKey)}, vreme: '2025-05-02T10:00:00.000Z', korisnik: ${JSON.stringify(user)}, zakljucak: 'ISPRAVAN', f: { f_d_prijem: '01.05.2025.', f_korisnik: ${JSON.stringify(user)}, f_model: 'VARTA 60' } }];
    await EkspertizaDB.setLocals([
      { key: 'marker_restore', value: ${JSON.stringify(marker)} },
      { key: 'nalozi', value: { [${JSON.stringify(orderKey)}]: ord } },
      { key: 'istorija_ekspertiza', value: hist },
      { key: 'nalozi_zatvoreni', value: {} },
      { key: 'preuzimanje', value: {} },
    ]);
    await EkspertizaDB.savePhotos('nalog:' + ${JSON.stringify(orderKey)}, [{ d: 'data:image/jpeg;base64,' + ${JSON.stringify(photoChar)}.repeat(${photoSize}), w: 20, h: 20 }]);
    await EkspertizaDB.flush();
    return true;
  })()`);
}
async function dbState(page) {
  return await page.evaluate(`(async () => {
    const marker = EkspertizaDB.getLocal('marker_restore', null);
    const n = EkspertizaDB.getLocal('nalozi', {});
    const h = EkspertizaDB.getLocal('istorija_ekspertiza', []);
    const idx = EkspertizaDB.getLocal('arhiva_indeks_v1', null);
    const j = EkspertizaDB.getLocal('arhiva_restore_journal_v1', null);
    const ph30 = await EkspertizaDB.readPhotoRecord('nalog:30-25');
    const backups = await new Promise((res, rej) => { const r = indexedDB.open('ekspertiza-v5', 1); r.onsuccess = () => { const d = r.result; const tx = d.transaction('rezervne_kopije', 'readonly'); const q = tx.objectStore('rezervne_kopije').getAll(); q.onsuccess = () => { const rows = q.result || []; d.close(); res(rows.map(x => ({ id: x.id, kind: x.kind }))); }; q.onerror = () => { d.close(); rej(q.error); }; }; r.onerror = () => rej(r.error); });
    return { marker, nalozi: n, hist: h, idx, journal: j, ph30, backups };
  })()`);
}

test('P4 full .ekpz restore: safety backup, data/photos restored, no import-* record, journal cleared, external import-file works', { timeout: 180000 }, async (t) => {
  const env = await disabledEnv(t);
  const serve = await startArchiveServer(t, env);
  const { page } = await launcherOpen(t, env);
  await seedCustom(page, { marker: 'V1', photoChar: 'R' });
  const man = await manualBackup(env, 'manual');
  assert.ok(man.archiveSha256);
  const beforeState = await dbState(page);
  // mutate DB completely
  await seedCustom(page, { marker: 'V2', user: 'PROMENJENO', photoChar: 'X', photoSize: 90 });
  const safetyBefore = (await listItems(env, 'backups')).filter(x => x.category === 'safety').length;
  const res = await page.evaluate(`EK.storage.restore.restoreFullFromFileId(${JSON.stringify(man.fileId)})`);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.photosIncluded, true);
  const st = await dbState(page);
  assert.equal(st.marker, 'V1');
  assert.equal(st.nalozi['30-25'].f.f_korisnik, 'RESTORE KORISNIK');
  assert.equal(st.hist.length, 1);
  assert.ok(st.ph30 && st.ph30.photos.length === 1);
  assert.equal(st.ph30.photos[0].d, beforeState.ph30.photos[0].d);
  assert.equal(st.journal, null);
  const safetyItems = (await listItems(env, 'backups')).filter(x => x.category === 'safety');
  assert.equal(safetyItems.length, safetyBefore + 1, 'safety backup created before apply');
  const sv = await api(APORT, 'GET', `/api/archive/verify?fileId=${encodeURIComponent(safetyItems[safetyItems.length - 1].fileId)}`, { token: env.token });
  assert.equal(sv.json.valid, true, JSON.stringify(sv.json.errors));
  assert.equal(st.backups.some(b => String(b.kind || '').startsWith('import') || String(b.id || '').startsWith('import-')), false, 'no import-* backup records created (D-22)');
  const audit = (await fsp.readFile(path.join(env.state, 'archive-audit.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  assert.ok(audit.some(e => e.event === 'restore-completed'));
  // external .ekpz import upload (raw bytes) + restore again
  const fileBuf = await fsp.readFile(man.filePath);
  const up = await fetch(`http://127.0.0.1:${APORT}/api/archive/import-file`, { method: 'POST', headers: { 'X-Backup-Token': env.token, 'Content-Type': 'application/octet-stream' }, body: fileBuf });
  const imp = await up.json();
  assert.equal(up.status, 200, JSON.stringify(imp));
  assert.equal(imp.ok, true);
  assert.equal(imp.scope, 'full-backup');
  const mr = await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(imp.fileId)}`, { token: env.token });
  assert.equal(mr.status, 200, mr.text);
  await seedCustom(page, { marker: 'V3', photoChar: 'Y' });
  const res2 = await page.evaluate(`EK.storage.restore.restoreFullFromFileId(${JSON.stringify(imp.fileId)})`);
  assert.equal(res2.ok, true, JSON.stringify(res2));
  const st2 = await dbState(page);
  assert.equal(st2.marker, 'V1');
  assert.equal(st2.ph30.photos[0].d, beforeState.ph30.photos[0].d);
  await stopArchiveServer(serve);
});

test('P4 metadata-only (.ekpz photosIncluded=false): podaci replaced, existing photographs untouched (D-04)', { timeout: 180000 }, async (t) => {
  const env = await disabledEnv(t, ['--archive-now', '2026-12-26T09:00:00']);
  const serve = await startArchiveServer(t, env);
  const { page } = await launcherOpen(t, env);
  await seedCustom(page, { marker: 'V1', photoChar: 'R' });
  // enable daily scheduler only -> creates metadata-only daily backup from current DB
  const en = await api(APORT, 'POST', '/api/archive/settings', { token: env.token, body: { enabled: true, categories: { daily: { enabled: true, keep: 30 }, weekly: { enabled: false }, monthly: { enabled: false }, annual: { enabled: false } } } });
  assert.equal(en.status, 200, en.text);
  await waitFor(() => fs.existsSync(path.join(env.backupDir, 'Ekspertiza-daily-2026-12-26.ekpz')), 30000, 'daily metadata-only backup');
  await sleep(300);
  const daily = (await listItems(env, 'backups')).find(x => x.category === 'daily' && x.fileName === 'Ekspertiza-daily-2026-12-26.ekpz');
  assert.ok(daily);
  assert.equal(daily.photosIncluded, false);
  const mr = await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(daily.fileId)}`, { token: env.token });
  assert.equal(mr.json.manifest.photos.included, false);
  // mutate kv and photos after daily backup
  await seedCustom(page, { marker: 'V2', user: 'NOVA FIRMA', photoChar: 'Z', photoSize: 120 });
  const before = await dbState(page);
  const res = await page.evaluate(`EK.storage.restore.restoreFullFromFileId(${JSON.stringify(daily.fileId)})`);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.photosIncluded, false);
  const after = await dbState(page);
  assert.equal(after.marker, 'V1', 'podaci replaced from metadata-only backup');
  assert.equal(after.nalozi['30-25'].f.f_korisnik, 'RESTORE KORISNIK');
  assert.equal(after.ph30.photos[0].d, before.ph30.photos[0].d, 'existing photographs remain untouched (D-04)');
  assert.equal(after.ph30.photos.length, before.ph30.photos.length);
  const safety = (await listItems(env, 'backups')).filter(x => x.category === 'safety');
  assert.ok(safety.length >= 1);
  const safeMan = await api(APORT, 'GET', `/api/archive/manifest?fileId=${encodeURIComponent(safety[safety.length - 1].fileId)}`, { token: env.token });
  assert.equal(safeMan.json.manifest.photos.included, true, 'safety backup includes photos');
  await stopArchiveServer(serve);
});

test('P4 annual MERGE + single-order: conflicts default skip, explicit overwrite only, idempotent, restoredKeys, no replace mode', { timeout: 200000 }, async (t) => {
  const env = await disabledEnv(t);
  const serve = await startArchiveServer(t, env);
  const { page } = await launcherOpen(t, env);
  const oldData = {
    nalozi: {
      '12-25': { broj: '12-25', vreme: '2025-03-10T09:00:00.000Z', f: { f_korisnik: 'ARHIVA A', f_model: 'VARTA 60', f_serijski: 'A1', f_d_prijem: '15.03.2025.' } },
      '13-25': { broj: '13-25', vreme: '2025-04-10T09:00:00.000Z', f: { f_korisnik: 'ARHIVA B', f_model: 'EXIDE 70', f_serijski: 'B1', f_d_prijem: '16.04.2025.' } },
      '14-25': { broj: '14-25', vreme: '2025-05-10T09:00:00.000Z', f: { f_korisnik: 'ARHIVA C', f_model: 'LONG 60', f_serijski: 'C1', f_d_prijem: '17.05.2025.' } },
    },
    history: [
      { id: 401, doc: 'EKSPERTIZA', broj: '12-25', vreme: '2025-03-11T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '15.03.2025.', f_korisnik: 'ARHIVA A' } },
      { id: 402, doc: 'SERVISNI IZVESTAJ', broj: '12-25', vreme: '2025-03-12T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '15.03.2025.' } },
      { id: 403, doc: 'EKSPERTIZA', broj: '13-25', vreme: '2025-04-11T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '16.04.2025.' } },
      { id: 404, doc: 'EKSPERTIZA', broj: '14-25', vreme: '2025-05-11T10:00:00.000Z', zakljucak: 'ISPRAVAN', f: { f_d_prijem: '17.05.2025.' } },
    ],
    closed: { '12-25': true }, prez: { '12-25': { dat: '20.03.2025.', nap: '' } },
    photos: {
      'nalog:12-25': [{ d: 'data:image/jpeg;base64,' + 'A'.repeat(50), w: 1, h: 1 }],
      'nalog:13-25': [{ d: 'data:image/jpeg;base64,' + 'B'.repeat(50), w: 2, h: 2 }],
      'nalog:14-25': [{ d: 'data:image/jpeg;base64,' + 'C'.repeat(50), w: 3, h: 3 }],
    },
  };
  await page.evaluate(`(async () => {
    const D = ${JSON.stringify(oldData)};
    await EkspertizaDB.setLocals([
      { key: 'nalozi', value: D.nalozi }, { key: 'istorija_ekspertiza', value: D.history },
      { key: 'nalozi_zatvoreni', value: D.closed }, { key: 'preuzimanje', value: D.prez },
      { key: 'arhiva_indeks_v1', value: { schema: 1, archives: [], restoredKeys: [] } },
    ]);
    for (const [k, ph] of Object.entries(D.photos)) await EkspertizaDB.savePhotos(k, ph);
    await EkspertizaDB.flush(); return true;
  })()`);
  const created = await page.evaluate(`EK.storage.annual.archiveYear(2025, { confirmed: true })`);
  assert.equal(created.ok, true, JSON.stringify(created));
  await waitFor(() => fs.existsSync(path.join(env.backupDir, 'Archives', '2025', 'Ekspertiza-archive-2025.ekpz')), 25000, 'archive created');
  await waitFor(() => page.evaluate(`!EkspertizaDB.getLocal('nalozi', {})['12-25'] && !EkspertizaDB.getLocal('nalozi', {})['13-25'] && !EkspertizaDB.getLocal('nalozi', {})['14-25']`), 20000, 'orders archived out');
  await sleep(300);
  const archItem = (await listItems(env, 'archives')).find(a => Number(a.year) === 2025);
  assert.ok(archItem);
  const archPath = archItem.filePath;
  const archShaBefore = sha256(await fsp.readFile(archPath));

  // merge all (no conflicts initially)
  const merge1 = await page.evaluate(`(async () => {
    const r = await EK.storage.restore.inspectAnnualMerge({ year: 2025 });
    const res = await EK.storage.restore.executeAnnualMerge(r._plan, { confirmed: true });
    return { summary: r.plan, res };
  })()`);
  assert.deepEqual(merge1.summary.orderKeys, ['12-25', '13-25', '14-25']);
  assert.deepEqual(merge1.summary.conflicts, []);
  assert.deepEqual(merge1.res.appliedKeys, ['12-25', '13-25', '14-25']);
  assert.deepEqual(merge1.res.skippedConflicts, []);
  let st = await page.evaluate(`(async () => ({ n: EkspertizaDB.getLocal('nalozi', {}), h: EkspertizaDB.getLocal('istorija_ekspertiza', []), c: EkspertizaDB.getLocal('nalozi_zatvoreni', {}), p: EkspertizaDB.getLocal('preuzimanje', {}), idx: EkspertizaDB.getLocal('arhiva_indeks_v1', {}), ph12: await EkspertizaDB.readPhotoRecord('nalog:12-25'), ph13: await EkspertizaDB.readPhotoRecord('nalog:13-25'), ph14: await EkspertizaDB.readPhotoRecord('nalog:14-25') }))()`);
  assert.equal(st.n['12-25'].f.f_korisnik, 'ARHIVA A');
  assert.equal(st.n['13-25'].f.f_korisnik, 'ARHIVA B');
  assert.equal(st.n['14-25'].f.f_korisnik, 'ARHIVA C');
  assert.equal(st.h.filter(x => x.broj === '12-25').length, 2);
  assert.equal(st.c['12-25'], true);
  assert.equal(st.p['12-25'].dat, '20.03.2025.');
  assert.equal(st.ph12.photos.length, 1); assert.equal(st.ph13.photos.length, 1); assert.equal(st.ph14.photos.length, 1);
  for (const k of ['12-25', '13-25', '14-25']) assert.ok(st.idx.restoredKeys.includes(k), 'restoredKeys has ' + k);
  // dashboard marks restored from archive
  const fromArch = await page.evaluate(`(async () => { if (typeof renderDash === 'function') renderDash(); return { html: document.getElementById('dList').textContent, rows: [...document.querySelectorAll('#dList .ord')].filter(e => /arhiva/.test(e.textContent)).map(e => e.dataset.k) }; })()`);
  assert.ok(fromArch.rows.includes('12-25'));
  // idempotent second merge: all conflicts, default skip, no duplicate snapshots
  const merge2 = await page.evaluate(`(async () => {
    const r = await EK.storage.restore.inspectAnnualMerge({ year: 2025 });
    const res = await EK.storage.restore.executeAnnualMerge(r._plan, { confirmed: true });
    return { conflicts: r.plan.conflicts, res };
  })()`);
  assert.equal(merge2.conflicts.length, 3);
  assert.deepEqual(merge2.res.appliedKeys, []);
  assert.equal(merge2.res.skippedConflicts.length, 3);
  st = await page.evaluate(`(async () => ({ h: EkspertizaDB.getLocal('istorija_ekspertiza', []), n: EkspertizaDB.getLocal('nalozi', {}) }))()`);
  assert.equal(st.h.filter(x => x.broj === '12-25').length, 2, 'idempotent: no duplicate history');
  assert.deepEqual(Object.keys(st.n).sort(), ['12-25', '13-25', '14-25']);

  // modify active 12-25; default skip leaves it, explicit overwrite replaces only 12-25
  await page.evaluate(`(async () => {
    const n = EkspertizaDB.getLocal('nalozi', {}); n['12-25'].f.f_korisnik = 'AKTIVNO IZMENJENO';
    const h = EkspertizaDB.getLocal('istorija_ekspertiza', []); h.push({ id: 999, doc: 'EKSPERTIZA', broj: '12-25', vreme: '2025-06-01T10:00:00.000Z', zakljucak: 'IZMENJEN', f: { f_d_prijem: '15.03.2025.' } });
    await EkspertizaDB.setLocals([{ key: 'nalozi', value: n }, { key: 'istorija_ekspertiza', value: h }]); await EkspertizaDB.flush(); return true;
  })()`);
  const merge3 = await page.evaluate(`(async () => {
    const r = await EK.storage.restore.inspectAnnualMerge({ year: 2025 });
    const cKey = r.plan.conflicts.find(c => c.key === '12-25');
    const skip = await EK.storage.restore.executeAnnualMerge(r._plan, { confirmed: true });
    const r2 = await EK.storage.restore.inspectAnnualMerge({ year: 2025 });
    const ow = await EK.storage.restore.executeAnnualMerge(r2._plan, { confirmed: true, overwriteKeys: ['12-25'] });
    const n = EkspertizaDB.getLocal('nalozi', {});
    const h = EkspertizaDB.getLocal('istorija_ekspertiza', []).filter(x => x.broj === '12-25');
    return { reasons: cKey ? cKey.reasons : [], skip, ow, user: n['12-25'].f.f_korisnik, histCount: h.length, hist: h };
  })()`);
  assert.ok(merge3.reasons.includes('order') && merge3.reasons.includes('history'), JSON.stringify(merge3.reasons));
  assert.deepEqual(merge3.skip.appliedKeys, []);
  assert.deepEqual(merge3.ow.appliedKeys, ['12-25']);
  assert.equal(merge3.ow.skippedConflicts.length, 2);
  assert.equal(merge3.user, 'ARHIVA A', 'explicit overwrite restored archived order');
  assert.equal(merge3.histCount, 2, 'explicit overwrite restored archived history without duplicates');
  // archive file unchanged
  assert.equal(sha256(await fsp.readFile(archPath)), archShaBefore);

  // single-order conflict default unchanged; explicit overwrite works; non-conflict restore works
  const single = await page.evaluate(`(async () => {
    const n = EkspertizaDB.getLocal('nalozi', {}); n['12-25'].f.f_korisnik = 'SINGLE AKTIVNO';
    await EkspertizaDB.setLocals([{ key: 'nalozi', value: n }]); await EkspertizaDB.flush();
    const def = await EK.storage.restore.restoreSingleOrder({ year: 2025, key: '12-25', confirmed: true });
    const userAfterDefault = EkspertizaDB.getLocal('nalozi', {})['12-25'].f.f_korisnik;
    const ow = await EK.storage.restore.restoreSingleOrder({ year: 2025, key: '12-25', confirmed: true, overwriteKeys: ['12-25'] });
    const userAfterOverwrite = EkspertizaDB.getLocal('nalozi', {})['12-25'].f.f_korisnik;
    // remove 13-25 from active DB then restore single without conflict
    const n2 = EkspertizaDB.getLocal('nalozi', {}); delete n2['13-25'];
    const h2 = EkspertizaDB.getLocal('istorija_ekspertiza', []).filter(x => x.broj !== '13-25');
    await EkspertizaDB.setLocals([{ key: 'nalozi', value: n2 }, { key: 'istorija_ekspertiza', value: h2 }]);
    await EkspertizaDB.deletePhotos('nalog:13-25'); await EkspertizaDB.flush();
    const okRes = await EK.storage.restore.restoreSingleOrder({ year: 2025, key: '13-25', confirmed: true });
    const n3 = EkspertizaDB.getLocal('nalozi', {});
    const ph13 = await EkspertizaDB.readPhotoRecord('nalog:13-25');
    return { def, userAfterDefault, ow, userAfterOverwrite, okRes, restoredB: n3['13-25'] && n3['13-25'].f.f_korisnik, ph13: ph13 && ph13.photos.length };
  })()`);
  assert.equal(single.def.ok, false);
  assert.equal(single.def.needsConfirm, true);
  assert.equal(single.userAfterDefault, 'SINGLE AKTIVNO', 'default single-order conflict leaves data unchanged');
  assert.equal(single.ow.ok, true, JSON.stringify(single.ow));
  assert.equal(single.userAfterOverwrite, 'ARHIVA A');
  assert.equal(single.okRes.ok, true, JSON.stringify(single.okRes));
  assert.deepEqual(single.okRes.appliedKeys, ['13-25']);
  assert.equal(single.restoredB, 'ARHIVA B');
  assert.equal(single.ph13, 1);
  assert.equal(sha256(await fsp.readFile(archPath)), archShaBefore, 'archive remains immutable');
  // no import-* and safety backups exist
  const backups = await listItems(env, 'backups');
  assert.ok(backups.some(x => x.category === 'safety'));
  assert.equal(backups.filter(x => String(x.category).startsWith('import')).length, 0);
  await stopArchiveServer(serve);
});

test('P4 legacy v5 JSON restore (new engine, D-22/D-04), safety failure abort, cancel, recovery from journal', { timeout: 200000 }, async (t) => {
  const env = await disabledEnv(t);
  const serve = await startArchiveServer(t, env);
  const { page } = await launcherOpen(t, env);
  await seedCustom(page, { marker: 'V1', photoChar: 'R' });
  const snap = await page.evaluate(`EkspertizaDB.exportSnapshot(true)`);
  assert.equal(snap.format, 'ekspertiza-backup');
  await seedCustom(page, { marker: 'V2', user: 'DRUGI', photoChar: 'X' });
  // invalid snapshot rejected before safety/changes
  const invalid = await page.evaluate(`(async () => { const before = EkspertizaDB.getLocal('marker_restore', null); let err=''; try { await EK.storage.restore.restoreFullFromLegacy({ format:'wrong', kv:[], photos:[] }); } catch(e) { err=String(e&&e.message||e); } return { err, after: EkspertizaDB.getLocal('marker_restore', null) }; })()`);
  assert.match(invalid.err, /format/i);
  assert.equal(invalid.after, 'V2');
  // valid legacy JSON restore via new engine -> no import-* record
  const leg = await page.evaluate(`(async () => { const r = await EK.storage.restore.restoreFullFromLegacy(${JSON.stringify(snap)}); const ph = await EkspertizaDB.readPhotoRecord('nalog:30-25'); const rows = await new Promise((res, rej) => { const q = indexedDB.open('ekspertiza-v5', 1); q.onsuccess = () => { const d = q.result; const tx = d.transaction('rezervne_kopije', 'readonly'); const g = tx.objectStore('rezervne_kopije').getAll(); g.onsuccess = () => { const a = g.result || []; d.close(); res(a.map(x => String(x.kind || '') + ':' + String(x.id || ''))); }; }; }); return { r, marker: EkspertizaDB.getLocal('marker_restore', null), user: EkspertizaDB.getLocal('nalozi', {})['30-25'].f.f_korisnik, ph: ph && ph.photos[0].d, rows }; })()`);
  assert.equal(leg.r.ok, true);
  assert.equal(leg.marker, 'V1');
  assert.equal(leg.user, 'RESTORE KORISNIK');
  assert.equal(leg.ph, 'data:image/jpeg;base64,' + 'R'.repeat(160));
  assert.equal(leg.rows.some(x => x.includes('import')), false, 'new engine creates no import-* backup record: ' + JSON.stringify(leg.rows));
  // photosIncluded:false legacy restore replaces podaci and leaves existing photos untouched (D-04)
  await seedCustom(page, { marker: 'V4', user: 'NOVI', photoChar: 'Z', photoSize: 120 });
  const beforeNoPhotos = await page.evaluate(`EkspertizaDB.readPhotoRecord('nalog:30-25')`);
  const noPho = await page.evaluate(`(async () => { const s = Object.assign({}, ${JSON.stringify(snap)}, { photosIncluded: false, photos: [] }); const r = await EK.storage.restore.restoreFullFromLegacy(s); const ph = await EkspertizaDB.readPhotoRecord('nalog:30-25'); return { r, marker: EkspertizaDB.getLocal('marker_restore', null), ph }; })()`);
  assert.equal(noPho.r.ok, true);
  assert.equal(noPho.marker, 'V1');
  assert.equal(noPho.ph.photos[0].d, beforeNoPhotos.photos[0].d, 'photos untouched with photosIncluded:false (D-04)');

  // cancel during restore (on validating event) -> no changes, journal removed
  await seedCustom(page, { marker: 'CANCEL_ME', photoChar: 'Q' });
  const can = await page.evaluate(`(async () => {
    const R = EK.storage.restore; let off;
    off = R.onEvent(ev => { if (ev && ev.type === 'validated') R.cancelCurrent(); });
    let err = '', code = '';
    try { await R.restoreFullFromLegacy(${JSON.stringify(snap)}); } catch (e) { err = String(e && e.message || e); code = e && e.code || ''; }
    off();
    return { err, code, marker: EkspertizaDB.getLocal('marker_restore', null), journal: EkspertizaDB.getLocal('arhiva_restore_journal_v1', null) };
  })()`);
  assert.match(can.err, /otkazano/i);
  assert.equal(can.marker, 'CANCEL_ME');
  assert.equal(can.journal, null);

  // safety failure (backup folder becomes a file) -> restore aborted, no changes, no journal
  const blocker = path.join(env.temp, 'blocked-dir');
  await fsp.writeFile(blocker, 'x', 'utf8');
  const setBad = await api(APORT, 'POST', '/api/backup/settings', { token: env.token, body: { enabled: false, directory: blocker, keep: 30, includePhotos: true, autoRotate: true } });
  assert.equal(setBad.status, 200, setBad.text);
  const safFail = await page.evaluate(`(async () => { let err=''; try { await EK.storage.restore.restoreFullFromLegacy(${JSON.stringify(snap)}); } catch(e) { err=String(e&&e.message||e); } return { err, marker: EkspertizaDB.getLocal('marker_restore', null), journal: EkspertizaDB.getLocal('arhiva_restore_journal_v1', null) }; })()`);
  assert.match(safFail.err, /Sigurnosna kopija|sediste|directory|folder|folder/i);
  assert.equal(safFail.marker, 'CANCEL_ME');
  assert.equal(safFail.journal, null);
  // restore working directory, then recovery from restore journal using safety backup
  const setOk = await api(APORT, 'POST', '/api/backup/settings', { token: env.token, body: { enabled: false, directory: env.backupDir, keep: 30, includePhotos: true, autoRotate: true } });
  assert.equal(setOk.status, 200, setOk.text);
  const safe = await manualBackup(env, 'safety');
  assert.ok(safe.fileId);
  await page.evaluate(`(async () => {
    await EkspertizaDB.setLocals([{ key: 'marker_restore', value: 'PARTIAL_AFTER_CRASH' }, { key: 'arhiva_restore_journal_v1', value: { schema: 1, mode: 'ekpz-full', phase: 'applying', createdAt: new Date().toISOString(), safety: { fileId: ${JSON.stringify(safe.fileId)}, fileName: ${JSON.stringify(safe.fileName)} } } }]);
    await EkspertizaDB.flush(); return true;
  })()`);
  const rec = await page.evaluate(`EK.storage.restore.recoverRestoreJournal()`);
  assert.equal(rec.recovered, true, JSON.stringify(rec));
  const recState = await page.evaluate(`({ marker: EkspertizaDB.getLocal('marker_restore', null), journal: EkspertizaDB.getLocal('arhiva_restore_journal_v1', null) })`);
  assert.equal(recState.marker, 'CANCEL_ME');
  assert.equal(recState.journal, null);
  const audit = (await fsp.readFile(path.join(env.state, 'archive-audit.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  assert.ok(audit.some(e => e.event === 'restore-recovered'));
  const backups = await listItems(env, 'backups');
  assert.equal(backups.filter(x => String(x.category).startsWith('import')).length, 0);
  await stopArchiveServer(serve);
});
