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
  var timer = null;
  var heartbeatTimer = null;
  var HEARTBEAT_MS = 2000;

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

  async function runRequest(r) {
    if (!r || !r.id || busy) return;
    busy = true;
    try {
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
      if (r.res.status === 403 || r.res.status === 404) return;
      if (r.res.ok && r.json && r.json.request) await runRequest(r.json.request);
    } catch (e) {
      // Launcher not reachable (closed/restarted); keep quiet and try on the next tick.
    } finally {
      polling = false;
    }
  }

  async function ready() {
    if (!token) return;
    try {
      await request('/api/backup/ready', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId: pageId }) });
    } catch (e) {}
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
            else if (window.EK && EK.ui && EK.ui.settings && EK.ui.settings.setTab) EK.ui.settings.setTab('podaci');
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
    ready().then(startPolling);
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
        && window.EK && EK.ui && EK.ui.settings && document.getElementById('bSet') && document.getElementById('bSet').onclick) {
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
    _started: function () { return started; }
  };
})();
