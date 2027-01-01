import test from 'node:test';
import assert from 'node:assert/strict';
import { launchApp, reloadApp, sleep } from '../support/harness.mjs';

test('L-06 history scale: 50,000 documents survive reload, render paginated and can be deleted without losing other records', { timeout: 180000 }, async (t) => {
  const { page } = await launchApp(t, { dataset: 'small' });
  const seeded = await page.evaluate(`(async () => {
    const orders = Object.keys(EkspertizaDB.peekLocal('nalozi', {}));
    const hist = [];
    for (let i = 0; i < 50000; i++) {
      const broj = orders[i % orders.length];
      hist.push({
        id: 5000000 + i,
        doc: i % 3 === 0 ? 'REVERS' : (i % 3 === 1 ? 'EKSPERTIZA' : 'SERVISNI IZVESTAJ'),
        broj, korisnik: 'KUPAC ' + (i % 1200), model: 'VARTA TEST 60', zakljucak: 'ZAKLJUCAK ' + i,
        vreme: new Date(Date.UTC(2025, 0, 1, 0, 0, i % 86400)).toISOString(),
        f: { f_id_br: broj, f_korisnik: 'KUPAC ' + (i % 1200), f_model: 'VARTA TEST 60', f_serijski: 'P0S' + String(i).padStart(6, '0') }
      });
    }
    const t0 = performance.now();
    await EkspertizaDB.setLocals([{ key: 'istorija_ekspertiza', value: hist }], { owned: true });
    await EkspertizaDB.flush();
    return { orders: orders.length, history: hist.length, writeMs: Math.round(performance.now() - t0) };
  })()`);
  assert.equal(seeded.orders, 12);
  assert.equal(seeded.history, 50000);

  const t0 = Date.now();
  await reloadApp(page);
  await page.waitFor(`DASH.map.size === 12 && document.getElementById('sbCount').textContent.startsWith('Arhiva: 12 naloga')`, { timeout: 60000 });
  const startupMs = Date.now() - t0;
  assert.ok(startupMs < 20000, `startup with 50k history took ${startupMs}ms`);

  const opened = await page.evaluate(`(async () => {
    const before = Hist.peek().length;
    const t = performance.now();
    document.getElementById('bHist').click();
    const openMs = performance.now() - t;
    const rows = document.querySelectorAll('#hl .hdoc').length;
    const groups = document.querySelectorAll('#hl .hgrp').length;
    const more = document.querySelectorAll('#hl [data-hmore]').length;
    const countText = document.getElementById('hCount').textContent;
    const moreBtn = document.querySelector('#hl [data-hmore]');
    moreBtn.click();
    const rowsAfterMore = document.querySelectorAll('#hl .hdoc').length;
    const lastIdPresent = Hist.peek().some(x => x.id === 5049999);
    const firstIdPresent = Hist.peek().some(x => x.id === 5000000);
    return { before, openMs, rows, groups, more, countText, rowsAfterMore, lastIdPresent, firstIdPresent };
  })()`);
  assert.equal(opened.before, 50000);
  assert.ok(opened.openMs < 10000, `opening history took ${opened.openMs}ms`);
  assert.equal(opened.groups, 12);
  assert.equal(opened.rows, 240, 'only first page per order is rendered initially');
  assert.equal(opened.more, 12);
  assert.equal(opened.rowsAfterMore, 290);
  assert.match(opened.countText, /50\.?000/);
  assert.equal(opened.lastIdPresent, true);
  assert.equal(opened.firstIdPresent, true);

  // Delete one document through the real dialog; all other records must remain.
  await page.evaluate(`document.querySelector('#hl button[data-d]').click(); true`);
  await page.waitFor(`document.getElementById('dConfirm').open`);
  await page.evaluate(`document.getElementById('confirmOk').click(); true`);
  await page.waitFor(`/Dokument je obrisan iz arhive/.test(document.getElementById('toast').textContent)`, { timeout: 15000 });
  const afterDelete = await page.evaluate(`(async () => {
    const dlg = document.getElementById('dHist');
    if (dlg.open) dlg.close();
    const raw = await new Promise((res, rej) => {
      const r = indexedDB.open('ekspertiza-v5');
      r.onsuccess = () => {
        const d = r.result, tx = d.transaction('podaci', 'readonly'), g = tx.objectStore('podaci').get('istorija_ekspertiza');
        g.onsuccess = () => { const v = g.result ? g.result.value : []; d.close(); res(v); };
        g.onerror = () => { d.close(); rej(g.error); };
      };
      r.onerror = () => rej(r.error);
    });
    return { cached: Hist.peek().length, raw: raw.length };
  })()`);
  assert.equal(afterDelete.cached, 49999);
  assert.equal(afterDelete.raw, 49999);

  await reloadApp(page);
  const afterReload = await page.evaluate(`(async () => ({
    hist: Hist.peek().length,
    orders: DASH.map.size,
    firstPresent: Hist.peek().some(x => x.id === 5049998),
    hasLastId: Hist.peek().some(x => x.id === 5049999),
    sb: document.getElementById('sbCount').textContent
  }))()`);
  assert.equal(afterReload.hist, 49999, 'no silent trimming on reload');
  assert.equal(afterReload.orders, 12);
  assert.equal(afterReload.firstPresent, true);
  assert.match(afterReload.sb, /Arhiva: 12 naloga · 49\.?999 dok\./);
});
