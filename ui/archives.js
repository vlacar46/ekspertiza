'use strict';
/* v5.4.0 ARHIVA UI: annual archives list, rollover preview/confirm/decline, progress/cancel,
   dashboard year filter population and history/archive warnings. */
(function () {
  const $ = (id) => document.getElementById(id);
  let previewRes = null;
  let wired = false;
  let refreshPromise = null, refreshQueued = null;
  let lastExpiry = null;
  let lastExpiryFetch = 0;
  let loadingRetention = false;

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function annual() { return window.Ekspertiza && Ekspertiza.storage && Ekspertiza.storage.annual; }
  async function launcherApi(path, opts) {
    let tok = '';
    try { tok = sessionStorage.getItem('eksp_backup_token') || ''; } catch (e) {}
    if (!tok) throw new Error('Launcher sesija nije dostupna.');
    const init = Object.assign({ cache: 'no-store' }, opts || {});
    init.headers = Object.assign({ 'X-Backup-Token': tok }, init.headers || {});
    const res = await fetch(path, init);
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || j.ok === false) throw new Error((j && j.error && j.error.message) || ('HTTP ' + res.status));
    return j;
  }
  function activeLauncher() { try { return !!(window.EkspertizaBackupAgent && EkspertizaBackupAgent.launcherActive && EkspertizaBackupAgent.launcherActive()); } catch (e) { return false; } }

  function renderWarnings() {
    const el = $('archWarnings');
    if (!el) return;
    const A = annual();
    const msgs = [];
    let histLen = 0;
    try { histLen = EkspertizaDB.peekLocal('istorija_ekspertiza', []).length; } catch (e) {}
    if (histLen >= 45000) msgs.push('Istorija ima ' + histLen + ' zapisa (prag 45.000/50.000) - razmotrite arhiviranje godine ili izvoz; zapisi se ne brišu automatski.');
    if (lastExpiry) {
      const ec = Number(lastExpiry.expiredCount || (lastExpiry.expired || []).length || 0);
      const mc = Number(lastExpiry.missingCount || (lastExpiry.missing || []).length || 0);
      const cc = Number(lastExpiry.corruptCount || (lastExpiry.corrupt || []).length || 0);
      if (ec > 0) msgs.push(ec + ' arhiva/backup je isteklo (EXPIRED) - fajlovi ostaju sačuvani; izvoz i eksplicitno brisanje su dostupni u ARHIVI. Ništa se ne briše automatski.');
      if (mc > 0) msgs.push(mc + ' arhivskih fajlova nedostaje na disku (MISSING).');
      if (cc > 0) msgs.push(cc + ' arhivskih fajlova je oštećeno (CORRUPT) - proverite backup i izvezite kopiju.');
    }
    if (!msgs.length) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.innerHTML = msgs.map(m => '<div class="archwarnline">' + m.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])) + '</div>').join('');
  }

  function renderRestored() {
    const el = $('archRestored');
    if (!el) return;
    const A = annual();
    let keys = [];
    try { keys = A ? A.getRestoredKeys() : []; } catch (e) {}
    if (!keys.length) { el.innerHTML = ''; el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<h4>Vraćeni iz arhive (' + keys.length + ')</h4><div class="archrestored-list">' + keys.map(k => '<span class="archtag">' + String(k).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])) + '</span>').join(' ') + '</div>';
  }

  async function doRefresh() {
      if (activeLauncher() && window.Ekspertiza && EK.storage && EK.storage.expiry) {
        try { lastExpiry = await EK.storage.expiry.report({ verify: true }); lastExpiryFetch = Date.now(); } catch (e) {}
      }
      const expStatus = {};
      if (lastExpiry && Array.isArray(lastExpiry.items)) for (const it of lastExpiry.items) expStatus[it.fileId || it.archiveId] = it;
      const listEl = $('archList');
      if (listEl) {
        let archives = [];
        let source = 'local';
        if (activeLauncher()) {
          try {
            const r = await launcherApi('/api/archive/list');
            archives = Array.isArray(r.archives) ? r.archives : [];
            source = 'launcher';
          } catch (e) { source = 'local'; }
        }
        if (source === 'local') {
          try { const idx = annual() ? annual().getArchiveIndex() : null; archives = idx && Array.isArray(idx.archives) ? idx.archives.map(a => Object.assign({ year: a.year, kind: 'annual-archive', category: 'annual-archive', slot: String(a.year), status: a.status || 'active' }, a)) : []; } catch (e) {}
        }
        if (!archives.length) listEl.innerHTML = '<p class="mute">Nema sačuvanih godišnjih arhiva.</p>';
        else {
          listEl.innerHTML = '<h4>Arhive</h4>' + archives.slice().sort((a, b) => Number(b.year || 0) - Number(a.year || 0) || String(a.fileName || '').localeCompare(String(b.fileName || ''))).map(a => {
            const cnt = a.counts || {};
            const id = String(a.archiveId || a.fileId || a.fileName || '');
            const ex = expStatus[id];
            const status = String((ex && ex.status) || a.status || 'active');
            const year = a.year != null ? a.year : (a.slot || '');
            const ret = a.retention || {};
            const expText = ret.expiresAt ? (' • ističe ' + String(ret.expiresAt).slice(0, 10)) : (ret.permanent ? ' • trajno' : '');
            return '<div class="architem" data-archive-id="' + id + '" data-archive-status="' + status + '">' +
              '<b>' + String(a.fileName || '') + '</b> <small class="mute">' + String(year || '') + ' • deo ' + (a.part || a.archivePart || 1) + ' • ' + fmtSize(a.size) + ' • ' + status + expText + '</small>' +
              '<div class="mute">Naloga: ' + (cnt.orders || 0) + ' • dokumenata/istorije: ' + (cnt.historySnapshots || 0) + ' • fotografija: ' + (cnt.photos || 0) + '</div>' +
              '<div class="bk"><button type="button" data-export-archive="' + id + '" data-export-name="' + String(a.fileName || '').replace(/"/g, '&quot;') + '">Izvezi kopiju</button>' +
              ((status === 'expired' || status === 'permanent' || status === 'corrupt') ? '<button type="button" data-delete-archive="' + id + '">' + (status === 'expired' ? 'Obriši isteklo (potvrda)' : status === 'permanent' ? 'Obriši permanent (potvrda)' : 'Ukloni oštećeno') + '</button>' : '') +
              (year !== '' ? '<button type="button" data-merge-year="' + String(year) + '">Vrati sve u bazu (MERGE)</button>' : '') + '</div>' +
              '</div>';
          }).join('');
        }
        if (activeLauncher()) {
          try {
            const all = await launcherApi('/api/archive/list');
            const backups = (all.backups || []).filter(b => b && b.scope === 'full-backup' && b.kind === 'backup');
            if (backups.length) {
              listEl.innerHTML += '<h4>Backup-i (.ekpz)</h4>' + backups.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 30).map(b => {
                const cnt = b.counts || {};
                const bid = String(b.fileId || b.archiveId || '');
                const bex = expStatus[bid];
                const bstatus = String((bex && bex.status) || b.status || 'active');
                return '<div class="architem" data-backup-id="' + bid + '" data-archive-status="' + bstatus + '"><b>' + String(b.fileName || '') + '</b> <small class="mute">' + String(b.category || '') + ' • ' + fmtSize(b.size) + ' • ' + String(b.createdAt || '').slice(0, 10) + (b.photosIncluded ? ' • sa fotografijama' : ' • bez fotografija (fotografije ostaju pri povratku)') + ' • ' + bstatus + '</small>' +
                  '<div class="mute">Naloga: ' + (cnt.orders || 0) + ' • kv: ' + (cnt.kvEntries || 0) + ' • fotografija: ' + (cnt.photos || 0) + '</div>' +
                  '<div class="bk"><button type="button" data-restore-backup="' + bid + '">Vrati ovaj backup</button><button type="button" data-export-archive="' + bid + '" data-export-name="' + String(b.fileName || '').replace(/"/g, '&quot;') + '">Izvezi kopiju</button>' +
                  ((bstatus === 'expired' || bstatus === 'corrupt') ? '<button type="button" data-delete-archive="' + bid + '">Obriši (potvrda)</button>' : '') + '</div></div>';
              }).join('');
            }
          } catch (e) {}
        }
        // populate year select in dialog from current year-1 down 10 years
        const sel = $('archYear');
        if (sel) {
          const cur = new Date().getFullYear();
          const keep = sel.value;
          const years = [];
          for (let y = cur - 1; y >= cur - 12; y--) years.push(String(y));
          try { for (const p of (previewRes && previewRes.plans) || []) if (!years.includes(String(p.year))) years.push(String(p.year)); } catch (e) {}
          years.sort((a, b) => +b - +a);
          sel.innerHTML = '<option value="">Sve starije godine</option>' + years.map(y => '<option value="' + y + '">' + y + '</option>').join('');
          if (years.includes(keep)) sel.value = keep;
        }
      }
      if (activeLauncher()) {
        try {
          const st = await launcherApi('/api/archive/status');
          const rr = st.retention || {};
          const ap = $('archPermanent'), ay = $('archRetentionYears');
          if (ap) ap.checked = !!rr.permanent;
          if (ay) ay.value = rr.years || 5;
        } catch (e) {}
      }
      renderWarnings();
      renderRestored();
  }
  // Coalesce concurrent refresh calls and guarantee a fresh run after the current one.
  function refresh() {
    if (!refreshPromise) {
      refreshPromise = doRefresh().finally(() => { refreshPromise = null; });
      return refreshPromise;
    }
    if (!refreshQueued) {
      refreshQueued = refreshPromise.catch(() => {}).then(() => {
        refreshQueued = null;
        return refresh();
      });
    }
    return refreshQueued;
  }

  function renderPreview(res, opts) {
    const el = $('archPreview');
    if (!el) return;
    if (!res || !res.plans || !res.plans.length) {
      el.hidden = false;
      el.innerHTML = '<p class="mute">Nema kandidata za arhiviranje. Svi zatvoreni nalozi starijih godina su već arhivirani ili nema zatvorenih naloga.</p><div class="dact"><button type="button" id="archPreviewClose">U redu</button></div>';
      const b = $('archPreviewClose'); if (b) b.onclick = () => { el.hidden = true; };
      return;
    }
    const parts = res.plans.map(p => {
      const la = p.leftActive || {};
      const amb = (la.ambiguous || []);
      return '<div class="archplan" data-year="' + p.year + '">' +
        '<h4>Godina ' + p.year + ' - ' + p.orders.length + ' naloga</h4>' +
        '<div>Naloga: <b>' + p.counts.orders + '</b> • obrada istorije: ' + p.counts.historySnapshots + ' • fotografija: ' + p.counts.photos + ' • raw procena: ' + fmtSize(p.rawBytesEstimate) + '</div>' +
        '<div class="mute">Odredište: &lt;backupDir&gt;/Archives/' + p.year + '/ • arhivirani podaci se uklanjaju iz aktivne baze tek posle pune validacije arhive.</div>' +
        '<div class="mute">Ostaju aktivni: otvoreni/parcijalni ' + (la.open || 0) + ' • raniji otvoreni ' + ((la.olderOpen || []).length) + ' • ambiguous ' + amb.length + ((amb.length) ? ' (' + amb.slice(0, 10).join(', ') + (amb.length > 10 ? '…' : '') + ')' : '') + ' • vraćeni iz arhive ' + ((la.restored || []).length) + '</div>' +
        '</div>';
    }).join('');
    el.hidden = false;
    el.innerHTML = (opts && opts.first ? '<p><b>Prvo godišnje arhiviranje:</b> pregledajte plan i potvrdite. Bez potvrde nema izmena u bazi.</p>' : '') + (opts && opts.auto ? '<p><b>Automatsko godišnje arhiviranje:</b> biće izvršeno bez blokirajućeg dijaloga.</p>' : '') + parts +
      '<div class="dact"><button type="button" id="archDeclineBtn">Otkaži</button><button type="button" id="archConfirmBtn" class="pri">Potvrdi arhiviranje</button></div>';
    const cb = $('archConfirmBtn');
    if (cb) cb.onclick = () => doConfirm();
    const db = $('archDeclineBtn');
    if (db) db.onclick = () => doDecline();
  }

  function showPreview(res, opts) {
    previewRes = res;
    const dlg = $('dArchive');
    if (dlg && !dlg.open) { try { dlg.showModal(); } catch (e) {} }
    renderPreview(res, opts);
    refresh();
    return true;
  }

  async function doConfirm() {
    const A = annual();
    if (!A) return;
    const el = $('archPreview');
    const btn = $('archConfirmBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await A.confirmPreview();
      previewRes = null;
      if (el) { el.hidden = false; el.innerHTML = '<p class="mute">Arhiviranje je završeno.</p>'; }
      await refresh();
      try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
      return res;
    } catch (e) {
      if (el) el.innerHTML += '<p class="archwarnline">Arhiviranje nije uspelo: ' + String(e && e.message || e).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])) + '</p>';
      if (btn) btn.disabled = false;
      try { if (typeof toast === 'function') toast('Arhiviranje nije uspelo: ' + (e && e.message || e)); } catch (ignore) {}
      throw e;
    }
  }
  async function doDecline() {
    const A = annual();
    if (!A) return;
    try { await A.declinePreview(); }
    catch (e) {
      try { if (typeof toast === 'function') toast('Odbijanje arhiviranja nije sačuvano: ' + ((e && e.message) || e)); } catch (ignore) {}
      return;
    }
    previewRes = null;
    const el = $('archPreview'); if (el) el.hidden = true;
    const dlg = $('dArchive'); if (dlg && dlg.open) dlg.close();
    try { if (typeof toast === 'function') toast('Arhiviranje je odbijeno; podaci nisu menjani.'); } catch (e) {}
    await refresh();
  }
  async function planNow() {
    const A = annual();
    if (!A) return;
    const sel = $('archYear');
    const year = sel && sel.value ? +sel.value : null;
    if (!activeLauncher()) {
      try { if (typeof toast === 'function') toast('Arhiviranje .ekpz zahteva launcher (nije dostupno u x.bat/offline režimu).'); } catch (e) {}
      return;
    }
    try {
      const res = await A.buildPreview({ year });
      showPreview(res, { first: false });
    } catch (e) {
      try { if (typeof toast === 'function') toast('Plan arhiviranja nije dostupan: ' + (e && e.message || e)); } catch (ignore) {}
    }
  }
  async function cancelRun() {
    const A = annual();
    if (!A) return;
    const ok = await A.cancelActive();
    if (!ok) { try { if (typeof toast === 'function') toast('Nema aktivne arhivske operacije za prekid.'); } catch (e) {} }
  }

  function populateDashboardYears(all) {
    const sel = $('dYear');
    const A = annual();
    if (!sel || !A) return;
    const years = new Set();
    for (const o of all || []) {
      try {
        const info = A.orderYearInfo(o.key, o.nal || null, o.snaps || []);
        if (info && info.year) years.add(String(info.year));
      } catch (e) {}
    }
    const keep = sel.value;
    const list = Array.from(years).sort((a, b) => +b - +a);
    sel.innerHTML = '<option value="">Sve godine</option>' + list.map(y => '<option value="' + y + '">' + y + '</option>').join('');
    if (list.includes(keep)) sel.value = keep; else sel.value = '';
  }

  function updateDashboardBanner() {
    const banner = $('archiveBanner');
    let histLen = 0;
    try { histLen = EkspertizaDB.peekLocal('istorija_ekspertiza', []).length; } catch (e) {}
    const msgs = [];
    if (histLen >= 50000) msgs.push('Istorija ima ' + histLen + ' zapisa (preko 50.000) - arhivirajte godinu ili izvezite backup; zapisi se ne brišu automatski.');
    else if (histLen >= 45000) msgs.push('Istorija ima ' + histLen + ' zapisa (prag 45.000/50.000) - razmotrite arhiviranje godine ili izvoz.');
    if (lastExpiry) {
      const ec = Number(lastExpiry.expiredCount || (lastExpiry.expired || []).length || 0);
      const mc = Number(lastExpiry.missingCount || (lastExpiry.missing || []).length || 0);
      const cc = Number(lastExpiry.corruptCount || (lastExpiry.corrupt || []).length || 0);
      if (ec > 0) msgs.push(ec + ' arhiva je isteklo (EXPIRED) - fajlovi ostaju sačuvani; izvoz i eksplicitno brisanje su u ARHIVI. Ništa se ne briše automatski.');
      if (mc > 0) msgs.push(mc + ' arhivskih fajlova nedostaje na disku (MISSING).');
      if (cc > 0) msgs.push(cc + ' arhivskih fajlova je oštećeno (CORRUPT) - proverite backup i izvezite kopiju.');
    }
    if (banner) {
      if (!msgs.length) { banner.hidden = true; banner.innerHTML = ''; }
      else { banner.hidden = false; banner.innerHTML = msgs.map(m => '<div class="archwarnline">' + m + '</div>').join(''); }
    }
  }
  async function refreshExpiryForBanner(force) {
    const E = window.Ekspertiza && EK.storage && EK.storage.expiry;
    if (!E) return;
    const now = Date.now();
    if (!force && now - lastExpiryFetch < 5000) return;
    lastExpiryFetch = now;
    try { lastExpiry = await E.report({ verify: false }); } catch (e) {}
    updateDashboardBanner();
    renderWarnings();
  }
  function onDashboardRender(all) {
    updateDashboardBanner();
    populateDashboardYears(all);
    refreshExpiryForBanner(false);
  }

  const archAsk = async (opts, fallbackMsg) => {
    const ux = window.Ekspertiza && EK.ui && EK.ui.ux;
    if (ux && typeof ux.confirmAsync === 'function') return await ux.confirmAsync(opts, document.activeElement);
    return confirm(fallbackMsg || opts.message || opts.title);
  };
  async function deleteArchiveUI(fileId) {
    const E = window.Ekspertiza && EK.storage && EK.storage.expiry;
    if (!E) return;
    const item = (lastExpiry && Array.isArray(lastExpiry.items) ? lastExpiry.items : []).find(x => x && (x.fileId === fileId || x.archiveId === fileId));
    const ret = item && item.retention ? item.retention : {};
    const permanent = ret.permanent === true;
    const name = item ? item.fileName : fileId;
    const delMsg = 'Eksplicitno brisanje arhive "' + name + '"? Fajl se trajno uklanja sa diska. Original se ne može vratiti.';
    if (!(await archAsk({ title: 'Obrisati arhivu?', message: delMsg, confirmLabel: 'Obriši arhivu', cancelLabel: 'Otkaži' }, delMsg))) return;
    let permConfirmed = false;
    if (permanent) {
      const permMsg = 'PERMANENT arhiva (trajno čuvanje): potvrdite JOŠ JEDNOM da trajno obrišete "' + name + '"?';
      if (!(await archAsk({ title: 'Trajno obrisati permanent arhivu?', message: permMsg, confirmLabel: 'Trajno obriši', cancelLabel: 'Otkaži' }, permMsg))) return;
      permConfirmed = true;
    }
    try {
      await E.deleteArchive(fileId, { confirmed: true, permanentConfirmed: permConfirmed });
      try { if (typeof toast === 'function') toast('Arhiva je obrisana.'); } catch (e) {}
      await refresh();
      try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
    } catch (e) {
      try { if (typeof toast === 'function') toast('Brisanje nije uspelo: ' + (e && e.message || e)); } catch (ignore) {}
      await refresh();
    }
  }

  async function showMergePreview(year) {
    const R = window.Ekspertiza && EK.storage && EK.storage.restore;
    const el = $('archPreview');
    if (!R) return;
    try {
      const r = await R.inspectAnnualMerge({ year: +year });
      const p = r.plan;
      const conflicts = p.conflicts || [];
      const html = '<div class="archplan"><h4>Vracanje svih arhiviranih naloga za ' + String(year) + ' (MERGE)</h4>' +
        '<div>Arhiva: ' + (p.archives || []).map(a => a.fileName || a.fileId).join(', ') + '</div>' +
        '<div>Naloga u arhivi: <b>' + (p.orderKeys || []).length + '</b> • konflikata u aktivnoj bazi: <b>' + conflicts.length + '</b></div>' +
        (conflicts.length
          ? '<p class="mute">Podrazumevano se konfliktni nalozi PRESKACU (aktivni podaci ostaju netaknuti). Za zamenu aktivnog zapisa arhivskim oznacite polje ispod za taj nalog - arhiva se ne menja.</p>' +
            conflicts.map(c => '<label class="chk"><input type="checkbox" data-overwrite-conflict="' + String(c.key).replace(/"/g, '&quot;') + '"> Zameni aktivni arhivskim za nalog <b>' + String(c.key) + '</b> <small class="mute">(' + (c.reasons || []).join(', ') + ')</small></label>').join('')
          : '<p class="mute">Nema konflikata; svi nalozi se mogu bezbedno uvesti.</p>') +
        '<div class="dact"><button type="button" id="archMergeCancelBtn">Otkaži</button><button type="button" id="archMergeExecBtn" class="pri">Uvezi u bazu (MERGE)</button></div></div>';
      el.hidden = false;
      el.innerHTML = html;
      $('archMergeCancelBtn').onclick = () => { el.hidden = true; };
      $('archMergeExecBtn').onclick = async () => {
        const over = Array.from(el.querySelectorAll('[data-overwrite-conflict]')).filter(x => x.checked).map(x => x.getAttribute('data-overwrite-conflict'));
        const btn = $('archMergeExecBtn'); if (btn) btn.disabled = true;
        try {
          const res = await R.executeAnnualMerge(r._plan, { confirmed: true, overwriteKeys: over });
          if (btn) btn.disabled = false;
          el.innerHTML = '<div class="archplan"><h4>MERGE završen</h4><p>Uvezeno naloga: <b>' + ((res.appliedKeys || []).length) + '</b> • preskočeno zbog konflikata: <b>' + ((res.skippedConflicts || []).length) + '</b>.</p><p class="mute">' + ((res.skippedConflicts || []).length ? 'Preskočeni: ' + res.skippedConflicts.map(c => c.key).join(', ') : '') + '</p></div>';
          try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
          await refresh();
        } catch (e) {
          if (btn) btn.disabled = false;
          el.innerHTML += '<p class="archwarnline">MERGE nije uspeo: ' + String(e && e.message || e) + '</p>';
          try { if (typeof toast === 'function') toast('MERGE nije uspeo: ' + (e && e.message || e)); } catch (ignore) {}
        }
      };
    } catch (e) {
      if (el) { el.hidden = false; el.innerHTML = '<p class="archwarnline">Plan vracanja nije dostupan: ' + String(e && e.message || e) + '</p>'; }
    }
  }

  async function restoreBackupFileId(fileId) {
    const R = window.Ekspertiza && EK.storage && EK.storage.restore;
    if (!R) return;
    const msg = 'Vracanje ovog backup-a zamenjuje sve trenutne podatke (fotografije ostaju netaknute ako backup nema fotografije). Pre primene se pravi sigurnosna kopija. Nastaviti?';
    if (!(await archAsk({ title: 'Vratiti backup?', message: msg, confirmLabel: 'Vrati backup', cancelLabel: 'Otkaži' }, msg))) return;
    try {
      const res = await R.restoreFullFromFileId(fileId);
      try { if (typeof toast === 'function') toast('Backup je vracen (' + res.kvEntries + ' kv zapisa).'); } catch (e) {}
      setTimeout(function () { try { location.reload(); } catch (e) {} }, 400);
    } catch (e) { try { if (typeof toast === 'function') toast('Backup nije vracen: ' + (e && e.message || e)); } catch (ignore) {} }
  }

  function wire() {
    if (wired) return;
    wired = true;
    const b = $('bArhiva'); if (b) b.onclick = () => open();
    const pb = $('archPlanBtn'); if (pb) pb.onclick = () => planNow();
    const rb = $('archRefreshBtn'); if (rb) rb.onclick = () => { refresh(); const A = annual(); if (A && A.buildPreview) A.buildPreview({}).then(r => { previewRes = r.plans.length ? r : null; }).catch(() => {}); };
    const cb = $('archCancelRun'); if (cb) cb.onclick = () => cancelRun();
    const listEl = $('archList');
    if (listEl) listEl.onclick = async (e) => {
      const exp = e.target.closest('[data-export-archive]');
      if (exp) {
        try {
          const E = window.Ekspertiza && EK.storage && EK.storage.expiry;
          await E.exportArchive(exp.getAttribute('data-export-archive'), exp.getAttribute('data-export-name') || '');
          try { if (typeof toast === 'function') toast('Kopija arhive je izvezena.'); } catch (ignore) {}
        } catch (err) { try { if (typeof toast === 'function') toast('Izvoz nije uspeo: ' + (err && err.message || err)); } catch (ignore) {} }
        return;
      }
      const del = e.target.closest('[data-delete-archive]');
      if (del) { await deleteArchiveUI(del.getAttribute('data-delete-archive')); return; }
      const mb = e.target.closest('[data-merge-year]'); if (mb) { showMergePreview(mb.getAttribute('data-merge-year')); return; }
      const rbk = e.target.closest('[data-restore-backup]'); if (rbk) { restoreBackupFileId(rbk.getAttribute('data-restore-backup')); return; }
    };
    const saveRetention = async () => {
      try {
        const yr = Math.max(1, Math.min(100, Number(($('archRetentionYears') || {}).value) || 5));
        const perm = !!($('archPermanent') && $('archPermanent').checked);
        await EK.storage.expiry.setRetention(yr, perm);
        try { if (typeof toast === 'function') toast('Retention politika je sačuvana.'); } catch (e) {}
        await refresh();
        try { if (typeof renderDash === 'function') renderDash(); } catch (e) {}
      } catch (e) { try { if (typeof toast === 'function') toast('Retention nije sačuvan: ' + (e && e.message || e)); } catch (ignore) {} }
    };
    const ap = $('archPermanent'); if (ap) ap.onchange = () => saveRetention();
    const ay = $('archRetentionYears'); if (ay) ay.onchange = () => saveRetention();
    const A = annual();
    const RR = window.Ekspertiza && EK.storage && EK.storage.restore;
    if (RR && RR.onEvent) {
      RR.onEvent(function (ev) {
        const el = $('archProgress'); if (!el || !ev) return;
        if (ev.type === 'validating' || ev.type === 'validated' || ev.type === 'safety' || ev.type === 'apply' || ev.type === 'merge-safety') {
          el.hidden = false;
          el.textContent = ev.type === 'safety' || ev.type === 'merge-safety' ? (ev.phase === 'start' ? 'Pravljenje sigurnosne kopije…' : 'Sigurnosna kopija spremna.') : (ev.type === 'apply' ? 'Primena podataka u bazu…' : 'Validacija backup-a…');
        } else if (ev.type === 'completed' || ev.type === 'merge-completed') {
          el.hidden = true; el.textContent = '';
        }
      });
    }
    if (A && A.onEvent) {
      A.onEvent(function (ev) {
        const el = $('archProgress');
        const cancel = $('archCancelRun');
        if (!el) return;
        if (!ev) return;
        if (ev.type === 'begin' || ev.type === 'entry' || ev.type === 'finishing') {
          el.hidden = false;
          el.textContent = 'Arhiviranje ' + (ev.year || '') + ': ' + (ev.type === 'entry' ? ('upis ' + (ev.path || '') + ' (' + fmtSize(ev.bytes) + ')') : ev.type === 'finishing' ? 'validacija arhive…' : 'priprema…');
          if (cancel) cancel.hidden = false;
        } else if (ev.type === 'completed' || ev.type === 'canceled') {
          el.hidden = true; el.textContent = '';
          if (cancel) cancel.hidden = true;
        }
      });
    }
  }
  async function open() {
    wire();
    const dlg = $('dArchive');
    if (dlg && !dlg.open) { try { dlg.showModal(); } catch (e) {} }
    await refresh();
  }

  EK.ui = EK.ui || {};
  EK.ui.archives = { init: wire, open, refresh, showPreview, onDashboardRender, planNow, doConfirm, doDecline, cancelRun, renderPreview, deleteArchiveUI, refreshExpiryForBanner, getPreview: () => previewRes };
  if (document.readyState !== 'loading') wire(); else document.addEventListener('DOMContentLoaded', wire);
})();
