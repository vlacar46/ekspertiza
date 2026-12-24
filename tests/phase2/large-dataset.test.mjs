import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../support/server.mjs';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';

test('Phase 2: ~6,000-order synthetic dataset — storage-backed operations stay correct and fast', async (t) => {
  const server = await startServer({ port: 0, quiet: true });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); await server.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  await seedFixture(page, server, '6000');
  await page.navigate(server.url('/index.html'));
  await waitAppReady(page, { timeout: 45000 });
  const r = await page.evaluate(`(async () => {
    const out = {};
    let t0, t1;
    // Initial data loaded during app startup (measures db init + first dashboard)
    out.loaded = { orders: Nal.peekAll ? Object.keys(Nal.peekAll()).length : Object.keys(Nal.all()).length, docs: Hist.peek().length, rows: DASH.rows.length };

    // Dashboard re-render from storage-backed data
    showView('dash'); t0 = performance.now(); renderDash(); t1 = performance.now(); out.dashboardMs = t1 - t0;
    out.dashboard = { rows: DASH.rows.length, orders: DASH.map.size, domRows: document.querySelectorAll('#dList .ord').length };

    // History all + customer search
    const hq = document.getElementById('hq');
    t0 = performance.now(); hq.value = ''; histRender(); t1 = performance.now(); out.historyAllMs = t1 - t0;
    out.historyAll = { count: document.getElementById('hCount').textContent, groups: document.querySelectorAll('#hl .hgrp').length };
    t0 = performance.now(); hq.value = 'MARKO TESTIĆ'; histRender(); t1 = performance.now(); out.historySearchMs = t1 - t0;
    out.historySearch = { count: document.getElementById('hCount').textContent, groups: document.querySelectorAll('#hl .hgrp').length };
    hq.value = '';

    // Customer autocomplete input handler
    showView('form');
    const inp = document.getElementById('f_korisnik');
    inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.value = 'MARKO';
    t0 = performance.now(); inp.dispatchEvent(new Event('input', { bubbles: true })); t1 = performance.now(); out.autocompleteMs = t1 - t0;
    const box = [...inp.parentNode.children].find(el => el.classList && el.classList.contains('ac'));
    out.autocompleteItems = box ? box.querySelectorAll('[data-i]').length : 0;
    inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));

    // Statistics render
    showView('dash');
    t0 = performance.now(); document.getElementById('bStat').click(); t1 = performance.now(); out.statisticsMs = t1 - t0;
    out.statistics = { sections: document.getElementById('statBody').querySelectorAll('.sl').length, textLength: document.getElementById('statBody').innerText.length };
    document.getElementById('dStat').close();

    // Backup creation and restoration (snapshot export is setup for restore timing, measured separately)
    const lastAutoBefore = EkspertizaDB.peekLocal('v5_last_auto_backup', null);
    t0 = performance.now(); const backup = await EkspertizaDB.autoBackup(true); t1 = performance.now(); out.backupCreateMs = t1 - t0;
    out.backup = { created: !!backup.created, lastAutoChanged: EkspertizaDB.peekLocal('v5_last_auto_backup', null) !== lastAutoBefore };
    t0 = performance.now(); const snap = await EkspertizaDB.exportSnapshot(true); t1 = performance.now(); out.snapshotExportMs = t1 - t0;
    out.snapshot = { format: snap.format, version: snap.version, kv: snap.kv.length, photos: snap.photos.length };
    t0 = performance.now(); const restored = await EkspertizaDB.restoreSnapshot(snap); t1 = performance.now(); out.restoreMs = t1 - t0;
    out.restored = restored === true;
    out.afterRestore = { docs: Hist.peek().length, orders: Object.keys(Nal.peekAll()).length, stats: await EkspertizaDB.stats() };
    return out;
  })()`);
  console.log('PHASE2_6000_RESULTS ' + JSON.stringify(r));
  assert.deepEqual(r.loaded, { orders: 6000, docs: 7048, rows: 6000 });
  assert.deepEqual(r.dashboard, { rows: 6000, orders: 6000, domRows: 200 });
  assert.ok(r.historyAll.groups > 0 && /(Pronađeno:|Prikazano 60 od)/.test(r.historyAll.count));
  assert.ok(r.historySearch.groups > 0 && r.historySearch.groups <= r.historyAll.groups);
  assert.ok(r.autocompleteItems > 0);
  assert.equal(r.statistics.sections, 6);
  assert.equal(r.backup.created, true);
  assert.equal(r.backup.created, true);
  assert.equal(r.snapshot.version, 5);
  assert.ok(r.snapshot.kv >= 17 && r.snapshot.photos >= 10, 'snapshot includes kv and photo records');
  assert.equal(r.restored, true);
  assert.equal(r.afterRestore.docs, 7048);
  assert.equal(r.afterRestore.orders, 6000);
  assert.equal(r.afterRestore.stats.backups >= 2, true);
  // generous regression guardrails, not a performance benchmark (numbers are printed and benchmarked separately)
  assert.ok(r.dashboardMs < 3000, 'dashboard render under 3s for 6000 orders (measured ' + r.dashboardMs + 'ms)');
  assert.ok(r.historyAllMs < 5000, 'history render under 5s (measured ' + r.historyAllMs + 'ms)');
  assert.ok(r.historySearchMs < 5000, 'history search under 5s (measured ' + r.historySearchMs + 'ms)');
  assert.ok(r.autocompleteMs < 2000, 'autocomplete under 2s (measured ' + r.autocompleteMs + 'ms)');
  assert.ok(r.statisticsMs < 3000, 'statistics under 3s (measured ' + r.statisticsMs + 'ms)');
  assert.ok(r.backupCreateMs < 15000, 'backup create under 15s (measured ' + r.backupCreateMs + 'ms)');
  assert.ok(r.restoreMs < 15000, 'backup restore under 15s (measured ' + r.restoreMs + 'ms)');
  assert.deepEqual(page.exceptions, []);
});
