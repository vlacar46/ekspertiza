// Audit-only realistic-scale probe: 12,500 orders / 50,000 documents (max 4 docs per order).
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
    const DOCS4 = ['REVERS', 'EKSPERTIZA', 'SERVISNI IZVESTAJ', 'OPRAVDANA'];
    const nalozi = {};
    const hist = [];
    let id = 5000000;
    for (let n = 1; n <= 12500; n++) {
      const broj = n + '-25';
      const korisnik = 'KUPAC ' + (n % 1200);
      const model = 'VARTA TEST ' + (n % 20) + '0';
      nalozi[broj] = { broj, vreme: new Date(Date.UTC(2025, 5, 1, 0, 0, n % 86400)).toISOString(), f: { f_id_br: broj, f_korisnik: korisnik, f_model: model, f_d_prijem: '01.06.2025.', f_serijski: 'P0S' + String(n).padStart(6, '0') } };
      for (const doc of DOCS4) {
        hist.push({ id: id++, doc, broj, korisnik, model, zakljucak: 'ZAKLJUCAK ' + id, vreme: new Date(Date.UTC(2025, 5, 1, 0, 0, n % 86400)).toISOString(), f: { f_id_br: broj, f_korisnik: korisnik, f_model: model, f_d_prijem: '01.06.2025.', f_serijski: 'P0S' + String(n).padStart(6, '0') } });
      }
    }
    const t0 = performance.now();
    await EkspertizaDB.setLocals([{ key: 'nalozi', value: nalozi }, { key: 'istorija_ekspertiza', value: hist }], { owned: true });
    await EkspertizaDB.flush();
    return { orders: Object.keys(nalozi).length, history: hist.length, writeMs: Math.round(performance.now() - t0) };
  })()`);
  const navStart = Date.now();
  await p.navigate(s.url('/index.html'));
  await p.waitFor("typeof DASH === 'object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva') && DASH.map.size > 0", { timeout: 120000 });
  out.navigationWaitMs = Date.now() - navStart;
  await sleep(300);
  out.afterReload = await p.evaluate(`(async () => {
    const m = performance.memory || {};
    const t0 = performance.now(); renderDash(); const renderMs = performance.now() - t0;
    const t1 = performance.now(); document.getElementById('bHist').click(); const histMs = performance.now() - t1;
    const hq = document.getElementById('hq');
    hq.value = 'KUPAC 42'; const t2 = performance.now(); hq.dispatchEvent(new Event('input', { bubbles: true })); const searchMs = performance.now() - t2;
    const count = document.getElementById('hCount').textContent;
    const domAfterSearch = document.getElementsByTagName('*').length;
    const dlg = document.getElementById('dHist'); if (dlg.open) dlg.close();
    return {
      startupPerformanceNowMs: Math.round(performance.now()),
      appReady: !!window.EkspertizaAppReady,
      historyCount: Hist.peek().length,
      dashboardOrders: DASH.map.size,
      renderMs: Math.round(renderMs * 10) / 10,
      historyOpenMs: Math.round(histMs * 10) / 10,
      historySearchInputMs: Math.round(searchMs * 10) / 10,
      historySearchCount: count,
      domAfterSearch,
      usedHeapMB: m.usedJSHeapSize ? Math.round(m.usedJSHeapSize / 1048576 * 10) / 10 : null,
    };
  })()`);
} finally {
  fs.writeFileSync(path.join(HERE, 'scale-realistic-probe.json'), JSON.stringify(out, null, 2) + '\n');
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
console.log(JSON.stringify(out, null, 2));
