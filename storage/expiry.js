'use strict';
/* v5.4.0 expiry/permanent/missing/corrupt inspection, export and explicit delete (P5).
   EXPIRED files are never auto-deleted; deletion requires explicit confirmation + audit (server-side). */
(function () {
  const EK = window.Ekspertiza = window.Ekspertiza || {};
  let cachedReport = null;
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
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
  function localReport() {
    const idx = EK.storage && EK.storage.annual ? EK.storage.annual.getArchiveIndex() : null;
    const items = [];
    const now = Date.now();
    for (const a of ((idx && idx.archives) || [])) {
      const ret = a.retention || {};
      let status = a.status || 'active';
      if (ret.permanent === true) status = 'permanent';
      else if (ret.expiresAt && new Date(ret.expiresAt).getTime() <= now) status = 'expired';
      items.push({ fileId: a.archiveId || a.fileId, archiveId: a.archiveId || a.fileId, fileName: a.fileName, scope: 'annual-archive', category: 'annual-archive', year: a.year, part: a.part, size: a.size, status, retention: ret, createdAt: a.createdAt, archiveSha256: a.archiveSha256 });
    }
    return buildReport(items, null);
  }
  function buildReport(items, base) {
    const expired = [], permanent = [], missing = [], corrupt = [];
    for (const it of items) {
      if (it.status === 'expired') expired.push(it);
      else if (it.status === 'permanent') permanent.push(it);
      else if (it.status === 'missing') missing.push(it);
      else if (it.status === 'corrupt') corrupt.push(it);
    }
    return Object.assign({}, base || {}, { items, expired, permanent, missing, corrupt, expiredCount: expired.length, permanentCount: permanent.length, missingCount: missing.length, corruptCount: corrupt.length });
  }
  async function report(opts) {
    const o = opts || {};
    if (!launcherActive()) { cachedReport = localReport(); return cachedReport; }
    const verify = o.verify === true ? '1' : '0';
    const r = await lapi('/api/archive/expiry-report?verify=' + verify);
    cachedReport = r;
    return r;
  }
  async function exportArchive(fileId, fileName) {
    const tok = token();
    if (!tok) throw new Error('Launcher sesija nije dostupna.');
    const res = await fetch('/api/archive/export?fileId=' + encodeURIComponent(fileId), { headers: { 'X-Backup-Token': tok }, cache: 'no-store' });
    if (!res.ok) { let msg = 'HTTP ' + res.status; try { const j = await res.json(); if (j && j.error && j.error.message) msg = j.error.message; } catch (e) {} throw new Error(msg); }
    const blob = await res.blob();
    const name = fileName || 'Ekspertiza-archive.ekpz';
    if (typeof saveBlob === 'function') saveBlob(name, blob); else if (EK.ui && EK.ui.downloads) EK.ui.downloads.saveBlob(name, blob);
    return { ok: true, fileName: name, size: blob.size };
  }
  async function deleteArchive(fileId, opts) {
    const o = opts || {};
    if (!launcherActive()) throw new Error('Launcher sesija nije dostupna.');
    const item = (cachedReport && (cachedReport.items || []).find(x => x.fileId === fileId || x.archiveId === fileId)) || null;
    const isPermanent = !!(item && item.retention && item.retention.permanent === true);
    if (!o.confirmed) throw new Error('Brisanje zahteva eksplicitnu potvrdu.');
    if (isPermanent && !o.permanentConfirmed) throw new Error('Brisanje permanent arhive zahteva posebnu eksplicitnu potvrdu.');
    const r = await lapi('/api/archive/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId, confirmed: true, permanentConfirmed: isPermanent && !!o.permanentConfirmed }) });
    // update local arhiva_indeks_v1 if present
    try {
      const idx = EK.storage && EK.storage.annual ? EK.storage.annual.getArchiveIndex() : null;
      if (idx && Array.isArray(idx.archives)) {
        idx.archives = idx.archives.filter(a => a && a.archiveId !== fileId && a.fileId !== fileId);
        await EkspertizaDB.setLocals([{ key: 'arhiva_indeks_v1', value: idx }]);
        await EkspertizaDB.flush();
        await EkspertizaDB.reloadKvCache();
      }
    } catch (e) {}
    cachedReport = null;
    return r;
  }
  async function setRetention(years, permanent) {
    const body = { retention: { years: Number(years) || 5, permanent: !!permanent } };
    const r = await lapi('/api/archive/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    cachedReport = null;
    return r;
  }
  function getCached() { return cachedReport; }
  EK.storage = EK.storage || {};
  EK.storage.expiry = { report, getCached, exportArchive, deleteArchive, setRetention, localReport };
})();
