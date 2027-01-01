(function () {
  'use strict';
  const DB_NAME = 'ekspertiza-v5';
  const STORES = ['podaci', 'fotografije', 'rezervne_kopije'];
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams((location.hash || '').replace(/^#/, ''));
  const sourceToken = params.get('source');
  const targetToken = params.get('target');
  const token = sourceToken || targetToken || '';
  const mode = sourceToken ? 'source' : targetToken ? 'target' : '';
  // Preserve camera integration and launcher backup tokens across migration redirects back to the app.
  function appUrl() {
    try {
      const p = new URLSearchParams((location.hash || '').replace(/^#/, ''));
      const parts = [];
      const cam = p.get('camera');
      const bak = p.get('backup');
      if (cam) parts.push('camera=' + encodeURIComponent(cam));
      if (bak) parts.push('backup=' + encodeURIComponent(bak));
      return '/index.html' + (parts.length ? '#' + parts.join('&') : '');
    } catch (e) { return '/index.html'; }
  }

  const state = { source: null, sourceSummary: null, polling: null, busy: false };

  function show(id) { const el = $(id); if (el) el.classList.remove('hidden'); }
  function hide(id) { const el = $(id); if (el) el.classList.add('hidden'); }
  function setMsg(text, kind) {
    const el = $('msg');
    el.className = 'box' + (kind === 'ok' ? ' ok' : '');
    el.textContent = text;
    el.classList.remove('hidden');
  }
  function setError(err) {
    const el = $('error');
    el.textContent = err ? String(err.message || err) : '';
    el.classList.toggle('hidden', !err);
    if (err) console.error('Ekspertiza migration:', err);
  }
  function hex(buf) {
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function sha256Text(text) {
    if (!(window.crypto && crypto.subtle && crypto.subtle.digest)) throw new Error('WebCrypto SHA-256 nije dostupan.');
    return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  }
  async function sha256Bytes(buf) {
    if (!(window.crypto && crypto.subtle && crypto.subtle.digest)) throw new Error('WebCrypto SHA-256 nije dostupan.');
    return hex(await crypto.subtle.digest('SHA-256', new Uint8Array(buf)));
  }
  function canon(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(canon);
    const out = {};
    Object.keys(v).sort().forEach((k) => { if (v[k] !== undefined) out[k] = canon(v[k]); });
    return out;
  }
  function normStores(stores) {
    const kv = (stores.kv || []).slice().sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    const photos = (stores.photos || []).slice().sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    const backups = (stores.backups || []).slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return { kv, photos, backups };
  }
  function decodedImageBytes(dataUrl) {
    const s = String(dataUrl || '');
    const comma = s.indexOf(',');
    if (comma < 0) return 0;
    const b64 = s.slice(comma + 1);
    const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor(b64.length * 3 / 4) - padding);
  }
  async function summarize(stores) {
    const s = normStores(stores);
    const digest = await sha256Text(JSON.stringify(canon(s)));
    const kvByKey = new Map(s.kv.map((x) => [x.key, x.value]));
    const orders = kvByKey.get('nalozi');
    const history = kvByKey.get('istorija_ekspertiza');
    let photoItems = 0, photoBytes = 0;
    s.photos.forEach((p) => {
      const photos = Array.isArray(p.photos) ? p.photos : [];
      photoItems += photos.length;
      photos.forEach((ph) => { photoBytes += decodedImageBytes(ph && ph.d); });
    });
    return {
      digest,
      kvEntries: s.kv.length,
      orders: orders && typeof orders === 'object' ? Object.keys(orders).length : 0,
      historySnapshots: Array.isArray(history) ? history.length : 0,
      photoRecords: s.photos.length,
      photoItems,
      photoBytes,
      backupRecords: s.backups.length
    };
  }
  function renderSummary(el, s) {
    if (!s) { el.innerHTML = ''; return; }
    const rows = [
      ['Kontrolni SHA-256 svih podataka', s.digest],
      ['Zapisi u podaci (kv)', s.kvEntries],
      ['Nalozi', s.orders],
      ['Dokumenti u istoriji', s.historySnapshots],
      ['Zapisi fotografija', s.photoRecords],
      ['Fotografije (komada)', s.photoItems],
      ['Fotografije (procenjena veličina bajtova)', s.photoBytes],
      ['Rezervne kopije', s.backupRecords]
    ];
    el.innerHTML = '<table><tbody>' + rows.map(([k, v]) => `<tr><th>${k}</th><td>${escapeHtml(v)}</td></tr>`).join('') + '</tbody></table>';
  }
  function escapeHtml(x) {
    return String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function openExistingReadOnly() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('Pregledač ne podržava IndexedDB.'));
    const precheck = indexedDB.databases ? indexedDB.databases().then((list) => {
      if (!(list || []).some((d) => d && d.name === DB_NAME)) throw new Error('Baza ekspertiza-v5 nije pronađena u ovom pregledaču.');
    }) : Promise.resolve();
    return precheck.then(() => new Promise((resolve, reject) => {
      let aborted = false;
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        aborted = true;
        try { req.transaction.abort(); } catch (e) {}
      };
      req.onsuccess = () => {
        const db = req.result;
        if (aborted || STORES.some((s) => !db.objectStoreNames.contains(s))) { try { db.close(); } catch (e) {} reject(new Error('Baza ekspertiza-v5 nije u očekivanom formatu.')); return; }
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('Ne mogu da otvorim bazu ekspertiza-v5.'));
      req.onblocked = () => reject(new Error('Baza je blokirana drugim otvorenim prozorom.'));
    }));
  }
  async function readRawStores() {
    const db = await openExistingReadOnly();
    try {
      const stores = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORES, 'readonly');
        const out = { kv: null, photos: null, backups: null };
        const kr = tx.objectStore('podaci').getAll(); kr.onsuccess = () => { out.kv = kr.result || []; }; kr.onerror = () => reject(kr.error);
        const pr = tx.objectStore('fotografije').getAll(); pr.onsuccess = () => { out.photos = pr.result || []; }; pr.onerror = () => reject(pr.error);
        const br = tx.objectStore('rezervne_kopije').getAll(); br.onsuccess = () => { out.backups = br.result || []; }; br.onerror = () => reject(br.error);
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error || new Error('Čitanje baze nije uspelo.'));
        tx.onabort = () => reject(tx.error || new Error('Čitanje baze je prekinuto.'));
      });
      return normStores(stores);
    } finally { try { db.close(); } catch (e) {} }
  }

  // ---------- source page ----------
  async function prepareSource() {
    setError(null); setMsg('Čitam podatke iz baze…');
    $('btnPrepare').disabled = true;
    try {
      const stores = await readRawStores();
      const summary = await summarize(stores);
      state.source = stores; state.sourceSummary = summary;
      renderSummary($('sourceSummary'), summary);
      setMsg('Podaci su pročitani read-only. Proverite brojeve i pošaljite ih u Ekspertizu.');
      $('btnUpload').disabled = false; show('btnUpload');
    } catch (e) { setError(e); $('btnPrepare').disabled = false; }
  }
  async function uploadSource() {
    setError(null);
    if (!state.source || !state.sourceSummary) return;
    $('btnUpload').disabled = true;
    try {
      const payload = { format: 'ekspertiza-webview2-migration', version: 1, createdAt: new Date().toISOString(), stores: state.source };
      const text = JSON.stringify(payload);
      const expectedRaw = await sha256Text(text);
      setMsg('Šaljem podatke lokalnoj Ekspertizi…');
      const res = await fetch('/api/migration/upload', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Migration-Token': token }, body: text });
      let j = null; try { j = await res.json(); } catch (e) {}
      if (!res.ok || !j || !j.ok) throw new Error((j && j.error && j.error.message) || ('Prenos nije uspeo (HTTP ' + res.status + ').'));
      if (String(j.sha256).toLowerCase() !== expectedRaw.toLowerCase()) throw new Error('Kontrolni hash uploada se ne poklapa.');
      setMsg('Podaci su poslati u Ekspertizu. Vratite se u WebView2 prozor i kliknite „Uvezi primljene podatke u WebView2“. Originalni podaci u ovom pregledaču nisu menjani.');
      $('btnUpload').disabled = true;
    } catch (e) { setError(e); $('btnUpload').disabled = false; }
  }

  // ---------- target page ----------
  async function apiStatus() {
    const res = await fetch('/api/migration/status', { cache: 'no-store', headers: { 'X-Migration-Token': token } });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.ok) throw new Error((j && j.error && j.error.message) || ('Status migracije nije dostupan (HTTP ' + res.status + ').'));
    return j;
  }
  async function apiComplete(body) {
    const res = await fetch('/api/migration/complete', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Migration-Token': token }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.ok) throw new Error((j && j.error && j.error.message) || ('Potvrda migracije nije uspela (HTTP ' + res.status + ').'));
    return j;
  }
  async function targetIsEmpty() {
    const st = await EkspertizaDB.stats();
    return st.keys === 0 && st.photoRecords === 0 && st.backups === 0;
  }
  async function openSourcePage() {
    setError(null);
    const res = await fetch('/api/migration/open-source', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Migration-Token': token }, body: '{}' });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.ok) throw new Error((j && j.error && j.error.message) || 'Nije moguće otvoriti stari pregledač.');
    setMsg('Otvoren je podrazumevani pregledač. U njemu kliknite „Pripremi podatke za prenos“ i „Pošalji podatke u Ekspertizu“, pa se vratite ovde.');
  }
  async function skipMigration(options) {
    await apiComplete({ skipped: true, ...(options || {}) });
    if (!(options && options.navigate === false)) location.replace(appUrl());
  }
  async function importStores(stores, opts) {
    const sourceSummary = await summarize(stores);
    const empty = await targetIsEmpty();
    if (!empty) throw new Error('WebView2 profil već sadrži podatke; prenos u njega nije dozvoljen bez prethodne provere.');
    const before = await readRawStores();
    try {
      await EkspertizaDB.importMigrationStores(stores);
      const after = await readRawStores();
      const afterSummary = await summarize(after);
      if (afterSummary.digest !== sourceSummary.digest) throw new Error('SHA-256 svih podataka posle uvoza se ne poklapa sa izvorom.');
      ['kvEntries', 'orders', 'historySnapshots', 'photoRecords', 'photoItems', 'photoBytes', 'backupRecords'].forEach((k) => {
        if (afterSummary[k] !== sourceSummary[k]) throw new Error('Ne poklapa se brojač „' + k + '“ posle uvoza.');
      });
      return { summary: afterSummary, before };
    } catch (e) {
      try { await EkspertizaDB.importMigrationStores(before); } catch (e2) { console.warn('Rollback migracije nije uspeo:', e2); }
      throw e;
    }
  }
  async function readPendingPayload() {
    const st = await apiStatus();
    if (!st.pending) throw new Error('Nema spremnih podataka za prenos.');
    const res = await fetch('/api/migration/download', { cache: 'no-store', headers: { 'X-Migration-Token': token } });
    if (!res.ok) throw new Error('Preuzimanje migration paketa nije uspelo (HTTP ' + res.status + ').');
    const buf = await res.arrayBuffer();
    const rawHash = await sha256Bytes(buf);
    if (st.pendingSha256 && rawHash.toLowerCase() !== String(st.pendingSha256).toLowerCase()) throw new Error('SHA-256 preuzetog paketa se ne poklapa sa serverom.');
    let payload;
    try { payload = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { throw new Error('Migration paket nije ispravan JSON.'); }
    if (!payload || payload.format !== 'ekspertiza-webview2-migration' || payload.version !== 1 || !payload.stores)
      throw new Error('Nepoznat format migration paketa.');
    const stores = normStores(payload.stores);
    const check = EkspertizaDB.validateSnapshot({ format: 'ekspertiza-backup', version: 5, photosIncluded: true, kv: stores.kv, photos: stores.photos });
    if (!check.ok) throw new Error('Izvor nema ispravan snapshot: ' + check.errors.join(' '));
    return { st, rawHash, stores };
  }
  async function importPending(opts) {
    opts = opts || {};
    if (opts.navigate === false) state.noRedirect = true;
    setError(null); setMsg('Preuzimam podatke iz lokalne Ekspertize…');
    const pending = await readPendingPayload();
    const rawHash = pending.rawHash, stores = pending.stores;
    const imported = await importStores(stores);
    try {
      await apiComplete({ skipped: false, sourceSha256: rawHash, summary: imported.summary });
    } catch (e) {
      try { await EkspertizaDB.importMigrationStores(imported.before); } catch (e2) { console.warn('Rollback migracije nije uspeo:', e2); }
      throw e;
    }
    renderSummary($('targetSummary'), imported.summary);
    setMsg('Prenos je potvrđen. SHA-256 svih podataka, brojevi zapisa, fotografije i rezervne kopije se poklapaju. Originalni podaci u starom pregledaču nisu dirani.');
    if (!(opts.navigate === false)) location.replace(appUrl());
    return imported.summary;
  }
  async function verifyExistingPending(opts) {
    opts = opts || {};
    if (opts.navigate === false) state.noRedirect = true;
    setError(null); setMsg('Proveravam prekinuti prenos bez menjanja podataka…');
    const pending = await readPendingPayload();
    if (await targetIsEmpty()) throw new Error('WebView2 profil je prazan; potreban je uvoz, ne provera.');
    const sourceSummary = await summarize(pending.stores);
    const targetStores = await readRawStores();
    const targetSummary = await summarize(targetStores);
    const keys = ['kvEntries', 'orders', 'historySnapshots', 'photoRecords', 'photoItems', 'photoBytes', 'backupRecords'];
    if (targetSummary.digest !== sourceSummary.digest || keys.some((k) => targetSummary[k] !== sourceSummary[k]))
      throw new Error('Podaci u WebView2 profilu se ne poklapaju sa prekinutim prenosom; ništa nije menjano.');
    await apiComplete({ skipped: false, sourceSha256: pending.rawHash, summary: targetSummary });
    renderSummary($('targetSummary'), targetSummary);
    setMsg('Prekinuti prenos je pronađen i verifikovan u celosti; ništa nije duplirano niti ponovo upisivano.');
    if (!(opts.navigate === false)) location.replace(appUrl());
    return targetSummary;
  }
  async function recoverPending(opts) {
    const st = await apiStatus();
    if (st.completed) return { completed: true };
    if (!st.pending) return { completed: false, pending: false };
    if (await targetIsEmpty()) return { completed: false, pending: true, mode: 'import', summary: await importPending(opts) };
    return { completed: false, pending: true, mode: 'verify', summary: await verifyExistingPending(opts) };
  }
  async function importManualFile(file) {
    setError(null);
    const text = await file.text();
    let payload;
    try { payload = JSON.parse(text); } catch (e) { throw new Error('Fajl nije ispravan JSON.'); }
    if (payload && payload.format === 'ekspertiza-webview2-migration' && payload.version === 1 && payload.stores) {
      const stores = normStores(payload.stores);
      const check = EkspertizaDB.validateSnapshot({ format: 'ekspertiza-backup', version: 5, photosIncluded: true, kv: stores.kv, photos: stores.photos });
      if (!check.ok) throw new Error('Neispravan backup: ' + check.errors.join(' '));
      const imported = await importStores(stores);
      try { await apiComplete({ skipped: false, manual: true, summary: imported.summary }); }
      catch (e) { try { await EkspertizaDB.importMigrationStores(imported.before); } catch (e2) { console.warn('Rollback migracije nije uspeo:', e2); } throw e; }
      renderSummary($('targetSummary'), imported.summary);
      setMsg('Ručni uvoz je verifikovan. Aplikacija se pokreće.');
      location.replace(appUrl());
      return;
    }
    if (payload && payload.format === 'ekspertiza-backup') {
      const check = EkspertizaDB.validateSnapshot(payload);
      if (!check.ok) throw new Error('Neispravan backup: ' + check.errors.join(' '));
      if (!(await targetIsEmpty())) throw new Error('WebView2 profil već sadrži podatke.');
      const before = await readRawStores();
      await EkspertizaDB.saveImportedBackup(payload);
      const summary = await summarize(await readRawStores());
      renderSummary($('targetSummary'), summary);
      try { await apiComplete({ skipped: false, manual: true, summary }); }
      catch (e) { try { await EkspertizaDB.importMigrationStores(before); } catch (e2) { console.warn('Rollback migracije nije uspeo:', e2); } throw e; }
      setMsg('Stari backup je uvezen. Aplikacija se pokreće.');
      location.replace(appUrl());
      return;
    }
    throw new Error('Fajl nije prepoznat kao Ekspertiza migration ili backup paket.');
  }
  async function refreshTarget() {
    if (mode !== 'target' || state.busy || state.noRedirect) return;
    try {
      const st = await apiStatus();
      if (st.completed) { location.replace(appUrl()); return; }
      const empty = await targetIsEmpty();
      if (!empty) {
        hide('btnOpenSource'); hide('btnSkip'); show('btnContinueExisting');
        if (st.pending) {
          show('btnImport');
          $('btnImport').disabled = false;
          $('btnImport').textContent = 'Proveri i dovrši prekinuti prenos';
          setMsg('Pronađen je prekinuti prenos i postojeći podaci u WebView2 profilu. Kliknite „Proveri i dovrši prekinuti prenos“ — podaci se neće duplirati niti prepisati ako se digest ne poklapa.');
        } else {
          hide('btnImport');
          setMsg('WebView2 profil već sadrži lokalne podatke. Automatski prenos je zaustavljen da ne bi ništa prepisao.');
        }
        return;
      }
      $('btnImport').textContent = 'Uvezi primljene podatke u WebView2';
      if (st.pending) {
        show('btnImport'); show('btnOpenSource');
        $('btnImport').disabled = false;
        setMsg('Primljeni su podaci iz starog pregledača (' + st.pendingBytes + ' bajtova). Kliknite „Uvezi primljene podatke u WebView2“ za verifikaciju i uvoz.');
      } else {
        hide('btnImport');
        if ($('btnOpenSource')) $('btnOpenSource').disabled = false;
      }
    } catch (e) { setError(e); }
  }
  function startTargetPolling() {
    if (state.polling) return;
    state.polling = setInterval(() => { refreshTarget(); }, 1200);
  }

  async function init() {
    if (!mode || !token) {
      $('title').textContent = 'Ekspertiza — prenos podataka';
      $('intro').textContent = 'Ova stranica je otvorena bez migracione sesije. Otvorite je iz Ekspertize.';
      return;
    }
    if (mode === 'source') {
      show('sourceSection');
      $('title').textContent = 'Ekspertiza — izvor podataka';
      $('btnPrepare').onclick = prepareSource;
      $('btnUpload').onclick = uploadSource;
      return;
    }
    show('targetSection');
    $('title').textContent = 'Ekspertiza — uvoz podataka u WebView2';
    $('btnOpenSource').onclick = () => openSourcePage().catch(setError);
    $('btnImport').onclick = () => { state.busy = true; recoverPending().catch((e) => { state.busy = false; setError(e); }); };
    let skipArmed = false;
    $('btnSkip').onclick = () => {
      if (!skipArmed) {
        skipArmed = true;
        $('btnSkip').textContent = 'Potvrdi preskakanje (podaci u starom pregledaču ostaju sačuvani)';
        setMsg('Kliknite ponovo da potvrdite preskakanje prenosa. Podaci u starom pregledaču ostaju sačuvani i mogu se kasnije preneti preko backup-a ili novog pokretanja.');
        return;
      }
      state.busy = true;
      skipMigration().catch((e) => { state.busy = false; skipArmed = false; $('btnSkip').textContent = 'Preskoči i pokreni praznu aplikaciju'; setError(e); });
    };
    $('btnContinueExisting').onclick = () => { state.busy = true; skipMigration({ existing: true }).catch((e) => { state.busy = false; setError(e); }); };
    $('fileImport').onchange = (e) => {
      const f = e.target.files && e.target.files[0]; e.target.value = '';
      if (!f) return;
      state.busy = true; importManualFile(f).catch((e) => { state.busy = false; setError(e); });
    };
    try {
      await EkspertizaDB.init();
      await refreshTarget();
      startTargetPolling();
    } catch (e) { setError(e); }
  }
  window.MigrationPage = { importPending, verifyExistingPending, recoverPending, importManualFile, openSourcePage, skipMigration, summarize, readRawStores, refreshTarget };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
