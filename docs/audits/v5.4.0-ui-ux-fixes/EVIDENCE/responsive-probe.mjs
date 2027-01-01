// Audit-only responsive probe for effective CSS viewports of high-DPI displays.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../../tests/support/server.mjs';
import { BrowserSession, sleep } from '../../../../tests/support/browser.mjs';
import { openApp } from '../../../../tests/support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = {};

async function setViewport(page, width, height, dpr = 1) {
  await page.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  await sleep(150);
  await page.evaluate("window.dispatchEvent(new Event('resize'))");
  await sleep(200);
}
const MEASURE = `(() => {
  const vis = el => { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'; };
  const rect = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const inter = [...document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')].filter(vis);
  const off = inter.filter(el => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).map(el => (el.id || el.tagName) + ':' + Math.round(el.getBoundingClientRect().left) + '..' + Math.round(el.getBoundingClientRect().right));
  const clipped = [...document.querySelectorAll('.ord>*,.dtools>*,.statusbar>*,.dhead>*,.cmdbar>*')].filter(vis).filter(el => el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow === 'hidden').map(el => el.className + ':' + el.scrollWidth + '/' + el.clientWidth);
  const dlgs = [...document.querySelectorAll('dialog[open]')].map(d => ({ id: d.id, r: rect(d), fitsW: d.getBoundingClientRect().width <= innerWidth, fitsH: d.getBoundingClientRect().height <= innerHeight, scrollH: d.scrollHeight, clientH: d.clientHeight }));
  const entry = { vp: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }, doc: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }, off, clipped: clipped.slice(0, 12), clippedCount: clipped.length, dlgs };
  entry.badges = [...document.querySelectorAll('.ord .bdg')].slice(0, 4).map(b => ({ text: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width), sw: b.scrollWidth, cw: b.clientWidth, cell: Math.round(b.closest('.o-st').getBoundingClientRect().width) }));
  return entry;
})()`;

const s = await startServer({ port: 0, quiet: true });
const b = await new BrowserSession({}).launch();
const p = b.page;
try {
  await openApp(b, s, { dataset: 'small' });
  for (const [w, h, dpr, label] of [[911, 512, 1.5, '1366x768@150_effective'], [960, 540, 2, '1920x1080@200_effective'], [1024, 576, 1.25, '1280x720@125_effective']]) {
    await setViewport(p, w, h, dpr);
    out[label] = { dashboard: await p.evaluate(MEASURE) };
    const shotRes = await p.conn.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(HERE, 'screenshots', `probe-dashboard-${label}.png`), Buffer.from(shotRes.data, 'base64'));
    await p.evaluate("document.getElementById('bSet').click()");
    await sleep(250);
    out[label].settings = await p.evaluate(MEASURE);
    await p.evaluate("document.querySelector('#dSet [data-close]').click()");
    await sleep(100);
    await p.evaluate("document.getElementById('bHist').click()");
    await sleep(250);
    out[label].history = await p.evaluate(MEASURE);
    await p.evaluate("document.querySelector('#dHist [data-close]').click()");
    await sleep(100);
  }
} finally {
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
fs.writeFileSync(path.join(HERE, 'responsive-probe.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
