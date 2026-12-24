import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp, sleep } from '../support/harness.mjs';

const app = useSharedApp('small');

test('Phase 2: golden backup JSON restores with full settings/history/order/photo compatibility', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const resp = await fetch('/tests/golden/outputs/small/Ekspertiza-v5-backup-2026-12-23.json');
    const snap = await resp.json();
    const validation = EkspertizaDB.validateSnapshot(snap);
    const ok = await EkspertizaDB.restoreSnapshot(snap);
    return {
      ok, validation: { ok: validation.ok, errors: validation.errors, validKv: validation.validKv, photoRecords: validation.validPhotoRecords },
      stats: await EkspertizaDB.stats(),
      hist: Hist.peek().length, nal: Object.keys(Nal.all()).length,
      naziv: LS.get('ekspertiza_podesavanja_servisa', {}).naziv,
      photos: (await EkspertizaDB.getPhotos('nalog:12-26')).length,
      zadnji: LS.get('zadnji_br'),
    };
  })()`);
  assert.equal(r.ok, true);
  assert.equal(r.validation.ok, true);
  assert.deepEqual(r.validation.errors, []);
  assert.equal(r.validation.validKv, 17);
  assert.equal(r.validation.photoRecords, 1);
  assert.deepEqual(r.stats, { keys: 17, photoRecords: 1, photoCount: 2, backups: 1 });
  assert.equal(r.hist, 16);
  assert.equal(r.nal, 12);
  assert.equal(r.naziv, 'SERVIS PRIMER DOO');
  assert.equal(r.photos, 2);
  assert.equal(r.zadnji, 12);
});

test('Phase 2: atomic multi-key writes, queued concurrency, and restore supersedes earlier queued writes', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const p1 = EkspertizaDB.setLocals([{ key: 'phase2_a', value: 1 }, { key: 'phase2_b', value: 2 }]);
    const immediate = { a: EkspertizaDB.peekLocal('phase2_a', null), b: EkspertizaDB.peekLocal('phase2_b', null) };
    const snap = { format: 'ekspertiza-backup', version: 5, photosIncluded: false, kv: [{ key: 'phase2_a', value: 'restored' }], photos: [] };
    const p2 = EkspertizaDB.restoreSnapshot(snap);
    const p3 = EkspertizaDB.setLocals([{ key: 'phase2_c', value: 'later' }]);
    await Promise.all([p1, p2, p3]);
    await EkspertizaDB.flush();
    const snapAfter = await EkspertizaDB.exportSnapshot(false);
    const kvAfter = Object.fromEntries(snapAfter.kv.map(x => [x.key, x.value]));
    return {
      immediate,
      cache: { a: LS.get('phase2_a', 'MISSING'), b: LS.get('phase2_b', 'MISSING'), c: LS.get('phase2_c', 'MISSING') },
      raw: { a: kvAfter.phase2_a, b: kvAfter.phase2_b ?? 'MISSING', c: kvAfter.phase2_c },
      stats: await EkspertizaDB.stats(),
    };
  })()`);
  assert.deepEqual(r.immediate, { a: 1, b: 2 }, 'optimistic cache is updated synchronously for sync legacy callers');
  assert.deepEqual(r.cache, { a: 'restored', b: 'MISSING', c: 'later' }, 'restore is serialized after p1 and before p3; cache reflects queue order');
  assert.deepEqual(r.raw, { a: 'restored', b: 'MISSING', c: 'later' });
  assert.equal(r.stats.keys, 2);
});

test('Phase 2: failed atomic write rolls back cache and transaction, records failure, UI save reports error only', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (val, key) {
      if (val && val.key === 'nalozi') throw new DOMException('Simulated quota failure', 'QuotaExceededError');
      return realPut.apply(this, arguments);
    };
    let failure = null, flushFailure = null;
    newNalog();
    __T.set('f_korisnik', 'FAIL KUPAC', 'input');
    __T.set('f_model', 'VARTA TEST P0 60', 'input');
    __T.set('f_d_prijem', '23.12.2026.', 'input');
    const broj = document.getElementById('f_id_br').value;
    try {
      document.getElementById('bNalSave').click();
      await new Promise(r => setTimeout(r, 120));
      await EkspertizaDB.flush().catch(e => { flushFailure = e.message; });
    } finally {
      IDBObjectStore.prototype.put = realPut;
    }
    const raw = await new Promise((resolve, reject) => {
      const req = indexedDB.open('ekspertiza-v5');
      req.onsuccess = () => {
        const db = req.result, tx = db.transaction('podaci', 'readonly');
        const g = tx.objectStore('podaci').get('nalozi'), z = tx.objectStore('podaci').get('zadnji_br');
        tx.oncomplete = () => { db.close(); resolve({ nalozi: g.result?.value || {}, zadnji: z.result?.value }); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });
    // recovery: next write works after transaction failure
    await EkspertizaDB.setLocals([{ key: 'phase2_recovered', value: 'ok' }]);
    await EkspertizaDB.flush();
    return {
      broj, toast: document.getElementById('toast').textContent,
      view: VIEW, cachedNal: Nal.get(broj), nowZadnji: LS.get('zadnji_br'), nowGod: LS.get('zadnji_br_god'),
      rawHasOrder: !!raw.nalozi[broj], rawZadnji: raw.zadnji, rawCount: Object.keys(raw.nalozi).length,
      flushFailure, recovered: EkspertizaDB.peekLocal('phase2_recovered'),
    };
  })()`);
  assert.equal(r.view, 'form', 'failed save returns user to the form');
  assert.match(r.toast, /nije sačuvan: Simulated quota failure/);
  assert.equal(r.cachedNal, null);
  assert.equal(r.nowZadnji, 12);
  assert.equal(r.nowGod, '26');
  assert.equal(r.rawHasOrder, false);
  assert.equal(r.rawZadnji, 12);
  assert.equal(r.rawCount, 12);
  assert.match(r.flushFailure || '', /IndexedDB upis nije uspeo: setLocals\(nalozi,zadnji_br,zadnji_br_god\)/);
  assert.equal(r.recovered, 'ok');
});

test('Phase 2: photos and signatures survive export/restore; validateSnapshot rejects malformed backups without touching data', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    Sig.set('TEST SERVISER', 'data:image/png;base64,AAAA');
    await EkspertizaDB.savePhotos('nalog:PHOTO-1', [{ d: 'data:image/jpeg;base64,BBBB', w: 2, h: 2 }]);
    const snap = await EkspertizaDB.exportSnapshot(true);
    Sig.set('TEST SERVISER', '');
    await EkspertizaDB.deletePhotos('nalog:PHOTO-1');
    const afterClear = { sig: Sig.get('TEST SERVISER'), photos: await EkspertizaDB.getPhotos('nalog:PHOTO-1') };
    await EkspertizaDB.restoreSnapshot(snap);
    const validation = EkspertizaDB.validateSnapshot(snap);
    const bad = EkspertizaDB.validateSnapshot({ format: 'wrong', kv: 'nope', photos: 1 });
    const root = document.documentElement;
    return {
      afterClear, validation: { ok: validation.ok, warnings: validation.warnings, validKv: validation.validKv, photoRecords: validation.validPhotoRecords },
      bad: { ok: bad.ok, errors: bad.errors },
      restoredSig: Sig.get('TEST SERVISER'), restoredPhotos: await EkspertizaDB.getPhotos('nalog:PHOTO-1'),
      restoredSigMatchesSnap: snap.kv.find(x => x.key === 'potpisi')?.value?.['TEST SERVISER'] === 'data:image/png;base64,AAAA',
      rootStill: !!root,
    };
  })()`);
  assert.deepEqual(r.afterClear, { sig: '', photos: [] });
  assert.equal(r.validation.ok, true);
  assert.equal(r.validation.validKv, 17);
  assert.equal(r.validation.photoRecords, 2);
  assert.equal(r.validation.warnings.length, 0);
  assert.equal(r.bad.ok, false);
  assert.ok(r.bad.errors.length >= 3);
  assert.equal(r.restoredSig, 'data:image/png;base64,AAAA');
  assert.equal(r.restoredPhotos.length, 1);
  assert.equal(r.restoredPhotos[0].d, 'data:image/jpeg;base64,BBBB');
  assert.equal(r.restoredSigMatchesSnap, true);

  // invalid UI restore must be rejected before confirmation and must not wipe current data
  const ui = await page.evaluate(`(async () => {
    let prompts = 0;
    window.confirm = () => { prompts++; return true; };
    const before = JSON.stringify(Hist.peek());
    await restoreFullBackup(new File([JSON.stringify({ format: 'wrong', kv: [], photos: [] })], 'bad.json', { type: 'application/json' }));
    return { prompts, toast: document.getElementById('toast').textContent, histSame: before === JSON.stringify(Hist.peek()), keys: (await EkspertizaDB.stats()).keys };
  })()`);
  assert.equal(ui.prompts, 0);
  assert.match(ui.toast, /^Neispravan backup:/);
  assert.equal(ui.histSame, true);
  assert.equal(ui.keys, 17);
});

test('Phase 2: storageStatus reports estimate/persistence safely and backup metadata cache stays consistent with store', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const status = await EkspertizaDB.storageStatus();
    const before = await EkspertizaDB.listBackups();
    await EkspertizaDB.autoBackup(true);
    const after = await EkspertizaDB.listBackups();
    const cachedRaw = localStorage.getItem('ekp_backup_meta_v1');
    return {
      status,
      beforeCount: before.length, afterCount: after.length,
      metaParsed: cachedRaw ? JSON.parse(cachedRaw).length : -1,
      afterIds: after.map(x => x.id), stats: await EkspertizaDB.stats(),
      lastWriteFailure: EkspertizaDB.lastWriteFailure(),
    };
  })()`);
  assert.ok(r.status && typeof r.status === 'object');
  assert.ok(r.status.estimate === null || (typeof r.status.estimate.usage === 'number' && typeof r.status.estimate.quota === 'number'));
  assert.equal(r.beforeCount, 1);
  assert.equal(r.afterCount, 2);
  assert.equal(r.metaParsed, 2);
  assert.equal(r.stats.backups, 2);
  assert.equal(r.lastWriteFailure, null);
});
