// Verification probe for H-01: simulates quota/abort failures and confirms no false success.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../../tests/support/server.mjs';
import { BrowserSession, sleep } from '../../../../tests/support/browser.mjs';
import { openApp, waitAppReady } from '../../../../tests/support/app.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = {};
const s = await startServer({ port: 0, quiet: true });
const b = await new BrowserSession({}).launch();
const p = b.page;
async function wait(expr, timeout = 6000) {
  try { await p.waitFor(expr, { timeout }); }
  catch (e) {
    const st = await p.evaluate(`({toast:document.getElementById('toast')?.textContent, hist:typeof Hist!=='undefined'?Hist.peek().length:null, dConfirm:document.getElementById('dConfirm')?.open, delBtn:!!document.querySelector('#hl button[data-d]'), failures:EkspertizaDB.lastWriteFailure()})`).catch(() => null);
    console.log('WAIT_FAIL', expr, JSON.stringify(st));
    throw e;
  }
}
try {
  await openApp(b, s, { dataset: 'small' });
  await p.evaluate(`window.__rawKV = key => new Promise((res, rej) => {
    const r = indexedDB.open('ekspertiza-v5');
    r.onsuccess = () => { const d = r.result; const tx = d.transaction('podaci', 'readonly'); const g = tx.objectStore('podaci').get(key);
      g.onsuccess = () => { const v = g.result ? g.result.value : undefined; d.close(); res(v); };
      g.onerror = () => { d.close(); rej(g.error); }; };
    r.onerror = () => rej(r.error);
  }); window.__patchPut = (key, mode = 'quota') => {
    window.__realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (val, ...rest) {
      if (val && val.key === key) {
        if (mode === 'abort') {
          const req = window.__realPut.call(this, val, ...rest);
          const tx = this.transaction;
          req.addEventListener('success', () => { try { tx.abort(); } catch (e) {} });
          return req;
        }
        throw new DOMException('Simulated quota failure', 'QuotaExceededError');
      }
      return window.__realPut.call(this, val, ...rest);
    };
  }; window.__unpatchPut = () => { if (window.__realPut) { IDBObjectStore.prototype.put = window.__realPut; window.__realPut = null; } }; true`);

  // 1) Settings quota failure -> error, dialog stays open, old value kept; retry succeeds.
  await p.evaluate(`document.getElementById('bSet').click(); true`);
  await wait(`document.getElementById('dSet').open`);
  await p.evaluate(`(() => { window.__patchPut('ekspertiza_podesavanja_servisa'); document.getElementById('s_naziv').value='PROBE PROMENA'; document.getElementById('bSetSave').click(); return true; })()`);
  await wait(`/nisu sa.uvana/.test(document.getElementById('toast').textContent)`);
  out.settingsFailure = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    dialogOpen: document.getElementById('dSet').open,
    cachedName: LS.get('ekspertiza_podesavanja_servisa', {}).naziv || '',
    rawName: (await window.__rawKV('ekspertiza_podesavanja_servisa') || {}).naziv || '',
    lastFailure: EkspertizaDB.lastWriteFailure()
  }))()`);
  await p.evaluate(`(() => { window.__unpatchPut(); document.getElementById('bSetSave').click(); return true; })()`);
  await wait(`!document.getElementById('dSet').open`);
  out.settingsRetry = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    dialogOpen: document.getElementById('dSet').open,
    cachedName: LS.get('ekspertiza_podesavanja_servisa', {}).naziv || '',
    rawName: (await window.__rawKV('ekspertiza_podesavanja_servisa') || {}).naziv || ''
  }))()`);

  // 2) Pickup quota failure -> state reverted, then retry succeeds.
  await p.evaluate(`openChooser('11-26'); true`);
  await wait(`document.getElementById('dOrder').open`);
  await p.evaluate(`(() => { window.__patchPut('preuzimanje'); const cb=document.getElementById('op_ok'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  await wait(`/Preuzimanje nije sa.uvano/.test(document.getElementById('toast').textContent)`);
  out.pickupFailure = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    checkbox: document.getElementById('op_ok').checked,
    ordS: document.getElementById('ordS').innerText,
    cached: PREZ.peek('11-26'),
    raw: ((await window.__rawKV('preuzimanje')) || {})['11-26'] || null
  }))()`);
  await p.evaluate(`(() => { window.__unpatchPut(); const cb=document.getElementById('op_ok'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  await wait(`/Preuzimanje akumulatora je evidentirano/.test(document.getElementById('toast').textContent)`);
  out.pickupRetry = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    checkbox: document.getElementById('op_ok').checked,
    cached: PREZ.peek('11-26'),
    raw: ((await window.__rawKV('preuzimanje')) || {})['11-26'] || null
  }))()`);

  // 3) Close order quota failure -> dialog stays open, not marked done; retry succeeds.
  await p.evaluate(`openChooser('7-26'); true`);
  await wait(`document.getElementById('dOrder').open`);
  await p.evaluate(`(() => { document.getElementById('ordClose').click(); return true; })()`);
  await wait(`document.getElementById('dConfirm').open`);
  await p.evaluate(`(() => { window.__patchPut('nalozi_zatvoreni'); document.getElementById('confirmOk').click(); return true; })()`);
  await wait(`/Nalog nije zatvoren/.test(document.getElementById('toast').textContent)`);
  out.closeFailure = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    dialogOpen: document.getElementById('dOrder').open,
    cached: closedMap()['7-26'] || null,
    raw: ((await window.__rawKV('nalozi_zatvoreni')) || {})['7-26'] || null
  }))()`);
  await p.evaluate(`(() => { window.__unpatchPut(); document.getElementById('ordClose').click(); return true; })()`);
  await wait(`document.getElementById('dConfirm').open`);
  await p.evaluate(`document.getElementById('confirmOk').click(); true`);
  await wait(`/Nalog je zatvoren bez dokumenta/.test(document.getElementById('toast').textContent)`);
  out.closeRetry = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    dialogOpen: document.getElementById('dOrder').open,
    cached: closedMap()['7-26'] || null,
    raw: ((await window.__rawKV('nalozi_zatvoreni')) || {})['7-26'] || null
  }))()`);

  // 4) History delete quota failure -> remains in DOM/cache; retry succeeds.
  await p.evaluate(`document.getElementById('bHist').click(); true`);
  await wait(`document.getElementById('dHist').open`);
  await p.evaluate(`(() => { const btn=document.querySelector('#hl button[data-d]'); window.__delId=btn.dataset.d; btn.click(); return true; })()`);
  await wait(`document.getElementById('dConfirm').open`);
  await p.evaluate(`(() => { window.__patchPut('istorija_ekspertiza'); document.getElementById('confirmOk').click(); return true; })()`);
  await wait(`/Dokument nije obrisan/.test(document.getElementById('toast').textContent)`);
  out.historyDeleteFailure = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    histCount: Hist.peek().length,
    domStill: !!document.querySelector('#hl button[data-d="' + window.__delId + '"]'),
    rawCount: ((await window.__rawKV('istorija_ekspertiza')) || []).length
  }))()`);
  await p.evaluate(`(() => { window.__unpatchPut(); document.querySelector('#hl button[data-d="' + window.__delId + '"]').click(); return true; })()`);
  await wait(`document.getElementById('dConfirm').open`);
  await p.evaluate(`document.getElementById('confirmOk').click(); true`);
  await wait(`/Dokument je obrisan iz arhive/.test(document.getElementById('toast').textContent)`);
  out.historyDeleteRetry = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    histCount: Hist.peek().length,
    domStill: !!document.querySelector('#hl button[data-d="' + window.__delId + '"]'),
    rawCount: ((await window.__rawKV('istorija_ekspertiza')) || []).length
  }))()`);

  // 5) exportDoc history failure -> no print, no history change; retry succeeds and prints.
  await p.evaluate(`(() => { document.getElementById('dHist').close(); openOrder('1-24','EKSPERTIZA'); window.__printCount = 0; const orig = document.createElement.bind(document); document.createElement = function(tag, ...rest) { const el = orig(tag, ...rest); if (String(tag).toLowerCase() === 'iframe') { el.mozAllowFullScreen = false; setTimeout(() => { try { const w = el.contentWindow; if (w) w.print = () => { window.__printCount++; }; } catch (e) {} }, 0); } return el; }; return true; })()`);
  await wait(`VIEW==='form' && DOC==='EKSPERTIZA' && document.getElementById('f_id_br').value==='1-24'`);
  const beforeHist = await p.evaluate(`Hist.peek().length`);
  await p.evaluate(`(() => { document.getElementById('m_misljenje').value='PROBE EXPORT'; document.getElementById('m_misljenje').dispatchEvent(new Event('input',{bubbles:true})); window.__patchPut('istorija_ekspertiza'); window.__exportResult = null; exportDoc('pdf').then(r => { window.__exportResult = r; }); return true; })()`);
  await wait(`window.__exportResult !== null`);
  out.exportFailure = await p.evaluate(`(async () => ({
    result: window.__exportResult,
    toast: document.getElementById('toast').textContent,
    printCount: window.__printCount || 0,
    histCount: Hist.peek().length,
    beforeHist: ${beforeHist},
    rawHasUpdated: ((await window.__rawKV('istorija_ekspertiza')) || []).some(x => x.f && x.f.m_misljenje === 'PROBE EXPORT')
  }))()`);
  await p.evaluate(`(() => { window.__unpatchPut(); window.__exportResult = null; exportDoc('pdf').then(r => { window.__exportResult = r; }); return true; })()`);
  await wait(`window.__exportResult !== null`);
  out.exportRetry = await p.evaluate(`(async () => ({
    result: window.__exportResult,
    toast: document.getElementById('toast').textContent,
    printCount: window.__printCount || 0,
    histCount: Hist.peek().length,
    rawHasUpdated: ((await window.__rawKV('istorija_ekspertiza')) || []).some(x => x.f && x.f.m_misljenje === 'PROBE EXPORT')
  }))()`);

  // 6) Transaction abort after request success on settings.
  await p.evaluate(`document.getElementById('bSet').click(); true`);
  await wait(`document.getElementById('dSet').open`);
  await p.evaluate(`(() => { window.__patchPut('ekspertiza_podesavanja_servisa', 'abort'); document.getElementById('s_naziv').value='ABORT TEST'; document.getElementById('bSetSave').click(); return true; })()`);
  await wait(`/Pode.avanja nisu sa.uvana/.test(document.getElementById('toast').textContent)`);
  out.settingsAbort = await p.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    dialogOpen: document.getElementById('dSet').open,
    cachedName: LS.get('ekspertiza_podesavanja_servisa', {}).naziv || '',
    rawName: (await window.__rawKV('ekspertiza_podesavanja_servisa') || {}).naziv || '',
    lastFailure: EkspertizaDB.lastWriteFailure()
  }))()`);
  await p.evaluate(`window.__unpatchPut(); try{document.getElementById('dSet').close()}catch(e){} true`);

  out.pageExceptions = p.exceptions.slice();
} finally {
  fs.writeFileSync(path.join(HERE, 'h01-probe.json'), JSON.stringify(out, null, 2) + '\n');
  await b.close().catch(() => {});
  await s.close().catch(() => {});
}
console.log(JSON.stringify(out, null, 2));
