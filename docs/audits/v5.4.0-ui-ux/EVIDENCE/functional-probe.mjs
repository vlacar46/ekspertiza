// Audit-only functional probe: simulates quota failures on non-critical LS writes and checks UI truthfulness.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../../tests/support/server.mjs';
import { BrowserSession, sleep } from '../../../../tests/support/browser.mjs';
import { openApp } from '../../../../tests/support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const results = {};
const s = await startServer({ port: 0, quiet: true });
const b = await new BrowserSession({}).launch();
const p = b.page;
try {
  await openApp(b, s, { dataset: 'small' });

  // 1) settings save failure simulation
  await p.evaluate(`(() => {
    window.__origPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(v, ...rest) {
      if (v && v.key === 'ekspertiza_podesavanja_servisa') throw new DOMException('Simulated quota failure', 'QuotaExceededError');
      return window.__origPut.call(this, v, ...rest);
    };
    document.getElementById('bSet').click();
  })()`);
  await sleep(150);
  await p.evaluate(`(() => { const n=document.getElementById('s_naziv'); n.value='PROBE PROMENA'; document.getElementById('bSetSave').click(); })()`);
  await sleep(500);
  results.settingsFailure = await p.evaluate(`(() => ({
    toast: document.getElementById('toast').textContent,
    dialogOpen: document.getElementById('dSet').open,
    cachedName: EkspertizaDB.peekLocal('ekspertiza_podesavanja_servisa', {}).naziv || '',
    lastFailure: EkspertizaDB.lastWriteFailure()
  }))()`);
  await p.evaluate(`(() => { IDBObjectStore.prototype.put = window.__origPut; })()`);
  await p.navigate(s.url('/index.html'));
  await p.waitFor("typeof DASH==='object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva')", { timeout: 15000 }).catch(() => {});
  results.settingsAfterReload = await p.evaluate(`document.getElementById('s_naziv')?.value || ''`);

  // 2) pickup record failure simulation: open order 11-26 (has REVERS, no pickup yet), toggle pickup
  await p.evaluate("openChooser('11-26')");
  await p.waitFor("document.getElementById('dOrder').open");
  await p.evaluate(`(() => {
    window.__origPut2 = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(v, ...rest) {
      if (v && v.key === 'preuzimanje') throw new DOMException('Simulated quota failure', 'QuotaExceededError');
      return window.__origPut2.call(this, v, ...rest);
    };
  })()`);
  await p.evaluate(`(() => { const cb=document.getElementById('op_ok'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await sleep(400);
  results.pickupFailure = await p.evaluate(`(() => ({
    toast: document.getElementById('toast').textContent,
    lastFailure: EkspertizaDB.lastWriteFailure(),
    cachedPickup: EkspertizaDB.peekLocal('preuzimanje', {})['11-26'] || null,
    checkbox: document.getElementById('op_ok').checked,
    ordS: document.getElementById('ordS').innerText
  }))()`);
  await p.evaluate(`(() => { IDBObjectStore.prototype.put = window.__origPut2; })()`);
  await p.navigate(s.url('/index.html'));
  await p.waitFor("typeof DASH==='object' && document.getElementById('sbCount')?.textContent.startsWith('Arhiva')", { timeout: 15000 }).catch(() => {});
  results.pickupAfterReload = await p.evaluate(`(() => ({ cachedPickup: EkspertizaDB.peekLocal('preuzimanje', {})['11-26'] || null, rowPrez: DASH.map.get('11-26')?.prez || null }))()`);

  // 3) close-order failure simulation
  await p.evaluate("openChooser('7-26')");
  await p.waitFor("document.getElementById('dOrder').open");
  await p.evaluate(`(() => {
    window.__origPut3 = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(v, ...rest) {
      if (v && v.key === 'nalozi_zatvoreni') throw new DOMException('Simulated quota failure', 'QuotaExceededError');
      return window.__origPut3.call(this, v, ...rest);
    };
    document.getElementById('ordClose').click();
  })()`);
  await sleep(450);
  results.closeOrderFailure = await p.evaluate(`(() => ({
    toast: document.getElementById('toast').textContent,
    lastFailure: EkspertizaDB.lastWriteFailure(),
    closedMap: EkspertizaDB.peekLocal('nalozi_zatvoreni', {}),
    rowDone: DASH.map.get('7-26')?.done
  }))()`);
} finally {
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
fs.writeFileSync(path.join(HERE, 'functional-probe.json'), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results, null, 2));
