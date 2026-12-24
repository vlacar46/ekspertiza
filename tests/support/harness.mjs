// Shared lifecycle helpers for node:test characterization files.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './server.mjs';
import { BrowserSession, sleep } from './browser.mjs';
import { before, after, beforeEach } from 'node:test';
import { openApp, resetApp, waitAppReady, prepareDeterministicPage, FIXTURE_ISO } from './app.mjs';

export { FIXTURE_ISO, sleep, waitAppReady };

/** Registers shared browser/server hooks; each test starts from a freshly seeded small fixture. */
export function useSharedApp(dataset = 'small', opts = {}) {
  const ctx = {};
  before(async () => {
    ctx.server = await startServer({ port: 0, quiet: true });
    ctx.browser = await new BrowserSession({}).launch();
    ctx.page = ctx.browser.page;
    await prepareDeterministicPage(ctx.page, { freeze: true });
  });
  beforeEach(async () => {
    await resetApp(ctx.page, ctx.server, dataset, opts);
    await ctx.page.evaluate(PAGE_HELPERS);
  });
  after(async () => {
    await ctx.browser?.close().catch(() => {});
    await ctx.server?.close().catch(() => {});
  });
  return ctx;
}

export async function launchApp(t, { dataset = 'small', seed = true, freeze = true } = {}) {
  const server = await startServer({ port: 0, quiet: true });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });
  const page = await openApp(browser, server, { dataset, seed, freeze });
  return {
    server, browser, page, dataset,
    url: (p) => server.url(p),
    async reset(ds = dataset, opts = {}) {
      await resetApp(page, server, ds, opts);
    },
  };
}

export async function tempDownloadDir(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ekspertiza-p0-dl-'));
  t.after(async () => { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); });
  return dir;
}

/** Deterministic small helpers executed inside the page. */
export const PAGE_HELPERS = `
  window.__T = {
    set(id, value, ev) {
      const el = document.getElementById(id);
      if (!el) throw new Error('No element #' + id);
      el.value = value;
      if (ev) el.dispatchEvent(new Event(ev, { bubbles: true }));
      return el.value;
    },
    click(sel) {
      const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
      if (!el) throw new Error('No element ' + sel);
      el.click();
      return true;
    },
    input(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) throw new Error('No ' + sel); el.dispatchEvent(new Event('input', { bubbles: true })); return el; },
    change(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) throw new Error('No ' + sel); el.dispatchEvent(new Event('change', { bubbles: true })); return el; },
    grid(id, values) {
      const ins = [...document.querySelectorAll('#grid_' + id + ' input')];
      values.forEach((v, i) => { if (ins[i]) { ins[i].value = v; ins[i].dataset.edited = '1'; } });
      return ins.length;
    },
    readGrid(id) { return [...document.querySelectorAll('#grid_' + id + ' input')].map(i => i.value); },
    async openOrder(broj, doc) {
      const o = (typeof DASH !== 'undefined' && DASH.map.get(broj)) || orderBy(broj);
      if (!o) throw new Error('No order ' + broj);
      openOrder(o.key, doc);
      return true;
    },
    reloadToApp(serverUrl) { return location.href; },
  };
`;

export async function installPageHelpers(page) {
  await page.evaluate(PAGE_HELPERS);
}

export async function reloadApp(page) {
  await page.reload();
  await waitAppReady(page, { timeout: 30000 });
}

export function findFileIn(dir, name) {
  return new Promise((resolve) => {
    const done = setTimeout(() => resolve(null), 5000);
    const tick = async () => {
      try {
        const entries = await fsp.readdir(dir);
        if (entries.includes(name)) { clearTimeout(done); resolve(path.join(dir, name)); return; }
      } catch {}
      setTimeout(tick, 50);
    };
    tick();
  });
}
