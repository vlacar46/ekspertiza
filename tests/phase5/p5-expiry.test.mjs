import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';
import {
  APORT, makeArchiveEnv, startArchiveServer, stopArchiveServer, api, sleep, sha256,
  beginArchive, putEntry, putMeta, finishArchive, formatEntry, createMinimalFullBackup,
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
async function disabledEnv(t) {
  const env = await makeArchiveEnv(t, { config: { AutoBackup: false }, extraArgs: ['--archive-tick-ms', '10000'] });
  await fsp.mkdir(env.state, { recursive: true });
  await fsp.writeFile(path.join(env.state, 'backup-settings.json'), JSON.stringify({
    enabled: false, directory: env.backupDir, keep: 30, includePhotos: true, autoRotate: true,
    categories: { daily: { enabled: false, keep: 30 }, weekly: { enabled: false, keep: 4 }, monthly: { enabled: false, keep: 12 }, annual: { enabled: false, years: 5 } },
  }), 'utf8');
  return env;
}
async function createMinimalAnnualArchive(env, year) {
  const b = await beginArchive(APORT, env.token, { scope: 'annual-archive', kind: 'annual-archive', category: 'annual-archive', year, photosIncluded: true, createdAt: `${year}-01-01T00:00:00.000Z`, appVersion: '5.4.0' });
  await putEntry(APORT, env.token, b.operationId, 'payload/format.json', 'format', formatEntry('annual-archive', { year, photosIncluded: true }));
  await putMeta(APORT, env.token, b.operationId, 'orders', []);
  await putMeta(APORT, env.token, b.operationId, 'order-shards', []);
  await putMeta(APORT, env.token, b.operationId, 'counts', { orders: 0, historySnapshots: 0, kvEntries: 0, photoRecords: 0, photos: 0 });
  const fin = await finishArchive(APORT, env.token, b.operationId);
  assert.equal(fin.status, 200, fin.text);
  return fin.json;
}
async function listItems(env, kind) {
  const r = await api(APORT, 'GET', '/api/archive/list', { token: env.token });
  return r.json[kind] || [];
}

test('P5 expiry/permanent/export/delete: statuses, never auto-delete, copy SHA export, explicit delete + permanent double confirm + audit', { timeout: 180000 }, async (t) => {
  // Relative years keep "expired" and "active" statuses stable regardless of the machine date.
  const nowYear = new Date().getFullYear();
  const EXPIRED_YEAR = nowYear - 7;
  const ACTIVE_YEAR = nowYear;
  const EXTENDED_YEAR = nowYear + 1;
  const PERMANENT_YEAR = nowYear + 2;
  const env = await disabledEnv(t);
  const serve = await startArchiveServer(t, env);
  // annual backups: expired, active, manual permanent
  await createMinimalFullBackup(APORT, env.token, { category: 'annual', slot: String(EXPIRED_YEAR), year: EXPIRED_YEAR, photosIncluded: true, createdAt: EXPIRED_YEAR + '-01-01T00:00:00.000Z' });
  await createMinimalFullBackup(APORT, env.token, { category: 'annual', slot: String(ACTIVE_YEAR), year: ACTIVE_YEAR, photosIncluded: true, createdAt: ACTIVE_YEAR + '-01-01T00:00:00.000Z' });
  await createMinimalFullBackup(APORT, env.token, { category: 'manual', slot: '2026-12-26_10-00-00', photosIncluded: true, createdAt: '2026-12-26T10:00:00.000Z' });
  await createMinimalAnnualArchive(env, EXPIRED_YEAR);
  const list = await listItems(env, 'backups');
  const b2020 = list.find(x => x.category === 'annual' && Number(x.year) === EXPIRED_YEAR);
  const b2021 = list.find(x => x.category === 'annual' && Number(x.year) === ACTIVE_YEAR);
  const manual = list.find(x => x.category === 'manual');
  assert.ok(b2020 && b2021 && manual);
  // retention default: years 5, expires local Jan 1 (Y+6)
  assert.equal(b2020.retention.years, 5);
  assert.equal(b2020.retention.expiresAt, new Date(EXPIRED_YEAR + 6, 0, 1).toISOString());
  assert.equal(b2021.retention.expiresAt, new Date(ACTIVE_YEAR + 6, 0, 1).toISOString());
  assert.equal(manual.retention.permanent, true);
  assert.equal(manual.retention.expiresAt, null);
  // expiry report with verify
  const rp = await api(APORT, 'GET', '/api/archive/expiry-report?verify=1', { token: env.token });
  assert.equal(rp.status, 200, rp.text);
  const items = rp.json.items;
  const stOf = (id) => (items.find(x => x.fileId === id || x.archiveId === id) || {}).status;
  assert.equal(stOf(b2020.fileId), 'expired');
  assert.equal(stOf(b2021.fileId), 'active');
  assert.equal(stOf(manual.fileId), 'permanent');
  const arch2020 = (await listItems(env, 'archives')).find(x => Number(x.year) === EXPIRED_YEAR);
  assert.equal(stOf(arch2020.fileId), 'expired');
  assert.ok(rp.json.expiredCount >= 2);
  // EXPIRED files are not auto-deleted: still on disk after report (and wait)
  await sleep(400);
  assert.equal(fs.existsSync(b2020.filePath), true);
  assert.equal(fs.existsSync(arch2020.filePath), true);
  // export expired copy -> same SHA-256, original remains, audit archive-exported
  const origBuf = await fsp.readFile(b2020.filePath);
  const ex = await fetch(`http://127.0.0.1:${APORT}/api/archive/export?fileId=${encodeURIComponent(b2020.fileId)}`, { headers: { 'X-Backup-Token': env.token } });
  assert.equal(ex.status, 200);
  const expBuf = Buffer.from(await ex.arrayBuffer());
  assert.equal(sha256(expBuf), sha256(origBuf));
  assert.equal(sha256(expBuf), b2020.archiveSha256);
  assert.equal(fs.existsSync(b2020.filePath), true);
  const audit = async () => (await fsp.readFile(path.join(env.state, 'archive-audit.jsonl'), 'utf8')).split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  let au = await audit();
  assert.ok(au.some(e => e.event === 'archive-exported' && e.fileId === b2020.fileId));
  // delete without confirmation -> rejected, file intact
  let del = await api(APORT, 'POST', '/api/archive/delete', { token: env.token, body: { fileId: b2020.fileId } });
  assert.equal(del.status, 400, del.text);
  assert.equal(del.json.error.code, 'confirmation_required');
  assert.equal(fs.existsSync(b2020.filePath), true);
  // permanent delete requires separate explicit permanentConfirmed
  del = await api(APORT, 'POST', '/api/archive/delete', { token: env.token, body: { fileId: manual.fileId, confirmed: true } });
  assert.equal(del.status, 400, del.text);
  assert.equal(del.json.error.code, 'permanent_confirmation_required');
  assert.equal(fs.existsSync(manual.filePath), true);
  del = await api(APORT, 'POST', '/api/archive/delete', { token: env.token, body: { fileId: manual.fileId, confirmed: true, permanentConfirmed: true } });
  assert.equal(del.status, 200, del.text);
  assert.equal(del.json.deleted, true);
  assert.equal(fs.existsSync(manual.filePath), false);
  assert.equal((await listItems(env, 'backups')).some(x => x.fileId === manual.fileId), false);
  // delete expired backup with explicit confirm
  del = await api(APORT, 'POST', '/api/archive/delete', { token: env.token, body: { fileId: b2020.fileId, confirmed: true } });
  assert.equal(del.status, 200, del.text);
  assert.equal(fs.existsSync(b2020.filePath), false);
  assert.equal((await listItems(env, 'backups')).some(x => x.fileId === b2020.fileId), false);
  au = await audit();
  assert.ok(au.filter(e => e.event === 'expired-delete-requested').length >= 2);
  assert.ok(au.filter(e => e.event === 'expired-delete-confirmed').length >= 2);
  // delete failure (missing file) -> audit failed, index kept, no silent success
  const missingPath = b2021.filePath;
  const b2021copy = Buffer.from(await fsp.readFile(missingPath));
  await fsp.unlink(missingPath);
  const rpMissing = await api(APORT, 'GET', '/api/archive/expiry-report?verify=1', { token: env.token });
  assert.equal(rpMissing.json.items.find(x => x.fileId === b2021.fileId).status, 'missing');
  del = await api(APORT, 'POST', '/api/archive/delete', { token: env.token, body: { fileId: b2021.fileId, confirmed: true } });
  assert.equal(del.status, 409, del.text);
  au = await audit();
  assert.ok(au.some(e => e.event === 'expired-delete-failed' && e.fileId === b2021.fileId));
  // corrupt detection: write corrupt bytes back; expiry-report verify -> corrupt, file NOT auto-deleted
  await fsp.writeFile(missingPath, Buffer.from('corrupt-not-a-zip'), 'utf8');
  const rpCorrupt = await api(APORT, 'GET', '/api/archive/expiry-report?verify=1', { token: env.token });
  assert.equal(rpCorrupt.json.items.find(x => x.fileId === b2021.fileId).status, 'corrupt');
  assert.equal(fs.existsSync(missingPath), true);
  assert.equal(b2021copy.length > 0, true);
  // retention settings: years update + permanentRetention -> no expiry, status permanent
  const set1 = await api(APORT, 'POST', '/api/archive/settings', { token: env.token, body: { retention: { years: 7, permanent: false } } });
  assert.equal(set1.status, 200, set1.text);
  assert.equal(set1.json.retention.years, 7);
  await createMinimalFullBackup(APORT, env.token, { category: 'annual', slot: String(EXTENDED_YEAR), year: EXTENDED_YEAR, photosIncluded: true, createdAt: EXTENDED_YEAR + '-01-01T00:00:00.000Z' });
  let b2022 = (await listItems(env, 'backups')).find(x => x.category === 'annual' && Number(x.year) === EXTENDED_YEAR);
  assert.equal(b2022.retention.years, 7);
  assert.equal(b2022.retention.expiresAt, new Date(EXTENDED_YEAR + 8, 0, 1).toISOString());
  const set2 = await api(APORT, 'POST', '/api/archive/settings', { token: env.token, body: { retention: { years: 7, permanent: true } } });
  assert.equal(set2.status, 200, set2.text);
  await createMinimalFullBackup(APORT, env.token, { category: 'annual', slot: String(PERMANENT_YEAR), year: PERMANENT_YEAR, photosIncluded: true, createdAt: PERMANENT_YEAR + '-01-01T00:00:00.000Z' });
  const b2023 = (await listItems(env, 'backups')).find(x => x.category === 'annual' && Number(x.year) === PERMANENT_YEAR);
  assert.equal(b2023.retention.years, 7);
  assert.equal(b2023.retention.permanent, true);
  assert.equal(b2023.retention.expiresAt, null);
  const rp2 = await api(APORT, 'GET', '/api/archive/expiry-report?verify=0', { token: env.token });
  assert.equal(rp2.json.items.find(x => x.fileId === b2023.fileId).status, 'permanent');
  // no auto delete by scheduler: only explicitly deleted files gone; corrupt/missing file remains; active b2021 replaced remains
  assert.equal(fs.existsSync(b2021.filePath), true);
  await stopArchiveServer(serve);
});

test('P5 UI penalties/warnings: dashboard+ARHIVA+Settings show EXPIRED, export/delete buttons, retention controls persist', { timeout: 180000 }, async (t) => {
  const env = await disabledEnv(t);
  // pre-create expired annual backup + permanent archive before opening app
  // use direct server first, stop, then start with browser
  let serve = await startArchiveServer(t, env);
  await createMinimalFullBackup(APORT, env.token, { category: 'annual', slot: '2020', year: 2020, photosIncluded: true, createdAt: '2020-01-01T00:00:00.000Z' });
  await createMinimalAnnualArchive(env, 2020);
  await stopArchiveServer(serve);
  serve = await startArchiveServer(t, env);
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  const server = serverLike();
  await seedFixture(page, server, 'small');
  await page.navigate(server.url('/index.html') + '#backup=' + encodeURIComponent(env.token));
  await waitAppReady(page);
  await waitFor(() => page.evaluate(`!!(window.EkspertizaBackupAgent && EkspertizaBackupAgent.launcherActive && EkspertizaBackupAgent.launcherActive())`), 25000, 'launcher active');
  const banner = await page.evaluate(`(async () => { await EK.ui.archives.refreshExpiryForBanner(true); if (typeof renderDash === 'function') renderDash(); await new Promise(r => setTimeout(r, 250)); return { text: document.getElementById('archiveBanner').textContent, hidden: document.getElementById('archiveBanner').hidden }; })()`);
  assert.equal(banner.hidden, false);
  assert.match(banner.text, /EXPIRED/i);
  const info = await page.evaluate(`(async () => { await updateBackupInfo(); return document.getElementById('bkInfo').textContent; })()`);
  assert.match(info, /EXPIRED:\s*\d+/);
  // open ARHIVA and verify expired list + buttons + warnings
  await page.evaluate(`document.getElementById('bArhiva').click()`);
  await waitFor(() => page.evaluate(`document.getElementById('dArchive').open && /EXPIRED/i.test(document.getElementById('archWarnings').textContent)`), 15000, 'ARHIVA dialog warnings');
  const dlg = await page.evaluate(`({ list: document.getElementById('archList').textContent, exportBtns: document.querySelectorAll('#archList [data-export-archive]').length, deleteBtns: document.querySelectorAll('#archList [data-delete-archive]').length, perma: !!document.getElementById('archPermanent'), years: document.getElementById('archRetentionYears') ? document.getElementById('archRetentionYears').value : '' })`);
  assert.match(dlg.list, /istice|ističe|expired/i);
  assert.ok(dlg.exportBtns >= 1);
  assert.ok(dlg.deleteBtns >= 1);
  assert.equal(dlg.perma, true);
  assert.equal(dlg.years, '5');
  // retention controls -> API persisted
  await page.evaluate(`(() => { const y = document.getElementById('archRetentionYears'); y.value = '9'; const p = document.getElementById('archPermanent'); p.checked = true; p.dispatchEvent(new Event('change')); })()`);
  await waitFor(async () => {
    const st = await api(APORT, 'GET', '/api/archive/status', { token: env.token });
    return st.json.retention.years === 9 && st.json.retention.permanent === true;
  }, 15000, 'retention settings persisted from UI');
  // click delete on expired item with confirm stubbed true -> file deleted via UI
  const targetId = await page.evaluate(`(() => { const b = document.querySelector('#archList [data-delete-archive]'); return b ? b.getAttribute('data-delete-archive') : ''; })()`);
  assert.ok(targetId);
  const beforeItem = (await listItems(env, 'backups')).find(x => x.fileId === targetId) || (await listItems(env, 'archives')).find(x => x.fileId === targetId);
  assert.ok(beforeItem && fs.existsSync(beforeItem.filePath));
  await page.evaluate(`window.confirm = () => true`);
  await page.evaluate(`(() => { const b = document.querySelector('#archList [data-delete-archive]'); b.click(); })()`);
  await waitFor(() => !fs.existsSync(beforeItem.filePath), 20000, 'expired file deleted from UI');
  await waitFor(async () => {
    const all = [...(await listItems(env, 'backups')), ...(await listItems(env, 'archives'))];
    return !all.some(x => x.fileId === targetId);
  }, 10000, 'deleted item removed from index');
  await stopArchiveServer(serve);
});
