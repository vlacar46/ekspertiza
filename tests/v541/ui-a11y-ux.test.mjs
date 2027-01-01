import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useSharedApp, sleep } from '../support/harness.mjs';

const app = useSharedApp('small');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function setViewport(page, width, height, dpr = 1) {
  await page.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  await sleep(120);
  await page.evaluate("window.dispatchEvent(new Event('resize')); true");
  await sleep(160);
}

test('UI M-01/M-02: dashboard fits at desktop, 1280x720 and high-DPI effective viewports; badges and cells are not clipped', async () => {
  const page = app.page;
  const scenarios = [[1280, 720, 1], [1366, 768, 1], [911, 512, 1.5], [960, 540, 2], [1024, 576, 1.25], [1920, 1080, 1]];
  try {
    for (const [w, h, dpr] of scenarios) {
      await setViewport(page, w, h, dpr);
      const m = await page.evaluate(`(() => {
        const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'; };
        const clippedCells = [...document.querySelectorAll('#dList .o-n, #dList .o-m')].filter(vis).filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className + ':' + el.innerText.trim());
        const badges = [...document.querySelectorAll('#dList .bdg')].filter(vis).map(b => ({ text: b.textContent.trim(), overflow: b.scrollWidth - b.clientWidth }));
        const offscreen = [...document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')].filter(vis).filter(el => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).length;
        const titles = [...document.querySelectorAll('#dList .o-n, #dList .o-m')].every(el => !!el.title);
        return { clippedCells, badges, offscreen, titles, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
      })()`);
      assert.deepEqual(m.clippedCells, [], `clipped cells at ${w}x${h}@${dpr}`);
      assert.equal(m.badges.filter(b => b.overflow > 0).length, 0, `clipped badges at ${w}x${h}@${dpr}: ${JSON.stringify(m.badges)}`);
      assert.equal(m.offscreen, 0, `offscreen controls at ${w}x${h}@${dpr}`);
      assert.equal(m.sw, m.cw, `horizontal overflow at ${w}x${h}@${dpr}`);
      assert.equal(m.titles, true, 'full text tooltip available on customer/model cells');
    }
  } finally {
    await setViewport(page, 1366, 768, 1);
  }
});

test('UI M-03: archive counts distinguish orders, documents and photos, including empty and order-without-docs cases', async () => {
  const page = app.page;
  const base = await page.evaluate(`(async () => { await updateBackupInfo(); return {
    counts: archiveEntityCounts(), sb: document.getElementById('sbCount').textContent, bk: document.getElementById('bkInfo').textContent
  }; })()`);
  assert.deepEqual(base.counts, { orders: 12, documents: 16 });
  assert.equal(base.sb, 'Arhiva: 12 naloga · 16 dok.');
  assert.match(base.bk, /^Arhiva: 12 naloga · 16 dokumenata · 2 fotografija · 1 automatskih kopija/);

  const cases = await page.evaluate(`(async () => {
    const out = {};
    const setData = async (hist, nalozi) => {
      await EkspertizaDB.setLocals([
        { key: 'istorija_ekspertiza', value: hist },
        { key: 'nalozi', value: nalozi },
        { key: 'nalozi_zatvoreni', value: {} },
        { key: 'preuzimanje', value: {} },
      ], { owned: true });
      await EkspertizaDB.flush();
      if (window.Ekspertiza && Ekspertiza.ui && Ekspertiza.ui.ux && Ekspertiza.ui.ux.updateDraftStatus) Ekspertiza.ui.ux.updateDraftStatus();
      await updateBackupInfo();
      return { counts: archiveEntityCounts(), sb: document.getElementById('sbCount').textContent, bk: document.getElementById('bkInfo').textContent };
    };
    const doc = (id, broj) => ({ id, doc: 'EKSPERTIZA', broj, korisnik: 'K', model: 'M', vreme: '2026-01-01T00:00:00.000Z', f: {} });
    out.empty = await setData([], {});
    out.oneOrderManyDocs = await setData([doc(1, '1-26'), doc(2, '1-26'), doc(3, '1-26')], { '1-26': { broj: '1-26', f: {} } });
    out.multipleOrders = await setData([doc(4, '1-26'), doc(5, '1-26'), doc(6, '2-26')], { '1-26': { broj: '1-26', f: {} }, '2-26': { broj: '2-26', f: {} } });
    out.ordersWithoutDocs = await setData([], { '1-26': { broj: '1-26', f: {} }, '2-26': { broj: '2-26', f: {} }, '3-26': { broj: '3-26', f: {} } });
    out.manyDocsPerOrder = await setData([doc(7, '1-26'), doc(8, '1-26'), doc(9, '1-26'), doc(10, '2-26'), doc(11, '2-26')], { '1-26': { broj: '1-26', f: {} }, '2-26': { broj: '2-26', f: {} } });
    return out;
  })()`);
  assert.deepEqual(cases.empty.counts, { orders: 0, documents: 0 });
  assert.equal(cases.empty.sb, 'Arhiva: 0 naloga · 0 dok.');
  assert.match(cases.empty.bk, /^Arhiva: 0 naloga · 0 dokumenata/);
  assert.deepEqual(cases.oneOrderManyDocs.counts, { orders: 1, documents: 3 });
  assert.equal(cases.oneOrderManyDocs.sb, 'Arhiva: 1 naloga · 3 dok.');
  assert.deepEqual(cases.multipleOrders.counts, { orders: 2, documents: 3 });
  assert.deepEqual(cases.ordersWithoutDocs.counts, { orders: 3, documents: 0 });
  assert.equal(cases.ordersWithoutDocs.sb, 'Arhiva: 3 naloga · 0 dok.');
  assert.deepEqual(cases.manyDocsPerOrder.counts, { orders: 2, documents: 5 });
  assert.equal(cases.manyDocsPerOrder.sb, 'Arhiva: 2 naloga · 5 dok.');
});

test('UI M-04: semantic labels exist for dynamic signature input, seller fields, time fields, decision radios and search', async () => {
  const page = app.page;
  const r = await page.evaluate(`(() => {
    document.getElementById('bSet').click();
    const before = {
      pvNew: document.getElementById('pv_new').getAttribute('aria-label'),
      pvQ: document.getElementById('pv_q').getAttribute('aria-label'),
      dq: document.getElementById('dq').getAttribute('aria-label'),
      tH: document.getElementById('t_h').getAttribute('aria-label'),
      tM: document.getElementById('t_m').getAttribute('aria-label'),
      tS: document.getElementById('t_s').getAttribute('aria-label'),
      timeGroupRole: document.querySelector('.f.wt').getAttribute('role'),
      timeGroupLabel: document.querySelector('.f.wt').getAttribute('aria-label'),
      radioRole: document.querySelector('#sec-nalaz .chips.radios').getAttribute('role'),
      radioBy: document.querySelector('#sec-nalaz .chips.radios').getAttribute('aria-labelledby'),
    };
    const by = document.getElementById(before.radioBy);
    before.radioLabel = by ? by.textContent.trim() : '';
    document.querySelector('#dSet [data-sadd]').click();
    const sname = document.querySelector('[data-sname]');
    before.snameLabel = sname ? sname.getAttribute('aria-label') : null;
    document.querySelector('#dSet [data-close]').click();
    return before;
  })()`);
  assert.ok(r.pvNew && r.pvNew.length > 3);
  assert.ok(r.pvQ && r.pvQ.length > 3);
  assert.ok(r.dq && r.dq.length > 3);
  assert.equal(r.tH, 'Sati');
  assert.equal(r.tM, 'Minuti');
  assert.equal(r.tS, 'Sekunde');
  assert.equal(r.timeGroupRole, 'group');
  assert.match(r.timeGroupLabel, /Vreme/);
  assert.equal(r.radioRole, 'radiogroup');
  assert.equal(r.radioBy, 'odlukaLabel');
  assert.equal(r.radioLabel, 'Odluka');
  assert.equal(r.snameLabel, 'Ime i prezime servisera');
});

test('UI L-01: primary hover contrast >= 4.5 for all accents in light/dark and static CSS fallback', async () => {
  const page = app.page;
  const r = await page.evaluate(`(() => {
    const lum = h => { h = String(h || '').toLowerCase(); if (h.length === 4) h = '#' + h[1]+h[1]+h[2]+h[2]+h[3]+h[3]; const n = parseInt(h.slice(1), 16); const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(n >> 16 & 255) + .7152 * f(n >> 8 & 255) + .0722 * f(n & 255); };
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return +((Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)).toFixed(2); };
    const theme = window.Ekspertiza && Ekspertiza.settings && Ekspertiza.settings.theme;
    const res = [];
    if (theme) for (const [id, name, hex] of theme.ACCENTS) {
      for (const dark of [false, true]) {
        const c = theme.accentSet(hex, dark);
        res.push({ id, dark, ratio: ratio(c.oa, c.ah), ah: c.ah, oa: c.oa });
      }
    }
    const cs = getComputedStyle(document.body);
    return { res, liveAh: cs.getPropertyValue('--ah').trim(), liveOa: cs.getPropertyValue('--oa').trim(), liveRatio: ratio(cs.getPropertyValue('--oa').trim(), cs.getPropertyValue('--ah').trim()) };
  })()`);
  assert.ok(r.res.length >= 16);
  for (const x of r.res) assert.ok(x.ratio >= 4.5, `hover contrast ${x.id} dark=${x.dark} = ${x.ratio} (${x.oa} on ${x.ah})`);
  assert.ok(r.liveRatio >= 4.5, `live primary hover ratio ${r.liveRatio}`);
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const m = /\[data-theme="light"\]\{[^}]*--ah:#([0-9a-fA-F]{6})/.exec(css);
  assert.ok(m, 'light --ah token exists');
  const hex = m[1];
  const lum = h => { const n = parseInt(h, 16); const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(n >> 16 & 255) + .7152 * f(n >> 8 & 255) + .0722 * f(n & 255); };
  const cr = (1.05) / (lum(hex) + .05);
  assert.ok(cr >= 4.5, `static light --ah #${hex} contrast with white = ${cr.toFixed(2)}`);
});

test('UI L-02: camera status pill has practical clickable height >= 32px without resizing icon', async () => {
  const page = app.page;
  const r = await page.evaluate(`(() => {
    const b = document.getElementById('bCameraStatus'), r = b.getBoundingClientRect(), dot = b.querySelector('.cam-dot').getBoundingClientRect();
    return { w: r.width, h: r.height, dotW: dot.width, dotH: dot.height };
  })()`);
  assert.ok(r.h >= 32, `camera pill height ${r.h}`);
  assert.ok(r.w >= 32);
  assert.equal(Math.round(r.dotW), 7);
  assert.equal(Math.round(r.dotH), 7);
});

test('UI L-03: production confirm flows use custom confirm dialog (no native confirm) and cancel is safe', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const out = {};
    // openOrder blocked-document warning uses custom dConfirm.
    openOrder('3-25', 'OPRAVDANA');
    await new Promise(r => setTimeout(r, 80));
    out.blockedOpen = { confirmOpen: document.getElementById('dConfirm').open, title: document.getElementById('confirmTitle').textContent, msg: document.getElementById('confirmMsg').textContent, view: VIEW };
    document.getElementById('confirmCancel').click();
    await new Promise(r => setTimeout(r, 50));
    out.blockedCancel = { view: VIEW, doc: DOC };
    // Legacy restore flow uses custom confirmation; declining leaves data untouched.
    const snap = await EkspertizaDB.exportSnapshot(false);
    const before = Hist.peek().length;
    const file = new File([JSON.stringify(snap)], 'test-backup.json', { type: 'application/json' });
    const restoreP = restoreFullBackup(file);
    await new Promise(r => setTimeout(r, 150));
    out.restore = { confirmOpen: document.getElementById('dConfirm').open, title: document.getElementById('confirmTitle').textContent, msg: document.getElementById('confirmMsg').textContent };
    if (document.getElementById('dConfirm').open) document.getElementById('confirmCancel').click();
    await restoreP;
    out.restoreCancel = { hist: Hist.peek().length, before };
    return out;
  })()`);
  assert.equal(r.blockedOpen.confirmOpen, true);
  assert.match(r.blockedOpen.title, /Nalog već ima dokument/);
  assert.match(r.blockedOpen.msg, /Nalog 3-25 već ima dokument „Servisni izveštaj“/);
  assert.deepEqual(r.blockedCancel, { view: 'dash', doc: 'EKSPERTIZA' });
  assert.equal(r.restore.confirmOpen, true);
  assert.match(r.restore.title, /Vratiti backup/);
  assert.match(r.restore.msg, /zamenjuje sve trenutne podatke/);
  assert.equal(r.restoreCancel.hist, r.restoreCancel.before);
});

test('UI L-05: closing an order with documents warns about consequences; cancel keeps order unchanged', async () => {
  const page = app.page;
  await page.evaluate(`openChooser('4-25'); document.getElementById('ordClose').click(); true`);
  await page.waitFor(`document.getElementById('dConfirm').open`);
  const c = await page.evaluate(`({ title: document.getElementById('confirmTitle').textContent, msg: document.getElementById('confirmMsg').textContent })`);
  assert.match(c.title, /Zatvoriti nalog/);
  assert.match(c.msg, /Nalog 4-25/);
  assert.match(c.msg, /ima sačuvane dokumente/);
  assert.match(c.msg, /postojeći dokumenti ostaju sačuvani|postojeći dokumenti ostaju/);
  await page.evaluate(`document.getElementById('confirmCancel').click(); true`);
  await sleep(80);
  const st = await page.evaluate(`({ open: document.getElementById('dOrder').open, closed: closedMap()['4-25'] || null, mapClosed: DASH.map.get('4-25').closed })`);
  assert.equal(st.open, true);
  assert.equal(st.closed, null);
  assert.equal(st.mapClosed, false);
});
