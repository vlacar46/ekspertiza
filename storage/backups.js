'use strict';
/* Storage: IndexedDB backup status/create/download/restore UI operations.
   v5.4: when the launcher backup agent is active, manual backup and status use the v5.4 .ekpz
   launcher service (/api/backup/request, /api/archive/status). Pure-browser/x.bat mode keeps the
   legacy in-page v5 JSON IndexedDB backup flow (D-13/D-19). */
function _launcherBackupToken() {
  try { return sessionStorage.getItem('eksp_backup_token') || ''; } catch (e) { return ''; }
}
function _launcherBackupActive() {
  try { return !!(window.EkspertizaBackupAgent && typeof window.EkspertizaBackupAgent.launcherActive === 'function' && window.EkspertizaBackupAgent.launcherActive()); } catch (e) { return false; }
}
async function _launcherBackupApi(path, opts) {
  var token = _launcherBackupToken();
  if (!token) throw new Error('Launcher sesija nije dostupna.');
  opts = opts || {};
  opts.cache = 'no-store';
  opts.headers = Object.assign({ 'X-Backup-Token': token }, opts.headers || {});
  var res = await fetch(path, opts);
  var json = null;
  try { json = await res.json(); } catch (e) {}
  if (!res.ok || !json || json.ok === false) {
    throw new Error((json && json.error && json.error.message) || json.message || ('HTTP ' + res.status));
  }
  return json;
}

let _activeArchiveOpId = '';
async function cancelLauncherBackup() {
  if (!_activeArchiveOpId) return false;
  try {
    await _launcherBackupApi('/api/archive/cancel', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operationId: _activeArchiveOpId })
    });
    toast('Backup je prekinut.');
    _activeArchiveOpId = '';
    await updateBackupInfo();
    return true;
  } catch (e) { toast('Backup nije moguce prekinuti: ' + e.message); return false; }
}
async function updateBackupInfo() {
  const el = $('bkInfo');
  if (!el) return;
  const cancelBtn = $('bkCancel');
  if (_launcherBackupActive()) {
    try {
      const st = await _launcherBackupApi('/api/archive/status', { method: 'GET' });
      const c = st.counts || {};
      const cats = st.categories || {};
      const keepTxt = ['daily', 'weekly', 'monthly'].map(function (k) {
        const s = cats[k] || {};
        return k + ' ' + (c[k] || 0) + '/' + (s.keep || '-');
      }).join(' • ');
      const last = (st.state && st.state.annual && st.state.annual.lastSuccessAtUtc) || '';
      const pend = st.pending ? (' • u toku: ' + (st.pending.category || '')) : '';
      const act = st.activeOperation ? (' • aktivna operacija: ' + (st.activeOperation.phase || '') + ' ' + Math.round((st.activeOperation.processedBytes || 0) / 1024) + ' KB') : '';
      const ex = st.expiryCounts || {};
      const warn = ((ex.expired || 0) > 0 ? (' • EXPIRED: ' + ex.expired + ' (fajlovi ostaju do eksplicitnog brisanja)') : '') +
        ((ex.missing || 0) > 0 ? (' • MISSING: ' + ex.missing) : '') + ((ex.corrupt || 0) > 0 ? (' • CORRUPT: ' + ex.corrupt) : '');
      _activeArchiveOpId = st.activeOperation ? String(st.activeOperation.operationId || '') : '';
      if (cancelBtn) cancelBtn.hidden = !_activeArchiveOpId;
      el.textContent = 'v5.4 .ekpz arhiva • ' + keepTxt + ' • godišnji ' + (c.annual || 0) +
        ' • ručni ' + (c.manual || 0) + ' • safety ' + (c.safety || 0) +
        ' • ukupno ' + (c.backups || 0) + ' automatskih kopija u launcher folderu' + (last ? ' • poslednji: ' + new Date(last).toLocaleString('sr-RS') : '') + pend + act + warn;
      return;
    } catch (e) {
      // fall through to local status if launcher became unavailable
      if (cancelBtn) cancelBtn.hidden = true;
      _activeArchiveOpId = '';
    }
  } else if (cancelBtn) cancelBtn.hidden = true;
  try {
    const [st, list] = await Promise.all([EkspertizaDB.stats(), EkspertizaDB.listBackups()]);
    const last = list[0] && list[0].createdAt;
    let sz = '';
    try { const e = await navigator.storage.estimate(); sz = ` · zauzeto ${(e.usage / 1048576).toFixed(0)} MB`; } catch (e) {}
    const ec = (typeof archiveEntityCounts === 'function') ? archiveEntityCounts() : { orders: 0, documents: 0 };
    el.textContent = `Arhiva: ${ec.orders} naloga · ${ec.documents} dokumenata · ${st.photoCount} fotografija · ${st.backups} automatskih kopija (bez fotografija)${sz}${last ? ' · poslednji backup: ' + new Date(last).toLocaleString('sr-RS') : ''}`;
  } catch (e) { el.textContent = 'Status baze nije dostupan: ' + e.message; }
}

async function exportFullBackup(withPhotos = true) {
  try {
    const snap = await EkspertizaDB.exportSnapshot(withPhotos);
    saveBlob('Ekspertiza-v5-backup' + (withPhotos ? '' : '-bez-fotografija') + '-' + new Date().toISOString().slice(0, 10) + '.json', new Blob([JSON.stringify(snap)], { type: 'application/json' }));
    toast('Kompletan backup je izvezen.');
  } catch (e) { toast('Backup nije izvezen: ' + e.message); }
}

async function restoreFullBackup(file) {
  const R = window.Ekspertiza && EK.storage && EK.storage.restore;
  const ux = () => (window.Ekspertiza && EK.ui && EK.ui.ux) || null;
  const ask = async (opts, fallbackMsg) => {
    const u = ux();
    if (u && typeof u.confirmAsync === 'function') return await u.confirmAsync(opts, document.getElementById('bkRestore'));
    return confirm(fallbackMsg || opts.message || opts.title);
  };
  const isEkpz = /\.ekpz$/i.test(file && file.name || '');
  if (isEkpz) {
    try {
      if (!R || !(await R.hasV54Launcher())) return toast('Vracanje .ekpz arhive zahteva launcher v5.4.');
      const okEkpz = await ask({ title: 'Vratiti .ekpz backup?', message: 'Vracanje .ekpz backup-a zamenjuje sve trenutne podatke. Pre primene bice napravljena sigurnosna kopija. Nastaviti?', confirmLabel: 'Vrati backup', cancelLabel: 'Otkazi' });
      if (!okEkpz) return;
      const token = _launcherBackupToken();
      if (!token) return toast('Launcher sesija nije dostupna.');
      const up = await fetch('/api/archive/import-file', { method: 'POST', cache: 'no-store', headers: { 'X-Backup-Token': token, 'Content-Type': 'application/octet-stream' }, body: file });
      const imp = await up.json().catch(() => null);
      if (!up.ok || !imp || imp.ok === false) throw new Error((imp && imp.error && imp.error.message) || ('HTTP ' + up.status));
      await R.restoreFullFromFileId(imp.fileId || imp.archiveId);
      toast('Backup je vracen.');
      setTimeout(() => location.reload(), 400);
    } catch (e) { toast('Backup nije vracen: ' + (e && e.message || e)); }
    return;
  }
  let snap;
  try { snap = JSON.parse(await file.text()); } catch (e) { return toast('Neispravan backup: ' + e.message); }
  const check = EkspertizaDB.validateSnapshot(snap);
  if (!check.ok) return toast('Neispravan backup: ' + check.errors.join(' '));
  let v54 = false;
  try { v54 = !!(R && await R.hasV54Launcher()); } catch (e) {}
  if (v54) {
    const msg = 'Vracanje backup-a zamenjuje sve trenutne podatke' + (snap.photosIncluded === false ? ' (fotografije ostaju netaknute jer backup nema fotografije)' : ' i fotografije') + '. Pre primene bice napravljena sigurnosna kopija. Nastaviti?';
    if (!(await ask({ title: 'Vratiti backup?', message: msg, confirmLabel: 'Vrati backup', cancelLabel: 'Otkazi' }, msg))) return;
    try {
      await R.restoreFullFromLegacy(snap);
      toast('Backup je vracen.');
      setTimeout(() => location.reload(), 400);
    } catch (e) { toast('Backup nije vracen: ' + (e && e.message || e)); }
    return;
  }
  // legacy/offline flow (old launcher or x.bat browser-only)
  const msgLegacy = 'Vraćanje backup-a zamenjuje sve trenutne podatke i fotografije. Nastaviti?';
  if (!(await ask({ title: 'Vratiti backup?', message: msgLegacy, confirmLabel: 'Vrati backup', cancelLabel: 'Otkaži' }, msgLegacy))) return;
  if (window.EkspertizaCamera) window.EkspertizaCamera.suspend('restore');
  try {
    await EkspertizaDB.saveImportedBackup(snap);
    try { if (window.EkspertizaBackupAgent && typeof window.EkspertizaBackupAgent.notifyRestored === 'function') await window.EkspertizaBackupAgent.notifyRestored(); } catch (ignore) { console.warn('Obavestenje backup agentu nije uspelo:', ignore); }
    toast('Backup je vraćen. Aplikacija će se ponovo učitati.');
    setTimeout(() => location.reload(), 700);
  } catch (e) {
    if (window.EkspertizaCamera) window.EkspertizaCamera.resume();
    toast('Backup nije vraćen: ' + e.message);
  }
}

async function createManualBackup() {
  if (_launcherBackupActive()) {
    try {
      const res = await _launcherBackupApi('/api/backup/request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'manual', includePhotos: true, wait: true })
      });
      toast('Rucni .ekpz backup je sacuvan: ' + (res.fileName || '') + (res.size ? ' (' + Math.round(res.size / 1024) + ' KB)' : ''));
      await updateBackupInfo();
    } catch (e) {
      toast('Backup nije napravljen: ' + e.message);
    }
    return;
  }
  try {
    await EkspertizaDB.autoBackup(true);
    await updateBackupInfo();
    toast('Rezervna kopija je sačuvana u IndexedDB.');
  } catch (e) { toast('Backup nije napravljen: ' + e.message); }
}

EK.storage.backups = { updateBackupInfo, exportFullBackup, restoreFullBackup, createManualBackup, cancelLauncherBackup };
