/* Phase 0 benchmark page controller. Isolated test-only code; never loaded by production pages.
   The app runs unmodified in a same-origin iframe. Fixture seeding uses tests/support/test-host.js.
   Official cold/warm measurements and aggregation are done by tests/bench/run-benchmark.mjs. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const params = new URLSearchParams(location.search);
  const TEST_PROFILE = params.get('testprofile') === '1';
  const ISOLATED_HOST = location.hostname === 'localhost';
  const STORAGE_ALLOWED = ISOLATED_HOST || TEST_PROFILE;
  const STATUS = (m) => { const el = $('status'); if (el) el.textContent = m; };

  /* ---------- parent-side helpers ---------- */
  function currentFrame() { return $('appFrame'); }
  function frameWindow() {
    const f = currentFrame();
    if (!f || !f.contentWindow) throw new Error('Aplikacija nije učitana.');
    return f.contentWindow;
  }
  function appEval(code) { return frameWindow().eval(code); }
  function appCall(fn, ...args) {
    const code = `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`;
    return Promise.resolve(appEval(code));
  }
  function removeFrame() {
    const old = currentFrame();
    if (old) { try { old.src = 'about:blank'; } catch {} old.remove(); }
  }
  function snapshotProbe(pr) {
    const cutoff = pr.readyAt || Infinity;
    const lt = (pr.longTasks || []).filter((e) => e.startTime <= cutoff);
    return {
      source: 'cdp-probe',
      timeOrigin: pr.timeOrigin,
      firstDashboardAt: pr.firstDashboardAt,
      readyAt: pr.readyAt,
      loadEventAt: pr.loadEventAt,
      readyStateAtFirstDashboard: pr.readyStateAtFirstDashboard,
      readyStateAtReady: pr.readyStateAtReady,
      longTaskSupported: !!pr.longTaskSupported,
      longTaskError: pr.longTaskError || '',
      startupLongTasks: {
        supported: !!pr.longTaskSupported,
        count: lt.length,
        totalMs: lt.reduce((s, e) => s + e.duration, 0),
        maxMs: lt.reduce((m, e) => Math.max(m, e.duration), 0),
      },
    };
  }
  function fallbackState(beforeOrigin) {
    const w = frameWindow();
    let origin;
    try { origin = w.performance.timeOrigin; } catch { return null; }
    if (beforeOrigin !== null && origin === beforeOrigin) return null;
    const key = String(origin);
    if (!fallbackState._s || fallbackState._s.key !== key) {
      fallbackState._s = { key, origin, firstAt: null, firstRs: null, readyAt: null, readyRs: null };
    }
    const s = fallbackState._s;
    let st;
    try {
      st = w.eval(`(() => { try {
        const dash = typeof DASH === 'object' && DASH && Array.isArray(DASH.rows) && DASH.rows.length > 0 &&
          typeof Hist === 'object' && document.getElementById('dList') && document.getElementById('dList').children.length > 0;
        const bk = document.getElementById('bkInfo');
        const ready = dash && bk && /automatskih kopija/.test(bk.textContent || '');
        return { dash, ready, rs: document.readyState };
      } catch (e) { return null; } })()`);
    } catch { st = null; }
    if (!st) return null;
    const now = (() => { try { return w.performance.now(); } catch { return null; } })();
    if (st.dash && s.firstAt === null) { s.firstAt = now; s.firstRs = st.rs; }
    if (st.ready && s.readyAt === null) { s.readyAt = now; s.readyRs = st.rs; }
    if (s.readyAt !== null) {
      return {
        source: 'interactive-poll-fallback',
        timeOrigin: origin,
        firstDashboardAt: s.firstAt,
        readyAt: s.readyAt,
        loadEventAt: null,
        readyStateAtFirstDashboard: s.firstRs,
        readyStateAtReady: s.readyRs,
        longTaskSupported: false,
        longTaskError: 'probe not injected (interactive page)',
        startupLongTasks: { supported: false, count: null, totalMs: null, maxMs: null },
      };
    }
    return null;
  }
  async function waitForNewReady(beforeOrigin, timeoutMs) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      let f;
      try { f = currentFrame(); } catch {}
      if (f) {
        let w, pr;
        try { w = f.contentWindow; pr = w.__benchProbe; } catch {}
        if (pr && pr.timeOrigin !== beforeOrigin) {
          if (pr.readyAt) return snapshotProbe(pr);
        } else if (!pr) {
          try { const fb = fallbackState(beforeOrigin); if (fb) return fb; } catch {}
        }
      }
      await sleep(4);
    }
    throw new Error(`App startup timeout after ${timeoutMs} ms`);
  }
  async function waitForLoad(timeoutMs = 15000) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      try { if (frameWindow().document.readyState === 'complete') return true; } catch {}
      await sleep(20);
    }
    return false;
  }
  /** Wait for the iframe's load event WITHOUT touching contentWindow first.
      Touching contentWindow synchronously after inserting an iframe with src makes Chromium reuse the
      initial about:blank document, so the CDP new-document probe would never run in the app document. */
  function waitFrameLoaded(f, timeoutMs = 15000) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        clearTimeout(to);
        try { f.removeEventListener('load', onLoad); } catch {}
        resolve(v);
      };
      const onLoad = () => finish(true);
      const to = setTimeout(() => finish(false), timeoutMs);
      f.addEventListener('load', onLoad);
    });
  }

  /* ---------- app-realm helpers and scenarios (serialized into the iframe) ---------- */
  function appInstallHelpers() {
    if (window.__b && window.__b.__installed) return { reinstalled: true, longTaskSupported: !!window.__b.ltSupported };
    const b = window.__b = window.__b || {};
    b.__installed = true;
    b.ltSupported = false;
    b.ltError = '';
    b.ltEntries = [];
    try {
      if (typeof PerformanceObserver !== 'undefined') {
        b.ltObserver = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) b.ltEntries.push({ startTime: e.startTime, duration: e.duration, name: e.name });
        });
        if (PerformanceObserver.supportedEntryTypes && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
          b.ltObserver.observe({ type: 'longtask', buffered: false });
          b.ltSupported = true;
        }
      }
    } catch (e) { b.ltError = String(e); }
    b.ltReset = () => { b.ltEntries = []; };
    b.ltSince = async (t0, t1) => {
      await new Promise((r) => setTimeout(r, 0));
      const es = b.ltEntries.filter((e) => e.startTime + e.duration >= t0 && e.startTime <= t1);
      return {
        supported: b.ltSupported,
        count: es.length,
        totalMs: es.reduce((s, e) => s + e.duration, 0),
        maxMs: es.reduce((m, e) => Math.max(m, e.duration), 0),
        entries: es.slice(0, 20).map((e) => ({ startTime: e.startTime, duration: e.duration })),
      };
    };
    b.frameOne = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
    b.heap = () => {
      const m = performance.memory;
      return m ? { usedJSHeapSize: m.usedJSHeapSize, totalJSHeapSize: m.totalJSHeapSize, jsHeapSizeLimit: m.jsHeapSizeLimit } : null;
    };
    b.gc = () => {
      if (typeof gc === 'function') { try { gc(); return true; } catch (e) {} }
      return false;
    };
    b.idbReadKv = (key) => new Promise((resolve, reject) => {
      const t0 = performance.now();
      const req = indexedDB.open('ekspertiza-v5');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('podaci', 'readonly');
        const g = tx.objectStore('podaci').get(key);
        let val;
        g.onsuccess = () => { val = g.result ? g.result.value : undefined; };
        tx.oncomplete = () => { db.close(); resolve({ ms: performance.now() - t0, value: val }); };
        tx.onerror = () => { db.close(); reject(tx.error); };
        tx.onabort = () => { db.close(); reject(tx.error || new Error('tx abort')); };
      };
    });
    b.idbWaitKv = (key, expected, timeoutMs = 5000) => new Promise((resolve, reject) => {
      const start = performance.now();
      const req = indexedDB.open('ekspertiza-v5');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        let attempts = 0, last;
        const step = () => {
          attempts++;
          const tx = db.transaction('podaci', 'readonly');
          const g = tx.objectStore('podaci').get(key);
          g.onsuccess = () => { last = g.result ? g.result.value : undefined; };
          tx.oncomplete = () => {
            if (last === expected) { db.close(); resolve({ ok: true, ms: performance.now() - start, value: last, attempts }); return; }
            if (performance.now() - start > timeoutMs) {
              db.close();
              reject(new Error('IDB wait timeout for ' + key + ': expected ' + JSON.stringify(expected) + ', last ' + JSON.stringify(last)));
              return;
            }
            setTimeout(step, 0);
          };
          tx.onerror = () => { db.close(); reject(tx.error); };
          tx.onabort = () => { db.close(); reject(tx.error || new Error('tx abort')); };
        };
        step();
      };
    });
    b.installSaveAsHook = () => {
      if (!window.__benchSaveHook) {
        window.__benchSaveHook = true;
        window.saveAs = function (blob, name) {
          b.lastSaved = { name: String(name || ''), size: blob ? blob.size : 0, type: blob ? blob.type : '' };
        };
      }
      return true;
    };
    b.installPrintHook = () => {
      if (window.__benchPrintHook) return true;
      window.__benchPrintHook = true;
      b.printCount = 0;
      b.printHtmlChars = 0;
      const orig = document.createElement.bind(document);
      document.createElement = function (tag, ...rest) {
        const el = orig(tag, ...rest);
        if (String(tag).toLowerCase() === 'iframe') {
          setTimeout(() => {
            try {
              const w = el.contentWindow;
              if (!w) return;
              w.print = () => {
                b.printCount++;
                try { b.printHtmlChars = el.contentDocument.documentElement.outerHTML.length; } catch (e) {}
                try { w.dispatchEvent(new Event('afterprint')); } catch (e) {}
              };
            } catch (e) {}
          }, 0);
        }
        return el;
      };
      return true;
    };
    b.loadDocForExport = async (broj, doc) => {
      b.closeDialogs();
      const sn = Hist.peek().find((x) => x.broj === broj && x.doc === doc);
      if (!sn) throw new Error('Dokument nije u fiksturu: ' + broj + ' ' + doc);
      b.docSnap = JSON.parse(JSON.stringify(sn));
      Hist.apply(b.docSnap);
      showView('form');
      await new Promise((r) => setTimeout(r, 80));
      return { view: VIEW, doc: DOC, broj: document.getElementById('f_id_br').value, model: document.getElementById('f_model').value, photos: PHOTOS.length };
    };
    b.deleteBackupsExcept = (ids) => new Promise((resolve, reject) => {
      const keep = new Set(ids || []);
      const req = indexedDB.open('ekspertiza-v5');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('rezervne_kopije', 'readwrite');
        const st = tx.objectStore('rezervne_kopije');
        const all = st.getAll();
        let removed = 0;
        all.onsuccess = () => {
          for (const r of all.result || []) if (!keep.has(r.id)) { st.delete(r.id); removed++; }
        };
        tx.oncomplete = () => { db.close(); resolve(removed); };
        tx.onerror = () => { db.close(); reject(tx.error); };
        tx.onabort = () => { db.close(); reject(tx.error || new Error('tx abort')); };
      };
    });
    b.closeDialogs = () => {
      ['dOrder', 'dStat', 'dHist', 'dMail', 'dSet', 'dPdfAll'].forEach((id) => {
        const d = document.getElementById(id);
        if (d && d.open) { try { d.close(); } catch (e) {} }
      });
    };
    return {
      installed: true,
      longTaskSupported: b.ltSupported,
      longTaskError: b.ltError,
      gcAvailable: typeof gc === 'function',
      memoryAvailable: !!performance.memory,
    };
  }

  async function appWaitServiceWorker(maxWaitMs) {
    if (!('serviceWorker' in navigator)) return { supported: false, ready: false };
    try {
      const readyPromise = navigator.serviceWorker.ready;
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('serviceWorker.ready timeout')), maxWaitMs));
      const reg = await Promise.race([readyPromise, timeout]);
      await new Promise((r) => setTimeout(r, 150));
      let cacheEntries = null;
      try {
        const keys = await caches.keys();
        let n = 0;
        for (const k of keys) n += (await (await caches.open(k)).keys()).length;
        cacheEntries = n;
      } catch (e) {}
      return {
        supported: true, ready: true, active: !!reg.active, controller: !!navigator.serviceWorker.controller,
        scriptURL: (reg.active && reg.active.scriptURL) || '', cacheEntries,
      };
    } catch (e) {
      return { supported: true, ready: false, error: String(e), controller: !!navigator.serviceWorker.controller };
    }
  }

  async function appWaitExternalLibs(maxWaitMs) {
    const deadline = performance.now() + maxWaitMs;
    const check = () => ({
      docx: typeof docx !== 'undefined',
      xlsx: typeof XLSX !== 'undefined',
      saveAs: typeof saveAs === 'function',
      VectorPDF: typeof VectorPDF !== 'undefined',
    });
    let last = check();
    while (performance.now() < deadline && !(last.docx && last.xlsx && last.saveAs)) {
      await new Promise((r) => setTimeout(r, 50));
      last = check();
    }
    return last;
  }

  async function appCaptureMemory() {
    const gc1 = __b.gc();
    await new Promise((r) => setTimeout(r, 60));
    const gc2 = __b.gc();
    await new Promise((r) => setTimeout(r, 30));
    const m = performance.memory;
    return {
      gcAvailable: typeof gc === 'function',
      gcRan: gc1 || gc2,
      memory: m ? { usedJSHeapSize: m.usedJSHeapSize, totalJSHeapSize: m.totalJSHeapSize, jsHeapSizeLimit: m.jsHeapSizeLimit } : null,
      domElements: document.getElementsByTagName('*').length,
      histDocs: Hist.peek().length,
      orders: Object.keys(Nal.all()).length,
      dashboardRows: DASH.rows.length,
      longTaskSupported: !!__b.ltSupported,
    };
  }

  function appPrepareDashboard() {
    __b.closeDialogs();
    const dq = document.getElementById('dq'); dq.value = '';
    DASH.f = 'all'; DASH.n = 200; DASH.open = null;
    ['dV', 'dAh', 'dPf', 'dPt', 'dSf', 'dSt'].forEach((id) => { const e = document.getElementById(id); if (e) e.value = ''; });
    document.getElementById('dSort').value = 'broj';
    document.getElementById('dDir').value = '-1';
    showView('dash');
    return { rows: DASH.rows.length, orders: DASH.map.size, domOrders: document.querySelectorAll('#dList .ord').length };
  }

  async function appSampleDashboardRender() {
    __b.ltReset();
    const t0 = performance.now();
    renderDash();
    const t1 = performance.now();
    const tp = await __b.frameOne();
    const lt = await __b.ltSince(t0, tp);
    return {
      metrics: { renderMs: t1 - t0, toFrameMs: tp - t0 },
      extra: {
        rows: DASH.rows.length, orders: DASH.map.size,
        domOrders: document.querySelectorAll('#dList .ord').length,
        domDividers: document.querySelectorAll('#dList .ddiv').length,
        bentoButtons: document.querySelectorAll('#dBento button').length,
      },
      longTasks: lt,
    };
  }

  async function appSampleDashboardSearch(query) {
    __b.ltReset();
    const dq = document.getElementById('dq');
    dq.value = query;
    const t0 = performance.now();
    dq.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve, reject) => {
      let obs, to;
      const finish = () => { try { obs && obs.disconnect(); } catch (e) {} clearTimeout(to); };
      obs = new MutationObserver(() => { finish(); requestAnimationFrame(() => resolve()); });
      obs.observe(document.getElementById('dList'), { childList: true });
      to = setTimeout(() => { finish(); reject(new Error('search render timeout')); }, 6000);
    });
    const t1 = performance.now();
    const lt = await __b.ltSince(t0, t1);
    const res = {
      metrics: { inputToFrameMs: t1 - t0 },
      extra: { query, rows: DASH.rows.length, domOrders: document.querySelectorAll('#dList .ord').length },
      longTasks: lt,
    };
    dq.value = ''; renderDash();
    return res;
  }

  async function appSampleDashboardFilter() {
    DASH.f = 'all'; renderDash();
    __b.ltReset();
    const btn = document.querySelector('#dFilters [data-k="open"]');
    if (!btn) throw new Error('Filter button not found');
    const t0 = performance.now();
    btn.click();
    const t1 = performance.now();
    const tp = await __b.frameOne();
    const lt = await __b.ltSince(t0, tp);
    const res = {
      metrics: { clickHandlerMs: t1 - t0, toFrameMs: tp - t0 },
      extra: { filter: DASH.f, rows: DASH.rows.length, domOrders: document.querySelectorAll('#dList .ord').length },
      longTasks: lt,
    };
    DASH.f = 'all'; renderDash();
    return res;
  }

  function appPrepareHistory() {
    __b.closeDialogs();
    showView('dash');
    const hq = document.getElementById('hq'); hq.value = '';
    return { histDocs: Hist.peek().length };
  }

  async function appSampleHistoryAll() {
    const dlg = document.getElementById('dHist'); if (dlg.open) dlg.close();
    const hq = document.getElementById('hq'); hq.value = '';
    __b.ltReset();
    const t0 = performance.now();
    document.getElementById('bHist').click();
    const t1 = performance.now();
    const tp = await __b.frameOne();
    const lt = await __b.ltSince(t0, tp);
    const res = {
      metrics: { clickHandlerMs: t1 - t0, toFrameMs: tp - t0 },
      extra: {
        countText: document.getElementById('hCount').textContent,
        groups: document.querySelectorAll('#hl .hgrp').length,
        docRows: document.querySelectorAll('#hl .hdoc').length,
        totalDocs: Hist.peek().length,
      },
      longTasks: lt,
    };
    try { dlg.close(); } catch (e) {}
    return res;
  }

  async function appSampleHistoryCustomer(query) {
    const dlg = document.getElementById('dHist');
    const hq = document.getElementById('hq');
    if (!dlg.open) { hq.value = ''; document.getElementById('bHist').click(); }
    hq.value = ''; histRender();
    __b.ltReset();
    hq.value = query;
    const t0 = performance.now();
    hq.dispatchEvent(new Event('input', { bubbles: true }));
    const t1 = performance.now();
    const tp = await __b.frameOne();
    const lt = await __b.ltSince(t0, tp);
    const res = {
      metrics: { inputHandlerMs: t1 - t0, toFrameMs: tp - t0 },
      extra: {
        query, countText: document.getElementById('hCount').textContent,
        groups: document.querySelectorAll('#hl .hgrp').length,
        docRows: document.querySelectorAll('#hl .hdoc').length,
      },
      longTasks: lt,
    };
    try { dlg.close(); } catch (e) {}
    hq.value = '';
    return res;
  }

  function appPrepareAutocomplete() {
    __b.closeDialogs();
    showView('form');
    const inp = document.getElementById('f_korisnik');
    inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));
    return { view: VIEW, doc: DOC, formId: document.getElementById('f_id_br').value };
  }

  async function appSampleCustomerAutocomplete(query) {
    const inp = document.getElementById('f_korisnik');
    inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));
    __b.ltReset();
    inp.value = query;
    const t0 = performance.now();
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const t1 = performance.now();
    const boxes = [...inp.parentNode.children].filter((el) => el.classList && el.classList.contains('ac'));
    const box = boxes[boxes.length - 1] || null;
    const items = box ? [...box.querySelectorAll('[data-i]')] : [];
    const res = {
      metrics: { inputHandlerMs: t1 - t0 },
      extra: {
        query,
        suggestions: items.length,
        first: items[0] ? items[0].innerText.replace(/\s+/g, ' ').trim() : '',
        htmlLength: box ? box.innerHTML.length : 0,
      },
      longTasks: await __b.ltSince(t0, t1),
    };
    inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));
    return res;
  }

  function appPrepareSaveOrder() {
    __b.closeDialogs();
    showView('dash');
    return { orders: Object.keys(Nal.all()).length, histDocs: Hist.peek().length };
  }

  async function appSampleSaveOrder() {
    const dlg = document.getElementById('dOrder'); if (dlg.open) dlg.close();
    newNalog();
    const setVal = (id, v) => {
      const e = document.getElementById(id);
      e.value = v;
      e.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setVal('f_korisnik', 'BENCH KUPAC');
    setVal('f_model', 'VARTA TEST P0 60');
    setVal('f_adresa', 'BENCH ADRESA 1');
    setVal('f_telefon', '0601234567');
    setVal('f_mesto_korisnika', 'ZEMUN');
    setVal('f_serijski', 'BENCH-SER-0001');
    const broj = document.getElementById('f_id_br').value;
    __b.ltReset();
    const t0 = performance.now();
    document.getElementById('bNalSave').click();
    const t1 = performance.now();
    const expectedZadnji = LS.get('zadnji_br');
    const poll = await __b.idbWaitKv('zadnji_br', expectedZadnji, 5000);
    const t2 = performance.now();
    const lt = await __b.ltSince(t0, t2);
    const res = {
      metrics: { handlerMs: t1 - t0, persistMs: t2 - t0 },
      extra: {
        broj, view: VIEW, rows: DASH.rows.length, dialogOpen: document.getElementById('dOrder').open,
        expectedZadnji: expectedZadnji, persistedZadnji: poll.value, pollAttempts: poll.attempts,
        toast: document.getElementById('toast').textContent,
      },
      longTasks: lt,
    };
    try { document.getElementById('dOrder').close(); } catch (e) {}
    try {
      Nal.remove(broj);
      await EkspertizaDB.exportSnapshot(false);
      showView('dash');
    } catch (e) {}
    return res;
  }

  async function appPrepareBackupCreate() {
    __b.closeDialogs();
    const base = await EkspertizaDB.listBackups();
    window.__b.backupBaselineIds = base.map((x) => x.id);
    window.__b.backupLastBase = LS.get('v5_last_auto_backup', undefined);
    return { baselineBackups: base.length, baselineIds: window.__b.backupBaselineIds, lastBase: window.__b.backupLastBase };
  }

  async function appSampleBackupCreate() {
    const baseIds = window.__b.backupBaselineIds || [];
    __b.ltReset();
    const t0 = performance.now();
    const r = await EkspertizaDB.autoBackup(true);
    const t1 = performance.now();
    const lt = await __b.ltSince(t0, t1);
    const after = await EkspertizaDB.listBackups();
    const res = {
      metrics: { ms: t1 - t0 },
      extra: {
        created: !!(r && r.created), createdAt: r && r.createdAt, backupsBefore: baseIds.length,
        backupsAfter: after.length, newIds: after.map((x) => x.id).filter((id) => !baseIds.includes(id)),
      },
      longTasks: lt,
    };
    await __b.deleteBackupsExcept(baseIds);
    if (window.__b.backupLastBase !== undefined) LS.set('v5_last_auto_backup', window.__b.backupLastBase);
    return res;
  }

  async function appPrepareBackupRestore() {
    __b.closeDialogs();
    window.__b.restoreSnap = await EkspertizaDB.exportSnapshot(true);
    return { kvEntries: window.__b.restoreSnap.kv.length, photoRecords: window.__b.restoreSnap.photos.length };
  }

  async function appSampleBackupRestore() {
    const snap = window.__b.restoreSnap;
    if (!snap) throw new Error('Restore snapshot nije pripremljen');
    __b.ltReset();
    const t0 = performance.now();
    const ok = await EkspertizaDB.restoreSnapshot(snap);
    const t1 = performance.now();
    const lt = await __b.ltSince(t0, t1);
    return {
      metrics: { ms: t1 - t0 },
      extra: { ok: ok === true, kvEntries: snap.kv.length, photoRecords: snap.photos.length },
      longTasks: lt,
    };
  }

  async function appSampleStatistics() {
    const dlg = document.getElementById('dStat'); if (dlg.open) dlg.close();
    __b.ltReset();
    const t0 = performance.now();
    document.getElementById('bStat').click();
    const t1 = performance.now();
    const tp = await __b.frameOne();
    const lt = await __b.ltSince(t0, tp);
    const body = document.getElementById('statBody');
    const kpi = body.querySelector('.kpi');
    const res = {
      metrics: { clickHandlerMs: t1 - t0, toFrameMs: tp - t0 },
      extra: {
        sections: body.querySelectorAll('.sl').length,
        kpiCards: body.querySelectorAll('.kpi > div').length,
        innerTextLength: body.innerText.length,
        summary: kpi ? kpi.innerText.replace(/\s+/g, ' ').trim() : '',
      },
      longTasks: lt,
    };
    try { dlg.close(); } catch (e) {}
    return res;
  }

  async function appPrepareDocDocx() {
    __b.installSaveAsHook();
    return await __b.loadDocForExport('1-24', 'EKSPERTIZA');
  }

  async function appSampleDocDocx() {
    __b.lastSaved = null;
    __b.ltReset();
    const t0 = performance.now();
    const ok = await exportDoc('docx', true);
    const t1 = performance.now();
    const lt = await __b.ltSince(t0, t1);
    const saved = __b.lastSaved;
    return {
      metrics: { ms: t1 - t0 },
      extra: {
        ok: ok === true, doc: DOC, broj: document.getElementById('f_id_br').value,
        saved: saved ? { name: saved.name, size: saved.size, type: saved.type } : null,
        toast: document.getElementById('toast').textContent,
      },
      longTasks: lt,
    };
  }

  async function appPrepareDocPdf() {
    __b.installPrintHook();
    return await __b.loadDocForExport('1-24', 'EKSPERTIZA');
  }

  async function appSampleDocPdf() {
    __b.printCount = 0; __b.printHtmlChars = 0;
    __b.ltReset();
    const t0 = performance.now();
    const ok = await exportDoc('pdf', true);
    const t1 = performance.now();
    const lt = await __b.ltSince(t0, t1);
    const res = {
      metrics: { ms: t1 - t0 },
      extra: {
        ok: ok === true, printCalls: __b.printCount, printHtmlChars: __b.printHtmlChars,
        doc: DOC, broj: document.getElementById('f_id_br').value, toast: document.getElementById('toast').textContent,
      },
      longTasks: lt,
    };
    await new Promise((r) => setTimeout(r, 600));
    return res;
  }

  async function appPrepareBatch() {
    __b.closeDialogs();
    window.showDirectoryPicker = undefined;
    if (!window.__origSaveBlob) {
      window.__origSaveBlob = window.saveBlob;
      window.saveBlob = function (name, blob) {
        window.__benchZip = { name: String(name || ''), size: blob ? blob.size : 0, type: blob ? blob.type : '' };
      };
    }
    showView('dash');
    PA.info();
    const list = PA.list();
    return { selected: list.length, types: [...new Set(list.map((x) => x.x.doc))], first: list[0] ? list[0].o.broj + ' ' + list[0].x.doc : '' };
  }

  async function appSampleBatch() {
    if (PA.run) throw new Error('Batch izvoz je već u toku');
    const dlg = document.getElementById('dPdfAll'); if (dlg.open) dlg.close();
    window.__benchZip = null;
    PA.stop = false; PA.finished = false;
    __b.ltReset();
    const t0 = performance.now();
    document.getElementById('pa_start').click();
    await new Promise((resolve, reject) => {
      const tick = () => {
        try {
          if (PA.finished) return resolve();
          const toastText = document.getElementById('toast').textContent || '';
          if (!PA.run && !document.getElementById('dPdfAll').open && /PDF modul nije učitan|Greška/.test(toastText)) {
            return reject(new Error(toastText));
          }
          if (performance.now() - t0 > 120000) return reject(new Error('batch timeout'));
          setTimeout(tick, 5);
        } catch (e) { reject(e); }
      };
      tick();
    });
    const t1 = performance.now();
    const lt = await __b.ltSince(t0, t1);
    const log = [...document.querySelectorAll('#pa_log li')];
    const zip = window.__benchZip;
    const res = {
      metrics: { ms: t1 - t0 },
      extra: {
        selected: PA.list().length,
        ok: log.filter((li) => li.classList.contains('ok')).length,
        failed: log.filter((li) => li.classList.contains('bad')).length,
        status: document.getElementById('pa_st').textContent,
        progress: document.getElementById('pa_cur').textContent,
        zip: zip ? { name: zip.name, size: zip.size, type: zip.type } : null,
      },
      longTasks: lt,
    };
    try { document.getElementById('pa_stop').click(); } catch (e) {}
    await new Promise((r) => setTimeout(r, 50));
    return res;
  }

  const SCENARIOS = {
    'dashboard-render': {
      description: 'renderDash() na učitanom malom/velikom fiksturu (podrazumevani prikaz, svih 200 redova koliko staje u DOM); renderMs = sinhroni JS + DOM izgradnja, toFrameMs = do sledećeg rAF.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareDashboard, sample: appSampleDashboardRender,
    },
    'dashboard-search': {
      description: 'Pretraga na početnom ekranu (#dq input, upit "exide"): inputToFrameMs obuhvata ugrađeni debounce od 150 ms + renderDash + sledeći rAF.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareDashboard, sample: appSampleDashboardSearch, args: ['exide'],
    },
    'dashboard-filter': {
      description: 'Klik na filter "Otvoreni" u #dFilters: sinhroni click handler (renderDash) i vreme do sledećeg rAF.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareDashboard, sample: appSampleDashboardFilter,
    },
    'history-all': {
      description: 'Otvaranje dijaloga Dokumenti (#bHist) i histRender bez upita (do 60 grupa naloga).',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareHistory, sample: appSampleHistoryAll,
    },
    'history-customer-search': {
      description: 'Pretraga istorije za kupca MARKO TESTIĆ (#hq input -> histRender), filtriranje i grupisanje svih snapshot-ova.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareHistory, sample: appSampleHistoryCustomer, args: ['MARKO TESTIĆ'],
    },
    'customer-autocomplete': {
      description: 'Auto-dopuna kupca u formi naloga: upis "MARKO" -> #f_korisnik input -> scan istorije i naloga + DOM lista predloga.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareAutocomplete, sample: appSampleCustomerAutocomplete, args: ['MARKO'],
    },
    'save-order': {
      description: 'Novi radni nalog (bNalSave -> saveNalog): handlerMs = sinhroni save + renderDash + otvaranje chooser dijaloga; persistMs = od klika do trenutka kada je novi zadnji_br vidljiv u IndexedDB (write lanac je serijski, pa je prethodni upis nalozi završen).',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareSaveOrder, sample: appSampleSaveOrder,
    },
    'backup-create': {
      description: 'EkspertizaDB.autoBackup(true): snimak bez fotografija + upis rezervne kopije + retention (do 12); test kopije se brišu u cleanup-u van merenja.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareBackupCreate, sample: appSampleBackupCreate,
    },
    'backup-restore': {
      description: 'EkspertizaDB.restoreSnapshot(snapshot sa fotografijama): brisanje i ponovni upis kv + fotografija u IndexedDB; snapshot se priprema van merenja.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareBackupRestore, sample: appSampleBackupRestore,
    },
    'statistics': {
      description: 'Klik na Statistika (#bStat -> statRender + showModal): sinhroni handler i vreme do sledećeg rAF.',
      datasets: ['small', '1000', '6000', '10000'],
      prep: appPrepareDashboard, sample: appSampleStatistics,
    },
    'doc-docx': {
      description: 'Izrada Word dokumenta za EKSPERTIZA 1-24 (exportDoc("docx", true)): GeneratorDOCX + docx.Packer.toBlob; saveAs je presreten (download nije meren).',
      datasets: ['small'], requiresLibs: true,
      prep: appPrepareDocDocx, sample: appSampleDocDocx,
    },
    'doc-pdf': {
      description: 'Izrada PDF štampe za EKSPERTIZA 1-24 (exportDoc("pdf", true)): GeneratorPDF.render u skrivenom iframe-u; print() je presreten; uključuje ugrađeno čekanje od 50 ms u render().',
      datasets: ['small'], requiresLibs: false,
      prep: appPrepareDocPdf, sample: appSampleDocPdf,
    },
    'batch-vector-pdf': {
      description: 'Batch izvoz vektorskih PDF-ova (PA.start, ZIP fallback bez showDirectoryPicker): svi izabrani dokumenti malog fikstura; saveBlob je presreten (download nije meren); ZIP se ipak izgradi.',
      datasets: ['small'], requiresLibs: false,
      prep: appPrepareBatch, sample: appSampleBatch,
    },
  };

  /* ---------- public Bench API ---------- */
  async function seedDataset(dataset) {
    if (!STORAGE_ALLOWED) throw new Error('Benchmark skladište je zaključano na ovom origin-u. Koristite x.bat bench (localhost) ili runner sa testprofile=1.');
    removeFrame();
    STATUS('Priprema fikstur ' + dataset + '...');
    await TestHost.clear();
    const r = await fetch('/tests/fixtures/data/dataset-' + dataset + '.json');
    if (!r.ok) throw new Error('Fixture HTTP ' + r.status);
    const snap = await r.json();
    const seeded = await TestHost.seed(snap);
    return { dataset, seeded, meta: snap._meta || null };
  }

  async function mountApp({ timeoutMs = 60000 } = {}) {
    if (!STORAGE_ALLOWED) throw new Error('Benchmark skladište je zaključano na ovom origin-u.');
    fallbackState._s = null;
    removeFrame();
    STATUS('Učitavanje aplikacije...');
    const f = document.createElement('iframe');
    f.id = 'appFrame';
    f.title = 'Ekspertiza aplikacija';
    f.src = '/index.html';
    const loadedPromise = waitFrameLoaded(f, 15000);
    document.body.insertBefore(f, $('results'));
    // Important: do not touch contentWindow before the iframe load task (see waitFrameLoaded).
    await loadedPromise;
    const timing = await waitForNewReady(null, timeoutMs);
    const loaded = await waitForLoad(15000);
    await sleep(20);
    try {
      const pr = frameWindow().__benchProbe;
      if (pr && pr.timeOrigin === timing.timeOrigin) {
        timing.loadEventAt = pr.loadEventAt;
        timing.readyStateAtReady = pr.readyStateAtReady || timing.readyStateAtReady;
      }
    } catch (e) {}
    const helpers = await appCall(appInstallHelpers);
    STATUS('Aplikacija učitana (' + timing.source + ').');
    return { timing, loaded, helpers };
  }

  async function reloadApp({ timeoutMs = 60000 } = {}) {
    if (!STORAGE_ALLOWED) throw new Error('Benchmark skladište je zaključano na ovom origin-u.');
    const f = currentFrame();
    if (!f) throw new Error('Aplikacija nije učitana.');
    fallbackState._s = null;
    let beforeOrigin = null;
    try { beforeOrigin = f.contentWindow.performance.timeOrigin; } catch (e) {}
    STATUS('Reload aplikacije...');
    const loadedPromise = waitFrameLoaded(f, 15000);
    try { f.contentWindow.location.reload(); } catch (e) { f.src = '/index.html?r=' + Date.now(); }
    await loadedPromise;
    const timing = await waitForNewReady(beforeOrigin, timeoutMs);
    const loaded = await waitForLoad(15000);
    await sleep(20);
    try {
      const pr = frameWindow().__benchProbe;
      if (pr && pr.timeOrigin === timing.timeOrigin) {
        timing.loadEventAt = pr.loadEventAt;
        timing.readyStateAtReady = pr.readyStateAtReady || timing.readyStateAtReady;
      }
    } catch (e) {}
    const helpers = await appCall(appInstallHelpers);
    return { timing, loaded, helpers };
  }

  async function prepareScenario(name, { timeoutMs = 10000 } = {}) {
    const sc = SCENARIOS[name];
    if (!sc) throw new Error('Nepoznat scenario: ' + name);
    if (sc.requiresLibs) {
      const libs = await appCall(appWaitExternalLibs, Math.min(timeoutMs, 20000));
      if (!libs.docx && name === 'doc-docx') throw new Error('docx biblioteka nije učitana (CDN nedostupan?)');
    }
    return await appCall(sc.prep);
  }

  async function runSample(name) {
    const sc = SCENARIOS[name];
    if (!sc) throw new Error('Nepoznat scenario: ' + name);
    return await appCall(sc.sample, ...(sc.args || []));
  }

  function summarize(values) {
    const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).slice().sort((a, b) => a - b);
    if (!xs.length) return null;
    const mid = Math.floor(xs.length / 2);
    const median = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
    const p95 = xs[Math.min(xs.length - 1, Math.max(0, Math.ceil(0.95 * xs.length) - 1))];
    return {
      n: xs.length, median, p95, min: xs[0], max: xs[xs.length - 1],
      mean: xs.reduce((s, x) => s + x, 0) / xs.length,
    };
  }

  async function runScenarioWarm(name, { warmups = 1, repeats = 3, timeoutMs = 120000 } = {}) {
    const prep = await prepareScenario(name);
    const warmupErrors = [];
    for (let i = 0; i < warmups; i++) {
      try { await runSample(name); } catch (e) { warmupErrors.push(String(e && e.message || e)); }
    }
    const runs = [];
    const failures = [];
    for (let i = 0; i < repeats; i++) {
      try {
        const r = await runSample(name);
        runs.push(r);
      } catch (e) {
        failures.push({ index: i, error: String(e && e.message || e) });
      }
    }
    const metrics = {};
    const names = new Set();
    runs.forEach((r) => Object.keys(r.metrics || {}).forEach((k) => names.add(k)));
    names.forEach((k) => { metrics[k] = summarize(runs.map((r) => r.metrics && r.metrics[k])); });
    const ltSupported = runs.some((r) => r.longTasks && r.longTasks.supported);
    return {
      scenario: name, description: SCENARIOS[name].description, mode: 'warm', dataset: currentDataset,
      prep, warmups, repeats, warmupErrors, failures, runs, metrics,
      longTasks: {
        supported: ltSupported,
        counts: runs.map((r) => (r.longTasks && r.longTasks.supported ? r.longTasks.count : null)),
        maxMs: runs.map((r) => (r.longTasks && r.longTasks.supported ? r.longTasks.maxMs : null)),
      },
    };
  }

  let currentDataset = null;
  async function loadApp({ dataset = 'small', timeoutMs = 60000 } = {}) {
    const seeded = await seedDataset(dataset);
    currentDataset = dataset;
    const mounted = await mountApp({ timeoutMs });
    try {
      const libs = await appCall(appWaitExternalLibs, 20000);
      const mem = await appCall(appCaptureMemory);
      updatePageInfo({ dataset, seeded, mounted, libs, mem });
    } catch (e) { STATUS('Aplikacija učitana, ali provera biblioteka nije uspela: ' + e.message); }
    return { dataset, seeded, mounted };
  }

  /* ---------- interactive UI ---------- */
  function updatePageInfo(info) {
    const meta = $('resMeta');
    if (meta) meta.textContent = JSON.stringify(info, null, 1);
    document.documentElement.dataset.benchInfo = JSON.stringify(info);
  }
  function fmtMs(x) { return x === null || x === undefined || !Number.isFinite(x) ? '—' : (Math.round(x * 100) / 100).toFixed(2); }
  function renderInteractiveResults(results) {
    const box = $('results'); const tbody = $('resTable').querySelector('tbody');
    tbody.innerHTML = '';
    results.forEach((res) => {
      Object.keys(res.metrics).forEach((metric) => {
        const s = res.metrics[metric];
        const first = res.runs[0] || {};
        const ctx = first.extra ? JSON.stringify(first.extra).slice(0, 260) : '';
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${res.scenario}</td><td>${metric}</td><td>${s ? s.n : 0}</td><td>${s ? fmtMs(s.median) : '—'}</td><td>${s ? fmtMs(s.p95) : '—'}</td><td>${s ? fmtMs(s.min) + ' – ' + fmtMs(s.max) : '—'}</td><td>${res.failures.length}</td><td><code>${ctx.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</code></td>`;
        tbody.appendChild(tr);
      });
    });
    $('resNotes').textContent = 'Metod: medijana i nearest-rank p95 po metrici; vreme je performance.now() unutar iframe-a. Hladan start, memorija i zvanični JSON: node tests/bench/run-benchmark.mjs.';
    box.classList.add('show');
  }

  function wireUI() {
    const scSel = $('scenario');
    Object.entries(SCENARIOS).forEach(([name, sc]) => {
      const o = document.createElement('option');
      o.value = name; o.textContent = name;
      scSel.appendChild(o);
    });
    const guard = $('guard');
    if (!STORAGE_ALLOWED) {
      document.body.classList.add('blocked');
      guard.classList.add('show');
      guard.textContent = 'Benchmark je zaključan na ovom origin-u (' + location.origin + ') da ne bi pregazio proizvodne podatke. Otvorite ga preko x.bat bench (http://localhost:8080/tests/bench/benchmark.html) ili preko runner-a u privremenom browser profilu.';
      ['btnLoad', 'btnRun', 'btnJson'].forEach((id) => { const b = $(id); if (b) b.disabled = true; });
      return;
    }
    $('btnLoad').onclick = async () => {
      try {
        $('btnRun').disabled = true; $('btnLoad').disabled = true;
        await loadApp({ dataset: $('ds').value });
        $('btnRun').disabled = false;
      } catch (e) { STATUS('Greška: ' + e.message); }
      finally { $('btnLoad').disabled = false; }
    };
    $('btnRun').onclick = async () => {
      const ds = $('ds').value;
      const only = $('scenario').value;
      const repeats = Math.max(1, Math.min(20, parseInt($('repeats').value, 10) || 3));
      const warmups = Math.max(0, Math.min(5, parseInt($('warmups').value, 10) || 0));
      const names = only ? [only] : Object.keys(SCENARIOS);
      try {
        $('btnRun').disabled = true; $('btnLoad').disabled = true; $('btnJson').disabled = true;
        if (currentDataset !== ds || !currentFrame()) await loadApp({ dataset: ds });
        const results = [];
        for (const name of names) {
          const sc = SCENARIOS[name];
          if (ds !== 'small' && sc.datasets && !sc.datasets.includes(ds) && !only) { STATUS('Preskačem ' + name + ' za ' + ds + ' (scenario je definisan za small).'); continue; }
          if (ds !== 'small' && sc.datasets && !sc.datasets.includes(ds) && only) throw new Error(name + ' je definisan samo za dataset small.');
          STATUS('Scenariji: reload + ' + name + '...');
          await reloadApp();
          try {
            const r = await runScenarioWarm(name, { warmups, repeats });
            r.dataset = ds;
            results.push(r);
          } catch (e) {
            results.push({ scenario: name, dataset: ds, mode: 'warm', metrics: {}, failures: [{ error: String(e.message || e) }], warmupErrors: [], runs: [] });
          }
        }
        window.__benchInteractiveResults = { when: new Date().toISOString(), dataset: ds, warmups, repeats, results };
        renderInteractiveResults(results);
        $('btnJson').disabled = false;
        STATUS('Završeno: ' + results.length + ' scenarija (warm).');
      } catch (e) { STATUS('Greška: ' + e.message); }
      finally { $('btnRun').disabled = false; $('btnLoad').disabled = false; }
    };
    $('btnJson').onclick = () => {
      const data = window.__benchInteractiveResults;
      if (!data) return;
      const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ekspertiza-phase0-bench-interactive-' + data.dataset + '.json';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    };
  }

  window.Bench = {
    version: 'phase0-bench@1',
    scenarios: Object.keys(SCENARIOS),
    scenarioInfo: (name) => (SCENARIOS[name] ? { description: SCENARIOS[name].description, datasets: SCENARIOS[name].datasets || null } : null),
    storageAllowed: STORAGE_ALLOWED,
    testProfile: TEST_PROFILE,
    isolatedHost: ISOLATED_HOST,
    seedDataset, mountApp, reloadApp, prepareScenario, runSample, runScenarioWarm, loadApp,
    appCall, appEval,
    waitServiceWorker: (ms = 30000) => appCall(appWaitServiceWorker, ms),
    waitExternalLibs: (ms = 20000) => appCall(appWaitExternalLibs, ms),
    captureMemory: () => appCall(appCaptureMemory),
    summarize,
  };

  document.addEventListener('DOMContentLoaded', () => {
    wireUI();
    if (!STORAGE_ALLOWED) return;
    const ds = params.get('dataset') || 'small';
    if ($('ds') && [...$('ds').options].some((o) => o.value === ds)) $('ds').value = ds;
    if (params.get('auto') !== '0') {
      loadApp({ dataset: ds }).catch((e) => STATUS('Greška: ' + e.message));
    } else {
      STATUS('Spremno. Izaberite skup podataka i učitajte aplikaciju.');
    }
  });
})();
