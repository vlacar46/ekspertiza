'use strict';
/* v5.4.0 restore/merge engine (P4).
   - Full restore from legacy v5 JSON or .ekpz (streamed entry-by-entry from launcher, reconstructed in JS)
   - Single-order restore and annual-archive MERGE (all parts), conflict list with explicit overwrite only
   - Mandatory safety backup before destructive apply, restore journal + recovery, no import-* records (D-22),
     photosIncluded:false leaves existing photographs untouched (D-04). */
(function () {
  const EK = window.Ekspertiza = window.Ekspertiza || {};
  const K_JOURNAL = 'arhiva_restore_journal_v1';
  const K_INDEX = 'arhiva_indeks_v1';
  let cancelFlag = false;
  let busy = false;
  let activeRestoreId = '';
  const listeners = [];
  function emit(ev) { for (const fn of listeners.slice()) { try { fn(ev); } catch (e) {} } }
  function onEvent(fn) { if (typeof fn === 'function') listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }
  function isCanceled() { if (cancelFlag) { const e = new Error('Vracanje/merge je otkazano.'); e.code = 'canceled'; throw e; } }
  function cancelCurrent() { cancelFlag = true; }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function dict(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function token() { try { return sessionStorage.getItem('eksp_backup_token') || ''; } catch (e) { return ''; } }
  function launcherActive() { try { return !!(window.EkspertizaBackupAgent && EkspertizaBackupAgent.launcherActive && EkspertizaBackupAgent.launcherActive()); } catch (e) { return false; } }
  async function lapi(path, opts) {
    const tok = token();
    if (!tok) throw new Error('Launcher sesija nije dostupna.');
    const init = Object.assign({ cache: 'no-store' }, opts || {});
    init.headers = Object.assign({ 'X-Backup-Token': tok }, init.headers || {});
    const res = await fetch(path, init);
    const txt = await res.text();
    let j = null; try { j = JSON.parse(txt); } catch (e) {}
    if (!res.ok || !j || j.ok === false) throw new Error((j && j.error && j.error.message) || j.message || ('HTTP ' + res.status));
    return j;
  }
  function post(body) { return lapi('/api/archive/restore/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); }
  async function logEvent(ev) { try { if (launcherActive()) await post(ev); } catch (e) {} }

  async function hasV54Launcher() {
    if (!launcherActive()) return false;
    try { await lapi('/api/archive/status'); return true; } catch (e) { return false; }
  }

  function idbReq(req) { return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error || new Error('IndexedDB zahtev nije uspeo.')); }); }
  async function openDb() { return await new Promise((res, rej) => { const r = indexedDB.open('ekspertiza-v5', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error || new Error('Baza nije dostupna.')); }); }
  function txDone(tx) { return new Promise((res, rej) => { let done = false; tx.oncomplete = () => { if (!done) { done = true; res(); } }; tx.onerror = () => { if (!done) { done = true; rej(tx.error || new Error('Transakcija nije uspela.')); } }; tx.onabort = () => { if (!done) { done = true; rej(tx.error || new Error('Transakcija je prekinuta.')); } }; }); }

  /* ---------- launcher restore API ---------- */
  async function verifyFiles(fileIds) {
    const r = await lapi('/api/archive/restore/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileIds }) });
    activeRestoreId = r.restoreId;
    return r;
  }
  async function getManifest(fileId) {
    const r = await lapi('/api/archive/manifest?fileId=' + encodeURIComponent(fileId));
    return r.manifest;
  }
  async function getEntry(restoreId, fileId, path) {
    isCanceled();
    const tok = token();
    const res = await fetch('/api/archive/restore/entry?restoreId=' + encodeURIComponent(restoreId) + '&fileId=' + encodeURIComponent(fileId) + '&path=' + encodeURIComponent(path), { headers: { 'X-Backup-Token': tok }, cache: 'no-store' });
    if (!res.ok) { const txt = await res.text(); let j = null; try { j = JSON.parse(txt); } catch (e) {} throw new Error((j && j.error && j.error.message) || ('HTTP ' + res.status)); }
    const txt = await res.text();
    try { return JSON.parse(txt); } catch (e) { throw new Error('Neispravan JSON entry: ' + path); }
  }

  /* ---------- safety backup ---------- */
  async function createSafety() {
    isCanceled();
    if (!launcherActive()) throw new Error('Launcher backup servis nije dostupan za sigurnosnu kopiju.');
    const r = await lapi('/api/backup/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'safety', includePhotos: true, wait: true }) });
    if (!r || r.ok === false) throw new Error((r && (r.message || r.error && r.error.message)) || 'Sigurnosna kopija nije napravljena.');
    let fileId = '';
    try {
      const list = await lapi('/api/archive/list');
      const it = (list.backups || []).slice().reverse().find(b => b && b.fileName === r.fileName);
      if (it) fileId = it.fileId || it.archiveId || '';
    } catch (e) {}
    return { fileName: r.fileName || '', fileId, size: r.size || 0, sha256: r.sha256 || r.archiveSha256 || '', kind: 'safety', createdAt: new Date().toISOString() };
  }

  /* ---------- full restore: reconstruct snapshot from streamed .ekpz entries ---------- */
  async function reconstructFullFromArchive(restoreId, fileId, manifest) {
    const fmt = await getEntry(restoreId, fileId, 'payload/format.json');
    if (!fmt || fmt.format !== 'ekspertiza-payload' || fmt.schema !== 1 || fmt.scope !== 'full-backup') throw new Error('payload/format.json nije validan full-backup format.');
    const photosIncluded = !!(manifest.source && manifest.source.photosIncluded);
    if (!!(fmt.source && fmt.source.photosIncluded) !== photosIncluded) throw new Error('photosIncluded se ne poklapa.');
    const kv = new Map();
    const kvMeta = Array.isArray(manifest.kv) ? manifest.kv : [];
    for (const sec of kvMeta) {
      const key = String(sec.key);
      const mode = sec.mode;
      const chunks = Array.isArray(sec.chunks) ? sec.chunks : [];
      if (mode === 'entry') {
        const ch = await getEntry(restoreId, fileId, chunks[0].path);
        if (!ch || ch.kind !== 'entry' || ch.key !== key) throw new Error('Neispravan kv entry chunk za ' + key);
        kv.set(key, ch.value === undefined ? null : ch.value);
      } else if (mode === 'array') {
        const items = [];
        for (const c of chunks) {
          const ch = await getEntry(restoreId, fileId, c.path);
          if (!ch || ch.kind !== 'array-chunk' || ch.key !== key || !Array.isArray(ch.items)) throw new Error('Neispravan kv array chunk za ' + key);
          for (const it of ch.items) items.push(it);
        }
        kv.set(key, items);
      } else if (mode === 'object') {
        const obj = {};
        for (const c of chunks) {
          const ch = await getEntry(restoreId, fileId, c.path);
          if (!ch || ch.kind !== 'object-chunk' || ch.key !== key || !Array.isArray(ch.items)) throw new Error('Neispravan kv object chunk za ' + key);
          for (const pair of ch.items) { if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') throw new Error('Neispravan object pair za ' + key); obj[pair[0]] = pair[1]; }
        }
        kv.set(key, obj);
      } else throw new Error('Nepoznat kv mode: ' + mode);
    }
    const photos = [];
    let totalPhotoItems = 0;
    if (photosIncluded) {
      const batches = Array.isArray(manifest.photos && manifest.photos.batches) ? manifest.photos.batches : [];
      const partGroups = new Map();
      for (const b of batches) {
        const ch = await getEntry(restoreId, fileId, b.path);
        if (ch && ch.kind === 'photo-batch' && Array.isArray(ch.records)) {
          for (const rec of ch.records) {
            if (!rec || typeof rec.key !== 'string' || rec.key === '' || !Array.isArray(rec.photos)) throw new Error('Neispravan photo-batch record.');
            const out = { key: rec.key, photos: rec.photos };
            if (Object.prototype.hasOwnProperty.call(rec, 'updated')) out.updated = rec.updated;
            photos.push(out); totalPhotoItems += rec.photos.length;
          }
        } else if (ch && ch.kind === 'photo-part' && typeof ch.key === 'string' && Array.isArray(ch.photos)) {
          const parts = Number(ch.parts) || 0, part = Number(ch.part) || 0;
          if (part < 1 || parts < part) throw new Error('Neispravan photo-part.');
          let g = partGroups.get(ch.key);
          if (!g) { g = { key: ch.key, parts, list: [], updatedSet: false, updated: undefined }; partGroups.set(ch.key, g); }
          if (g.parts !== parts) throw new Error('photo-part parts nije konzistentan za ' + ch.key);
          if (g.list[part - 1]) throw new Error('Dupliciran photo-part za ' + ch.key);
          g.list[part - 1] = ch.photos;
          if (Object.prototype.hasOwnProperty.call(ch, 'updated')) { g.updatedSet = true; g.updated = ch.updated; }
        } else throw new Error('Nepoznat photo chunk.');
      }
      for (const g of partGroups.values()) {
        const all = [];
        for (let i = 0; i < g.parts; i++) {
          if (!g.list[i]) throw new Error('Nedostaje photo-part za ' + g.key);
          for (const p of g.list[i]) all.push(p);
        }
        const out = { key: g.key, photos: all };
        if (g.updatedSet) out.updated = g.updated;
        photos.push(out); totalPhotoItems += all.length;
      }
    } else if (manifest && manifest.photos && Array.isArray(manifest.photos.batches) && manifest.photos.batches.length) {
      throw new Error('photosIncluded=false ali arhiva sadrzi photo entry-je.');
    }
    const declaredKv = manifest.counts ? Number(manifest.counts.kvEntries) : null;
    if (declaredKv != null && declaredKv !== kv.size) throw new Error('Broj kv kljuceva se ne poklapa sa manifestom.');
    const kvList = Array.from(kv.entries()).map(([key, value]) => ({ key, value }));
    return { kv: kvList, photos, photosIncluded, counts: { kvEntries: kvList.length, photoRecords: photos.length, photos: photosIncluded ? totalPhotoItems : 0 } };
  }

  async function readFullSnapshotFromFile(fileId) {
    const manif = await getManifest(fileId);
    if (!manif || manif.scope !== 'full-backup' || manif.kind !== 'backup') throw new Error('Arhiva nije full-backup.');
    const ver = await verifyFiles([fileId]);
    if (!ver || !ver.ok || !ver.restoreId) throw new Error('Restore sesija nije otvorena.');
    const restoreId = ver.restoreId;
    return await reconstructFullFromArchive(restoreId, fileId, manif);
  }

  async function applyFullRestore(snapshot, opts) {
    const options = opts || {};
    let safety = options.safety || null;
    let applyingStarted = false;
    try {
      isCanceled();
      if (!snapshot || !Array.isArray(snapshot.kv) || !Array.isArray(snapshot.photos)) throw new Error('Neispravan snapshot.');
      if (!snapshot.kv.every(x => x && typeof x.key === 'string' && x.key)) throw new Error('Neispravan kv zapis u snapshot-u.');
      if (!snapshot.photos.every(x => x && typeof x.key === 'string' && x.key && Array.isArray(x.photos))) throw new Error('Neispravan photo record u snapshot-u.');
      const journalBase = {
        schema: 1, mode: options.mode || 'full', fileId: options.fileId || '', fileName: options.fileName || '',
        photosIncluded: snapshot.photosIncluded !== false, phase: 'validating', createdAt: new Date().toISOString(),
        counts: snapshot.counts || { kvEntries: snapshot.kv.length, photoRecords: snapshot.photos.length }
      };
      await EkspertizaDB.flush();
      try { window.EkspertizaCamera && EkspertizaCamera.suspend && EkspertizaCamera.suspend('restore'); } catch (e) {}
      await EkspertizaDB.setLocals([{ key: K_JOURNAL, value: journalBase }]);
      await EkspertizaDB.flush();
      if (!safety && !options.skipSafety) {
        emit({ type: 'safety', phase: 'start' });
        try { safety = await createSafety(); } catch (e) { await EkspertizaDB.deleteLocal(K_JOURNAL).catch(() => {}); await logEvent({ event: 'restore-safety-failed', mode: options.mode || 'full', fileId: options.fileId || '', ok: false, message: String(e.message || e) }); throw new Error('Sigurnosna kopija nije napravljena; vracanje nije pokrenuto: ' + (e.message || e)); }
        emit({ type: 'safety', phase: 'done', safety });
      }
      isCanceled();
      const applying = Object.assign({}, journalBase, { phase: 'applying', safety, applyingAt: new Date().toISOString() });
      await EkspertizaDB.setLocals([{ key: K_JOURNAL, value: applying }]);
      await EkspertizaDB.flush();
      applyingStarted = true;
      emit({ type: 'apply', phase: 'start' });
      const d = await openDb();
      let tx;
      try {
        tx = d.transaction(['podaci', 'fotografije'], 'readwrite');
        const kvStore = tx.objectStore('podaci'), phStore = tx.objectStore('fotografije');
        kvStore.clear();
        for (const x of snapshot.kv) kvStore.put({ key: x.key, value: clone(x.value) });
        if (snapshot.photosIncluded !== false) {
          phStore.clear();
          for (const rec of snapshot.photos) {
            const out = { key: rec.key, photos: clone(rec.photos) };
            if (Object.prototype.hasOwnProperty.call(rec, 'updated')) out.updated = rec.updated;
            phStore.put(out);
          }
        }
        kvStore.put({ key: K_JOURNAL, value: Object.assign({}, applying, { phase: 'completed', completedAt: new Date().toISOString() }) });
        await txDone(tx);
      } catch (e) { try { tx && tx.abort(); } catch (ignore) {} throw e; }
      finally { try { d.close(); } catch (e) {} }
      try { await EkspertizaDB.reloadKvCache(); } catch (e) { console.error('Prikaz baze nije osvezen posle vracanja:', e); throw new Error('Podaci su vraceni, ali prikaz nije osvezen. Ponovo otvorite aplikaciju. (' + ((e && e.message) || e) + ')'); }
      try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (e) { console.warn('Restore journal nije obrisan:', e); }
      try { await EkspertizaDB.flush(); } catch (e) { console.warn('Restore flush upozorenje:', e); }
      try { if (window.EkspertizaBackupAgent && typeof EkspertizaBackupAgent.notifyRestored === 'function') await EkspertizaBackupAgent.notifyRestored(); } catch (e) { console.warn('Backup agent nije obavesten o vracanju:', e); }
      await logEvent({ event: 'restore-completed', mode: options.mode || 'full', fileId: options.fileId || '', safe: safety && safety.fileName || '', kvEntries: snapshot.kv.length, applied: snapshot.kv.length, ok: true });
      try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
      emit({ type: 'completed', mode: options.mode || 'full' });
      return { ok: true, kvEntries: snapshot.kv.length, photoRecords: snapshot.photosIncluded !== false ? snapshot.photos.length : 0, photosIncluded: snapshot.photosIncluded !== false, safety };
    } catch (e) {
      if (!applyingStarted) { try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (ignore) {} }
      throw e;
    } finally {
      try { window.EkspertizaCamera && EkspertizaCamera.resume && EkspertizaCamera.resume(); } catch (e) {}
      busy = false; activeRestoreId = ''; cancelFlag = false;
    }
  }

  function validateLegacySnapshot(s) {
    const errors = [];
    if (!s || typeof s !== 'object' || Array.isArray(s)) return { ok: false, errors: ['Fajl nije JSON objekat.'] };
    if (s.format !== 'ekspertiza-backup') errors.push('Nepoznat format (ocekivano ekspertiza-backup).');
    if (s.version !== 5) errors.push('Nepodrzana verzija backup-a (ocekivano 5).');
    if (!Array.isArray(s.kv)) errors.push('Nedostaje niz kv.');
    if (!Array.isArray(s.photos)) errors.push('Nedostaje niz photos.');
    if (s.photosIncluded !== undefined && typeof s.photosIncluded !== 'boolean') errors.push('photosIncluded nije logicka vrednost.');
    if (errors.length) return { ok: false, errors };
    const map = new Map();
    for (const x of s.kv) {
      if (!x || typeof x.key !== 'string' || !x.key) { errors.push('Neispravan kv zapis.'); break; }
      map.set(x.key, x.value === undefined ? null : x.value);
    }
    for (const p of s.photos) { if (!p || typeof p.key !== 'string' || !p.key || !Array.isArray(p.photos)) { errors.push('Neispravan photo record.'); break; } }
    if (errors.length) return { ok: false, errors };
    const photosIncluded = s.photosIncluded !== false;
    return { ok: true, errors: [], snapshot: { kv: Array.from(map.entries()).map(([key, value]) => ({ key, value })), photos: clone(s.photos), photosIncluded, counts: { kvEntries: map.size, photoRecords: photosIncluded ? s.photos.length : 0 } } };
  }

  async function restoreFullFromLegacy(snapshotOrText, opts) {
    if (busy) throw new Error('Druga restore operacija je vec u toku.');
    let snap = snapshotOrText;
    if (typeof snapshotOrText === 'string') { try { snap = JSON.parse(snapshotOrText); } catch (e) { throw new Error('Neispravan JSON backup: ' + e.message); } }
    const v = validateLegacySnapshot(snap);
    if (!v.ok) throw new Error(v.errors.join(' '));
    if (!(await hasV54Launcher())) throw new Error('v5.4 launcher backup servis nije dostupan.');
    busy = true; cancelFlag = false; emit({ type: 'validated', mode: 'legacy-json', counts: v.snapshot.counts });
    return await applyFullRestore(v.snapshot, Object.assign({ mode: 'legacy-json' }, opts || {}));
  }

  async function restoreFullFromFileId(fileId, opts) {
    if (busy) throw new Error('Druga restore operacija je vec u toku.');
    if (!fileId) throw new Error('Nedostaje fileId.');
    busy = true; cancelFlag = false;
    try {
      if (!(await hasV54Launcher())) throw new Error('v5.4 launcher backup servis nije dostupan.');
      emit({ type: 'validating', mode: 'ekpz-full', fileId });
      const snap = await readFullSnapshotFromFile(fileId);
      emit({ type: 'validated', mode: 'ekpz-full', fileId, counts: snap.counts });
      return await applyFullRestore(snap, Object.assign({ mode: 'ekpz-full', fileId }, opts || {}));
    } catch (e) { busy = false; cancelFlag = false; activeRestoreId = ''; throw e; }
  }

  /* ---------- annual archive reading + merge ---------- */
  function normalizePhotoEntry(paths, entries) {
    if (!paths || !paths.length) return null;
    const list = paths.map(p => entries.get(p)).filter(Boolean);
    if (!list.length) return null;
    const hasParts = list.some(x => x.part != null);
    if (!hasParts) {
      const p = list[0];
      const out = { key: p.key, photos: Array.isArray(p.photos) ? p.photos : [] };
      if (Object.prototype.hasOwnProperty.call(p, 'updated')) out.updated = p.updated;
      return out;
    }
    const sorted = list.slice().sort((a, b) => Number(a.part || 1) - Number(b.part || 1));
    const all = [];
    let updatedSet = false, updated;
    for (const p of sorted) {
      if (Array.isArray(p.photos)) for (const ph of p.photos) all.push(ph);
      if (Object.prototype.hasOwnProperty.call(p, 'updated')) { updatedSet = true; updated = p.updated; }
    }
    const out = { key: sorted[0].key, photos: all };
    if (updatedSet) out.updated = updated;
    return out;
  }

  async function readAnnualArchive(fileId, restoreId) {
    const manifest = await getManifest(fileId);
    if (!manifest || manifest.scope !== 'annual-archive' || manifest.kind !== 'annual-archive') throw new Error('Arhiva nije annual-archive: ' + fileId);
    const entries = new Map();
    for (const e of (manifest.entries || [])) {
      if (e.type === 'order-shard' || e.type === 'photo-entry') {
        entries.set(e.path, await getEntry(restoreId, fileId, e.path));
      }
    }
    const bundles = [];
    for (const e of (manifest.entries || [])) {
      if (e.type !== 'order-shard') continue;
      const shard = entries.get(e.path);
      if (!shard || shard.format !== 'ekspertiza-order-shard' || !Array.isArray(shard.orders)) throw new Error('Neispravan order shard: ' + e.path);
      for (const b of shard.orders) {
        let photoRec = b.photos == null ? null : clone(b.photos);
        if (Array.isArray(b.photoEntries) && b.photoEntries.length) photoRec = normalizePhotoEntry(b.photoEntries, entries);
        bundles.push({
          key: String(b.key), order: b.order === undefined ? null : b.order, history: Array.isArray(b.history) ? b.history : [],
          closed: b.closed === undefined ? null : b.closed, prez: b.prez === undefined ? null : b.prez,
          photos: photoRec, archiveId: fileId, fileName: manifest.fileName || ''
        });
      }
    }
    return { fileId, manifest, bundles };
  }

  async function listYearArchives(year) {
    const r = await lapi('/api/archive/list');
    const arr = (r.archives || []).filter(a => a && a.scope === 'annual-archive' && Number(a.year) === Number(year));
    arr.sort((a, b) => Number(a.archivePart || 1) - Number(b.archivePart || 1) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    return arr;
  }

  async function currentConflicts(key) {
    const reasons = [];
    const n = EkspertizaDB.getLocal('nalozi', {});
    if (Object.prototype.hasOwnProperty.call(n, key)) reasons.push('order');
    const h = EkspertizaDB.getLocal('istorija_ekspertiza', []);
    if (Array.isArray(h) && h.some(x => x && String(x.broj || '') === key)) reasons.push('history');
    const c = EkspertizaDB.getLocal('nalozi_zatvoreni', {});
    if (Object.prototype.hasOwnProperty.call(c, key)) reasons.push('closed');
    const p = EkspertizaDB.getLocal('preuzimanje', {});
    if (Object.prototype.hasOwnProperty.call(p, key)) reasons.push('prez');
    try { const rec = await EkspertizaDB.readPhotoRecord('nalog:' + key); if (rec) reasons.push('photos'); } catch (e) {}
    return reasons;
  }

  async function buildMergePlan(opts) {
    const o = opts || {};
    const mode = o.mode === 'single-order' || o.key ? 'single-order' : 'annual-merge';
    let files = [];
    if (mode === 'single-order') {
      let fileIds = Array.isArray(o.fileIds) ? o.fileIds.slice() : (o.fileId ? [o.fileId] : []);
      if (!fileIds.length && o.year != null) fileIds = (await listYearArchives(o.year)).map(a => a.fileId || a.archiveId);
      if (!fileIds.length) throw new Error('Nema arhive za izabrani nalog.');
      files = fileIds;
    } else {
      let fileIds = Array.isArray(o.fileIds) ? o.fileIds.slice() : [];
      if (!fileIds.length && o.year != null) fileIds = (await listYearArchives(o.year)).map(a => a.fileId || a.archiveId);
      if (!fileIds.length) throw new Error('Nema godisnjih arhiva za izabranu godinu.');
      files = fileIds;
    }
    if (!files.length) throw new Error('Nema arhivskih fajlova.');
    const ver = await verifyFiles(files);
    if (!ver || !ver.ok || !ver.restoreId) throw new Error('Restore sesija nije otvorena.');
    const restoreId = ver.restoreId;
    const archives = [];
    for (const fid of files) archives.push(await readAnnualArchive(fid, restoreId));
    const byKey = new Map();
    for (const ar of archives) {
      for (const b of ar.bundles) {
        // same key can appear in later part (re-archive); latest archive wins
        byKey.set(b.key, b);
      }
    }
    let bundles = Array.from(byKey.values());
    if (mode === 'single-order') {
      if (!o.key) throw new Error('Nedostaje key naloga za single-order restore.');
      const b = byKey.get(String(o.key));
      if (!b) throw new Error('Nalog ' + o.key + ' nije pronadjen u arhivi.');
      bundles = [b];
    }
    bundles.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
    const conflicts = [];
    for (const b of bundles) {
      const reasons = await currentConflicts(b.key);
      if (reasons.length) conflicts.push({ key: b.key, reasons });
    }
    return {
      schema: 1, mode, year: o.year != null ? Number(o.year) : null, fileIds: files,
      archives: archives.map(a => ({ fileId: a.fileId, fileName: a.manifest.fileName || '', archivePart: a.manifest.archivePart || 1, year: a.manifest.year || null, orders: a.bundles.length })),
      orderKeys: bundles.map(b => b.key), conflicts, bundles
    };
  }
  function summarizePlan(plan) { return { schema: 1, mode: plan.mode, year: plan.year, fileIds: plan.fileIds, archives: plan.archives, orderKeys: plan.orderKeys, conflicts: plan.conflicts, conflictsCount: plan.conflicts.length }; }

  async function executeMerge(plan, opts) {
    const options = opts || {};
    if (!plan || !Array.isArray(plan.bundles) || !plan.bundles.length) return { ok: true, appliedKeys: [], skippedConflicts: [], empty: true };
    if (!options.confirmed) throw new Error('Vracanje/merge zahteva potvrdu.');
    if (busy) throw new Error('Druga restore operacija je vec u toku.');
    busy = true; cancelFlag = false;
    const overwrite = new Set((options.overwriteKeys || []).map(String));
    const mode = plan.mode || 'annual-merge';
    let safety = null;
    try {
      if (!(await hasV54Launcher())) throw new Error('v5.4 launcher backup servis nije dostupan.');
      isCanceled();
      // re-check conflicts against current data
      let conflicts = [];
      for (const b of plan.bundles) { const reasons = await currentConflicts(b.key); if (reasons.length) conflicts.push({ key: b.key, reasons }); }
      if (mode === 'single-order') {
        const b = plan.bundles[0];
        const con = conflicts.find(c => c.key === b.key);
        if (con && !overwrite.has(b.key)) return { ok: false, needsConfirm: true, conflicts: [con], appliedKeys: [], skippedConflicts: [con], message: 'Nalog vec postoji u aktivnoj bazi; potrebna je posebna potvrda za zamenu.' };
      }
      const conflictSet = new Set(conflicts.map(c => c.key));
      const plannedApply = plan.bundles.filter(b => !conflictSet.has(b.key) || overwrite.has(b.key));
      if (!plannedApply.length) return { ok: true, appliedKeys: [], skippedConflicts: conflicts, nothingToApply: true };
      isCanceled();
      emit({ type: 'merge-safety', phase: 'start' });
      try { safety = await createSafety(); } catch (e) { await logEvent({ event: 'restore-safety-failed', mode, ok: false, message: String(e.message || e) }); throw new Error('Sigurnosna kopija nije napravljena; vracanje nije pokrenuto: ' + (e.message || e)); }
      emit({ type: 'merge-safety', phase: 'done', safety });
      const journalBase = {
        schema: 1, mode, year: plan.year, fileIds: plan.fileIds, phase: 'applying', createdAt: new Date().toISOString(),
        orderKeys: plan.orderKeys, overwriteKeys: Array.from(overwrite), safety, counts: { orders: plannedApply.length }
      };
      await EkspertizaDB.setLocals([{ key: K_JOURNAL, value: journalBase }]);
      await EkspertizaDB.flush();
      isCanceled();
      const d = await openDb();
      let tx;
      let result;
      try {
        tx = d.transaction(['podaci', 'fotografije'], 'readwrite');
        const kv = tx.objectStore('podaci'), ph = tx.objectStore('fotografije');
        const nalozi = dict((await idbReq(kv.get('nalozi')))?.value);
        const histRec = await idbReq(kv.get('istorija_ekspertiza'));
        const hist = Array.isArray(histRec && histRec.value) ? histRec.value : [];
        const closed = dict((await idbReq(kv.get('nalozi_zatvoreni')))?.value);
        const prez = dict((await idbReq(kv.get('preuzimanje')))?.value);
        const idx = (await idbReq(kv.get(K_INDEX)))?.value;
        const appliedKeys = [], skippedConflicts = [];
        let histList = hist.slice();
        // detect conflicts inside transaction using current state (default skip; single handled above)
        const applyList = [];
        for (const b of plan.bundles) {
          const key = b.key;
          const photoNow = await idbReq(ph.get('nalog:' + key));
          const reasons = [];
          if (Object.prototype.hasOwnProperty.call(nalozi, key)) reasons.push('order');
          if (histList.some(x => x && String(x.broj || '') === key)) reasons.push('history');
          if (Object.prototype.hasOwnProperty.call(closed, key)) reasons.push('closed');
          if (Object.prototype.hasOwnProperty.call(prez, key)) reasons.push('prez');
          if (photoNow) reasons.push('photos');
          if (reasons.length && !overwrite.has(key)) { skippedConflicts.push({ key, reasons }); continue; }
          applyList.push({ b, overwrite: reasons.length > 0 });
        }
        if (mode === 'single-order' && !applyList.length) {
          try { tx.abort(); } catch (e) {}
          return { ok: false, needsConfirm: true, conflicts: skippedConflicts, appliedKeys: [], skippedConflicts };
        }
        const appliedArchiveKeys = [];
        for (const item of applyList) {
          const b = item.b, key = b.key;
          if (item.overwrite) {
            delete nalozi[key]; histList = histList.filter(x => !(x && String(x.broj || '') === key)); delete closed[key]; delete prez[key]; ph.delete('nalog:' + key);
          }
          if (b.order !== null && b.order !== undefined) nalozi[key] = clone(b.order);
          if (Array.isArray(b.history)) for (const s of b.history) histList.push(clone(s));
          if (b.closed !== null && b.closed !== undefined) closed[key] = clone(b.closed);
          if (b.prez !== null && b.prez !== undefined) prez[key] = clone(b.prez);
          if (b.photos) {
            const out = { key: b.photos.key || ('nalog:' + key), photos: clone(b.photos.photos || []) };
            if (Object.prototype.hasOwnProperty.call(b.photos, 'updated')) out.updated = b.photos.updated;
            ph.put(out);
          }
          appliedKeys.push(key); appliedArchiveKeys.push(key);
        }
        kv.put({ key: 'nalozi', value: nalozi });
        kv.put({ key: 'istorija_ekspertiza', value: histList });
        kv.put({ key: 'nalozi_zatvoreni', value: closed });
        kv.put({ key: 'preuzimanje', value: prez });
        const idxObj = idx && typeof idx === 'object' ? Object.assign({}, idx) : { schema: 1, archives: [], restoredKeys: [] };
        if (!Array.isArray(idxObj.restoredKeys)) idxObj.restoredKeys = [];
        if (!Array.isArray(idxObj.archives)) idxObj.archives = [];
        for (const key of appliedKeys) {
          if (!idxObj.restoredKeys.includes(key)) idxObj.restoredKeys.push(key);
          for (const a of idxObj.archives) {
            if (!a) continue;
            const fids = plan.fileIds || [];
            if (fids.includes(a.archiveId) || fids.includes(a.fileId) || (plan.year != null && Number(a.year) === Number(plan.year))) {
              if (!Array.isArray(a.restoredKeys)) a.restoredKeys = [];
              if (!a.restoredKeys.includes(key)) a.restoredKeys.push(key);
            }
          }
        }
        if (appliedKeys.length) kv.put({ key: K_INDEX, value: idxObj });
        kv.put({ key: K_JOURNAL, value: Object.assign({}, journalBase, { phase: 'completed', completedAt: new Date().toISOString(), appliedKeys, skippedConflicts }) });
        result = { appliedKeys, skippedConflicts };
        await txDone(tx);
      } catch (e) { try { tx && tx.abort(); } catch (ignore) {} throw e; }
      finally { try { d.close(); } catch (e) {} }
      try { await EkspertizaDB.reloadKvCache(); } catch (e) { console.error('Prikaz baze nije osvezen posle merge-a:', e); throw new Error('Podaci su uvezeni, ali prikaz nije osvezen. Ponovo otvorite aplikaciju. (' + ((e && e.message) || e) + ')'); }
      try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (e) { console.warn('Restore journal nije obrisan:', e); }
      try { await EkspertizaDB.flush(); } catch (e) { console.warn('Restore flush upozorenje:', e); }
      try { if (window.EkspertizaBackupAgent && typeof EkspertizaBackupAgent.notifyRestored === 'function') await EkspertizaBackupAgent.notifyRestored(); } catch (e) { console.warn('Backup agent nije obavesten o merge-u:', e); }
      await logEvent({ event: 'restore-merge-completed', mode, year: plan.year || 0, fileId: (plan.fileIds || [])[0] || '', applied: result.appliedKeys.length, skipped: result.skippedConflicts.length, safe: safety && safety.fileName || '', ok: true });
      try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
      emit({ type: 'merge-completed', mode, appliedKeys: result.appliedKeys, skippedConflicts: result.skippedConflicts });
      return { ok: true, appliedKeys: result.appliedKeys, skippedConflicts: result.skippedConflicts, safety, conflicts: result.skippedConflicts };
    } finally { busy = false; cancelFlag = false; activeRestoreId = ''; }
  }

  async function restoreSingleOrder(opts) {
    const o = opts || {};
    const plan = await buildMergePlan(Object.assign({}, o, { mode: 'single-order' }));
    if (!o.confirmed) {
      // validation/preview only
      return { ok: true, plan: summarizePlan(plan), needsConfirm: true };
    }
    const res = await executeMerge(plan, { confirmed: true, overwriteKeys: o.overwriteKeys || [] });
    return Object.assign({ plan: summarizePlan(plan) }, res);
  }
  async function inspectAnnualMerge(opts) {
    const o = opts || {};
    const plan = await buildMergePlan(Object.assign({}, o, { mode: 'annual-merge' }));
    return { ok: true, plan: summarizePlan(plan), _plan: plan };
  }
  async function executeAnnualMerge(planOrSummary, opts) {
    return await executeMerge(planOrSummary, opts || {});
  }

  /* ---------- restore journal recovery ---------- */
  async function recoverRestoreJournal(opts) {
    const j = EkspertizaDB.getLocal(K_JOURNAL, null);
    if (!j || typeof j !== 'object') return { recovered: false };
    if (j.phase === 'completed') { try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (e) {} return { recovered: true, phase: 'completed' }; }
    if (!(await hasV54Launcher())) return { recovered: false, needsAttention: true, message: 'Restore journal postoji, ali launcher nije dostupan.' };
    if (j.safety && j.safety.fileId) {
      try {
        const res = await restoreFullFromFileId(j.safety.fileId, { mode: 'recovery', skipSafety: true, recovery: true });
        await logEvent({ event: 'restore-recovered', mode: j.mode || 'recovery', fileId: j.safety.fileId, ok: true, safe: j.safety.fileName || '' });
        return { recovered: true, result: res };
      } catch (e) { await logEvent({ event: 'restore-recovery-failed', mode: j.mode || 'recovery', ok: false, message: String(e.message || e) }); return { recovered: false, needsAttention: true, message: String(e.message || e) }; }
    }
    try { await EkspertizaDB.deleteLocal(K_JOURNAL); } catch (e) {}
    return { recovered: true, phase: 'abandoned' };
  }

  EK.storage = EK.storage || {};
  EK.storage.restore = {
    K_JOURNAL, hasV54Launcher, cancelCurrent, onEvent,
    validateLegacySnapshot, restoreFullFromLegacy, restoreFullFromFileId,
    buildMergePlan, summarizePlan, inspectAnnualMerge, executeAnnualMerge, restoreSingleOrder,
    recoverRestoreJournal,
    isBusy: () => busy, getActiveRestoreId: () => activeRestoreId
  };
})();
