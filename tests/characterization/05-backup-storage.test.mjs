import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useSharedApp, sleep, tempDownloadDir } from '../support/harness.mjs';
import { setFileFromText } from '../support/app.mjs';
import { startServer } from '../support/server.mjs';
import { BrowserSession } from '../support/browser.mjs';
import { prepareDeterministicPage, waitAppReady } from '../support/app.mjs';
import { sha256 } from '../support/canonical.mjs';

const app = useSharedApp('small');
const FIXTURE_MS = Date.parse('2026-12-23T09:00:00.000Z');
const GOLDEN_MANIFEST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'golden', 'manifest.json');
let goldenCache = null;
async function goldenOutput(id) {
  if (!goldenCache) goldenCache = JSON.parse(await fsp.readFile(GOLDEN_MANIFEST, 'utf8'));
  const o = goldenCache.outputs.find((x) => x.id === id);
  assert.ok(o, `golden output ${id} present in tests/golden/manifest.json`);
  return o;
}

test('IndexedDB v5 schema and full snapshot export (with and without photos) reflect seeded fixture', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const withPhotos = await EkspertizaDB.exportSnapshot(true);
    const withoutPhotos = await EkspertizaDB.exportSnapshot(false);
    const schema = await new Promise((res, rej) => {
      const req = indexedDB.open('ekspertiza-v5');
      req.onsuccess = () => {
        const d = req.result, stores = {};
        for (const n of d.objectStoreNames) stores[n] = d.transaction(n).objectStore(n).keyPath;
        res({ version: d.version, names: [...d.objectStoreNames].sort(), stores });
        d.close();
      };
      req.onerror = () => rej(req.error);
    });
    return {
      schema,
      withPhotos: {
        keys: Object.keys(withPhotos), format: withPhotos.format, version: withPhotos.version,
        createdAt: withPhotos.createdAt, photosIncluded: withPhotos.photosIncluded,
        kvKeys: withPhotos.kv.map(x => x.key).sort(),
        kvIsArray: Array.isArray(withPhotos.kv),
        photos: withPhotos.photos.map(p => ({ key: p.key, n: p.photos.length, dims: p.photos.map(x => [x.w, x.h]), updated: p.updated, isPngDataUrl: p.photos.every(x => /^data:image\\/png;base64,iVBOR/.test(x.d)), distinct: new Set(p.photos.map(x => x.d)).size })),
      },
      withoutPhotos: { photosIncluded: withoutPhotos.photosIncluded, photos: withoutPhotos.photos, kvKeys: withoutPhotos.kv.map(x => x.key).sort() },
      stats: await EkspertizaDB.stats(),
      backups: await EkspertizaDB.listBackups(),
      lastAuto: LS.get('v5_last_auto_backup'),
      bkInfo: document.getElementById('bkInfo').textContent,
    };
  })()`);

  assert.deepEqual(r.schema, { version: 1, names: ['fotografije', 'podaci', 'rezervne_kopije'], stores: { fotografije: 'key', podaci: 'key', rezervne_kopije: 'id' } });
  assert.deepEqual(r.withPhotos.keys, ['format', 'version', 'createdAt', 'photosIncluded', 'kv', 'photos']);
  assert.equal(r.withPhotos.format, 'ekspertiza-backup');
  assert.equal(r.withPhotos.version, 5);
  assert.equal(r.withPhotos.createdAt, '2026-12-23T09:00:00.000Z');
  assert.equal(r.withPhotos.photosIncluded, true);
  assert.equal(r.withPhotos.kvIsArray, true);
  assert.deepEqual(r.withPhotos.kvKeys, [
    'aktivni_serviser', 'custom_templates', 'doc', 'draft_v3', 'ekspertiza_podesavanja_servisa', 'istorija_ekspertiza',
    'nalozi', 'nalozi_zatvoreni', 'potpisi', 'preuzimanje', 'prodavci_dodati', 'prodavci_uklonjeni', 'setup_done',
    'tpl_use', 'v5_last_auto_backup', 'zadnji_br', 'zadnji_br_god',
  ]);
  assert.deepEqual(r.withPhotos.photos, [{ key: 'nalog:12-26', n: 2, dims: [[1, 1], [1, 1]], updated: 1797768000000, isPngDataUrl: true, distinct: 2 }]);
  assert.equal(r.withoutPhotos.photosIncluded, false);
  assert.deepEqual(r.withoutPhotos.photos, []);
  assert.deepEqual(r.withoutPhotos.kvKeys, r.withPhotos.kvKeys);
  assert.deepEqual(r.stats, { keys: 17, photoRecords: 1, photoCount: 2, backups: 1 });
  assert.deepEqual(r.backups, [{ id: 'auto-' + FIXTURE_MS, createdAt: '2026-12-23T09:00:00.000Z', kind: 'auto' }]);
  assert.equal(r.lastAuto, FIXTURE_MS);
  assert.match(r.bkInfo, /^Arhiva: 12 naloga · 16 dokumenata · 2 fotografija · 1 automatskih kopija \(bez fotografija\)/);
});

test('restoreSnapshot validates shape, replaces kv, conditionally clears photos, and saveImportedBackup records an import copy', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const out = { errors: [] };
    for (const bad of [null, {}, { format: 'x', kv: [], photos: [] }, { format: 'ekspertiza-backup', kv: {}, photos: [] }, { format: 'ekspertiza-backup', kv: [], photos: 'nope' }]) {
      try { await EkspertizaDB.restoreSnapshot(bad); out.errors.push('NO_THROW'); } catch (e) { out.errors.push(e.message); }
    }
    // Arrays are only type-checked; entries without a string key are silently ignored.
    out.oddAccepted = await EkspertizaDB.restoreSnapshot({ format: 'ekspertiza-backup', version: 5, kv: [], photos: [1, { key: 9 }] });
    out.afterOdd = { stats: await EkspertizaDB.stats(), histMissing: EkspertizaDB.peekLocal('istorija_ekspertiza', 'MISSING') };

    const snap = {
      format: 'ekspertiza-backup', version: 5, createdAt: '2026-12-23T09:00:00.000Z', photosIncluded: true,
      kv: [{ key: 'zadnji_br', value: 777 }, { key: 'setup_done', value: true }, { key: 5, value: 'ignored' }],
      photos: [{ key: 'nalog:Z-1', photos: [{ d: 'data:image/jpeg;base64,AAAA', w: 2, h: 2 }], updated: 1 }, { key: 9, photos: [] }],
    };
    out.r1 = await EkspertizaDB.restoreSnapshot(snap);
    out.afterRestore = {
      last: LS.get('zadnji_br'), stats: await EkspertizaDB.stats(),
      photos: await EkspertizaDB.getPhotos('nalog:Z-1'), histMissing: EkspertizaDB.peekLocal('istorija_ekspertiza', 'MISSING'),
    };

    // photosIncluded:false clears kv but leaves existing photos in place, regardless of snapshot.photos.
    out.r2 = await EkspertizaDB.restoreSnapshot({ ...snap, photosIncluded: false, kv: [{ key: 'zadnji_br', value: 888 }], photos: [] });
    out.afterNoPhotos = { last: LS.get('zadnji_br'), stats: await EkspertizaDB.stats(), photos: await EkspertizaDB.getPhotos('nalog:Z-1') };

    // photosIncluded omitted (older/imported snapshot) behaves like true: photos store is cleared.
    out.r3 = await EkspertizaDB.restoreSnapshot({ ...snap, photosIncluded: undefined, kv: [{ key: 'zadnji_br', value: 999 }], photos: [] });
    out.afterOmitted = { last: LS.get('zadnji_br'), stats: await EkspertizaDB.stats(), photos: await EkspertizaDB.getPhotos('nalog:Z-1') };

    // saveImportedBackup restores the snapshot and appends an import backup record with the full snapshot stored.
    const importSnap = { ...snap, kv: [{ key: 'zadnji_br', value: 1234 }, { key: 'setup_done', value: true }], photos: [{ key: 'nalog:Z-2', photos: [{ d: 'data:image/jpeg;base64,BBBB', w: 3, h: 3 }], updated: 2 }] };
    out.importRes = await EkspertizaDB.saveImportedBackup(importSnap);
    out.afterImport = { last: LS.get('zadnji_br'), stats: await EkspertizaDB.stats(), photos: await EkspertizaDB.getPhotos('nalog:Z-2') };
    const list = await EkspertizaDB.listBackups();
    const imp = list.find(x => x.kind === 'import');
    const stored = imp ? await EkspertizaDB.getBackup(imp.id) : null;
    out.list = list;
    out.stored = stored ? { id: stored.id, kind: stored.kind, createdAt: stored.createdAt, keys: Object.keys(stored), snapKeys: Object.keys(stored.snapshot), format: stored.snapshot.format, kvN: stored.snapshot.kv.length, photoKeys: stored.snapshot.photos.map(p => p.key) } : null;
    out.missingBackup = await EkspertizaDB.getBackup('nema-me');
    return out;
  })()`);

  assert.deepEqual(r.errors, Array(5).fill('Backup nije validan ili nije podržan.'));
  assert.equal(r.oddAccepted, true);
  assert.deepEqual(r.afterOdd, { stats: { keys: 0, photoRecords: 0, photoCount: 0, backups: 1 }, histMissing: 'MISSING' });
  assert.equal(r.r1, true);
  assert.deepEqual(r.afterRestore, {
    last: 777,
    stats: { keys: 2, photoRecords: 1, photoCount: 1, backups: 1 },
    photos: [{ d: 'data:image/jpeg;base64,AAAA', w: 2, h: 2 }],
    histMissing: 'MISSING',
  });
  assert.equal(r.r2, true);
  assert.deepEqual(r.afterNoPhotos, { last: 888, stats: { keys: 1, photoRecords: 1, photoCount: 1, backups: 1 }, photos: [{ d: 'data:image/jpeg;base64,AAAA', w: 2, h: 2 }] });
  assert.equal(r.r3, true);
  assert.deepEqual(r.afterOmitted, { last: 999, stats: { keys: 1, photoRecords: 0, photoCount: 0, backups: 1 }, photos: [] });
  assert.equal(r.importRes, true);
  assert.deepEqual(r.afterImport, { last: 1234, stats: { keys: 2, photoRecords: 1, photoCount: 1, backups: 2 }, photos: [{ d: 'data:image/jpeg;base64,BBBB', w: 3, h: 3 }] });
  // Imported backup is kept alongside the earlier auto backup; list is newest-first by createdAt (ties keep insertion order).
  assert.equal(r.list.length, 2);
  assert.deepEqual(r.list.map((x) => x.kind).sort(), ['auto', 'import']);
  const imp = r.list.find((x) => x.kind === 'import');
  assert.equal(imp.id, 'import-' + FIXTURE_MS);
  assert.equal(imp.createdAt, '2026-12-23T09:00:00.000Z');
  assert.deepEqual(r.stored, {
    id: imp.id, kind: 'import', createdAt: '2026-12-23T09:00:00.000Z', keys: ['id', 'createdAt', 'kind', 'snapshot'],
    snapKeys: ['format', 'version', 'createdAt', 'photosIncluded', 'kv', 'photos'], format: 'ekspertiza-backup', kvN: 2, photoKeys: ['nalog:Z-2'],
  });
  assert.equal(r.missingBackup, null);
});

test('autoBackup throttles by dirty flag (1h) vs clean (24h), force bypasses, and keeps only the latest 12 backups', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const realNow = Date.now, base = realNow();
    const out = {};
    try {
      let t = base;
      Date.now = () => t;
      out.immediate = await EkspertizaDB.autoBackup();
      LS.set('zadnji_br', 123);
      t = base + 2 * 3600 * 1000;
      out.dirty2h = await EkspertizaDB.autoBackup();
      out.afterDirty = await EkspertizaDB.stats();
      t = base + 4 * 3600 * 1000;
      out.clean2h = await EkspertizaDB.autoBackup();
      t = base + 27 * 3600 * 1000;
      out.clean27h = await EkspertizaDB.autoBackup();
      out.afterThree = (await EkspertizaDB.listBackups()).map(b => b.id);
      out.ids = ['auto-' + base, 'auto-' + (base + 2 * 3600 * 1000), 'auto-' + (base + 27 * 3600 * 1000)];
      // Forced backups ignore throttle; retention trims oldest entries by createdAt (ties keep insertion order).
      out.forced = [];
      for (let i = 1; i <= 13; i++) { t += 1000; out.forced.push(await EkspertizaDB.autoBackup(true)); }
      out.afterMany = await EkspertizaDB.stats();
      out.listAfterMany = (await EkspertizaDB.listBackups()).map(b => b.id);
      out.kinds = [...new Set((await EkspertizaDB.listBackups()).map(b => b.kind))];
      // Stored snapshot for auto backups excludes photos.
      const first = await EkspertizaDB.getBackup(out.listAfterMany[0]);
      out.storedAuto = { keys: Object.keys(first), photosIncluded: first.snapshot.photosIncluded, photos: first.snapshot.photos.length };
      t = base + 27 * 3600 * 1000 + 20000;
      out.forceAgain = await EkspertizaDB.autoBackup(true);
    } finally { Date.now = realNow; }
    return out;
  })()`);

  assert.deepEqual(r.immediate, { skipped: true, last: FIXTURE_MS });
  assert.deepEqual(r.dirty2h, { created: true, createdAt: '2026-12-23T09:00:00.000Z' });
  assert.deepEqual(r.afterDirty, { keys: 17, photoRecords: 1, photoCount: 2, backups: 2 });
  assert.equal(r.clean2h.skipped, true);
  assert.equal(r.clean2h.last, FIXTURE_MS + 2 * 3600 * 1000);
  assert.deepEqual(r.clean27h, { created: true, createdAt: '2026-12-23T09:00:00.000Z' });
  assert.deepEqual(r.afterThree, r.ids);
  assert.ok(r.forced.every((x) => x.created === true && x.createdAt === '2026-12-23T09:00:00.000Z'));
  assert.deepEqual(r.afterMany, { keys: 17, photoRecords: 1, photoCount: 2, backups: 12 });
  assert.equal(r.listAfterMany.length, 12);
  assert.deepEqual(r.listAfterMany.slice(0, 3), r.ids);
  const expectedRest = Array.from({ length: 9 }, (_, i) => 'auto-' + (FIXTURE_MS + 27 * 3600 * 1000 + (i + 1) * 1000));
  assert.deepEqual(r.listAfterMany.slice(3), expectedRest);
  assert.deepEqual(r.kinds, ['auto']);
  assert.deepEqual(r.storedAuto, { keys: ['id', 'createdAt', 'kind', 'snapshot'], photosIncluded: false, photos: 0 });
  assert.equal(r.forceAgain.created, true);
});

test('Nal.remove deletes order, history snapshots, closed marker, pickup record and photos while preserving other orders', async () => {
  const page = app.page;
  await page.evaluate(`(() => {
    PREZ.set('12-26', { dat: '01.12.2026.', nap: 'TEST' });
    const c = closedMap(); c['12-26'] = '2026-12-01T00:00:00.000Z'; LS.set('nalozi_zatvoreni', c);
    Nal.remove('12-26');
    return true;
  })()`);
  await page.waitFor(`(async () => (await EkspertizaDB.getPhotos('nalog:12-26')).length === 0)()`, { timeout: 10000 });
  const r = await page.evaluate(`(async () => ({
    removedNal: Nal.get('12-26'), otherNal: !!Nal.get('1-24'), nalCount: Object.keys(Nal.all()).length,
    hist12: Hist.peek().filter(x => x.broj === '12-26').length, histTotal: Hist.peek().length,
    closed12: closedMap()['12-26'], closed9: closedMap()['9-26'], closedKeys: Object.keys(closedMap()).sort(),
    prez12: PREZ.get('12-26'), prez10: PREZ.get('10-26'),
    photos12: await EkspertizaDB.getPhotos('nalog:12-26'),
    stats: await EkspertizaDB.stats(),
    dashboard: (() => { renderDash(); return { rows: DASH.rows.length, has12: DASH.map.has('12-26') }; })(),
  }))()`);
  assert.equal(r.removedNal, null);
  assert.equal(r.otherNal, true);
  assert.equal(r.nalCount, 11);
  assert.equal(r.hist12, 0);
  assert.equal(r.histTotal, 14);
  assert.equal(r.closed12, undefined);
  assert.equal(r.closed9, '2026-04-01T12:00:00.000Z');
  assert.deepEqual(r.closedKeys, ['9-26']);
  assert.equal(r.prez12, null);
  assert.deepEqual(r.prez10, { dat: '15.05.2026.', nap: 'PREUZEO VLASNIK' });
  assert.deepEqual(r.photos12, []);
  assert.deepEqual(r.stats, { keys: 17, photoRecords: 0, photoCount: 0, backups: 1 });
  assert.deepEqual(r.dashboard, { rows: 11, has12: false });
});

test('settings export matches golden bytes; importSettings validates, confirms, merges history by id and replaces known keys only', async (t) => {
  const page = app.page;
  const dir = await tempDownloadDir(t);
  await page.setDownloadDir(dir);

  // Settings export without history.
  await page.waitFor("document.getElementById('bk_hist') && !document.getElementById('bk_hist').checked", { timeout: 10000 }).catch(() => {});
  const d1 = await page.waitForDownload(() => page.evaluate("document.getElementById('bkOut').click(); true"), { dir, timeout: 20000 });
  const j1 = JSON.parse(await fsp.readFile(d1.path, 'utf8'));
  assert.equal(d1.filename, 'Ekspertiza-podesavanja-2026-12-23.json');
  assert.deepEqual(Object.keys(j1), ['app', 'verzija', 'izvezeno', 'podaci']);
  assert.equal(j1.app, 'ekspertiza');
  assert.equal(j1.verzija, 3);
  assert.equal(j1.izvezeno, '2026-12-23T09:00:00.000Z');
  assert.deepEqual(Object.keys(j1.podaci).sort(), ['aktivni_serviser', 'custom_templates', 'ekspertiza_podesavanja_servisa', 'nalozi', 'nalozi_zatvoreni', 'potpisi', 'preuzimanje', 'prodavci_dodati', 'prodavci_uklonjeni', 'tpl_use']);
  assert.equal(j1.podaci.istorija_ekspertiza, undefined);
  const g1 = await goldenOutput('settings-default');
  assert.equal(sha256(await fsp.readFile(d1.path)), g1.sha256);

  // Settings export including history.
  await page.evaluate("document.getElementById('bk_hist').checked = true; true");
  const d2 = await page.waitForDownload(() => page.evaluate("document.getElementById('bkOut').click(); true"), { dir, timeout: 20000 });
  const j2 = JSON.parse(await fsp.readFile(d2.path, 'utf8'));
  // The app uses the same suggested filename; the browser overwrote the first download (golden file names differ only for storage).
  assert.equal(d2.filename, 'Ekspertiza-podesavanja-2026-12-23.json');
  assert.equal(j2.podaci.istorija_ekspertiza.length, 16);
  assert.deepEqual(Object.keys(j2.podaci).sort(), [...Object.keys(j1.podaci), 'istorija_ekspertiza'].sort());
  const g2 = await goldenOutput('settings-with-history');
  assert.equal(sha256(await fsp.readFile(d2.path)), g2.sha256);
  await page.evaluate("document.getElementById('bk_hist').checked = false; true");

  // Validation failures via the real file input (#bk_in -> importSettings).
  const importFile = async (payload) => {
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    await setFileFromText(page, '#bk_in', text, 'uvoz.json');
    await sleep(120);
    return page.evaluate("({ toast: document.getElementById('toast').textContent, hist: Hist.peek().length, zadnji: LS.get('zadnji_br'), serv: LS.get('aktivni_serviser'), naziv: document.getElementById('s_naziv').value })");
  };
  assert.equal((await importFile('{nije json')).toast, 'Fajl nije ispravan.');
  assert.equal((await importFile({ app: 'druga', podaci: { aktivni_serviser: 'X' } })).toast, 'Ovo nije fajl sa podešavanjima aplikacije.');
  assert.equal((await importFile({ app: 'ekspertiza', podaci: { nepoznat_kljuc: 1 } })).toast, 'Fajl ne sadrži podatke.');

  // Declining the confirmation leaves all data unchanged. Prompt text differs when history is included.
  await page.evaluate("window.__prompts = []; window.confirm = (m) => { window.__prompts.push(m); return false; }; true");
  const before = await page.evaluate("({ hist: Hist.peek().length, serv: LS.get('aktivni_serviser'), zadnji: LS.get('zadnji_br') })");
  const declined = await importFile({ app: 'ekspertiza', verzija: 3, podaci: { aktivni_serviser: 'NOVI', istorija_ekspertiza: [{ id: 'x1', doc: 'EKSPERTIZA', broj: '50-26', korisnik: 'X', model: 'M', zakljucak: '', vreme: '2026-12-01T10:00:00.000Z', f: {} }] } });
  assert.equal(declined.toast, 'Fajl ne sadrži podatke.');
  const declineState = await page.evaluate("({ prompts: window.__prompts, hist: Hist.peek().length, serv: LS.get('aktivni_serviser'), zadnji: LS.get('zadnji_br') })");
  assert.deepEqual(declineState, { prompts: ['Uvoz zamenjuje trenutna podešavanja i spaja istoriju naloga. Nastaviti?'], ...before });

  // Accepting import: known keys replaced, unknown keys and non-whitelisted keys (zadnji_br) ignored,
  // history merged keeping existing ids and appending new ones, setup_done forced true, settings dialog reloaded.
  const existing = await page.evaluate("Hist.peek().slice(0, 2).map(x => JSON.parse(JSON.stringify(x)))");
  const dup = { ...existing[0], zakljucak: 'PROMENJENO PREKO UVOZA' };
  const fresh = { id: 'novi-1', doc: 'EKSPERTIZA', broj: '50-26', korisnik: 'NOVI KUPAC', model: 'M', zakljucak: 'X', vreme: '2026-12-01T10:00:00.000Z', f: {} };
  const settings = await page.evaluate("LS.get('ekspertiza_podesavanja_servisa')");
  const payload = {
    app: 'ekspertiza', verzija: 3,
    podaci: {
      zadnji_br: 77, nepoznat: 'ignored',
      nalozi_zatvoreni: { '7-26': '2026-12-01T00:00:00.000Z' },
      istorija_ekspertiza: [dup, fresh],
      ekspertiza_podesavanja_servisa: { ...settings, naziv: 'NOVI NAZIV DOO', serviseri: 'NOVA OSOBA, ANA PRIMERIĆ' },
      aktivni_serviser: 'NOVA OSOBA',
    },
  };
  await page.evaluate("window.__prompts = []; window.confirm = (m) => { window.__prompts.push(m); return true; }; true");
  const accepted = await importFile(payload);
  assert.equal(accepted.toast, 'Podešavanja su uvezena.');
  const post = await page.evaluate(`(() => {
    const hist = Hist.peek();
    const existingAfter = hist.find(x => x.id === ${JSON.stringify(existing[0].id)});
    const dupCount = hist.filter(x => x.id === ${JSON.stringify(existing[0].id)}).length;
    const beforeDash = { closed: DASH.map.get('7-26').closed, done: DASH.map.get('7-26').done };
    showView('dash');
    return {
      prompts: window.__prompts,
      hist: hist.length, dupCount, existingZak: existingAfter.zakljucak, fresh: hist.find(x => x.id === 'novi-1')?.korisnik,
      zadnji: LS.get('zadnji_br'), nalozi: Object.keys(LS.get('nalozi')).length, closed: LS.get('nalozi_zatvoreni'),
      unknown: LS.get('nepoznat', 'MISSING'), serv: LS.get('aktivni_serviser'), setup: LS.get('setup_done'),
      naziv: document.getElementById('s_naziv').value, storedNaziv: LS.get('ekspertiza_podesavanja_servisa').naziv,
      setupOpen: document.getElementById('dSetup').open,
      beforeDash,
      afterDash: { closed: DASH.map.get('7-26').closed, done: DASH.map.get('7-26').done, rowTitle: document.querySelector('#dList .ord[data-k="7-26"]').title, rows: DASH.rows.length },
    };
  })()`);
  assert.deepEqual(post.prompts, ['Uvoz zamenjuje trenutna podešavanja i spaja istoriju naloga. Nastaviti?']);
  assert.equal(post.hist, 17);
  assert.equal(post.dupCount, 1);
  assert.equal(post.existingZak, existing[0].zakljucak, 'existing history record wins over same id in import');
  assert.equal(post.fresh, 'NOVI KUPAC');
  assert.equal(post.zadnji, 12, 'zadnji_br is not in BK whitelist and stays unchanged');
  assert.equal(post.nalozi, 13, 'nalozi key is absent from payload: 12 existing entries preserved plus 50-26 added from imported history by Nal.ensure()');
  assert.equal(post.afterDash.rows, 13, 'dashboard rebuild adds 50-26 from the imported history snapshot via Nal.ensure()');
  assert.deepEqual(post.closed, { '7-26': '2026-12-01T00:00:00.000Z' });
  assert.equal(post.unknown, 'MISSING');
  assert.equal(post.serv, 'NOVA OSOBA');
  assert.equal(post.setup, true);
  assert.equal(post.naziv, 'NOVI NAZIV DOO');
  assert.equal(post.storedNaziv, 'NOVI NAZIV DOO');
  assert.equal(post.setupOpen, false);
  assert.deepEqual(post.beforeDash, { closed: false, done: false });
  assert.equal(post.afterDash.closed, true);
  assert.equal(post.afterDash.done, true);
  assert.match(post.afterDash.rowTitle, /^Zatvoreno ručno/);
});

test('one-time localStorage and legacy photo migration preserves IDB precedence and leaves non-legacy keys untouched', async (t) => {
  const server = await startServer({ port: 0, quiet: true });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); await server.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  await page.navigate(server.url('/tests/support/blank.html'));

  await page.evaluate(`(async () => {
    localStorage.setItem('doc', JSON.stringify('EKSPERTIZA'));
    localStorage.setItem('setup_done', JSON.stringify(true));
    localStorage.setItem('aktivni_serviser', JSON.stringify('STARI SERVISER'));
    localStorage.setItem('istorija_ekspertiza', JSON.stringify([{ id: 'stari-1', doc: 'EKSPERTIZA', broj: '1-20', korisnik: 'STARI KUPAC', model: 'M', zakljucak: 'Z', vreme: '2020-01-01T10:00:00.000Z', f: {} }]));
    localStorage.setItem('ekspertiza_stari_kljuc', JSON.stringify({ a: 1 }));
    localStorage.setItem('unrelated_key', 'keep-me');
    localStorage.setItem('zadnji_br', JSON.stringify(4321));
    localStorage.setItem('zadnji_br_god', JSON.stringify(26));
    localStorage.setItem('ekspertiza_podesavanja_servisa', JSON.stringify({ tema: 'light', akcent: 'plava', izgled: 'modern', efekti: false, naziv: 'STARI SERVIS', adresa: 'STARA 1', mesto: 'GRAD', tel: '011', email: 'a@b.c', serviseri: 'STARI SERVISER', logoPdf: false, logoData: '', tx: {}, reversRok: '', oprema: '', vansud: '', granice: {} }));
    const openDb = (name, version, upgrade) => new Promise((res, rej) => { const r = indexedDB.open(name, version); r.onupgradeneeded = () => upgrade(r.result); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const cur = await openDb('ekspertiza-v5', 1, (d) => {
      d.createObjectStore('podaci', { keyPath: 'key' });
      d.createObjectStore('fotografije', { keyPath: 'key' });
      d.createObjectStore('rezervne_kopije', { keyPath: 'id' });
    });
    await new Promise((res, rej) => {
      const tx = cur.transaction(['podaci', 'fotografije'], 'readwrite');
      tx.objectStore('podaci').put({ key: 'zadnji_br', value: 999 });
      tx.objectStore('podaci').put({ key: 'setup_done', value: true });
      tx.objectStore('podaci').put({ key: 'v5_last_auto_backup', value: Date.now() });
      tx.objectStore('fotografije').put({ key: 'nalog:X', photos: [{ d: 'NEW', w: 1, h: 1 }], updated: 1 });
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
    cur.close();
    const old = await openDb('ekspertiza-local-v1', 1, (d) => { d.createObjectStore('fotografije', { keyPath: 'key' }); });
    await new Promise((res, rej) => {
      const tx = old.transaction('fotografije', 'readwrite');
      tx.objectStore('fotografije').put({ key: 'nalog:X', photos: [{ d: 'OLD', w: 1, h: 1 }], updated: 1 });
      tx.objectStore('fotografije').put({ key: 'nalog:OLD-1', photos: [{ d: 'OLD1', w: 1, h: 1 }], updated: 1 });
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
    old.close();
    return true;
  })()`);

  await page.navigate(server.url('/index.html'));
  await waitAppReady(page, { empty: true });
  // Wait for the debounced draft autosave (500 ms) so the kv key count is deterministic (adds draft_v3).
  await sleep(700);
  const post = await page.evaluate(`(async () => ({
    lsKeys: Object.keys(localStorage).sort(),
    unrelated: localStorage.getItem('unrelated_key'),
    lsZadnji: localStorage.getItem('zadnji_br'),
    lsZadnjiGod: localStorage.getItem('zadnji_br_god'),
    zadnji: LS.get('zadnji_br'),
    zadnjiGod: LS.get('zadnji_br_god', 'MISSING'),
    serv: LS.get('aktivni_serviser'),
    histIds: Hist.peek().map(x => x.id),
    stariKljuc: LS.get('ekspertiza_stari_kljuc'),
    settingsNaziv: LS.get('ekspertiza_podesavanja_servisa').naziv,
    doc: LS.get('doc'),
    stats: await EkspertizaDB.stats(),
    photosExisting: await EkspertizaDB.getPhotos('nalog:X'),
    photosMigrated: await EkspertizaDB.getPhotos('nalog:OLD-1'),
    setupOpen: document.getElementById('dSetup').open,
    sNaziv: document.getElementById('s_naziv').value,
    dashText: document.getElementById('dList').innerText.replace(/\\s+/g, ' ').trim(),
    bkInfo: document.getElementById('bkInfo').textContent,
    dbs: (await indexedDB.databases()).map(d => d.name).sort(),
    legacyStillInOldDb: await new Promise((res, rej) => {
      const r = indexedDB.open('ekspertiza-local-v1');
      r.onsuccess = () => { const d = r.result; const g = d.transaction('fotografije').objectStore('fotografije').getAll(); g.onsuccess = () => { res(g.result.map(x => x.key).sort()); d.close(); }; g.onerror = () => rej(g.error); };
      r.onerror = () => rej(r.error);
    }),
    secondInit: await EkspertizaDB.init(),
  }))()`);

  assert.equal(post.unrelated, 'keep-me');
  assert.equal(post.lsZadnji, null);
  assert.ok(!post.lsKeys.includes('doc'));
  assert.ok(!post.lsKeys.includes('setup_done'));
  assert.ok(!post.lsKeys.includes('aktivni_serviser'));
  assert.ok(!post.lsKeys.includes('istorija_ekspertiza'));
  assert.ok(!post.lsKeys.includes('ekspertiza_stari_kljuc'));
  assert.ok(!post.lsKeys.includes('ekspertiza_podesavanja_servisa'));
  // Observed: 'zadnji_br_god' is not in LEGACY_KEYS /^ekspertiza/i, so it is neither migrated nor removed.
  assert.equal(post.lsZadnjiGod, '26');
  assert.ok(post.lsKeys.includes('zadnji_br_god'));
  assert.equal(post.zadnji, 999, 'existing IndexedDB value takes precedence over legacy localStorage');
  assert.equal(post.zadnjiGod, 'MISSING');
  assert.equal(post.serv, 'STARI SERVISER');
  assert.deepEqual(post.histIds, ['stari-1']);
  assert.deepEqual(post.stariKljuc, { a: 1 });
  assert.equal(post.settingsNaziv, 'STARI SERVIS');
  assert.equal(post.doc, 'EKSPERTIZA');
  assert.equal(post.setupOpen, false);
  assert.equal(post.sNaziv, 'STARI SERVIS');
  assert.match(post.dashText, /^1-20 STARI KUPAC/);
  assert.match(post.bkInfo, /^Arhiva: 1 naloga · 1 dokumenata · 2 fotografija · 0 automatskih kopija/);
  // Existing new photo key is not overwritten by legacy DB; missing old key is copied.
  assert.deepEqual(post.photosExisting, [{ d: 'NEW', w: 1, h: 1 }]);
  assert.deepEqual(post.photosMigrated, [{ d: 'OLD1', w: 1, h: 1 }]);
  assert.deepEqual(post.stats, { keys: 10, photoRecords: 2, photoCount: 2, backups: 0 });
  // Legacy DB is left in place after copying (not deleted), alongside the current v5 DB.
  assert.deepEqual(post.dbs, ['ekspertiza-local-v1', 'ekspertiza-v5']);
  assert.deepEqual(post.legacyStillInOldDb, ['nalog:OLD-1', 'nalog:X']);
  assert.equal(post.secondInit.migrated, 0);
  assert.equal(post.secondInit.migratedPhotos, 0);
  assert.equal(post.secondInit.keys, 10);
});
