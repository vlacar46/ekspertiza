// Phase 0 benchmark runner (dependency-free; Node built-ins + CDP harness).
// Usage examples:
//   node tests/bench/run-benchmark.mjs
//   node tests/bench/run-benchmark.mjs --datasets=small --repeats=3 --cold-repeats=1 --out-json=... --out-md=...
//   node tests/bench/run-benchmark.mjs --quick
// Cold startup = fresh browser process + empty temp profile + empty HTTP cache + no SW; app is mounted in the
// benchmark page iframe for the first time. Warm = same profile after service worker/cache warm-up and reload.
// Fixture seeding, setup, warm-up samples and reloads between scenarios are excluded from timings.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../support/server.mjs';
import { BrowserSession, sleep } from '../support/browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..', '..');
const PROBE_SOURCE = await fsp.readFile(path.join(HERE, 'probe.js'), 'utf8');
const FIXTURE_MANIFEST_PATH = path.join(PROJECT_ROOT, 'tests', 'fixtures', 'data', 'manifest.json');

function parseArgs(argv) {
  const cfg = {
    datasets: ['small', '1000', '10000'],
    repeats: 5,
    coldRepeats: 3,
    warmups: 1,
    warmStartupWarmups: 1,
    startupTimeoutMs: 60000,
    scenarioTimeoutMs: 180000,
    outJson: path.join(PROJECT_ROOT, 'tests', 'docs', 'benchmark-results.json'),
    outMd: path.join(PROJECT_ROOT, 'tests', 'docs', 'benchmark-results.md'),
    quick: false,
    onlyScenarios: null,
  };
  const args = argv.slice(2);
  const get = (name, i) => {
    if (args[i].startsWith('--' + name + '=')) return { value: args[i].slice(name.length + 3), next: i };
    if (args[i] === '--' + name) return { value: args[i + 1], next: i + 1 };
    return null;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--quick') { cfg.quick = true; cfg.datasets = ['small']; cfg.repeats = 3; cfg.coldRepeats = 1; cfg.warmups = 1; cfg.warmStartupWarmups = 1; continue; }
    const keys = ['datasets', 'repeats', 'cold-repeats', 'warmups', 'warm-startup-warmups', 'startup-timeout-ms', 'scenario-timeout-ms', 'out-json', 'out-md', 'only'];
    for (const key of keys) {
      const r = get(key, i);
      if (!r) continue;
      const v = r.value;
      i = r.next;
      if (key === 'datasets') cfg.datasets = String(v).split(',').map((s) => s.trim()).filter(Boolean);
      else if (key === 'repeats') cfg.repeats = Math.max(1, parseInt(v, 10) || 1);
      else if (key === 'cold-repeats') cfg.coldRepeats = Math.max(1, parseInt(v, 10) || 1);
      else if (key === 'warmups') cfg.warmups = Math.max(0, parseInt(v, 10) || 0);
      else if (key === 'warm-startup-warmups') cfg.warmStartupWarmups = Math.max(0, parseInt(v, 10) || 0);
      else if (key === 'startup-timeout-ms') cfg.startupTimeoutMs = Math.max(1000, parseInt(v, 10) || 60000);
      else if (key === 'scenario-timeout-ms') cfg.scenarioTimeoutMs = Math.max(1000, parseInt(v, 10) || 180000);
      else if (key === 'out-json') cfg.outJson = path.resolve(v);
      else if (key === 'out-md') cfg.outMd = path.resolve(v);
      else if (key === 'only') cfg.onlyScenarios = String(v).split(',').map((s) => s.trim()).filter(Boolean);
      break;
    }
  }
  return cfg;
}
const CFG = parseArgs(process.argv);

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(`Timeout after ${ms} ms: ${label}`);
      e.timeout = true;
      reject(e);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function errInfo(e) {
  return { message: String((e && e.message) || e), timeout: !!(e && e.timeout) };
}

function summarize(values) {
  const arr = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).slice().sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  const median = arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  const p95 = arr[Math.min(arr.length - 1, Math.max(0, Math.ceil(0.95 * arr.length) - 1))];
  return {
    count: arr.length, samples: arr, median, p95, min: arr[0], max: arr[arr.length - 1],
    mean: arr.reduce((s, x) => s + x, 0) / arr.length,
  };
}

function aggregateRuns(samples) {
  const keys = new Set();
  samples.forEach((s) => Object.keys((s && s.metrics) || {}).forEach((k) => keys.add(k)));
  const metrics = {};
  for (const k of keys) {
    metrics[k] = summarize(samples.map((s) => s.metrics && s.metrics[k]));
    if (metrics[k]) {
      const raw = samples.map((s) => s.metrics && s.metrics[k]).filter((v) => typeof v === 'number' && Number.isFinite(v));
      metrics[k].samples = raw;
    }
  }
  return metrics;
}

function aggregateLongTasks(samples) {
  const lts = samples.map((s) => s && s.longTasks).filter(Boolean);
  if (!lts.length) return { supported: false, note: 'no samples' };
  const supported = lts.some((x) => x.supported);
  if (!supported) return { supported: false, note: lts[0].error || 'longtask API unavailable' };
  return {
    supported: true,
    counts: lts.map((x) => x.count),
    totalsMs: lts.map((x) => x.totalMs),
    maxMs: lts.map((x) => x.maxMs),
    samplesWithLongTasks: lts.filter((x) => x.count > 0).length,
    overallMaxMs: Math.max(...lts.map((x) => x.maxMs || 0)),
  };
}

function machineInfo() {
  const cpus = os.cpus();
  return {
    platform: process.platform,
    arch: process.arch,
    machine: typeof os.machine === 'function' ? os.machine() : null,
    release: os.release(),
    version: typeof os.version === 'function' ? os.version() : null,
    type: os.type(),
    cpuModel: cpus[0] ? cpus[0].model : null,
    cpuSpeedMHz: cpus[0] ? cpus[0].speed : null,
    cpuCoresLogical: cpus.length,
    totalMemBytes: os.totalmem(),
    freeMemBytesAtStart: os.freemem(),
    node: process.version,
    v8: process.versions.v8,
    hostTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    hostLocale: Intl.DateTimeFormat().resolvedOptions().locale,
  };
}

async function openSession(server, dataset) {
  const browser = await new BrowserSession({}).launch();
  const page = browser.page;
  await page.addInitScript(PROBE_SOURCE);
  await page.navigate(server.url('/tests/bench/benchmark.html?auto=0&testprofile=1'), { timeout: 60000 });
  await page.waitFor("typeof Bench === 'object' && typeof TestHost === 'object'", { timeout: 30000 });
  let seeded;
  if (dataset) {
    seeded = await withTimeout(
      page.evaluate(`Bench.seedDataset(${JSON.stringify(dataset)})`),
      180000,
      `seed fixture ${dataset}`,
    );
  }
  return { browser, page, dataset, seeded };
}

async function closeSession(session) {
  if (!session || !session.browser) return;
  try { await session.browser.close(); } catch (e) { /* ignore */ }
}

async function mountTimed(page, timeoutMs) {
  const mounted = await withTimeout(
    page.evaluate(`Bench.mountApp({timeoutMs: ${Number(timeoutMs)}})`),
    timeoutMs + 30000,
    'mountApp',
  );
  return mounted;
}

async function reloadTimed(page, timeoutMs) {
  const res = await withTimeout(
    page.evaluate(`Bench.reloadApp({timeoutMs: ${Number(timeoutMs)}})`),
    timeoutMs + 30000,
    'reloadApp',
  );
  let swController = null;
  try { swController = await page.evaluate("Bench.appEval('!!navigator.serviceWorker.controller')"); } catch (e) {}
  if (res && res.timing) res.timing.swController = swController;
  return res;
}

function startupSampleFrom(res, mode, extra = {}) {
  const t = res.timing;
  return {
    metrics: {
      firstDashboardAt: t.firstDashboardAt,
      readyAt: t.readyAt,
      ...(typeof t.loadEventAt === 'number' ? { loadEventAt: t.loadEventAt } : {}),
    },
    extra: {
      source: t.source,
      readyStateAtFirstDashboard: t.readyStateAtFirstDashboard,
      readyStateAtReady: t.readyStateAtReady,
      loadEventAt: t.loadEventAt ?? null,
      swController: t.swController ?? null,
      helperLongTaskSupported: !!(res.helpers && res.helpers.longTaskSupported),
      helperGcAvailable: !!(res.helpers && res.helpers.gcAvailable),
      helperMemoryAvailable: !!(res.helpers && res.helpers.memoryAvailable),
      ...extra,
    },
    longTasks: t.startupLongTasks || { supported: false, count: null, totalMs: null, maxMs: null },
  };
}

async function recoverSession(server, session, cfg, dataset) {
  try {
    await withTimeout(session.page.evaluate(`Bench.reloadApp({timeoutMs: 60000})`), 75000, 'recover reload');
    return session;
  } catch (e) {
    await closeSession(session);
    const ns = await openSession(server, dataset);
    await mountTimed(ns.page, cfg.startupTimeoutMs);
    return ns;
  }
}

async function runDataset(server, dataset, cfg, machine) {
  const startedAt = new Date().toISOString();
  const groups = [];
  const memory = [];
  const skipped = [];
  const envNotes = {};
  let session = null;
  try {
    session = await openSession(server, dataset);
    envNotes.browser = session.browser.version;
    envNotes.browserPath = session.browser.browserPath;
    envNotes.launchArgs = session.browser.launchArgs;
    envNotes.page = await session.page.evaluate(`(() => ({
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemoryGB: navigator.deviceMemory ?? null,
      screen: { width: screen.width, height: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight },
      devicePixelRatio: devicePixelRatio,
      locationOrigin: location.origin,
    }))()`);
    const scenarioInfo = await session.page.evaluate('Bench.scenarios.map((n) => ({ name: n, info: Bench.scenarioInfo(n) }))');

    // ---- Cold startup: main session first app load in fresh profile ----
    const coldSamples = [];
    const coldFailures = [];
    const cold1 = await mountTimed(session.page, cfg.startupTimeoutMs);
    coldSamples.push(startupSampleFrom(cold1, 'cold', { freshProfile: true }));

    // Additional cold samples: each in a brand new browser process/profile.
    for (let i = 1; i < cfg.coldRepeats; i++) {
      let s2 = null;
      try {
        s2 = await openSession(server, dataset);
        const m = await mountTimed(s2.page, cfg.startupTimeoutMs);
        coldSamples.push(startupSampleFrom(m, 'cold', { freshProfile: true }));
      } catch (e) {
        coldFailures.push({ index: i, ...errInfo(e) });
      } finally {
        await closeSession(s2);
      }
    }
    groups.push({
      scenario: 'startup', dataset, mode: 'cold',
      description: 'Hladan start: novi browser proces + prazan privremeni profil + prazan HTTP keš + bez service worker-a; prvo učitavanje aplikacije u iframe-u benchmark stranice. Vreme od navigation start iframe-a do spremnosti (performance.now() unutar iframe-a, CDP probe).',
      warmups: 0, repeats: cfg.coldRepeats,
      warmupFailures: [], failures: coldFailures,
      runs: coldSamples,
      metrics: aggregateRuns(coldSamples),
      longTasks: aggregateLongTasks(coldSamples),
      context: coldSamples[0] ? coldSamples[0].extra : null,
    });

    // ---- Memory baseline from freshly mounted app ----
    try {
      const appMem = await withTimeout(session.page.evaluate('Bench.captureMemory()'), 30000, 'captureMemory');
      let cdpDom = null;
      try { cdpDom = await session.browser.conn.send('Memory.getDOMCounters'); } catch (e) {}
      memory.push({ dataset, ...appMem, cdpDomCounters: cdpDom, note: 'merenje nakon prvog mount-a (hladan profil); performance.memory je JS heap renderer procesa (benchmark stranica + iframe aplikacije), GC je pokušan gde je gc() dostupan; CDP Memory.getDOMCounters je za isti renderer.' });
    } catch (e) {
      memory.push({ dataset, error: errInfo(e) });
    }

    // ---- Wait for service worker/cache for warm conditions ----
    let swInfo = null;
    try {
      swInfo = await withTimeout(session.page.evaluate('Bench.waitServiceWorker(30000)'), 45000, 'waitServiceWorker');
    } catch (e) { swInfo = { error: errInfo(e) }; }
    envNotes.serviceWorker = swInfo;
    let libsInfo = null;
    try { libsInfo = await withTimeout(session.page.evaluate('Bench.waitExternalLibs(20000)'), 30000, 'waitExternalLibs'); } catch (e) { libsInfo = { error: errInfo(e) }; }
    envNotes.externalLibs = libsInfo;

    // ---- Warm startup (reload with warm cache/SW), warm-up reloads excluded ----
    const warmSamples = [];
    const warmFailures = [];
    const warmWarmupErrors = [];
    for (let i = 0; i < cfg.warmStartupWarmups; i++) {
      try { await reloadTimed(session.page, cfg.startupTimeoutMs); } catch (e) { warmWarmupErrors.push({ index: i, ...errInfo(e) }); }
    }
    for (let i = 0; i < cfg.repeats; i++) {
      try {
        const rr = await reloadTimed(session.page, cfg.startupTimeoutMs);
        const swc = rr.timing.swController;
        warmSamples.push(startupSampleFrom(rr, 'warm', { freshProfile: false, note: 'isti browser profil, HTTP keš i SW aktivni posle zagrevanja' }));
      } catch (e) {
        warmFailures.push({ index: i, ...errInfo(e) });
        try { session = await recoverSession(server, session, cfg, dataset); } catch (re) { warmFailures.push({ index: i, stage: 'recover', ...errInfo(re) }); break; }
      }
    }
    groups.push({
      scenario: 'startup', dataset, mode: 'warm',
      description: 'Topao start: reload aplikacije u istom browser profilu posle zagrevanja (HTTP keš i service worker aktivni). Vreme od navigation start novog dokumenta do spremnosti (performance.now() unutar iframe-a, CDP probe).',
      warmups: cfg.warmStartupWarmups, repeats: cfg.repeats,
      warmupFailures: warmWarmupErrors, failures: warmFailures,
      runs: warmSamples,
      metrics: aggregateRuns(warmSamples),
      longTasks: aggregateLongTasks(warmSamples),
      context: warmSamples[0] ? warmSamples[0].extra : null,
    });

    // ---- Other scenarios (warm app, reload + prep before each scenario) ----
    for (const { name, info } of scenarioInfo) {
      if (cfg.onlyScenarios && !cfg.onlyScenarios.includes(name)) continue;
      if (info.datasets && !info.datasets.includes(dataset)) {
        skipped.push({ scenario: name, dataset, reason: 'scenario definisan samo za: ' + info.datasets.join(', ') });
        continue;
      }
      const t0 = new Date().toISOString();
      const warmupFailures = [];
      const failures = [];
      const samples = [];
      let prepResult = null;
      let prepFailure = null;
      try {
        const resetRes = await withTimeout(session.page.evaluate('Bench.reloadApp({timeoutMs: 60000})'), 75000, `reset reload before ${name}`);
        try { await withTimeout(session.page.evaluate('Bench.waitExternalLibs(15000)'), 25000, 'waitExternalLibs'); } catch (e) {}
        prepResult = await withTimeout(
          session.page.evaluate(`Bench.prepareScenario(${JSON.stringify(name)}, {timeoutMs: 20000})`),
          45000,
          `prepare ${name}`,
        );
      } catch (e) {
        prepFailure = errInfo(e);
        failures.push({ stage: 'prepare', ...prepFailure });
      }

      if (!prepFailure) {
        // warm-up samples (excluded)
        for (let i = 0; i < cfg.warmups; i++) {
          try {
            await withTimeout(session.page.evaluate(`Bench.runSample(${JSON.stringify(name)})`), cfg.scenarioTimeoutMs, `warmup ${name}`);
          } catch (e) {
            warmupFailures.push({ index: i, ...errInfo(e) });
            try { session = await recoverSession(server, session, cfg, dataset); if (!session) break; } catch (re) { warmupFailures.push({ index: i, stage: 'recover', ...errInfo(re) }); }
            // recoverSession reloaded the app; scenario preparation is repeated so the measured runs start prepared.
            try {
              await withTimeout(session.page.evaluate(`Bench.prepareScenario(${JSON.stringify(name)}, {timeoutMs: 20000})`), 45000, `re-prepare ${name}`);
            } catch (re) { prepFailure = errInfo(re); break; }
          }
        }
      }

      if (!prepFailure) {
        for (let i = 0; i < cfg.repeats; i++) {
          try {
            const r = await withTimeout(session.page.evaluate(`Bench.runSample(${JSON.stringify(name)})`), cfg.scenarioTimeoutMs, `sample ${name}`);
            samples.push(r);
          } catch (e) {
            failures.push({ index: i, ...errInfo(e) });
            try { session = await recoverSession(server, session, cfg, dataset); } catch (re) { failures.push({ index: i, stage: 'recover', ...errInfo(re) }); break; }
            try {
              await withTimeout(session.page.evaluate(`Bench.prepareScenario(${JSON.stringify(name)}, {timeoutMs: 20000})`), 45000, `re-prepare after failure ${name}`);
            } catch (re) { failures.push({ index: i, stage: 're-prepare', ...errInfo(re) }); break; }
          }
        }
      }

      groups.push({
        scenario: name, dataset, mode: 'warm',
        description: info.description,
        startedAt: t0,
        prep: prepResult,
        warmups: cfg.warmups, repeats: cfg.repeats,
        warmupFailures, failures,
        runs: samples,
        metrics: aggregateRuns(samples),
        longTasks: aggregateLongTasks(samples),
        context: samples[0] ? { extra: samples[0].extra || null, context: samples[0].context || null } : null,
      });
    }
  } catch (e) {
    envNotes.sessionError = errInfo(e);
  } finally {
    await closeSession(session);
  }
  return { dataset, startedAt, finishedAt: new Date().toISOString(), groups, memory, skipped, envNotes };
}

/* ---------- Markdown report ---------- */
function fmt(x, digits = 2) {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return Number(x).toFixed(digits);
}
function mdEsc(s) { return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '); }

function scenarioContextLine(group) {
  const c = group.context;
  if (!c) return '';
  const extra = c.extra || c;
  if (!extra || typeof extra !== 'object') return '';
  const parts = [];
  for (const [k, v] of Object.entries(extra)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'object') parts.push(`${k}=${JSON.stringify(v)}`);
    else parts.push(`${k}=${v}`);
  }
  return parts.join('; ');
}

function renderMarkdown(result) {
  const L = [];
  L.push('# Phase 0 baseline benchmark — Ekspertiza');
  L.push('');
  L.push(`Generisano: ${result.startedAt} → ${result.finishedAt}`);
  L.push('');
  L.push('## Okruženje i uslovi');
  L.push('');
  L.push('| Stavka | Vrednost |');
  L.push('| --- | --- |');
  const m = result.environment.machine;
  L.push(`| OS | ${mdEsc(m.type)} ${mdEsc(m.release)} (${mdEsc(m.version || 'n/a')}), ${mdEsc(m.arch)} |`);
  L.push(`| CPU | ${mdEsc(m.cpuModel)} — ${m.cpuCoresLogical} logičkih jezgara @ ${m.cpuSpeedMHz || '?'} MHz |`);
  L.push(`| RAM | ${fmt(m.totalMemBytes / 1073741824, 1)} GiB ukupno (${fmt(m.freeMemBytesAtStart / 1073741824, 1)} GiB slobodno na startu) |`);
  L.push(`| Node / V8 | ${mdEsc(m.node)} / ${mdEsc(m.v8)} |`);
  const b = result.environment.browser || {};
  L.push(`| Browser | ${mdEsc(b.product || '')} (${mdEsc(b.revision || '')}); JS ${mdEsc(b.jsVersion || '')} |`);
  L.push(`| Browser flags | \`${mdEsc((b.launchArgs || []).join(' '))}\` |`);
  L.push(`| Benchmark origin | ${mdEsc((b.page && b.page.locationOrigin) || '')} (testprofile=1, privremeni profil) |`);
  L.push(`| Prozor / ekran | window-size 1366x900; screen ${mdEsc(JSON.stringify(b.page && b.page.screen))}; DPR ${b.page && b.page.devicePixelRatio} |`);
  L.push(`| Jezik / zona | ${mdEsc(b.page && b.page.language)} / ${mdEsc(b.page && b.page.timezone)} |`);
  L.push(`| Hardverska paralelnost / deviceMemory | ${b.page && b.page.hardwareConcurrency} / ${b.page && b.page.deviceMemoryGB} GiB |`);
  L.push(`| Server | lokalni Node HTTP server (tests/support/server.mjs), loopback, port 0 |`);
  L.push(`| Vreme | pravi sistemski sat (nije zamrznut); fikstur ima fiksne datume; vremenska zona browsera kao na hostu |`);
  L.push(`| Merni metod | performance.now() unutar iframe-a aplikacije; CDP probe za startup; rAF za \"do sledećeg frejma\"; longtask PerformanceObserver; performance.memory (GC pokušan) |`);
  L.push('');
  L.push('## Konfiguracija');
  L.push('');
  L.push('```json');
  L.push(JSON.stringify(result.config, null, 2));
  L.push('```');
  L.push('');
  L.push('Fiksturi (deterministički, sintetički; seed 20261223):');
  L.push('');
  L.push('| Dataset | Fajl | Nalozi | Dokumenti | Kupci | Modeli | Fotografije | Bajtovi | SHA-256 |');
  L.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const f of result.fixtures.datasets || []) {
    L.push(`| ${mdEsc(f.kind)} | ${mdEsc(f.file)} | ${f.orders ?? '—'} | ${f.documents ?? '—'} | ${f.customers ?? '—'} | ${f.models ?? '—'} | ${f.photos ?? '—'} | ${f.bytes} | \`${mdEsc(f.sha256)}\` |`);
  }
  L.push('');
  L.push('## Rezultati (ms)');
  L.push('');
  L.push('Medijana i p95 su izračunati po metrici iz sirovih uzoraka; p95 = nearest-rank (indeks `ceil(0.95*n)-1` u sortiranom nizu). `n` je broj uspešnih uzoraka; greške su navedene u koloni. Detaljni sirovi uzorci su u JSON-u.');
  L.push('');
  L.push('| Scenario | Dataset | Mode | Metrika | n | Medijana | p95 | Min–max | Greške |');
  L.push('| --- | --- | --- | --- | ---: | ---: | ---: | --- | ---: |');
  for (const g of result.measurements) {
    const failN = (g.failures || []).length + (g.warmupFailures || []).length;
    const keys = Object.keys(g.metrics || {});
    if (!keys.length) {
      L.push(`| ${g.scenario} | ${g.dataset} | ${g.mode} | — | 0 | — | — | — | ${failN} |`);
      continue;
    }
    for (const k of keys) {
      const s = g.metrics[k];
      if (!s) { L.push(`| ${g.scenario} | ${g.dataset} | ${g.mode} | ${k} | 0 | — | — | — | ${failN} |`); continue; }
      L.push(`| ${g.scenario} | ${g.dataset} | ${g.mode} | ${k} | ${s.count} | ${fmt(s.median)} | ${fmt(s.p95)} | ${fmt(s.min)} – ${fmt(s.max)} | ${failN} |`);
    }
  }
  L.push('');
  L.push('## Kontekst prvog uspešnog uzorka i long tasks');
  L.push('');
  L.push('| Scenario | Dataset | Mode | Kontekst | Long tasks (podržano; broj po uzorku; max ms) |');
  L.push('| --- | --- | --- | --- | --- |');
  for (const g of result.measurements) {
    const ctx = scenarioContextLine(g).slice(0, 900).replace(/\|/g, '\\|');
    const lt = g.longTasks && g.longTasks.supported
      ? `da; counts=[${(g.longTasks.counts || []).join(',')}]; max=${fmt(g.longTasks.overallMaxMs)}`
      : `ne (${mdEsc((g.longTasks && (g.longTasks.note || g.longTasks.error)) || 'nije merljivo')})`;
    L.push(`| ${g.scenario} | ${g.dataset} | ${g.mode} | ${ctx || '—'} | ${lt} |`);
  }
  L.push('');
  L.push('## Memorija / heap (osvežen mount)');
  L.push('');
  L.push('| Dataset | usedJSHeapSize (MB) | totalJSHeapSize (MB) | limit (MB) | DOM čvorovi (aplikacija) | CDP nodes / documents / listeners | GC | longtask API |');
  L.push('| --- | ---: | ---: | ---: | ---: | --- | --- | --- |');
  for (const mem of result.memory || []) {
    if (mem.error) { L.push(`| ${mem.dataset} | — | — | — | — | — | — | greška: ${mdEsc(mem.error.message)} |`); continue; }
    const mm = mem.memory || {};
    const c = mem.cdpDomCounters || {};
    L.push(`| ${mem.dataset} | ${fmt((mm.usedJSHeapSize || 0) / 1048576)} | ${fmt((mm.totalJSHeapSize || 0) / 1048576)} | ${fmt((mm.jsHeapSizeLimit || 0) / 1048576)} | ${mem.domElements ?? '—'} | ${c.nodes ?? '—'} / ${c.documents ?? '—'} / ${c.jsEventListeners ?? '—'} | ${mem.gcRan ? 'da' : (mem.gcAvailable ? 'nije izvršen' : 'nije dostupno')} | ${mem.longTaskSupported ? 'da' : 'ne'} |`);
  }
  L.push('');
  if (result.skipped && result.skipped.length) {
    L.push('## Preskočeni scenariji');
    L.push('');
    for (const s of result.skipped) L.push(`- \`${s.scenario}\` na datasetu \`${s.dataset}\`: ${s.reason}`);
    L.push('');
  }
  L.push('## Greške i prekidi');
  L.push('');
  const anyFail = result.measurements.some((g) => (g.failures || []).length || (g.warmupFailures || []).length);
  if (!anyFail) L.push('Nije bilo grešaka ni timeout-a u merenim uzorcima.');
  else {
    for (const g of result.measurements) {
      const all = [...(g.warmupFailures || []).map((x) => ({ ...x, stage: 'warmup' })), ...(g.failures || [])];
      if (!all.length) continue;
      for (const f of all) L.push(`- \`${g.scenario}\` / \`${g.dataset}\` / \`${g.mode}\`: ${mdEsc(JSON.stringify(f))}`);
    }
  }
  L.push('');
  L.push('## Ograničenja merenja');
  L.push('');
  for (const lim of result.limitations) L.push(`- ${lim}`);
  L.push('');
  return L.join('\n');
}

/* ---------- Main ---------- */
const server = await startServer({ port: 0, quiet: true });
const startedAt = new Date().toISOString();
const machine = machineInfo();
const fixtureManifest = JSON.parse(await fsp.readFile(FIXTURE_MANIFEST_PATH, 'utf8'));

const result = {
  schema: 'ekspertiza-phase0-bench@1',
  startedAt,
  finishedAt: null,
  environment: { machine, browser: null, server: { type: 'tests/support/server.mjs local static HTTP (Node built-in)', url: server.url('/') } },
  config: {
    datasets: CFG.datasets, repeats: CFG.repeats, coldRepeats: CFG.coldRepeats, warmups: CFG.warmups,
    warmStartupWarmups: CFG.warmStartupWarmups, startupTimeoutMs: CFG.startupTimeoutMs, scenarioTimeoutMs: CFG.scenarioTimeoutMs,
    onlyScenarios: CFG.onlyScenarios, quick: CFG.quick,
    p95Method: 'nearest-rank on sorted samples: index ceil(0.95*n)-1',
    measurementClock: 'performance.now() inside app iframe (ms); startup probe timestamps in iframe timeline',
    fixtureSeeding: 'excluded (TestHost.seed before mount); fixture seeding also runs before each cold sample',
    warmDefinition: 'same browser profile after service worker ready and excluded warm-up reload(s)',
  },
  fixtures: fixtureManifest,
  measurements: [],
  memory: [],
  skipped: [],
  envNotes: {},
  limitations: [],
};

let fatal = null;
try {
  for (const ds of CFG.datasets) {
    console.log(`\n=== Dataset ${ds}: cold startup x${CFG.coldRepeats} + warm suite (warmups=${CFG.warmups}, repeats=${CFG.repeats}) ===`);
    const res = await runDataset(server, ds, CFG, machine);
    result.measurements.push(...res.groups);
    result.memory.push(...res.memory);
    result.skipped.push(...res.skipped);
    result.envNotes[ds] = res.envNotes;
    if (!result.environment.browser) {
      result.environment.browser = { ...res.envNotes.browser, path: res.envNotes.browserPath, launchArgs: res.envNotes.launchArgs, page: res.envNotes.page };
    }
    for (const g of res.groups) {
      const ks = Object.entries(g.metrics).map(([k, s]) => (s ? `${k}=${fmt(s.median)}ms p95=${fmt(s.p95)} n=${s.count}` : `${k}=—`));
      console.log(`  ${g.scenario.padEnd(24)} ${g.mode.padEnd(4)} failures=${g.failures.length + g.warmupFailures.length}  ${ks.join('  ')}`);
    }
    for (const mem of res.memory) console.log(`  memory ${ds}: ${JSON.stringify({ usedMB: mem.memory ? +(mem.memory.usedJSHeapSize / 1048576).toFixed(2) : null, totalMB: mem.memory ? +(mem.memory.totalJSHeapSize / 1048576).toFixed(2) : null, gcRan: mem.gcRan, domNodes: mem.cdpDomCounters && mem.cdpDomCounters.nodes })}`);
  }
} catch (e) {
  fatal = errInfo(e);
  console.error('FATAL:', fatal.message);
} finally {
  result.finishedAt = new Date().toISOString();
  result.environment.machine = machine;
  result.environment.machine.freeMemBytesAtEnd = os.freemem();
  result.limitations = [
    'Hladan start meri prvi mount aplikacije u novom browser procesu/privremenom profilu; benchmark stranica je već učitana pre merenja. Zagrevanje JIT-a/keša je stoga drugačije nego kod ručnog otvaranja index.html u već pokrenutom browseru.',
    'Topao start je reload u istom profilu nakon što je service worker spreman; sw.js koristi mreža-prvo (network-first) pa se lokalni fajlovi i eksterni CDN skriptovi i dalje osvežavaju sa mreže kada je dostupna.',
    'Aplikacija učitava docx/FileSaver/XLSX sa eksternih CDN-ova (unpkg/cdnjs); brzina mreže i keš utiču na startup/loadEventAt i na doc-docx scenario. doc-docx je izmeren samo na small fiksturu.',
    'Vremena do sledećeg frejma koriste requestAnimationFrame u headless browseru (kadenca frejmova ~16.7 ms); toFrameMs uključuje tu kadencu, nije čist paint timestamp.',
    'dashboard-search uključuje ugrađeni debounce od 150 ms u aplikaciji (input -> MutationObserver -> rAF).',
    'save-order: handlerMs je sinhroni click handler (saveNalog + renderDash + openChooser); persistMs je od klika do trenutka kada je novi zadnji_br vidljiv u IndexedDB kroz ponovljene read-only transakcije (uključuje otvaranje nove veze, čekanje serijskog write lanca i readback), pa sadrži i tu malu readback režiju; pollAttempts je zabeležen u kontekstu.',
    'backup-create/restore mere IndexedDB upis/brisanje i uključuju upis celokupne istorije i naloga; rezervne kopije napravljene tokom benchmarka brišu se u cleanup-u van merenja. Snapshot za backup-restore drži se u memoriji iframe-a van merenja.',
    'doc-docx presreće FileSaver.saveAs i meri generisanje DOCX blob-a bez stvarnog download-a; doc-pdf presreće window.print skrivenog iframe-a (uključuje ugrađeno setTimeout 50 ms u GeneratorPDF.render) i ne otvara dijalog štampe; batch-vector-pdf presreće saveBlob i meri vektorsku izgradnju PDF-ova i ZIP-a bez download-a. Stvarni download/print tok i bajtovi pokriveni su zlatnim izlazima (tests/golden/) i ručnim proverama.',
    'batch-vector-pdf je meren samo na small fiksturu (svih 14 izabranih dokumenata); za 1.000/10.000 bi izvoz trajao više minuta i nije deo Phase 0 baseline-a.',
    'performance.memory i CDP Memory.getDOMCounters obuhvataju renderer proces (benchmark stranicu i iframe aplikacije zajedno), ne izolovan JS heap same aplikacije; GC je pokušan samo ako je gc() dostupan (--js-flags=--expose-gc). Broj DOM čvorova aplikacije je posebno zabeležen.',
    'Long tasks (PerformanceObserver tip longtask, prag 50 ms) su mereni gde ih browser podržava; odsustvo long taska ne znači da nema zadržavanja kraćih od 50 ms. Startup long tasks se odnose na dokument do trenutka readyAt.',
    'Sve mereno je na jednoj mašini u jednom procesu po uzorku; medijana/p95 su deskriptivni za ovaj baseline, ne statistički test performansi. Prag p95 za n<20 je najveći uzorak (nearest-rank).',
    'Fiksturi su sintetički i deterministički (seed 20261223), izolovani od proizvodnih podataka; stvarni podaci mogu imati drugačiju raspodelu i veličinu fotografija.',
    'Benchmark stranica je test-only i nije povezana iz proizvodne navigacije; interaktivni režim radi na localhost origin-u radi izolacije od proizvodnih podataka na 127.0.0.1.',
  ];
  await server.close().catch(() => {});
  try {
    await fsp.mkdir(path.dirname(CFG.outJson), { recursive: true });
    await fsp.writeFile(CFG.outJson, JSON.stringify(result, null, 2) + '\n', 'utf8');
    await fsp.mkdir(path.dirname(CFG.outMd), { recursive: true });
    await fsp.writeFile(CFG.outMd, renderMarkdown(result) + '\n', 'utf8');
    console.log(`\nJSON: ${CFG.outJson}\nMD:   ${CFG.outMd}`);
  } catch (e) {
    console.error('Ne mogu da upišem rezultate:', e.message);
    process.exitCode = 1;
  }
  if (fatal) process.exitCode = 1;
}
