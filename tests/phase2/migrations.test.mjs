import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../support/server.mjs';
import { BrowserSession, sleep } from '../support/browser.mjs';
import { prepareDeterministicPage, seedFixture, waitAppReady } from '../support/app.mjs';
import { useSharedApp } from '../support/harness.mjs';

test('Phase 2: fresh installation initializes complete IndexedDB v5 schema and works in setup mode', async (t) => {
  const server = await startServer({ port: 0, quiet: true });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); await server.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  await page.navigate(server.url('/index.html'));
  await waitAppReady(page, { empty: true });
  const r = await page.evaluate(`(async () => {
    const schema = await new Promise((resolve, reject) => {
      const req = indexedDB.open('ekspertiza-v5');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => { const d = req.result, stores = {};
        for (const n of d.objectStoreNames) stores[n] = d.transaction(n).objectStore(n).keyPath;
        const v = d.version, names = [...d.objectStoreNames].sort(); d.close(); resolve({ v, names, stores });
      };
    });
    return { schema, stats: await EkspertizaDB.stats(), hist: Hist.peek().length, nal: Object.keys(Nal.all()).length,
      rows: DASH.rows.length, setupOpen: document.getElementById('dSetup').open, list: document.getElementById('dList').innerText.trim() };
  })()`);
  assert.deepEqual(r.schema, { v: 1, names: ['fotografije', 'podaci', 'rezervne_kopije'], stores: { fotografije: 'key', podaci: 'key', rezervne_kopije: 'id' } });
  assert.ok(r.stats.keys >= 1);
  assert.equal(r.stats.backups, 1);
  assert.equal(r.hist, 0);
  assert.equal(r.nal, 0);
  assert.equal(r.rows, 0);
  assert.equal(r.setupOpen, true, 'first run shows onboarding wizard');
  assert.match(r.list, /Još nema radnih naloga/);
  assert.deepEqual(page.exceptions, []);
});

test('Phase 2: failed legacy photo migration is recovered safely (app starts, old DB preserved, no data loss)', async (t) => {
  const server = await startServer({ port: 0, quiet: true });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); await server.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  await page.navigate(server.url('/tests/support/blank.html'));
  await seedFixture(page, server, 'small');
  await page.evaluate(`(async () => {
    localStorage.setItem('doc', JSON.stringify('EKSPERTIZA'));
    localStorage.setItem('setup_done', JSON.stringify(true));
    const req = indexedDB.open('ekspertiza-local-v1', 1);
    await new Promise((resolve, reject) => {
      req.onupgradeneeded = () => req.result.createObjectStore('fotografije', { keyPath: 'key' });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    const db = req.result;
    await new Promise((resolve, reject) => {
      const tx = db.transaction('fotografije', 'readwrite');
      tx.objectStore('fotografije').put({ key: 'nalog:LEGACY-FAIL', photos: [{ d: 'OLD', w: 1, h: 1 }], updated: 1 });
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  })()`);
  await page.addInitScript(`(() => {
    const orig = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (val) {
      if (this.name === 'fotografije' && val && val.key === 'nalog:LEGACY-FAIL') throw new DOMException('Simulated migration write failure', 'QuotaExceededError');
      return orig.apply(this, arguments);
    };
  })();`);
  await page.navigate(server.url('/index.html'));
  await waitAppReady(page);
  const r = await page.evaluate(`(async () => {
    const legacy = await new Promise((resolve, reject) => {
      const req = indexedDB.open('ekspertiza-local-v1');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const d = req.result, g = d.transaction('fotografije', 'readonly').objectStore('fotografije').getAll();
        g.onsuccess = () => { const keys = g.result.map(x => x.key); d.close(); resolve(keys); };
      };
    });
    return { legacy, migratedDoc: LS.get('doc'), setup: LS.get('setup_done'), hist: Hist.peek().length,
      lsDoc: localStorage.getItem('doc'), lsSetup: localStorage.getItem('setup_done'),
      oldPhotos: await EkspertizaDB.getPhotos('nalog:LEGACY-FAIL') };
  })()`);
  assert.deepEqual(r.legacy, ['nalog:LEGACY-FAIL'], 'legacy DB is untouched after a failed copy');
  assert.equal(r.migratedDoc, 'EKSPERTIZA');
  assert.equal(r.setup, true);
  assert.equal(r.hist, 16);
  assert.equal(r.lsDoc, null, 'successfully migrated legacy localStorage keys are removed');
  assert.equal(r.lsSetup, null);
  assert.deepEqual(r.oldPhotos, [], 'nothing partial/duplicate was written to the new store');
  assert.deepEqual(page.exceptions, []);
});

// Shared app is reset for each test by the harness.
const shared = useSharedApp('small');

test('Phase 2: missing/partially populated backup fields restore and app restarts with defaults', async () => {
  const page = shared.page;
  const restored = await page.evaluate(`(async () => {
    const minimal = { format: 'ekspertiza-backup', version: 5, createdAt: '2026-12-23T09:00:00.000Z', photosIncluded: true,
      kv: [{ key: 'zadnji_br', value: '42' }], photos: [] };
    const ok = await EkspertizaDB.restoreSnapshot(minimal);
    return { ok, stats: await EkspertizaDB.stats(), hist: Hist.peek().length, nal: Object.keys(Nal.all()).length,
      settings: LS.get('ekspertiza_podesavanja_servisa', null), setup: LS.get('setup_done', false) };
  })()`);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.stats, { keys: 1, photoRecords: 0, photoCount: 0, backups: 1 });
  assert.equal(restored.hist, 0);
  assert.equal(restored.nal, 0);
  assert.equal(restored.settings, null);
  assert.equal(restored.setup, false);
  await page.reload();
  // after reload with minimal data the app is in setup mode, no crash
  await page.waitFor("typeof DASH === 'object' && DASH.rows.length === 0 && /automatskih kopija/.test(document.getElementById('bkInfo')?.textContent || '')", { timeout: 20000 });
  const after = await page.evaluate(`({ rows: DASH.rows.length, hist: Hist.peek().length, setupOpen: document.getElementById('dSetup').open,
    list: document.getElementById('dList').innerText.trim(), exceptions: null })`);
  assert.equal(after.rows, 0);
  assert.equal(after.hist, 0);
  assert.equal(after.setupOpen, true);
  assert.match(after.list, /Još nema radnih naloga/);
  assert.deepEqual(page.exceptions, []);
});
