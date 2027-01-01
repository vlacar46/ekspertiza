// Audit-only verification probe for UI/accessibility/DPI fixes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../../tests/support/server.mjs';
import { BrowserSession, sleep } from '../../../../tests/support/browser.mjs';
import { openApp } from '../../../../tests/support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(HERE, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const out = { viewports: {}, accessibility: {}, contrast: {}, labels: {} };

async function setViewport(page, width, height, dpr = 1) {
  await page.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  await sleep(150);
  await page.evaluate("window.dispatchEvent(new Event('resize'))");
  await sleep(200);
}
async function shot(page, name) {
  const r = await page.conn.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
}
const MEASURE = `(() => {
  const vis = el => { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.display !== 'none' && cs.visibility !== 'hidden'; };
  const rect = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const doc = document.documentElement;
  const inter = [...document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')].filter(vis);
  const offscreen = inter.filter(el => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).map(el => (el.id || el.className || el.tagName) + ':' + Math.round(el.getBoundingClientRect().left) + '..' + Math.round(el.getBoundingClientRect().right));
  const clippedCells = [...document.querySelectorAll('#dList .o-n, #dList .o-m')].filter(vis).filter(el => el.scrollWidth > el.clientWidth + 1).map(el => ({ cls: el.className, text: el.innerText.trim().slice(0, 80), sw: el.scrollWidth, cw: el.clientWidth, title: el.title }));
  const badges = [...document.querySelectorAll('#dList .bdg')].filter(vis).map(b => ({ text: b.textContent.trim(), sw: b.scrollWidth, cw: b.clientWidth, clipped: b.scrollWidth > b.clientWidth + 1 }));
  const cam = document.getElementById('bCameraStatus');
  const camRect = cam ? rect(cam) : null;
  const sb = document.querySelector('.statusbar');
  const statusOverflow = sb ? sb.scrollWidth > sb.clientWidth + 1 : false;
  return {
    vp: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    doc: { sw: doc.scrollWidth, cw: doc.clientWidth, overflowX: getComputedStyle(doc).overflowX },
    offscreen,
    clippedCells,
    clippedCount: clippedCells.length,
    badges,
    badgeClippedCount: badges.filter(b => b.clipped).length,
    camPill: camRect,
    statusText: (sb ? sb.innerText.replace(/\\s+/g, ' ') : ''),
    statusOverflow,
    sbCount: document.getElementById('sbCount')?.textContent || '',
    rowTitles: [...document.querySelectorAll('#dList .o-n, #dList .o-m')].slice(0, 4).map(el => !!el.title),
    dashRows: document.querySelectorAll('#dList .ord').length
  };
})()`;

const s = await startServer({ port: 0, quiet: true });
const b = await new BrowserSession({}).launch();
const p = b.page;
try {
  await openApp(b, s, { dataset: 'small' });
  for (const [w, h, dpr, label] of [
    [1280, 720, 1, '1280x720@100'],
    [1366, 768, 1, '1366x768@100'],
    [911, 512, 1.5, '1366x768@150_effective'],
    [960, 540, 2, '1920x1080@200_effective'],
    [1024, 576, 1.25, '1280x720@125_effective'],
    [1920, 1080, 1, '1920x1080@100']
  ]) {
    await setViewport(p, w, h, dpr);
    out.viewports[label] = await p.evaluate(MEASURE);
    if (['1280x720@100', '1366x768@100', '1366x768@150_effective', '1920x1080@200_effective'].includes(label)) {
      await shot(p, 'after-dashboard-' + label.replace(/[^a-z0-9]+/gi, '-'));
    }
  }
  await setViewport(p, 1366, 768, 1);
  // Accessibility labels: dynamic signature input, seller fields, time fields, decision radio group, search.
  out.labels = await p.evaluate(`(() => {
    const out = {};
    out.pvNew = document.getElementById('pv_new')?.getAttribute('aria-label') || '';
    out.pvQ = document.getElementById('pv_q')?.getAttribute('aria-label') || '';
    out.dq = document.getElementById('dq')?.getAttribute('aria-label') || '';
    out.tH = document.getElementById('t_h')?.getAttribute('aria-label') || '';
    out.tM = document.getElementById('t_m')?.getAttribute('aria-label') || '';
    out.tS = document.getElementById('t_s')?.getAttribute('aria-label') || '';
    out.timeGroup = document.querySelector('.f.wt')?.getAttribute('role') + '/' + document.querySelector('.f.wt')?.getAttribute('aria-label');
    const grp = document.querySelector('#sec-nalaz .chips.radios');
    out.radioRole = grp?.getAttribute('role') || '';
    out.radioLabelledby = grp?.getAttribute('aria-labelledby') || '';
    out.radioLabelText = (document.getElementById(grp?.getAttribute('aria-labelledby') || '')?.textContent || '');
    // Open settings and add a serviceman edit row to inspect dynamic input label.
    document.getElementById('bSet').click();
    document.querySelector('#dSet [data-sadd]')?.click();
    const sname = document.querySelector('[data-sname]');
    out.sname = sname ? { ariaLabel: sname.getAttribute('aria-label') || '', placeholder: sname.placeholder || '' } : null;
    document.querySelector('#dSet [data-close]')?.click();
    return out;
  })()`);
  // Contrast: runtime accentSet for all accents, both themes (hover/oa), plus static CSS tokens.
  out.contrast = await p.evaluate(`(() => {
    const lum = h => { h = String(h || '').toLowerCase(); if (h.length === 4) h = '#' + h[1]+h[1]+h[2]+h[2]+h[3]+h[3]; if (!/^#[0-9a-f]{6}$/.test(h)) return null; const n = parseInt(h.slice(1), 16); const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(n >> 16 & 255) + .7152 * f(n >> 8 & 255) + .0722 * f(n & 255); };
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); if (l1 == null || l2 == null) return null; return +((Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)).toFixed(2); };
    const theme = window.Ekspertiza && Ekspertiza.settings && Ekspertiza.settings.theme;
    const res = { accents: {}, css: {} };
    if (theme) {
      for (const [id, name, hex] of theme.ACCENTS) {
        const light = theme.accentSet(hex, false), dark = theme.accentSet(hex, true);
        res.accents[id] = {
          lightHover: ratio(light.oa, light.ah), lightNormal: ratio(light.oa, light.a), lightHoverColor: light.ah, lightText: light.oa,
          darkHover: ratio(dark.oa, dark.ah), darkNormal: ratio(dark.oa, dark.a), darkHoverColor: dark.ah, darkText: dark.oa
        };
      }
    }
    const cs = getComputedStyle(document.body);
    res.css.lightAh = cs.getPropertyValue('--ah').trim();
    res.css.lightOa = cs.getPropertyValue('--oa').trim();
    res.css.oaOnAh = ratio(res.css.lightOa, res.css.lightAh);
    return res;
  })()`);
  // Setup dialog measure + screenshot.
  out.pageExceptions = p.exceptions.slice();
} finally {
  fs.writeFileSync(path.join(HERE, 'verify-ui-probe.json'), JSON.stringify(out, null, 2) + '\n');
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
console.log(JSON.stringify(out, null, 2));
