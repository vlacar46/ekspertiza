// Audit-only capture and measurement script. Does not modify production files.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../../tests/support/server.mjs';
import { BrowserSession, sleep } from '../../../../tests/support/browser.mjs';
import { openApp, waitAppReady } from '../../../../tests/support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(HERE, 'screenshots');
await fsp.mkdir(SHOTS, { recursive: true });

const results = { capturedAt: new Date().toISOString(), viewports: {}, screens: [], accessibility: {}, dialogs: {}, functional: {} };

const METRICS_JS = `(() => {
  const visible = el => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
  };
  const rect = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const desc = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0,2).join('.') : '');
  const interactive = [...document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')].filter(visible);
  const offscreen = interactive.filter(el => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).map(el => ({ el: desc(el), r: rect(el), text: (el.innerText || el.getAttribute('aria-label') || el.value || '').trim().slice(0, 60) }));
  const clipped = [...document.querySelectorAll('button,label,.f,.mute,.bdg,.ni,.ohead span,.ord>*,.ddesc,.nserv *,.statusbar *,.architem *,.pvrow *,dialog h2')].filter(visible).filter(el => el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow === 'hidden').map(el => ({ el: desc(el), text: (el.innerText || '').trim().slice(0, 70), sw: el.scrollWidth, cw: el.clientWidth }));
  const accName = el => {
    const al = el.getAttribute('aria-label'); if (al && al.trim()) return al.trim();
    const lb = el.getAttribute('aria-labelledby'); if (lb) { const t = lb.split(/\\s+/).map(id => (document.getElementById(id) || {}).innerText || '').join(' ').trim(); if (t) return t; }
    const title = el.getAttribute('title'); if (title && title.trim()) return title.trim();
    const txt = (el.innerText || el.textContent || '').trim(); if (txt) return txt;
    if (el.id) { const l = document.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id) + '"]'); if (l && (l.innerText.trim() || l.textContent.trim())) return (l.innerText || l.textContent).trim(); }
    const wrap = el.closest && el.closest('label'); if (wrap && (wrap.innerText.trim() || wrap.textContent.trim())) return (wrap.innerText || wrap.textContent).trim();
    const ph = el.getAttribute('placeholder'); if (ph && ph.trim()) return ph.trim();
    const img = el.querySelector && el.querySelector('img[alt]'); if (img && img.alt && img.alt.trim()) return img.alt.trim();
    return '';
  };
  const missingNames = interactive.filter(el => !accName(el)).map(el => ({ el: desc(el), html: el.outerHTML.slice(0, 180) }));
  const smallTargets = interactive.filter(el => { const r = el.getBoundingClientRect(); return r.width < 24 || r.height < 24; }).map(el => ({ el: desc(el), r: rect(el), text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 50) }));
  const parse = s => { const m = String(s || '').match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const blend = (fg, bg) => ({ r: Math.round(fg.r * fg.a + bg.r * (1 - fg.a)), g: Math.round(fg.g * fg.a + bg.g * (1 - fg.a)), b: Math.round(fg.b * fg.a + bg.b * (1 - fg.a)), a: 1 });
  const bgOf = el => {
    const layers = [];
    let e = el;
    while (e && e.nodeType === 1) {
      const cs = getComputedStyle(e);
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.999) break; }
      e = e.parentElement;
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) bg = blend(layers[i], bg);
    return bg;
  };
  const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const contrast = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const lowContrast = [];
  for (const el of [...document.querySelectorAll('body *')]) {
    if (!visible(el)) continue;
    const tag = el.tagName;
    if (['SCRIPT','STYLE','OPTION','HEAD','META','LINK','SVG','PATH','USE','IMG'].includes(tag)) continue;
    const direct = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (!direct) continue;
    const txt = (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 50);
    if (!txt) continue;
    const cs = getComputedStyle(el);
    const fg0 = parse(cs.color); if (!fg0) continue;
    let hasBgImage = false;
    for (let a = el; a && a.nodeType === 1; a = a.parentElement) { if (getComputedStyle(a).backgroundImage !== 'none') { hasBgImage = true; break; } }
    if (hasBgImage) continue;
    const bg = bgOf(el);
    const fg = fg0.a < 1 ? blend(fg0, bg) : fg0;
    const ratio = contrast(fg, bg);
    const size = parseFloat(cs.fontSize) || 14; const bold = parseInt(cs.fontWeight, 10) >= 600;
    const large = size >= 24 || (size >= 18.66 && bold);
    const threshold = large ? 3 : 4.5;
    if (ratio < threshold) lowContrast.push({ el: desc(el), text: txt, ratio: Math.round(ratio * 100) / 100, size, color: cs.color, bg: 'rgb(' + bg.r + ', ' + bg.g + ', ' + bg.b + ')' });
  }
  lowContrast.sort((a, b) => a.ratio - b.ratio);
  const openDialogs = [...document.querySelectorAll('dialog[open]')].map(d => ({ id: d.id, r: rect(d), fitsW: d.getBoundingClientRect().width <= innerWidth, fitsH: d.getBoundingClientRect().height <= innerHeight, scrollH: d.scrollHeight, clientH: d.clientHeight }));
  const doc = document.documentElement;
  return {
    viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    document: { sw: doc.scrollWidth, cw: doc.clientWidth, sh: doc.scrollHeight, ch: doc.clientHeight, overflowX: getComputedStyle(document.body).overflowX },
    dialogCount: openDialogs.length, openDialogs,
    offscreen, clipped: clipped.slice(0, 30), clippedCount: clipped.length,
    missingNames: missingNames.slice(0, 30), missingNameCount: missingNames.length,
    smallTargets: smallTargets.slice(0, 40), smallTargetCount: smallTargets.length,
    lowContrast: lowContrast.slice(0, 30), lowContrastCount: lowContrast.length
  };
})()`;

async function setViewport(page, width, height, dpr = 1) {
  await page.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  await sleep(120);
  await page.evaluate("window.dispatchEvent(new Event('resize'))");
  await sleep(160);
}
async function shot(page, name) {
  const r = await page.conn.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const b = Buffer.from(r.data, 'base64');
  await fsp.writeFile(path.join(SHOTS, name + '.png'), b);
  results.screens.push({ name, file: 'screenshots/' + name + '.png', bytes: b.length, viewport: await page.evaluate('({w:innerWidth,h:innerHeight,dpr:devicePixelRatio})') });
}
const sleepMs = ms => new Promise(r => setTimeout(r, ms));

const server = await startServer({ port: 0, quiet: true });
const browser = await new BrowserSession({}).launch();
const page = browser.page;
try {
  await openApp(browser, server, { dataset: 'small' });

  // ---- viewport / layout sweep ----
  const sizes = [[1280, 720], [1366, 768], [1600, 900], [1920, 1080], [2560, 1440]];
  for (const [w, h] of sizes) {
    await setViewport(page, w, h, 1);
    results.viewports[`${w}x${h}@100`] = await page.evaluate(METRICS_JS);
    if (w === 1280 || w === 1366 || w === 1920 || w === 2560) await shot(page, `dashboard-${w}x${h}`);
  }
  await setViewport(page, 1366, 768, 1);
  const dprs = [1, 1.25, 1.5, 2];
  results.dpr = {};
  for (const dpr of dprs) {
    await setViewport(page, 1366, 768, dpr);
    const m = await page.evaluate(METRICS_JS);
    results.dpr[String(dpr)] = { viewport: m.viewport, document: m.document, offscreen: m.offscreen.length, clipped: m.clippedCount, lowContrast: m.lowContrastCount };
    if (dpr === 1.5) await shot(page, 'dashboard-1366x768-dpr150');
  }
  await setViewport(page, 1366, 768, 1);

  // themes/looks
  await page.evaluate("document.body.dataset.theme='dark'"); await sleep(100); await shot(page, 'dashboard-dark-1366x768'); await page.evaluate("loadSettings()");
  await page.evaluate("document.body.dataset.look='linear'"); await sleep(100); await shot(page, 'dashboard-linear-1366x768'); await page.evaluate("loadSettings()");
  await sleep(100);

  // ---- screen captures ----
  await page.evaluate("openChooser('6-25')"); await page.waitFor("document.getElementById('dOrder').open");
  await shot(page, 'dialog-nalog-1366x768');
  results.dialogs.order = await page.evaluate(METRICS_JS);
  await page.evaluate("document.getElementById('dOrder').close()");

  await page.evaluate("openOrder('10-26','REVERS')"); await page.waitFor("VIEW==='form' && DOC==='REVERS'", { timeout: 10000 });
  await shot(page, 'form-revers-1366x768');

  await page.evaluate("openOrder('1-24','EKSPERTIZA')"); await page.waitFor("VIEW==='form' && DOC==='EKSPERTIZA'", { timeout: 10000 });
  await shot(page, 'form-ekspertiza-1366x768');
  await page.evaluate("document.getElementById('bMail').click()"); await sleep(150); await shot(page, 'dialog-mail-1366x768');
  await page.evaluate("(()=>{const d=document.getElementById('dMail'); if(d.open)d.close()})()");

  await page.evaluate("openOrder('3-25','SERVISNI IZVEŠTAJ')"); await sleep(250); await shot(page, 'form-servisni-1366x768');
  await page.evaluate("openOrder('4-25','OPRAVDANA')"); await sleep(250); await shot(page, 'form-opravdana-1366x768');

  await page.evaluate("newNalog()"); await sleep(200); await shot(page, 'form-nalog-1366x768');
  await page.evaluate("document.getElementById('bNalSave').click()"); await sleep(250); await shot(page, 'form-nalog-validation-1366x768');
  await page.evaluate("showView('dash')"); await sleep(150);

  await page.evaluate("document.getElementById('bHist').click()"); await sleep(200); await shot(page, 'dialog-dokumenti-1366x768');
  results.dialogs.history = await page.evaluate(METRICS_JS);
  await page.evaluate("document.querySelector('#dHist [data-close]').click()"); await sleep(100);

  await page.evaluate("document.getElementById('bSet').click()"); await sleep(200); await shot(page, 'dialog-podesavanja-servis-1366x768');
  results.dialogs.settingsServis = await page.evaluate(METRICS_JS);
  for (const [tab, name] of [['dokumenti','dialog-podesavanja-dokumenti'], ['prodavci','dialog-podesavanja-prodavci'], ['granice','dialog-podesavanja-granice'], ['izgled','dialog-podesavanja-izgled'], ['podaci','dialog-podesavanja-podaci']]) {
    await page.evaluate(`document.querySelector('#setTabs [data-tab="${tab}"]').click()`); await sleep(180); await shot(page, name + '-1366x768');
    if (tab === 'podaci' || tab === 'dokumenti') results.dialogs['settings_' + tab] = await page.evaluate(METRICS_JS);
  }
  await page.evaluate("document.querySelector('#dSet [data-close]').click()"); await sleep(120);

  for (const [btn, name, key] of [['bStat','dialog-statistika','stat'], ['bArhiva','dialog-arhiva','archive']]) {
    await page.evaluate(`document.getElementById('${btn}').click()`); await sleep(250); await shot(page, name + '-1366x768');
    results.dialogs[key] = await page.evaluate(METRICS_JS);
    await page.evaluate("(()=>{const d=[...document.querySelectorAll('dialog[open]')].pop(); if(d)d.close()})()"); await sleep(100);
  }
  await page.evaluate("EK.ui.ux.openHelp()"); await sleep(180); await shot(page, 'dialog-pomoc-1366x768'); results.dialogs.help = await page.evaluate(METRICS_JS);
  await page.evaluate("(()=>{const d=document.getElementById('dHelp'); if(d.open)d.close()})()"); await sleep(100);
  await page.evaluate("document.getElementById('bCameraStatus').click()"); await sleep(180); await shot(page, 'dialog-kamera-1366x768'); results.dialogs.camera = await page.evaluate(METRICS_JS);
  await page.evaluate("(()=>{const d=document.getElementById('dCamera'); if(d.open)d.close()})()"); await sleep(100);

  // photo viewer (synthetic 1x1 JPEG added only to this isolated browser profile)
  const hasPhoto = await page.evaluate(`(async()=>{ const tiny='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9k='; await EkspertizaDB.savePhotos('nalog:1-24',[{d:tiny,w:1,h:1,source:'manual',addedAt:new Date().toISOString(),original:true}]); return true; })()`);
  await page.evaluate("showView('dash'); openOrder('1-24','EKSPERTIZA')"); await page.waitFor("VIEW==='form'", { timeout: 10000 }); await sleep(300);
  const photoCount = await page.evaluate("PHOTOS.length");
  if (hasPhoto && photoCount > 0) {
    await page.evaluate("openPhotoView(0)"); await sleep(180); await shot(page, 'dialog-fotografija-1366x768');
    await page.evaluate("closePhotoView()");
  }
  results.functional.photoViewTested = photoCount > 0;

  // 1280x720 modal fit checks
  await page.evaluate("showView('dash')"); await setViewport(page, 1280, 720, 1);
  await page.evaluate("document.getElementById('bSet').click()"); await sleep(200);
  results.dialogs.settingsAt1280x720 = await page.evaluate(METRICS_JS);
  await shot(page, 'dialog-podesavanja-podaci-1280x720').catch(()=>{});
  await page.evaluate("document.querySelector('#dSet [data-close]').click()");
  await setViewport(page, 1366, 768, 1);

  // accessibility audit on dashboard + form + settings
  results.accessibility.dashboard = await page.evaluate(METRICS_JS);
  await page.evaluate("openOrder('1-24','EKSPERTIZA')"); await sleep(250);
  results.accessibility.formEkspertiza = await page.evaluate(METRICS_JS);
  await page.evaluate("showView('dash'); document.getElementById('bSet').click()"); await sleep(200);
  results.accessibility.settings = await page.evaluate(METRICS_JS);
  await page.evaluate("document.querySelector('#dSet [data-close]').click()");

  // first-run setup and migration page
  await page.clearOrigin(server.origin);
  await page.navigate(server.url('/index.html'));
  await page.waitFor("typeof EkspertizaDB === 'object' && document.getElementById('dSetup') && document.getElementById('dSetup').open", { timeout: 25000 }).catch(()=>{});
  await sleep(350); await shot(page, 'first-start-setup-1366x768');
  results.functional.setupOpen = await page.evaluate("!!document.getElementById('dSetup')?.open");
  await page.navigate(server.url('/ui/migration.html')); await sleep(300); await shot(page, 'migration-page-1366x768');

} finally {
  await fsp.writeFile(path.join(HERE, 'audit-results.json'), JSON.stringify(results, null, 2) + '\n', 'utf8');
  await browser.close().catch(()=>{});
  await server.close().catch(()=>{});
}
console.log('captured', results.screens.length, 'screens; results written to', path.join(HERE, 'audit-results.json'));
