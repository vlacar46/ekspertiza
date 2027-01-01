// Audit-only verification: pathological 50,000 documents on 12 orders (same shape as original audit).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../../tests/support/server.mjs';
import { BrowserSession, sleep } from '../../../../tests/support/browser.mjs';
import { openApp } from '../../../../tests/support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = {};
const s = await startServer({ port: 0, quiet: true });
const b = await new BrowserSession({}).launch();
const p = b.page;
try {
  await openApp(b, s, { dataset: 'small' });
  out.seeded = await p.evaluate(`(async () => {
    const orders = Object.keys(EkspertizaDB.peekLocal('nalozi', {}));
    const model = 'VARTA TEST 60';
    const hist = [];
    for (let i = 0; i < 50000; i++) {
      const broj = orders[i % orders.length] || '1-26';
      hist.push({
        id: 5000000 + i, doc: i % 3 === 0 ? 'REVERS' : (i % 3 === 1 ? 'EKSPERTIZA' : 'SERVISNI IZVESTAJ'),
        broj, korisnik: 'KUPAC ' + (i % 1200), model, zakljucak: 'ZAKLJUCAK ' + i,
        vreme: new Date(Date.UTC(2025, 0, 1, 0, 0, i % 86400)).toISOString(),
        f: { f_id_br: broj, f_korisnik: 'KUPAC ' + (i % 1200), f_model: model, f_serijski: 'P0S' + String(i).padStart(6, '0') }
      });
    }
    const t0 = performance.now();
    await EkspertizaDB.setLocals([{ key: 'istorija_ekspertiza', value: hist }], { owned: true });
    await EkspertizaDB.flush();
    return { orders: orders.length, history: hist.length, writeMs: Math.round(performance.now() - t0) };
  })()`);
  const navStart = Date.now();
  await p.navigate(s.url('/index.html'));
  await p.waitFor("typeof DASH==='object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva') && DASH.map.size > 0", { timeout: 120000 });
  await sleep(200);
  out.navigationWaitMs = Date.now() - navStart;
  out.afterReload = await p.evaluate(`(async () => {
    const m = performance.memory || {};
    const t1 = performance.now(); document.getElementById('bHist').click(); const histMs = performance.now() - t1;
    const initialRows = document.querySelectorAll('#hl .hdoc').length;
    const groups = document.querySelectorAll('#hl .hgrp').length;
    const moreBtns = document.querySelectorAll('#hl [data-hmore]').length;
    const more = document.querySelector('#hl [data-hmore]');
    let afterMoreRows = 0;
    if (more) { more.click(); afterMoreRows = document.querySelectorAll('#hl .hdoc').length; }
    const dlg = document.getElementById('dHist'); if (dlg.open) dlg.close();
    return {
      startupPerformanceNowMs: Math.round(performance.now()),
      historyCount: Hist.peek().length,
      dashboardOrders: DASH.map.size,
      historyOpenMs: Math.round(histMs * 10) / 10,
      initialRows, groups, moreBtns, afterMoreRows,
      usedHeapMB: m.usedJSHeapSize ? Math.round(m.usedJSHeapSize / 1048576 * 10) / 10 : null,
      domNodes: document.getElementsByTagName('*').length
    };
  })()`);
} finally {
  fs.writeFileSync(path.join(HERE, 'history-scale-probe.json'), JSON.stringify(out, null, 2) + '\n');
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
console.log(JSON.stringify(out, null, 2));
