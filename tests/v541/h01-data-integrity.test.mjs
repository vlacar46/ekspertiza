import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp, sleep, waitAppReady } from '../support/harness.mjs';
import { startServer } from '../support/server.mjs';
import { BrowserSession } from '../support/browser.mjs';
import { openApp, prepareDeterministicPage } from '../support/app.mjs';

const app = useSharedApp('small');

const PATCH_HELPERS = `(() => {
  window.__tp = {
    real: null, writes: 0,
    patch(key, mode) {
      if (!window.__tp.real) window.__tp.real = IDBObjectStore.prototype.put;
      const realPut = window.__tp.real;
      window.__tp.writes = 0;
      IDBObjectStore.prototype.put = function (val, ...rest) {
        if (val && val.key === key) {
          window.__tp.writes++;
          if (mode === 'abort') {
            const req = realPut.call(this, val, ...rest);
            const tx = this.transaction;
            req.addEventListener('success', () => { try { tx.abort(); } catch (e) {} });
            return req;
          }
          const err = mode === 'quota'
            ? new DOMException('Simulated quota failure', 'QuotaExceededError')
            : new Error('Simulated write failure');
          throw err;
        }
        return realPut.call(this, val, ...rest);
      };
    },
    restore() { if (window.__tp.real) { IDBObjectStore.prototype.put = window.__tp.real; window.__tp.real = null; } },
    writeCount() { return window.__tp.writes; }
  };
  window.__rawKV = key => new Promise((res, rej) => {
    const r = indexedDB.open('ekspertiza-v5');
    r.onsuccess = () => {
      const d = r.result, tx = d.transaction('podaci', 'readonly'), g = tx.objectStore('podaci').get(key);
      g.onsuccess = () => { const v = g.result ? g.result.value : undefined; d.close(); res(v); };
      g.onerror = () => { d.close(); rej(g.error); };
    };
    r.onerror = () => rej(r.error);
  });
  return true;
})()`;

async function clearFailures(page) {
  await page.evaluate(`(async () => { await EkspertizaDB.flush().catch(() => {}); return true; })()`);
}

test('H-01 storage: write promises resolve after commit and classify quota/abort/clone failures without corrupting cache', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  const r = await page.evaluate(`(async () => {
    const out = {};
    const p = LS.set('phase6_ok', { v: 1 });
    out.isPromise = !!(p && typeof p.then === 'function');
    out.immediate = LS.get('phase6_ok', null);
    out.resolved = await p;
    out.rawOk = await __rawKV('phase6_ok');

    const realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (val, ...rest) {
      if (val && val.key === 'phase6_quota') throw new DOMException('Simulated quota failure', 'QuotaExceededError');
      return realPut.call(this, val, ...rest);
    };
    let qerr = null;
    try { await LS.set('phase6_quota', { v: 2 }); } catch (e) { qerr = e; }
    IDBObjectStore.prototype.put = realPut;
    out.quota = { name: qerr && qerr.name, cache: LS.get('phase6_quota', 'MISSING'), raw: await __rawKV('phase6_quota') };
    await EkspertizaDB.flush().catch(() => {});

    window.__tp.patch('phase6_abort', 'abort');
    let aerr = null;
    try { await LS.set('phase6_abort', { v: 3 }); } catch (e) { aerr = e; }
    window.__tp.restore();
    out.abort = { name: aerr && aerr.name, cache: LS.get('phase6_abort', 'MISSING'), raw: await __rawKV('phase6_abort') };
    await EkspertizaDB.flush().catch(() => {});

    const cyc = {}; cyc.self = cyc;
    let cerr = null;
    try { await LS.set('phase6_cycle', cyc); } catch (e) { cerr = e; }
    out.clone = { rejected: !!cerr, cache: LS.get('phase6_cycle', 'MISSING') };
    return out;
  })()`);
  assert.equal(r.isPromise, true);
  assert.deepEqual(r.immediate, { v: 1 });
  assert.equal(r.resolved, true);
  assert.deepEqual(r.rawOk, { v: 1 });
  assert.equal(r.quota.name, 'QuotaExceededError');
  assert.equal(r.quota.cache, 'MISSING');
  assert.equal(r.quota.raw, undefined);
  assert.equal(r.abort.name, 'AbortError');
  assert.equal(r.abort.cache, 'MISSING');
  assert.equal(r.abort.raw, undefined);
  assert.equal(r.clone.rejected, true);
  assert.equal(r.clone.cache, 'MISSING');
});

test('H-01 settings: quota/abort failure keeps dialog and values, error toast, single write on double click, retry persists', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`document.getElementById('bSet').click(); true`);
  await page.waitFor(`document.getElementById('dSet').open`);
  const oldName = await page.evaluate(`LS.get('ekspertiza_podesavanja_servisa', {}).naziv || ''`);
  await page.evaluate(`(() => {
    __tp.patch('ekspertiza_podesavanja_servisa', 'quota');
    document.getElementById('s_naziv').value = 'PROBE PROMENA';
    document.getElementById('bSetSave').click();
    return true;
  })()`);
  await page.waitFor(`/nisu sa.uvana/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const failed = await page.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    dialogOpen: document.getElementById('dSet').open,
    input: document.getElementById('s_naziv').value,
    cachedName: LS.get('ekspertiza_podesavanja_servisa', {}).naziv || '',
    rawName: (await __rawKV('ekspertiza_podesavanja_servisa') || {}).naziv || ''
  }))()`);
  assert.match(failed.toast, /Podešavanja nisu sačuvana/);
  assert.match(failed.toast, /prostora/);
  assert.equal(failed.dialogOpen, true);
  assert.equal(failed.input, 'PROBE PROMENA');
  assert.equal(failed.cachedName, oldName);
  assert.equal(failed.rawName, oldName);

  // AbortError must also be classified and leave the old value intact.
  await clearFailures(page);
  await page.evaluate(`(() => {
    __tp.patch('ekspertiza_podesavanja_servisa', 'abort');
    document.getElementById('s_naziv').value = 'ABORT TEST';
    document.getElementById('bSetSave').click();
    return true;
  })()`);
  await page.waitFor(`/upis je prekinut/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const aborted = await page.evaluate(`(async () => ({
    dialogOpen: document.getElementById('dSet').open,
    cachedName: LS.get('ekspertiza_podesavanja_servisa', {}).naziv || '',
    rawName: (await __rawKV('ekspertiza_podesavanja_servisa') || {}).naziv || ''
  }))()`);
  assert.equal(aborted.dialogOpen, true);
  assert.equal(aborted.cachedName, oldName);
  assert.equal(aborted.rawName, oldName);

  // Retry with two synchronous clicks must write once and only then report success.
  await clearFailures(page);
  await page.evaluate(`(() => { __tp.restore(); document.getElementById('s_naziv').value = 'RETRY SERVIS'; document.getElementById('bSetSave').click(); document.getElementById('bSetSave').click(); return true; })()`);
  await page.waitFor(`!document.getElementById('dSet').open && /Podešavanja sačuvana/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const retried = await page.evaluate(`(async () => ({
    puts: __tp.writeCount(),
    toast: document.getElementById('toast').textContent,
    cachedName: LS.get('ekspertiza_podesavanja_servisa', {}).naziv || '',
    rawName: (await __rawKV('ekspertiza_podesavanja_servisa') || {}).naziv || ''
  }))()`);
  assert.equal(retried.puts, 1, 'double click must produce a single settings write');
  assert.match(retried.toast, /Podešavanja sačuvana/);
  assert.equal(retried.cachedName, 'RETRY SERVIS');
  assert.equal(retried.rawName, 'RETRY SERVIS');
  await page.reload();
  await waitAppReady(page);
  assert.equal(await page.evaluate(`LS.get('ekspertiza_podesavanja_servisa', {}).naziv`), 'RETRY SERVIS');
});

test('H-01 pickup: write failure reverts checkbox/badge/cache and retry persists', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`openChooser('11-26'); true`);
  await page.waitFor(`document.getElementById('dOrder').open`);
  await page.evaluate(`(() => { __tp.patch('preuzimanje', 'quota'); const cb=document.getElementById('op_ok'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  await page.waitFor(`/Preuzimanje nije sa.uvano/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const failed = await page.evaluate(`(async () => ({
    toast: document.getElementById('toast').textContent,
    checkbox: document.getElementById('op_ok').checked,
    ordS: document.getElementById('ordS').innerText,
    cached: PREZ.peek('11-26'),
    raw: ((await __rawKV('preuzimanje')) || {})['11-26'] || null
  }))()`);
  assert.match(failed.toast, /Preuzimanje nije sačuvano/);
  assert.equal(failed.checkbox, false);
  assert.doesNotMatch(failed.ordS, /PREUZETO/);
  assert.equal(failed.cached, null);
  assert.equal(failed.raw, null);

  await clearFailures(page);
  await page.evaluate(`(() => { __tp.restore(); const cb=document.getElementById('op_ok'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  await page.waitFor(`/Preuzimanje akumulatora je evidentirano/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const retried = await page.evaluate(`(async () => ({
    checkbox: document.getElementById('op_ok').checked,
    ordS: document.getElementById('ordS').innerText,
    cached: PREZ.peek('11-26'),
    raw: ((await __rawKV('preuzimanje')) || {})['11-26'] || null
  }))()`);
  assert.equal(retried.checkbox, true);
  assert.match(retried.ordS, /PREUZETO/);
  assert.deepEqual(retried.cached, retried.raw);
  assert.ok(retried.raw && retried.raw.dat);
});

test('H-01 close order: quoted order in confirmation, failed write keeps dialog/cache untouched, retry persists', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`openChooser('9-26'); true`); // closed in fixture: reopen first to test reopen path
  await page.waitFor(`document.getElementById('dOrder').open`);
  await page.evaluate(`document.getElementById('ordClose').click(); true`);
  await page.waitFor(`/Nalog je ponovo otvoren/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  assert.equal(await page.evaluate(`closedMap()['9-26'] || null`), null);

  await page.evaluate(`openChooser('7-26'); true`);
  await page.waitFor(`document.getElementById('dOrder').open`);
  await page.evaluate(`document.getElementById('ordClose').click(); true`);
  await page.waitFor(`document.getElementById('dConfirm').open`);
  const confirm2 = await page.evaluate(`document.getElementById('confirmMsg').textContent`);
  assert.match(confirm2, /7-26/);
  assert.match(confirm2, /nema nijedan sačuvan dokument/);
  await page.evaluate(`(() => { __tp.patch('nalozi_zatvoreni', 'quota'); document.getElementById('confirmOk').click(); return true; })()`);
  await page.waitFor(`/Nalog nije zatvoren/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const failed = await page.evaluate(`(async () => ({
    dialogOpen: document.getElementById('dOrder').open,
    cached: closedMap()['7-26'] || null,
    raw: ((await __rawKV('nalozi_zatvoreni')) || {})['7-26'] || null
  }))()`);
  assert.equal(failed.dialogOpen, true);
  assert.equal(failed.cached, null);
  assert.equal(failed.raw, null);

  await clearFailures(page);
  await page.waitFor(`!document.getElementById('ordClose').disabled`);
  await page.evaluate(`(() => { __tp.restore(); document.getElementById('ordClose').click(); return true; })()`);
  await page.waitFor(`document.getElementById('dConfirm').open`);
  await page.evaluate(`document.getElementById('confirmOk').click(); true`);
  await page.waitFor(`!document.getElementById('dOrder').open && /Nalog je zatvoren bez dokumenta/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const retried = await page.evaluate(`(async () => ({ cached: closedMap()['7-26'] || null, raw: ((await __rawKV('nalozi_zatvoreni')) || {})['7-26'] || null }))()`);
  assert.ok(retried.cached);
  assert.equal(retried.cached, retried.raw);
});

test('H-01 history delete: quota failure keeps document; retry removes it and persists', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`document.getElementById('bHist').click(); true`);
  await page.waitFor(`document.getElementById('dHist').open`);
  const delId = await page.evaluate(`(() => { const b=document.querySelector('#hl button[data-d]'); b.click(); return b.dataset.d; })()`);
  await page.waitFor(`document.getElementById('dConfirm').open`);
  await page.evaluate(`(() => { __tp.patch('istorija_ekspertiza', 'quota'); document.getElementById('confirmOk').click(); return true; })()`);
  await page.waitFor(`/Dokument nije obrisan/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const failed = await page.evaluate(`(async () => {
    const id = ${JSON.stringify(delId)};
    return {
      histCount: Hist.peek().length,
      domStill: !!document.querySelector('#hl button[data-d="' + id + '"]'),
      rawCount: ((await __rawKV('istorija_ekspertiza')) || []).length
    };
  })()`);
  assert.equal(failed.histCount, 16);
  assert.equal(failed.domStill, true);
  assert.equal(failed.rawCount, 16);

  await clearFailures(page);
  await page.evaluate(`(() => { __tp.restore(); const id=${JSON.stringify(delId)}; const b=document.querySelector('#hl button[data-d="' + id + '"]'); if(!b) throw new Error('delete button missing'); b.click(); return true; })()`);
  await page.waitFor(`document.getElementById('dConfirm').open`, { timeout: 6000 });
  await page.evaluate(`document.getElementById('confirmOk').click(); true`);
  await page.waitFor(`/Dokument je obrisan iz arhive/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const retried = await page.evaluate(`(async () => {
    const id = ${JSON.stringify(delId)};
    return {
      histCount: Hist.peek().length,
      domStill: !!document.querySelector('#hl button[data-d="' + id + '"]'),
      rawCount: ((await __rawKV('istorija_ekspertiza')) || []).length
    };
  })()`);
  assert.equal(retried.histCount, 15);
  assert.equal(retried.domStill, false);
  assert.equal(retried.rawCount, 15);
});

test('H-01 first-run setup: failed skip/save stays open without false success; retry writes settings + setup_done atomically', async (t) => {
  const server = await startServer({ port: 0, quiet: true });
  const browser = await new BrowserSession({}).launch();
  t.after(async () => { await browser.close().catch(() => {}); await server.close().catch(() => {}); });
  const page = browser.page;
  await prepareDeterministicPage(page, { freeze: true });
  await openApp(browser, server, { dataset: 'small', seed: false, empty: true });
  await page.evaluate(PATCH_HELPERS);
  await page.waitFor(`document.getElementById('dSetup').open`, { timeout: 10000 });

  await page.evaluate(`(() => { __tp.patch('setup_done', 'quota'); document.getElementById('stSkip').click(); return true; })()`);
  await page.waitFor(`/Podešavanje nije sačuvano/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const skipFail = await page.evaluate(`(async () => ({ open: document.getElementById('dSetup').open, done: LS.get('setup_done', false), raw: await __rawKV('setup_done') }))()`);
  assert.equal(skipFail.open, true);
  assert.equal(skipFail.done, false);
  assert.equal(skipFail.raw, undefined);
  await clearFailures(page);

  await page.evaluate(`(() => { __tp.restore(); document.getElementById('su_naziv').value='TEST SERVIS DOO'; document.getElementById('stNext').click(); return true; })()`);
  await page.waitFor(`!document.getElementById('st2').hidden`);
  await page.evaluate(`(() => { const box=document.getElementById('su_sig'); box.querySelector('[data-sadd]').click(); const inp=box.querySelector('[data-sname]'); inp.value='PETAR TEST'; box.querySelector('[data-sok]').click(); return true; })()`);
  await page.waitFor(`document.getElementById('su_serv').value.includes('PETAR TEST')`);
  await page.evaluate(`(() => { __tp.patch('ekspertiza_podesavanja_servisa', 'quota'); document.getElementById('stDone').click(); return true; })()`);
  await page.waitFor(`/Podešavanje servisa nije sačuvano/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const doneFail = await page.evaluate(`(async () => ({
    open: document.getElementById('dSetup').open,
    rawSettings: await __rawKV('ekspertiza_podesavanja_servisa'),
    rawDone: await __rawKV('setup_done')
  }))()`);
  assert.equal(doneFail.open, true);
  assert.equal(doneFail.rawSettings, undefined);
  assert.equal(doneFail.rawDone, undefined);
  await clearFailures(page);
  await page.evaluate(`(() => { __tp.restore(); document.getElementById('stDone').click(); return true; })()`);
  await page.waitFor(`!document.getElementById('dSetup').open && /Servis je podešen/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const done = await page.evaluate(`(async () => ({
    settings: await __rawKV('ekspertiza_podesavanja_servisa'),
    done: await __rawKV('setup_done'),
    cached: LS.get('ekspertiza_podesavanja_servisa', {})
  }))()`);
  assert.equal(done.settings.naziv, 'TEST SERVIS DOO');
  assert.equal(done.settings.serviseri, 'PETAR TEST');
  assert.equal(done.done, true);
  assert.equal(done.cached.naziv, 'TEST SERVIS DOO');
});

test('H-01 signatures and servicemen: upload/rename/delete failures show error, keep old state, retry works', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`document.getElementById('bSet').click(); true`);
  await page.waitFor(`document.getElementById('dSet').open`);
  await page.evaluate(`(() => { const box=document.getElementById('s_sig'); box.querySelector('[data-sadd]').click(); const inp=box.querySelector('[data-sname]'); inp.value='TEST SERVISER'; box.querySelector('[data-sok]').click(); return true; })()`);
  await page.waitFor(`document.getElementById('s_serviseri_list').value.includes('TEST SERVISER')`);
  const uploadSig = async () => page.evaluate(`(async () => {
    const c = document.createElement('canvas'); c.width = 4; c.height = 2;
    const x = c.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 4, 2);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const file = new File([blob], 'sig.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(file);
    const inp = document.querySelector('#s_sig input[data-sig="TEST SERVISER"]');
    if (!inp) throw new Error('signature input missing');
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);

  await page.evaluate(`__tp.patch('potpisi', 'quota'); true`);
  await uploadSig();
  await page.waitFor(`/Potpis nije sa.uvan/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const upFail = await page.evaluate(`({ sig: Sig.get('TEST SERVISER'), toast: document.getElementById('toast').textContent })`);
  assert.equal(upFail.sig, '');
  assert.doesNotMatch(upFail.toast, /Potpis je sačuvan/);
  await clearFailures(page);
  await page.evaluate(`__tp.restore(); true`);
  await uploadSig();
  await page.waitFor(`/Potpis je sa.uvan za TEST SERVISER/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  assert.match(await page.evaluate(`Sig.get('TEST SERVISER')`), /^data:image\/png;base64,/);

  // Rename serviceman with existing signature: failure must revert the list textarea and keep old signature key.
  await page.evaluate(`(() => { document.querySelector('#s_sig [data-sedit="TEST SERVISER"]').click(); const inp=document.querySelector('#s_sig [data-sname]'); inp.value='NOVI SERVISER'; return true; })()`);
  await page.waitFor(`!!document.querySelector('#s_sig [data-sname]')`);
  await page.evaluate(`__tp.patch('potpisi', 'quota'); document.querySelector('#s_sig [data-sok]').click(); true`);
  await page.waitFor(`/Ime servisera nije sa.uvano/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const renFail = await page.evaluate(`({ oldSig: !!Sig.get('TEST SERVISER'), newSig: !!Sig.get('NOVI SERVISER'), list: document.getElementById('s_serviseri_list').value })`);
  assert.equal(renFail.oldSig, true);
  assert.equal(renFail.newSig, false);
  assert.doesNotMatch(renFail.list, /NOVI SERVISER/);
  await clearFailures(page);
  await page.evaluate(`__tp.restore(); document.querySelector('#s_sig [data-sok]').click(); true`);
  await page.waitFor(`!!Sig.get('NOVI SERVISER') && !Sig.get('TEST SERVISER')`, { timeout: 6000 });
  assert.match(await page.evaluate(`document.getElementById('s_serviseri_list').value`), /NOVI SERVISER/);

  // Delete signature failure keeps it; retry deletes it.
  await page.evaluate(`window.confirm = () => true; true`);
  const delId = await page.evaluate(`(() => { const b=document.querySelector('#s_sig [data-sigdel]'); return b ? b.dataset.sigdel : ''; })()`);
  assert.equal(delId, 'NOVI SERVISER');
  await page.evaluate(`__tp.patch('potpisi', 'quota'); document.querySelector('#s_sig [data-sigdel]').click(); true`);
  await page.waitFor(`/Potpis nije uklonjen/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  assert.ok(await page.evaluate(`!!Sig.get('NOVI SERVISER')`));
  await clearFailures(page);
  await page.evaluate(`__tp.restore(); document.querySelector('#s_sig [data-sigdel]').click(); true`);
  await page.waitFor(`!Sig.get('NOVI SERVISER')`, { timeout: 6000 });
  assert.equal(await page.evaluate(`Sig.get('NOVI SERVISER')`), '');
});

test('H-01 sellers list: failed add/remove keeps cache and list, retry persists through UI', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`document.getElementById('bSet').click(); true`);
  await page.waitFor(`document.getElementById('dSet').open`);
  await page.evaluate(`document.querySelector('#setTabs [data-tab="prodavci"]').click(); true`);
  await page.waitFor(`!document.querySelector('[data-pane="prodavci"]').hidden`);
  await page.evaluate(`(() => { __tp.patch('prodavci_dodati', 'quota'); document.getElementById('pv_new').value='KUPAC PRODAVAC TEST'; document.getElementById('pv_add').click(); return true; })()`);
  await page.waitFor(`/Lista prodavaca nije sacuvana/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const failAdd = await page.evaluate(`({ added: PV.added().includes('KUPAC PRODAVAC TEST'), input: document.getElementById('pv_new').value, all: PV.all().includes('KUPAC PRODAVAC TEST') })`);
  assert.equal(failAdd.added, false);
  assert.equal(failAdd.all, false);
  assert.equal(failAdd.input, 'KUPAC PRODAVAC TEST', 'input stays for retry');
  await clearFailures(page);
  await page.evaluate(`__tp.restore(); document.getElementById('pv_add').click(); true`);
  await page.waitFor(`/Dodato: 1/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const okAdd = await page.evaluate(`({ added: PV.added().includes('KUPAC PRODAVAC TEST'), input: document.getElementById('pv_new').value })`);
  assert.equal(okAdd.added, true);
  assert.equal(okAdd.input, '');
});

test('H-01 exportDoc and #bSnap: history is persisted before export/success and failures are never reported as success', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`openOrder('1-24', 'EKSPERTIZA'); true`);
  await page.waitFor(`VIEW==='form' && DOC==='EKSPERTIZA' && document.getElementById('f_id_br').value==='1-24'`);
  const before = await page.evaluate(`Hist.peek().length`);
  await page.evaluate(`(() => { document.getElementById('m_misljenje').value='SNAP PROBE 1'; document.getElementById('m_misljenje').dispatchEvent(new Event('input',{bubbles:true})); __tp.patch('istorija_ekspertiza','quota'); document.getElementById('bSnap').click(); return true; })()`);
  await page.waitFor(`/Nije sa.uvano u istoriji|Dokument nije sa.uvan u istoriji/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  const snapFail = await page.evaluate(`(async () => ({ toast: document.getElementById('toast').textContent, count: Hist.peek().length, rawHas: ((await __rawKV('istorija_ekspertiza')) || []).some(x => x.f && x.f.m_misljenje === 'SNAP PROBE 1') }))()`);
  assert.doesNotMatch(snapFail.toast, /^Sačuvano u istoriji/);
  assert.equal(snapFail.count, before);
  assert.equal(snapFail.rawHas, false);
  await clearFailures(page);
  await page.evaluate(`__tp.restore(); document.getElementById('bSnap').click(); true`);
  await page.waitFor(`/Sačuvano u istoriji/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  assert.equal(await page.evaluate(`document.getElementById('toast').textContent`), 'Sačuvano u istoriji.');
  assert.equal(await page.evaluate(`(async () => ((await __rawKV('istorija_ekspertiza')) || []).some(x => x.f && x.f.m_misljenje === 'SNAP PROBE 1'))()`), true);

  await page.evaluate(`(() => { document.getElementById('m_misljenje').value='EXPORT PROBE 2'; document.getElementById('m_misljenje').dispatchEvent(new Event('input',{bubbles:true})); window.__printCount=0; const orig=document.createElement.bind(document); document.createElement=function(tag,...rest){ const el=orig(tag,...rest); if(String(tag).toLowerCase()==='iframe'){ setTimeout(()=>{ try{ const w=el.contentWindow; if(w) w.print=()=>{ window.__printCount++; }; }catch(e){} },0); } return el; }; return true; })()`);
  const histBefore = await page.evaluate(`Hist.peek().length`);
  await page.evaluate(`(() => { __tp.patch('istorija_ekspertiza','quota'); window.__exportResult=null; exportDoc('pdf').then(r=>{window.__exportResult=r}); return true; })()`);
  await page.waitFor(`window.__exportResult !== null`, { timeout: 8000 });
  const expFail = await page.evaluate(`(async () => ({ result: window.__exportResult, toast: document.getElementById('toast').textContent, prints: window.__printCount||0, count: Hist.peek().length, rawHas: ((await __rawKV('istorija_ekspertiza')) || []).some(x => x.f && x.f.m_misljenje === 'EXPORT PROBE 2') }))()`);
  assert.equal(expFail.result, false);
  assert.match(expFail.toast, /Dokument nije sačuvan u istoriji/);
  assert.equal(expFail.prints, 0);
  assert.equal(expFail.count, histBefore);
  assert.equal(expFail.rawHas, false);
  await clearFailures(page);
  await page.evaluate(`(() => { __tp.restore(); window.__exportResult=null; exportDoc('pdf').then(r=>{window.__exportResult=r}); return true; })()`);
  await page.waitFor(`window.__exportResult === true`, { timeout: 8000 });
  await page.waitFor(`(window.__printCount||0) > 0`, { timeout: 8000 });
  const expOk = await page.evaluate(`(async () => ({ result: window.__exportResult, toast: document.getElementById('toast').textContent, prints: window.__printCount||0, count: Hist.peek().length, rawHas: ((await __rawKV('istorija_ekspertiza')) || []).some(x => x.f && x.f.m_misljenje === 'EXPORT PROBE 2') }))()`);
  assert.equal(expOk.result, true);
  assert.equal(expOk.toast, 'Dokument je izvezen i sačuvan u istoriji.');
  assert.equal(expOk.prints, 1);
  assert.equal(expOk.count, histBefore);
  assert.equal(expOk.rawHas, true);
});

test('H-01 saveNalog retry after quota failure succeeds without stale failure poisoning flush', async () => {
  const page = app.page;
  await page.evaluate(PATCH_HELPERS);
  await page.evaluate(`newNalog(); __T.set('f_korisnik','RETRY KUPAC','input'); __T.set('f_model','VARTA TEST P0 60','input'); __T.set('f_d_prijem','23.12.2026.','input'); true`);
  const nb = await page.evaluate(`document.getElementById('f_id_br').value`);
  await page.evaluate(`__tp.patch('nalozi','quota'); document.getElementById('bNalSave').click(); true`);
  await page.waitFor(`/Nalog .* nije sacuvan|Nalog .* nije sačuvan/.test(document.getElementById('toast').textContent)`, { timeout: 6000 });
  assert.equal(await page.evaluate(`VIEW`), 'form');
  assert.equal(await page.evaluate(`(async () => (await __rawKV('nalozi'))[${JSON.stringify(nb)}] || null)()`), null);
  await page.evaluate(`(() => { __tp.restore(); document.getElementById('bNalSave').click(); return true; })()`);
  await page.waitFor(`VIEW==='dash' && document.getElementById('dOrder').open && /Nalog .* je sacuvan|Nalog .* je sačuvan/.test(document.getElementById('toast').textContent)`, { timeout: 8000 });
  const ok = await page.evaluate(`(async () => ({ raw: (await __rawKV('nalozi'))[${JSON.stringify(nb)}] || null, cache: Nal.get(${JSON.stringify(nb)}) }))()`);
  assert.ok(ok.raw && ok.raw.f && ok.raw.f.f_korisnik === 'RETRY KUPAC');
  assert.ok(ok.cache && ok.cache.f.f_korisnik === 'RETRY KUPAC');
});
