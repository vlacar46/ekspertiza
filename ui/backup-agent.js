'use strict';
/* Launcher backup agent: exports the current IndexedDB state with the existing
   EkspertizaDB.exportSnapshot() (same format as manual "Preuzmi backup sa fotografijama")
   and uploads it to the authenticated loopback launcher API.
   Runs only when the launcher provides a per-session #backup=<token> fragment.
   Sends a session heartbeat and an unavailable signal on pagehide so the launcher can
   reliably distinguish an open application session from a closed/missing one.
   It also handles #restore=1 from the launcher restore entry by opening the app's
   existing restore section in Settings (the existing restore code does validation/confirmation). */
(function () {
  var TOKEN_KEY = 'eksp_backup_token';
  var token = '';
  var pageId = '';
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') pageId = window.crypto.randomUUID();
    else pageId = 'page-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  } catch (e) {
    pageId = 'page-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }
  var restoreRequested = false;
  var paused = false;
  var busy = false;
  var polling = false;
  var heartbeatBusy = false;
  var started = false;
  var restoreHandled = false;
  var launcherAvailable = false;
  var timer = null;
  var heartbeatTimer = null;
  var HEARTBEAT_MS = 2000;

  function setLauncherAvailable(v) { launcherAvailable = !!v; }

  function takeHashParams() {
    try {
      var raw = String(location.hash || '').replace(/^#/, '');
      if (!raw) return;
      var parts = raw.split('&');
      var kept = [];
      var foundToken = '';
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        if (!p) continue;
        var eq = p.indexOf('=');
        var k = eq >= 0 ? p.slice(0, eq) : p;
        var v = eq >= 0 ? p.slice(eq + 1) : '';
        if (k === 'backup') {
          try { foundToken = decodeURIComponent(v); } catch (e) { foundToken = v; }
        } else if (k === 'restore') {
          var dv = '';
          try { dv = decodeURIComponent(v); } catch (e) { dv = v; }
          if (dv === '1' || dv === 'true') restoreRequested = true;
        } else {
          kept.push(p);
        }
      }
      if (foundToken || restoreRequested) {
        try {
          history.replaceState(null, '', location.pathname + location.search + (kept.length ? '#' + kept.join('&') : ''));
        } catch (e) {}
      }
      if (foundToken) {
        token = foundToken;
        try { sessionStorage.setItem(TOKEN_KEY, foundToken); } catch (e) {}
      }
    } catch (e) {}
  }

  takeHashParams();
  if (!token) {
    try { token = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
  }

  function headers(extra) {
    var h = { 'X-Backup-Token': token, 'X-Backup-Page': pageId };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
    return h;
  }

  async function request(path, init) {
    init = init || {};
    init.cache = 'no-store';
    init.headers = headers(init.headers);
    var res = await fetch(path, init);
    var j = null;
    try { j = await res.json(); } catch (e) {}
    return { res: res, json: j || {} };
  }

  async function postArchiveJson(path, obj) {
    return await request(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: obj === undefined ? '{}' : JSON.stringify(obj)
    });
  }

  async function runArchiveBackup(r) {
    var opId = '';
    try {
      var A = window.Ekspertiza && window.Ekspertiza.storage && window.Ekspertiza.storage.archives;
      if (!window.EkspertizaDB || !A || typeof A.streamKvChunks !== 'function') throw new Error('Streaming arhive nije dostupan.');
      await EkspertizaDB.flush();
      var photosIncluded = r.photosIncluded !== false;
      var createdAt = r.createdAt || new Date().toISOString();
      var begin = await postArchiveJson('/api/archive/begin', {
        scope: 'full-backup', kind: 'backup', category: r.category, slot: r.slot || undefined,
        photosIncluded: photosIncluded, year: r.year || 0, createdAt: createdAt,
        appVersion: r.appVersion || '5.4.1', requestId: r.id
      });
      if (!begin.res.ok || !begin.json.ok || !begin.json.operationId) throw new Error((begin.json && begin.json.error && begin.json.error.message) || ('begin HTTP ' + begin.res.status));
      opId = begin.json.operationId;
      async function putEntry(path, type, json) {
        var url = '/api/archive/entry?operationId=' + encodeURIComponent(opId) + '&path=' + encodeURIComponent(path) + '&type=' + encodeURIComponent(type);
        var up = await request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json });
        if (!up.res.ok || !up.json.ok) throw new Error((up.json && up.json.error && up.json.error.message) || ('entry HTTP ' + up.res.status));
        return up.json;
      }
      async function putMeta(name, obj) {
        var r2 = await postArchiveJson('/api/archive/meta?operationId=' + encodeURIComponent(opId) + '&name=' + encodeURIComponent(name), obj);
        if (!r2.res.ok || !r2.json.ok) throw new Error((r2.json && r2.json.error && r2.json.error.message) || ('meta HTTP ' + r2.res.status));
      }
      var fmt = {
        format: 'ekspertiza-payload', schema: 1, scope: 'full-backup', createdAt: createdAt,
        year: r.category === 'annual' && r.year ? r.year : null,
        source: { snapshotFormat: 'ekspertiza-backup', snapshotVersion: 5, photosIncluded: photosIncluded }
      };
      await putEntry('payload/format.json', 'format', JSON.stringify(fmt));
      // kv records streamed one chunk at a time (bounded memory)
      var kvSections = [], currentSec = null, seq = 0;
      var orders = 0, historySnapshots = 0, kvEntries = 0, photoRecords = 0, photos = 0;
      for await (var c of A.streamKvChunks(A.SHARD_TARGET_BYTES)) {
        var mode = c.kind === 'kv-array-chunk' ? 'array' : (c.kind === 'kv-object-chunk' ? 'object' : 'entry');
        if (!currentSec || currentSec.key !== c.key) { currentSec = { key: c.key, mode: mode, chunks: [] }; kvSections.push(currentSec); kvEntries++; }
        var kp = 'payload/kv/' + String(++seq).padStart(4, '0') + '.json';
        var kr = await putEntry(kp, c.kind, c.json);
        var kchunk = { path: kp, sha256: kr.sha256, size: kr.size, compressedSize: kr.compressedSize, method: kr.method };
        if (mode !== 'entry' && c.chunk && Array.isArray(c.chunk.items)) kchunk.items = c.chunk.items.length;
        currentSec.chunks.push(kchunk);
        if (c.key === 'istorija_ekspertiza' && c.chunk && Array.isArray(c.chunk.items)) historySnapshots += c.chunk.items.length;
        if (c.key === 'nalozi' && c.chunk && Array.isArray(c.chunk.items)) orders += c.chunk.items.length;
      }
      await putMeta('kv', kvSections);
      // photos streamed one chunk/part at a time
      var batches = [], pseq = 0, partKeys = {};
      if (photosIncluded) {
        for await (var pc of A.streamPhotoChunks(4 * 1024 * 1024)) {
          var pp = 'payload/photos/' + String(++pseq).padStart(4, '0') + '.json';
          var pr = await putEntry(pp, pc.kind, pc.json);
          batches.push({ path: pp, sha256: pr.sha256, size: pr.size, compressedSize: pr.compressedSize, method: pr.method });
          if (pc.kind === 'photo-batch' && pc.chunk && Array.isArray(pc.chunk.records)) {
            for (var rec of pc.chunk.records) { photoRecords++; photos += (rec.photos || []).length; }
          } else if (pc.kind === 'photo-part' && pc.chunk) {
            if (!partKeys[pc.key]) { partKeys[pc.key] = true; photoRecords++; }
            photos += (pc.chunk.photos || []).length;
          }
        }
      }
      await putMeta('photos', { included: photosIncluded, batches: batches });
      await putMeta('counts', { orders: orders, historySnapshots: historySnapshots, kvEntries: kvEntries, photoRecords: photoRecords, photos: photos });
      var fin = await postArchiveJson('/api/archive/finish', { operationId: opId });
      if (!fin.res.ok || !fin.json.ok) throw new Error((fin.json && fin.json.error && fin.json.error.message) || ('finish HTTP ' + fin.res.status));
      opId = '';
      try { if (window.Ekspertiza && EK.storage && EK.storage.backups && EK.storage.backups.updateBackupInfo) EK.storage.backups.updateBackupInfo(); } catch (e) {}
    } catch (e) {
      var msg = String((e && e.message) || e);
      if (opId) { try { await postArchiveJson('/api/archive/cancel', { operationId: opId }); } catch (ignore) {} }
      try {
        await request('/api/backup/error', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: r.id, message: msg })
        });
      } catch (ignore) {}
    }
  }

  async function runRequest(r) {
    if (!r || !r.id || busy) return;
    busy = true;
    try {
      if (r.engine === 'ekpz-v54' && r.action === 'backup') { await runArchiveBackup(r); return; }
      // Existing full snapshot/export implementation (same format as manual backup with photos).
      var snap = await EkspertizaDB.exportSnapshot(r.includePhotos !== false);
      var body = JSON.stringify(snap);
      var up = await request('/api/backup/upload?id=' + encodeURIComponent(r.id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body
      });
      if (!up.res.ok || !up.json.ok) {
        throw new Error((up.json && up.json.error && up.json.error.message) || ('HTTP ' + up.res.status));
      }
    } catch (e) {
      // The upload handler may already have recorded a failure and closed the request; error reporting is idempotent.
      try {
        await request('/api/backup/error', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: r.id, message: String((e && e.message) || e) })
        });
      } catch (ignore) {}
    } finally {
      busy = false;
    }
  }

  async function poll() {
    if (paused || busy || !token || polling) return;
    polling = true;
    try {
      var r = await request('/api/backup/next', { method: 'GET' });
      if (r.res.status === 403 || r.res.status === 404) { setLauncherAvailable(false); return; }
      if (r.res.ok && r.json && r.json.ok) setLauncherAvailable(true);
      else { setLauncherAvailable(false); return; }
      var req = r.json.archiveRequest || r.json.request;
      if (req) await runRequest(req);
    } catch (e) {
      // Launcher not reachable (closed/restarted); keep quiet and try on the next tick.
      setLauncherAvailable(false);
    } finally {
      polling = false;
    }
  }

  async function ready() {
    if (!token) return false;
    try {
      var r = await request('/api/backup/ready', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId: pageId }) });
      var ok = !!(r.res && r.res.ok && r.json && r.json.ok);
      setLauncherAvailable(ok);
      return ok;
    } catch (e) { setLauncherAvailable(false); return false; }
  }

  async function heartbeat() {
    if (!token || !started || heartbeatBusy) return;
    heartbeatBusy = true;
    try {
      await request('/api/backup/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId: pageId }) });
    } catch (e) {
    } finally { heartbeatBusy = false; }
  }

  function notifyUnavailable() {
    if (timer) { clearInterval(timer); timer = null; }
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (!token || !started) return;
    try {
      // keepalive allows the request to survive page unload; token stays in the header, never URL/logs
      fetch('/api/backup/unavailable', {
        method: 'POST',
        keepalive: true,
        cache: 'no-store',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ reason: 'Aplikaciona stranica je zatvorena.', pageId: pageId })
      }).catch(function () {});
    } catch (e) {}
  }

  window.addEventListener('pagehide', notifyUnavailable);
  window.addEventListener('pageshow', function () { heartbeat(); if (started) poll(); });
  window.addEventListener('focus', function () { heartbeat(); if (started) poll(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { heartbeat(); if (started) poll(); }
  });

  function handleRestoreIntent() {
    if (!restoreRequested || restoreHandled) return;
    restoreHandled = true;
    setTimeout(function () {
      try {
        var bSet = document.getElementById('bSet');
        if (bSet) bSet.click();
        setTimeout(function () {
          try {
            if (typeof setTab === 'function') setTab('podaci');
            else if (window.Ekspertiza && EK.ui && EK.ui.settings && EK.ui.settings.setTab) EK.ui.settings.setTab('podaci');
            var target = document.getElementById('bkRestore');
            if (target) {
              try { target.scrollIntoView({ block: 'center' }); } catch (e) {}
              try { target.focus(); } catch (e) {}
              var old = target.style.boxShadow;
              target.style.boxShadow = '0 0 0 2px var(--a)';
              setTimeout(function () { try { target.style.boxShadow = old; } catch (e) {} }, 3500);
            }
            if (typeof toast === 'function') toast('Vraćanje backup-a: izaberite fajl i potvrdite. Trenutni podaci i fotografije biće zamenjeni.');
          } catch (e) {}
        }, 180);
      } catch (e) {}
    }, 0);
  }

  function openRestore() {
    restoreRequested = true;
    restoreHandled = false;
    if (started) handleRestoreIntent();
    else {
      try { if (window.EkspertizaAppReady) onAppReady(); } catch (e) {}
    }
    return true;
  }

  async function notifyRestored() {
    if (!token) return false;
    try {
      var r = await request('/api/backup/restored', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      return !!(r.res && r.res.ok && r.json && r.json.ok);
    } catch (e) { return false; }
  }

  function startPolling() {
    poll();
    if (timer) clearInterval(timer);
    timer = setInterval(poll, 700);
    heartbeat();
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
  }

  function onAppReady() {
    if (started) return;
    if (!window.EkspertizaDB || typeof EkspertizaDB.exportSnapshot !== 'function') return;
    started = true;
    handleRestoreIntent();
    if (!token) return;
    ready().then(function () {
      try { if (window.Ekspertiza && EK.storage && EK.storage.backups && EK.storage.backups.updateBackupInfo) EK.storage.backups.updateBackupInfo(); } catch (e) {}
      startPolling();
      setTimeout(function () {
        try {
          const R = window.Ekspertiza && EK.storage && EK.storage.restore;
          const runV54 = function () {
            if (R && typeof R.recoverRestoreJournal === 'function') {
              R.recoverRestoreJournal().then(function (rr) {
                try {
                  if (rr && rr.needsAttention && typeof toast === 'function') toast('Vracanje backup-a zahteva oporavak: ' + (rr.message || 'proverite sigurnosnu kopiju.'));
                  if (window.Ekspertiza && EK.storage && EK.storage.annual && typeof EK.storage.annual.initRollover === 'function') EK.storage.annual.initRollover();
                } catch (e) {}
              }).catch(function () { try { EK.storage.annual.initRollover(); } catch (e) {} });
            } else if (window.Ekspertiza && EK.storage && EK.storage.annual && typeof EK.storage.annual.initRollover === 'function') EK.storage.annual.initRollover();
          };
          if (R && typeof R.hasV54Launcher === 'function') {
            R.hasV54Launcher().then(function (yes) { if (yes) runV54(); }).catch(function () {});
          }
        } catch (e) {}
      }, 120);
    });
  }

  // Wait for the application's init() to finish (init() dispatches 'ekspertiza-ready' after IndexedDB init/migration).
  window.addEventListener('ekspertiza-ready', onAppReady);
  if (window.EkspertizaAppReady) setTimeout(onAppReady, 0);
  var tries = 0;
  (function waitFallback() {
    if (started) return;
    if (window.EkspertizaAppReady) { onAppReady(); return; }
    if (tries++ > 300) return; // older app builds without the explicit event: 60s max
    // Compatibility fallback for older app pages that do not dispatch 'ekspertiza-ready':
    if (document.readyState === 'complete' && tries > 2 && window.EkspertizaDB && typeof EkspertizaDB.exportSnapshot === 'function'
        && window.Ekspertiza && EK.ui && EK.ui.settings && document.getElementById('bSet') && document.getElementById('bSet').onclick) {
      onAppReady();
      return;
    }
    setTimeout(waitFallback, 200);
  })();

  window.EkspertizaBackupAgent = {
    active: !!token,
    pageId: pageId,
    restoreRequested: restoreRequested,
    pause: function () { paused = true; },
    resume: function () { paused = false; poll(); },
    pollNow: function () { return poll(); },
    readyNow: function () { return ready(); },
    heartbeatNow: function () { return heartbeat(); },
    runNow: function () { return poll(); },
    openRestore: openRestore,
    notifyRestored: notifyRestored,
    _tokenLoaded: function () { return !!token; },
    _started: function () { return started; },
    _launcherAvailable: function () { return launcherAvailable; },
    launcherActive: function () { return !!(token && started && launcherAvailable); }
  };
})();
