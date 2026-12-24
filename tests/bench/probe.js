/* Phase 0 startup probe, injected only by tests/bench/run-benchmark.mjs through CDP
   Page.addScriptToEvaluateOnNewDocument. Runs in every new document; only activates in
   the app iframe (/index.html). It observes existing DOM/init mutations without modifying
   production code or app state. Timestamps are measured with the iframe's performance.now()
   relative to its navigation timeOrigin. */
(() => {
  try {
    if (!/\/index\.html$/.test(location.pathname)) return;
    const probe = window.__benchProbe = {
      timeOrigin: performance.timeOrigin,
      firstDashboardAt: null,
      readyAt: null,
      loadEventAt: null,
      readyStateAtFirstDashboard: null,
      readyStateAtReady: null,
      longTaskSupported: false,
      longTaskError: '',
      longTasks: [],
      error: '',
    };
    try {
      if (typeof PerformanceObserver !== 'undefined') {
        const obs = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            probe.longTasks.push({ startTime: e.startTime, duration: e.duration, name: e.name });
          }
        });
        if (PerformanceObserver.supportedEntryTypes && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
          obs.observe({ type: 'longtask', buffered: true });
          probe.longTaskSupported = true;
        }
      }
    } catch (e) {
      probe.longTaskError = String(e);
    }
    window.addEventListener('load', () => {
      probe.loadEventAt = performance.now();
    }, { once: true });

    const check = () => {
      try {
        if (!probe.firstDashboardAt) {
          const isDash = typeof DASH === 'object' && DASH && Array.isArray(DASH.rows) && DASH.rows.length > 0 &&
            typeof Hist === 'object' && document.getElementById('dList') && document.getElementById('dList').children.length > 0;
          if (isDash) {
            probe.firstDashboardAt = performance.now();
            probe.readyStateAtFirstDashboard = document.readyState;
          }
        }
        if (!probe.readyAt) {
          const bk = document.getElementById('bkInfo');
          if (probe.firstDashboardAt && bk && /automatskih kopija/.test(bk.textContent || '')) {
            probe.readyAt = performance.now();
            probe.readyStateAtReady = document.readyState;
          }
        }
      } catch (e) {
        probe.error = String(e);
      }
    };
    const mo = new MutationObserver(check);
    mo.observe(document, { childList: true, subtree: true, characterData: true });
    setTimeout(check, 0);
  } catch (e) {
    /* never interfere with the app */
  }
})();
