// Shared helpers for Phase 0 browser tests, golden capture and benchmarks.
// Uses only Node built-ins and the tiny CDP harness in browser.mjs.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { sleep } from './browser.mjs';

export const FIXTURE_ISO = '2026-12-23T09:00:00.000Z';

export async function prepareDeterministicPage(page, { freeze = true } = {}) {
  await page.setTimezone('Europe/Belgrade').catch(() => {});
  if (freeze) await page.freezeTime(FIXTURE_ISO);
}

export async function seedFixture(page, server, dataset = 'small') {
  await page.clearOrigin(server.origin);
  await page.navigate(server.url('/tests/support/blank.html'));
  const seeded = await page.evaluate(`(async () => {
    const r = await fetch('/tests/fixtures/data/dataset-${dataset}.json');
    if (!r.ok) throw new Error('Fixture HTTP ' + r.status);
    const snap = await r.json();
    return await TestHost.seed(snap);
  })()`);
  return seeded;
}

export async function waitAppReady(page, { timeout = 30000, empty = false } = {}) {
  await page.waitFor(
    `typeof DASH === 'object' && typeof Hist === 'object' && typeof Nal === 'object' &&
     document.getElementById('sbCount')?.textContent.startsWith('Arhiva') &&
     (${empty ? 'true' : 'DASH.map.size > 0 && document.getElementById("dList").children.length > 0'})`,
    { timeout },
  );
  // init() awaits the automatic backup and updates #bkInfo before the app is fully idle.
  await page.waitFor(`/automatskih kopija/.test(document.getElementById('bkInfo')?.textContent || '')`, { timeout: 15000 }).catch(() => {});
}

export async function openApp(browser, server, { dataset = 'small', freeze = true, seed = true, empty = false } = {}) {
  await prepareDeterministicPage(browser.page, { freeze });
  if (seed) await seedFixture(browser.page, server, dataset);
  await browser.page.navigate(server.url('/index.html'));
  await waitAppReady(browser.page, { empty });
  return browser.page;
}

export async function resetApp(page, server, dataset = 'small', opts = {}) {
  await seedFixture(page, server, dataset);
  await page.navigate(server.url('/index.html'));
  await waitAppReady(page, opts);
}

/** Read the small fixture through the production globals (no UI mutation). */
export async function appSummary(page) {
  return page.evaluate(`(() => ({
    view: VIEW, doc: DOC, rows: DASH.rows.length, orders: DASH.map.size,
    hist: Hist.peek().length, nal: Object.keys(Nal.all()).length,
    setupOpen: !!document.getElementById('dSetup')?.open,
    toast: document.getElementById('toast')?.textContent || '',
  }))()`);
}

/** Open an order document through the real dashboard/order functions. */
export async function openOrderDoc(page, broj, doc, { timeout = 10000 } = {}) {
  await page.evaluate(`(() => {
    const o = DASH.map.get(${JSON.stringify(broj)}) || orderBy(${JSON.stringify(broj)});
    if (!o) throw new Error('Nema naloga ${broj}');
    openOrder(o.key, ${JSON.stringify(doc)});
  })()`);
  await page.waitFor(`VIEW === 'form' && DOC === ${JSON.stringify(doc)} && document.getElementById('f_id_br')?.value === ${JSON.stringify(broj)}`, { timeout });
}

export async function setFileFromBuffer(page, selector, buffer, name, type = 'application/octet-stream') {
  const b64 = Buffer.from(buffer).toString('base64');
  return page.evaluate(`(() => {
    const bin = atob(${JSON.stringify(b64)});
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} });
    const dt = new DataTransfer(); dt.items.add(file);
    const inp = document.querySelector(${JSON.stringify(selector)});
    if (!inp) throw new Error('Input not found: ' + ${JSON.stringify(selector)});
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return { name: file.name, size: file.size };
  })()`);
}

export async function setFileFromPath(page, selector, filePath, name = path.basename(filePath), type = 'application/octet-stream') {
  const buf = await fsp.readFile(filePath);
  return setFileFromBuffer(page, selector, buf, name, type);
}

export async function setFileFromText(page, selector, text, name, type = 'application/json') {
  return setFileFromBuffer(page, selector, Buffer.from(text, 'utf8'), name, type);
}

export async function readDownload(page, dir, nameHint, trigger, opts = {}) {
  const { path: file, triggerResult } = await page.waitForDownload(trigger, { dir, ...opts });
  const data = await fsp.readFile(file);
  const base = path.basename(file);
  return { data, path: file, filename: base, nameHint, triggerResult };
}

/** Calls exportDoc through the real UI entry point and returns the offered download. */
export async function exportCurrent(page, kind, dir, { noSave = true } = {}) {
  const trigger = () => page.evaluate(`(async () => {
    const r = await exportDoc(${JSON.stringify(kind)}, ${noSave ? 'true' : 'false'});
    return { ok: r === true, toast: document.getElementById('toast')?.textContent || '' };
  })()`);
  return page.waitForDownload(trigger, { dir });
}

export const sleepMs = sleep;
