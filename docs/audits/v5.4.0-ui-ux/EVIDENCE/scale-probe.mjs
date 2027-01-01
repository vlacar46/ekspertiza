// Audit-only scale probe: 50,000 synthetic history snapshots on top of the isolated small fixture.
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
        id: 5000000 + i, doc: i % 3 === 0 ? 'REVERS' : (i % 3 === 1 ? 'EKSPERTIZA' : 'SERVISNI IZVEŠTAJ'),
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
  await p.navigate(s.url('/index.html'));
  await p.waitFor("typeof DASH==='object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva') && DASH.map.size > 0", { timeout: 60000 });
  await sleep(300);
  out.afterReload = await p.evaluate(`(async () => {
    const m = performance.memory || {};
    const t0 = performance.now(); renderDash(); const renderMs = performance.now() - t0;
    const t1 = performance.now(); document.getElementById('bHist').click(); const histMs = performance.now() - t1;
    const hq = document.getElementById('hq');
    hq.value = 'KUPAC 42'; const t2 = performance.now(); hq.dispatchEvent(new Event('input', { bubbles: true })); const searchMs = performance.now() - t2;
    const count = document.getElementById('hCount').textContent;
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
      usedHeapMB: m.usedJSHeapSize ? Math.round(m.usedJSHeapSize / 1048576 * 10) / 10 : null,
      domNodes: document.getElementsByTagName('*').length
    };
  })()`);
  await p.navigate(s.url('/index.html'));
  await p.waitFor("typeof DASH==='object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva') && DASH.map.size > 0", { timeout: 60000 });
  await sleep(200);
  out.secondLoad = await p.evaluate(`({ startupPerformanceNowMs: Math.round(performance.now()), appReady: !!window.EkspertizaAppReady })`);
} finally {
  fs.writeFileSync(path.join(HERE, 'scale-probe.json'), JSON.stringify(out, null, 2) + '\n');
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
console.log(JSON.stringify(out, null, 2));
