import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp, sleep } from '../support/harness.mjs';

const app = useSharedApp('small');

test('dashboard lists all orders with filters, search, sorting, advanced filters and Bento counters', async () => {
  const page = app.page;
  const initial = await page.evaluate(`(() => ({
    rows: DASH.rows.map(o => o.key), map: [...DASH.map.keys()].length,
    filters: [...document.querySelectorAll('#dFilters button')].map(b => b.textContent.replace(/\\s+/g, ' ').trim()),
    bento: document.getElementById('dBento').innerText.replace(/\\s+/g, ' '),
    orderRows: document.querySelectorAll('#dList .ord').length,
    doneHeadings: [...document.querySelectorAll('#dList .ddiv')].map(x => x.textContent)
  }))()`);
  assert.equal(initial.rows.length, 12);
  assert.equal(initial.map, 12);
  assert.equal(initial.orderRows, 12);
  // Default sort: open orders before done, order number descending inside each group.
  assert.deepEqual(initial.rows, ['11-26', '10-26', '7-26', '2-24', '12-26', '9-26', '8-26', '6-25', '5-25', '4-25', '3-25', '1-24']);
  assert.deepEqual(initial.filters, ['Svi 12', 'Otvoreni 4', 'Čeka preuzimanje 4', 'Završeni 8', 'Opravdane 1', 'Neopravdane 6']);
  assert.match(initial.bento, /Otvoreni nalozi 4/);
  assert.match(initial.bento, /Čeka preuzimanje 4/);
  assert.match(initial.bento, /Završeno 0/);
  assert.match(initial.bento, /Najhitniji nalog 2-24/);
  assert.deepEqual(initial.doneHeadings, ['Otvoreni4', 'Završeni8']);

  // Filter chips.
  const counts = await page.evaluate(`(() => {
    const out = {};
    for (const k of ['open', 'prez', 'done', 'opr', 'nopr', 'all']) {
      document.querySelector('#dFilters [data-k="' + k + '"]').click();
      out[k] = { n: DASH.rows.length, keys: DASH.rows.map(o => o.key), active: document.querySelector('#dFilters .on')?.dataset.k };
    }
    return out;
  })()`);
  assert.equal(counts.open.n, 4);
  assert.equal(counts.open.active, 'open');
  assert.deepEqual(counts.prez.keys.sort(), ['12-26', '3-25', '4-25', '8-26']);
  assert.equal(counts.done.n, 8);
  assert.deepEqual(counts.opr.keys, ['4-25']);
  assert.deepEqual(counts.nopr.keys.sort(), ['1-24', '12-26', '3-25', '5-25', '6-25', '8-26']);
  assert.equal(counts.all.n, 12);

  // Text search is debounced (150 ms) and matches order/customer/model/serial/phone/comment.
  await page.evaluate("__T.set('dq', 'marko', 'input'); true");
  await sleep(300);
  const marko = await page.evaluate("({ n: DASH.rows.length, keys: DASH.rows.map(o => o.key), rows: document.querySelectorAll('#dList .ord').length })");
  assert.equal(marko.n, 3);
  assert.deepEqual(marko.keys.sort(), ['1-24', '12-26', '9-26']);
  assert.equal(marko.rows, 3);

  await page.evaluate("__T.set('dq', 'exide test p0 74', 'input'); true");
  await sleep(300);
  const model = await page.evaluate("({ n: DASH.rows.length, keys: DASH.rows.map(o => o.key) })");
  assert.deepEqual(model.keys, ['12-26']);

  await page.evaluate("__T.set('dq', '0600000003', 'input'); true");
  await sleep(300);
  const phone = await page.evaluate("DASH.rows.map(o => o.key).sort()");
  assert.deepEqual(phone, ['11-26', '3-25']);

  await page.evaluate("__T.set('dq', 'nepostojeci', 'input'); true");
  await sleep(300);
  const none = await page.evaluate("({ n: DASH.rows.length, text: document.getElementById('dList').innerText })");
  assert.equal(none.n, 0);
  assert.match(none.text, /Nema naloga za izabrani filter/);

  // Clear search and test advanced filters.
  await page.evaluate("(() => { __T.set('dq', '', 'input'); document.getElementById('dAdvBtn').click(); return true; })()");
  await sleep(300);
  const adv = await page.evaluate(`(() => {
    const el = document.getElementById('dAh');
    const opts = [...el.options].map(o => o.value);
    el.value = '60'; el.dispatchEvent(new Event('input', { bubbles: true }));
    const byAh = DASH.rows.map(o => o.key);
    el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true }));
    const dv = document.getElementById('dV'); dv.value = '6'; dv.dispatchEvent(new Event('input', { bubbles: true }));
    const byV = DASH.rows.map(o => o.key);
    const vOpts = [...dv.options].map(o => o.value);
    document.getElementById('dReset').click();
    const reset = { keys: DASH.rows.map(o => o.key), ah: el.value, v: document.getElementById('dV').value, sort: document.getElementById('dSort').value, dir: document.getElementById('dDir').value };
    return { opts, vOpts, byAh, byV, reset };
  })()`);
  assert.deepEqual(adv.opts, ['', '50', '60', '70', '74', '80', '90', '95', '100', '105', '180']);
  assert.deepEqual(adv.vOpts, ['', '6', '12']);
  assert.deepEqual(adv.byAh, ['1-24']);
  assert.deepEqual(adv.byV, ['3-25']);
  assert.equal(adv.reset.keys.length, 12);
  assert.equal(adv.reset.ah, '');
  assert.equal(adv.reset.v, '');
  assert.equal(adv.reset.sort, 'broj');
  assert.equal(adv.reset.dir, '-1');

  // Sorting by deadline (rok) and toggling direction.
  const rok = await page.evaluate(`(() => {
    const s = document.getElementById('dSort'); s.value = 'rok'; s.dispatchEvent(new Event('input', { bubbles: true }));
    const asc = DASH.rows.map(o => o.key);
    document.getElementById('dDir').value = '1'; s.dispatchEvent(new Event('input', { bubbles: true }));
    return { asc };
  })()`);
  assert.deepEqual(rok.asc.slice(0, 4), ['2-24', '7-26', '10-26', '11-26']);
  assert.equal(rok.asc.length, 12);

  // Clicking an order opens the chooser with available document buttons.
  await page.evaluate("openChooser('4-25'); true");
  const chooser = await page.evaluate(`({
    open: document.getElementById('dOrder').open, title: document.getElementById('ordT').textContent,
    subtitle: document.getElementById('ordS').innerText.replace(/\\s+/g, ' '),
    docs: [...document.querySelectorAll('#ordBtns [data-doc]')].map(b => ({ doc: b.dataset.doc, has: b.classList.contains('has'), done: b.classList.contains('dn'), cls: b.className, title: b.title })),
    closedBtn: document.getElementById('ordClose').title, editHidden: document.getElementById('ordEdit').hidden
  })`);
  assert.equal(chooser.open, true);
  assert.equal(chooser.title, 'Nalog 4-25 · JELENA UZORAK');
  assert.match(chooser.subtitle, /Završeno · opravdana/);
  assert.deepEqual(chooser.docs.map((d) => [d.doc, d.has, d.done]), [
    ['REVERS', true, false], ['EKSPERTIZA', false, false], ['SERVISNI IZVEŠTAJ', false, false], ['OPRAVDANA', true, true],
  ]);
  assert.match(chooser.docs[1].title, /već ima „Opravdana reklamacija“/);
  assert.equal(chooser.closedBtn, 'Zatvori nalog bez dokumenta');
  assert.equal(chooser.editHidden, false);

  // Manual close/reopen via chooser persists the closed map.
  await page.evaluate("document.getElementById('ordClose').click(); true");
  await page.waitFor("document.getElementById('dConfirm').open", { timeout: 5000 });
  await page.evaluate("document.getElementById('confirmOk').click(); true");
  await page.waitFor("closedMap()['4-25'] !== undefined", { timeout: 5000 });
  const closedNow = await page.evaluate("({ map: closedMap()['4-25'] !== undefined, done: DASH.map.get('4-25').done, closed: DASH.map.get('4-25').closed })");
  assert.equal(closedNow.map, true);
  assert.equal(closedNow.done, true);
  assert.equal(closedNow.closed, true);
  await page.evaluate("openChooser('4-25'); document.getElementById('ordClose').click(); true");
  await page.waitFor("closedMap()['4-25'] === undefined", { timeout: 5000 });
  const reopened = await page.evaluate("({ map: closedMap()['4-25'], closed: DASH.map.get('4-25').closed, done: DASH.map.get('4-25').done })");
  assert.equal(reopened.map, undefined);
  assert.equal(reopened.closed, false);
  assert.equal(reopened.done, true, 'order still has a finishing OPRAVDANA document');
});

test('recorded pickup toggles waiting-for-pickup dashboard state and persists', async () => {
  const page = app.page;
  // 10-26 has a REVERS and a saved PREZ entry {dat:15.05.2026., nap:PREUZEO VLASNIK}; it stays open because no finishing document exists.
  const before = await page.evaluate(`(() => {
    const o = DASH.map.get('10-26');
    return { done: o.done, cekaPrez: o.cekaPrez, prez: o.prez, rowsOpen: DASH.rows.filter(x => !x.done).length };
  })()`);
  assert.equal(before.done, false);
  assert.equal(before.cekaPrez, false);
  assert.deepEqual(before.prez, { ok: true, dat: '15.05.2026.', nap: 'PREUZEO VLASNIK' });
  assert.equal(before.rowsOpen, 4);

  // 3-25 is finished and has REVERS without pickup entry -> waiting for pickup.
  await page.evaluate("openChooser('3-25'); true");
  const wait = await page.evaluate(`(() => {
    const o = DASH.map.get('3-25');
    return { o_ok: document.getElementById('op_ok').checked, boxHidden: document.getElementById('op_box').style.display === 'none', o_ceka: o.cekaPrez, subtitle: document.getElementById('ordS').innerText.replace(/\\s+/g, ' ') };
  })()`);
  assert.equal(wait.o_ok, false);
  assert.equal(wait.boxHidden, true);
  assert.equal(wait.o_ceka, true);
  assert.match(wait.subtitle, /ČEKA PREUZIMANJE/);

  // Record pickup with a date and note.
  await page.evaluate(`(() => {
    const chk = document.getElementById('op_ok'); chk.checked = true; chk.dispatchEvent(new Event('change', { bubbles: true }));
    const dat = document.getElementById('op_dat'); const nap = document.getElementById('op_nap');
    dat.value = '20.02.2026.'; dat.dispatchEvent(new Event('change', { bubbles: true }));
    nap.value = 'PREUZETO U SERVISU'; nap.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const saved = await page.evaluate(`({
    prez: LS.get('preuzimanje', {})['3-25'], ceka: DASH.map.get('3-25').cekaPrez,
    prezOk: DASH.map.get('3-25').prez, subtitle: document.getElementById('ordS').innerText.replace(/\\s+/g, ' ')
  })`);
  assert.deepEqual(saved.prez, { dat: '20.02.2026.', nap: 'PREUZETO U SERVISU' });
  assert.equal(saved.ceka, false);
  assert.deepEqual(saved.prezOk, { ok: true, dat: '20.02.2026.', nap: 'PREUZETO U SERVISU' });
  assert.match(saved.subtitle, /PREUZETO/);
  assert.ok(!/ČEKA PREUZIMANJE/.test(saved.subtitle));

  // Unchecking clears stored pickup data.
  await page.evaluate("(() => { const c = document.getElementById('op_ok'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  const cleared = await page.evaluate("({ prez: PREZ.get('3-25'), dat: document.getElementById('op_dat').value, nap: document.getElementById('op_nap').value, ceka: DASH.map.get('3-25').cekaPrez })");
  assert.equal(cleared.prez, null);
  assert.equal(cleared.dat, '');
  assert.equal(cleared.nap, '');
  assert.equal(cleared.ceka, true);

  // Deleting an order removes Nal, history, closed marker and photos.
  await page.evaluate(`(() => {
    window.confirm = () => true;
    openChooser('12-26');
    document.getElementById('ordDel').click();
    return true;
  })()`);
  await page.waitFor(`(async () => (await EkspertizaDB.getPhotos('nalog:12-26')).length === 0)()`, { timeout: 10000 }).catch(() => {});
  const removed = await page.evaluate(`(async () => ({
    nal: Nal.get('12-26'), hist: Hist.peek().filter(x => x.broj === '12-26').length,
    dash: DASH.map.has('12-26'), photos: (await EkspertizaDB.getPhotos('nalog:12-26')).length,
    rows: DASH.rows.length, dialogOpen: document.getElementById('dOrder').open
  }))()`);
  assert.equal(removed.nal, null);
  assert.equal(removed.hist, 0);
  assert.equal(removed.dash, false);
  assert.equal(removed.photos, 0);
  assert.equal(removed.rows, 11);
  assert.equal(removed.dialogOpen, false);
});

test('history search covers order, customer, seller, model, verdict, serial, place, phone and comment with status rendering', async () => {
  const page = app.page;
  await page.evaluate("document.getElementById('bHist').click(); true");
  const base = await page.evaluate(`({
    open: document.getElementById('dHist').open,
    count: document.getElementById('hCount').textContent,
    groups: document.querySelectorAll('#hl .hgrp').length,
    docs: document.querySelectorAll('#hl .hdoc').length,
    todo: [...document.querySelectorAll('#hl .hbt button[data-d]')].length
  })`);
  assert.equal(base.open, true);
  assert.equal(base.count, 'Pronađeno: 10 naloga, 16 dok. (ukupno u arhivi: 16)');
  assert.equal(base.groups, 10);
  assert.equal(base.docs, 16);
  assert.equal(base.todo, 16);

  const search = (q) => page.evaluate(`(() => {
    const el = document.getElementById('hq'); el.value = ${JSON.stringify(q)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return { count: document.getElementById('hCount').textContent, groups: document.querySelectorAll('#hl .hgrp').length, docs: document.querySelectorAll('#hl .hdoc').length, text: document.getElementById('hl').innerText.replace(/\\s+/g, ' ') };
  })()`);

  const marko = await search('marko');
  assert.equal(marko.count, 'Pronađeno: 2 naloga, 3 dok. (ukupno u arhivi: 16)');
  assert.equal(marko.groups, 2);
  assert.equal(marko.docs, 3);
  const exide = await search('exide');
  assert.equal(exide.count, 'Pronađeno: 3 naloga, 4 dok. (ukupno u arhivi: 16)');
  const firma = await search('firma');
  assert.equal(firma.count, 'Pronađeno: 2 naloga, 4 dok. (ukupno u arhivi: 16)');
  const serial = await search('a120x575');
  assert.equal(serial.count, 'Pronađeno: 1 nalog, 2 dok. (ukupno u arhivi: 16)');
  const serialPartial = await search('p0e0000001');
  assert.equal(serialPartial.count, 'Pronađeno: 1 nalog, 1 dok. (ukupno u arhivi: 16)');
  assert.match(serialPartial.text, /1-24/);
  const phone = await search('0600000003');
  assert.equal(phone.count, 'Pronađeno: 2 naloga, 4 dok. (ukupno u arhivi: 16)');
  const place = await search('zemun');
  assert.equal(place.groups, 2, '9-26 (ZEMUN) has no saved document; 1-24 and 12-26 do');
  const comment = await search('klijent odustao');
  assert.equal(comment.groups, 0, '9-26 has no saved document, so its Nal comment is not in history');
  const comment2 = await search('reklamacija kapaciteta');
  assert.equal(comment2.docs, 2);
  const verdict = await search('ispravan');
  assert.equal(verdict.docs, 3);
  const none = await search('nema-rezultata');
  assert.equal(none.count, 'Pronađeno: 0 naloga, 0 dok. (ukupno u arhivi: 16)');
  assert.match(none.text, /Nema sačuvanih dokumenata/);

  // Status labels across the full history.
  const all = await search('');
  assert.match(all.text, /odluka poništena/);
  assert.match(all.text, /✓ odrađeno · opravdana/);
  assert.match(all.text, /✓ odrađeno · neopravdana/);
  assert.match(all.text, /u izradi/);
  assert.match(all.text, /preuzeto 15\.05\.2026/);
  // In-progress documents (no verdict) have no PDF button; done documents do.
  assert.match(all.text, /11-26/);
  const groups = await page.evaluate(`[...document.querySelectorAll('#hl .hgrp')].map(g => ({
    broj: g.querySelector('.hb')?.textContent || '',
    docs: [...g.querySelectorAll('.hdoc')].map(d => ({ label: d.querySelector('.hn')?.innerText.trim(), status: d.querySelector('.hst')?.innerText.trim(), buttons: [...d.querySelectorAll('button')].map(b => b.dataset.p ? 'pdf' : b.dataset.l ? 'import' : b.dataset.d ? 'delete' : '?') }))
  }))`);
  const g3 = groups.find((g) => g.broj === '3-25');
  assert.deepEqual(g3.docs.map((d) => [d.label, d.status, d.buttons.includes('pdf')]), [
    ['Prijem (revers)', '', true],
    ['Servisni izveštaj', '✓ odrađeno · neopravdana', true],
  ]);
  const g11 = groups.find((g) => g.broj === '11-26');
  assert.equal(g11.docs.find((d) => d.label === 'Ekspertiza').status, 'u izradi');
  assert.equal(g11.docs.find((d) => d.label === 'Ekspertiza').buttons.includes('pdf'), false);
  assert.equal(g11.docs.find((d) => d.label === 'Prijem (revers)').buttons.includes('pdf'), true);
  const g6 = groups.find((g) => g.broj === '6-25');
  assert.equal(g6.docs.find((d) => d.label === 'Opravdana reklamacija').status, 'odluka poništena');
  assert.equal(g6.docs.find((d) => d.label === 'Opravdana reklamacija').buttons.includes('pdf'), true, 'cancelled OPRAVDANA still offers original PDF');
  const g10 = groups.find((g) => g.broj === '10-26');
  assert.equal(g10.docs[0].status, 'preuzeto 15.05.2026');

  // Delete one snapshot from history with confirm; the other snapshot of the same order remains.
  await page.evaluate(`(() => {
    window.confirm = () => true;
    const all = Hist.peek();
    const target = all.find(x => x.broj === '12-26' && x.doc === 'EKSPERTIZA');
    document.querySelector('#hl button[data-d="' + target.id + '"]').click();
    return true;
  })()`);
  await page.waitFor(`Hist.peek().length === 15 && /15 dok\\. \\(ukupno u arhivi: 15\\)/.test(document.getElementById('hCount').textContent)`, { timeout: 5000 });
  const deleted = await page.evaluate(`({
    count: Hist.peek().length, remaining12: Hist.all().filter(x => x.broj === '12-26').map(x => x.doc),
    countText: document.getElementById('hCount').textContent
  })`);
  assert.equal(deleted.count, 15);
  assert.deepEqual(deleted.remaining12, ['REVERS']);
  assert.equal(deleted.countText, 'Pronađeno: 10 naloga, 15 dok. (ukupno u arhivi: 15)');

  // Escape closes the history dialog through data-close button convention.
  await page.evaluate("document.querySelector('#dHist [data-close]').click(); true");
  assert.equal(await page.evaluate("document.getElementById('dHist').open"), false);
});

test('conflict detection cancels the older opposite verdict, and blocked document warning is advisory', async () => {
  const page = app.page;
  const pure = await page.evaluate(`(() => {
    const base = { broj: 'X-1', doc: 'EKSPERTIZA', zakljucak: 'AKUMULATOR JE ELEKTRO-ISPRAVAN' };
    const opravdana = { broj: 'X-1', doc: 'OPRAVDANA', f: { od: 'kapacitet' } };
    const servis = { broj: 'X-1', doc: 'SERVISNI IZVEŠTAJ', zakljucak: 'NEDOVOLJAN KAPACITET' };
    const empty = { broj: 'X-1', doc: 'EKSPERTIZA', zakljucak: '' };
    return {
      verdicts: [verdict(base), verdict(servis), verdict(opravdana), verdict({ doc: 'REVERS' })],
      done: [docDone(base), docDone(servis), docDone(opravdana), docDone(empty), docDone({ ...base, ponisteno: true })],
      blocked: [blockedBy({}, 'EKSPERTIZA'), blockedBy({ REVERS: {} }, 'EKSPERTIZA'), blockedBy({ EKSPERTIZA: {} }, 'OPRAVDANA')],
      noConflict: conflicting({ ...base, broj: 'X-1' }, [{ ...servis }, { ...base }]),
      conflict: conflicting(opravdana, [base]).map(x => x.doc),
      cancelledIgnored: conflicting(opravdana, [{ ...base, ponisteno: true }]),
      otherOrderIgnored: conflicting({ ...opravdana, broj: 'Y-1' }, [base]),
      draftIgnored: conflicting({ ...opravdana, f: { od: '' } }, [base]),
    };
  })()`);
  assert.deepEqual(pure.verdicts, [false, false, true, null]);
  assert.deepEqual(pure.done, [true, true, true, false, false]);
  assert.deepEqual(pure.blocked, ['', '', 'EKSPERTIZA']);
  assert.deepEqual(pure.noConflict, []);
  assert.deepEqual(pure.conflict, ['EKSPERTIZA']);
  assert.deepEqual(pure.cancelledIgnored, []);
  assert.deepEqual(pure.otherOrderIgnored, []);
  assert.deepEqual(pure.draftIgnored, []);

  // 3-25 has a finished SERVISNI IZVEŠTAJ (not justified). Creating OPRAVDANA warns then cancels the older verdict when saved.
  const opened = await page.evaluate(`(async () => {
    const prompts = [];
    window.confirm = (m) => { prompts.push(m); return true; };
    openOrder('3-25', 'OPRAVDANA');
    await new Promise(r => setTimeout(r, 50));
    return { prompts, view: VIEW, doc: DOC, id: document.getElementById('f_id_br').value, model: document.getElementById('f_model').value, serial: document.getElementById('f_serijski').value, odluka: document.querySelector('[name=o_odluka]:checked')?.value || '' };
  })()`);
  assert.equal(opened.prompts.length, 1);
  assert.match(opened.prompts[0], /već ima dokument „Servisni izveštaj“/);
  assert.equal(opened.view, 'form');
  assert.equal(opened.doc, 'OPRAVDANA');
  assert.equal(opened.id, '3-25');
  assert.equal(opened.model, 'LONG TEST P0 6V 180');
  assert.equal(opened.serial, 'P0E0000003');
  assert.equal(opened.odluka, '');

  const saved = await page.evaluate(`(async () => {
    const prompts = [];
    window.confirm = (m) => { prompts.push(m); return true; };
    const radio = document.getElementById('od_kapacitet'); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true }));
    const conflictPrompt = (() => { const p = []; window.confirm = (m) => { p.push(m); return true; }; const ok = confirmConflict(); return { ok, p }; })();
    const res = Hist.save();
    await new Promise(r => setTimeout(r, 30));
    return {
      prompts, conflictPrompt, res,
      afterDocs: Hist.peek().filter(x => x.broj === '3-25').map(x => ({ doc: x.doc, pon: !!x.ponisteno, zav: x.zav || '', od: x.f?.od || '' })),
      toast: document.getElementById('toast').textContent,
      order: (() => { renderDash(); const o = DASH.map.get('3-25'); return { done: o.done, opr: o.opr, fin: o.fin, cekaPrez: o.cekaPrez }; })(),
    };
  })()`);
  // Saving OPRAVDANA with a chosen decision cancels the older SERVISNI IZVEŠTAJ (opposite verdict).
  assert.match(saved.conflictPrompt.p[0], /Nalog 3-25 već ima suprotnu odluku \(Servisni izveštaj: neopravdana\)\. Ovaj dokument je opravdana reklamacija/);
  assert.equal(saved.conflictPrompt.ok, true);
  assert.equal(saved.res, true);
  assert.deepEqual(saved.afterDocs.map((d) => [d.doc, d.pon, d.zav]), [
    ['REVERS', false, ''],
    ['SERVISNI IZVEŠTAJ', true, ''],
    ['OPRAVDANA', false, saved.afterDocs.find((d) => d.doc === 'OPRAVDANA').zav],
  ]);
  assert.ok(saved.afterDocs.find((d) => d.doc === 'OPRAVDANA').zav.length > 0);
  assert.equal(saved.afterDocs.find((d) => d.doc === 'OPRAVDANA').od, 'kapacitet');
  assert.match(saved.toast, /Odluka u dokumentu „Servisni izveštaj“ je poništena jer je suprotna novoj odluci/);
  assert.deepEqual(saved.order.fin, ['OPRAVDANA']);
  assert.equal(saved.order.opr, true);
  assert.equal(saved.order.done, true);
  // (3-25 has REVERS and no saved pickup, so it waits for pickup after finishing.)
  assert.equal(saved.order.cekaPrez, true);

  // Declining the blocked-document warning leaves the current form and history untouched.
  await page.evaluate("document.getElementById('dOrder').close(); showView('dash'); true");
  const declined = await page.evaluate(`(async () => {
    const before = JSON.stringify(Hist.peek());
    window.confirm = (m) => false;
    openOrder('3-25', 'EKSPERTIZA');
    await new Promise(r => setTimeout(r, 30));
    return { view: VIEW, doc: DOC, before, after: JSON.stringify(Hist.peek()) };
  })()`);
  assert.equal(declined.view, 'dash', 'declined chooser warning keeps the current view');
  assert.equal(declined.after, declined.before);
});

test('statistics aggregate outcomes, models, repeats, servicemen and document types', async () => {
  const page = app.page;
  const stat = await page.evaluate(`(() => {
    document.getElementById('bStat').click();
    return { open: document.getElementById('dStat').open, text: document.getElementById('statBody').innerText.replace(/\\s+/g, ' ') };
  })()`);
  assert.equal(stat.open, true);
  assert.match(stat.text, /9 ukupno 0 ovaj mesec 22% opravdanih \(2\)/);
  assert.match(stat.text, /Ishodi reklamacija/);
  assert.match(stat.text, /Ispravan akumulator 3/);
  assert.match(stat.text, /Eksploatacija \/ održavanje 3/);
  assert.match(stat.text, /Opravdana reklamacija 2/);
  assert.match(stat.text, /Bez zaključka 1/);
  assert.match(stat.text, /ROCKET TEST P0 90 EFB 2 · 1/);
  assert.match(stat.text, /Ponavljanja po modelu/);
  assert.match(stat.text, /Isti serijski broj: P0E0000006 2× · 1 opr\./);
  assert.match(stat.text, /Po serviseru PETAR TESTIĆ 9/);
  assert.match(stat.text, /Po vrsti dokumenta Ekspertiza 6 Opravdana reklamacija 2 Servisni izveštaj 1/);
  assert.match(stat.text, /Korisnici sa više naloga MARKO TESTIĆ 2 FIRMA DEMO DOO 2 MILICA FIKTIVNA 2/);

  const ishod = await page.evaluate(`(() => {
    const f = (doc, zak) => ishod({ doc, zakljucak: zak });
    return {
      opravdana: f('OPRAVDANA', ''),
      ostecenje: f('EKSPERTIZA', 'POSTOJI MEHANIČKO OŠTEĆENJE'),
      exploatacija: f('EKSPERTIZA', 'USLED NEPRAVILNE EKSPLOATACIJE'),
      nijePredmet: f('EKSPERTIZA', 'NEADEKVATNA DOKUMENTACIJA'),
      ispravan: f('EKSPERTIZA', 'AKUMULATOR JE ELEKTRO-ISPRAVAN'),
      proizvodjacka: f('EKSPERTIZA', 'KRATAK SPOJ'),
      nemaGreske: f('EKSPERTIZA', 'NEMA PROIZVOĐAČKU GREŠKU'),
      bez: f('EKSPERTIZA', ''),
      ostalo: f('EKSPERTIZA', 'NEPOZNAT ISHOD'),
      revers: f('REVERS', ''),
      prazno: ishod({ doc: 'EKSPERTIZA' }),
      // Repeats by shared production month and serial prefix.
      ponavljanja: statPonavljanja([
        { doc: 'EKSPERTIZA', broj: 'A-1', model: 'M1', zakljucak: 'AKUMULATOR JE ELEKTRO-ISPRAVAN', f: { f_serijski: 'ABC12345-1', f_d_proizvodnja: '01.02.2024.' } },
        { doc: 'EKSPERTIZA', broj: 'A-2', model: 'M1', zakljucak: 'KRATAK SPOJ', f: { f_serijski: 'ABC12345-2', f_d_proizvodnja: '05.02.2024.' } },
        { doc: 'EKSPERTIZA', broj: 'A-3', model: 'M1', zakljucak: 'KRATAK SPOJ', f: { f_serijski: 'ZZZ99999-3', f_d_proizvodnja: '10.03.2024.' } },
      ]),
    };
  })()`);
  assert.equal(ishod.opravdana, 'Opravdana reklamacija');
  assert.equal(ishod.ostecenje, 'Fizičko oštećenje / spoljni uticaj');
  assert.equal(ishod.exploatacija, 'Eksploatacija / održavanje');
  assert.equal(ishod.nijePredmet, 'Nije predmet reklamacije');
  assert.equal(ishod.ispravan, 'Ispravan akumulator');
  assert.equal(ishod.proizvodjacka, 'Proizvođačka greška');
  assert.equal(ishod.nemaGreske, 'Ostalo');
  assert.equal(ishod.bez, 'Bez zaključka');
  assert.equal(ishod.prazno, 'Bez zaključka');
  assert.equal(ishod.ostalo, 'Ostalo');
  assert.equal(ishod.revers, 'Bez zaključka', 'REVERS is filtered out by statRender but ishod itself falls into Bez zaključka');
  assert.equal(ishod.ponavljanja.length, 1);
  assert.equal(ishod.ponavljanja[0].model, 'M1');
  assert.equal(ishod.ponavljanja[0].total, 3);
  const types = ishod.ponavljanja[0].found.map((x) => x.t);
  assert.ok(types.includes('Isti početak serijskog br.'));
  assert.ok(types.includes('Ista serija (proizvodnja)'));
  assert.ok(types.some((t) => t === 'Ista serija (proizvodnja)'));
  const seriesKinds = ishod.ponavljanja[0].found.find((x) => x.t === 'Ista serija (proizvodnja)');
  assert.equal(seriesKinds.k, '02.2024.');
  assert.equal(seriesKinds.n, 2);
  assert.equal(seriesKinds.opr, 1);
  await page.evaluate("document.querySelector('#dStat [data-close]').click(); true");
  assert.equal(await page.evaluate("document.getElementById('dStat').open"), false);
});

test('customer autocomplete requires three distinct orders, offers seller fallback, and fills place/phone', async () => {
  const page = app.page;
  await page.evaluate("newNalog(); true");
  const acType = (id, q) => page.evaluate(`(() => {
    const inp = document.getElementById(${JSON.stringify(id)});
    inp.value = ${JSON.stringify(q)};
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const box = [...inp.parentNode.children].find(x => x.classList && x.classList.contains('ac'));
    return { display: box.style.display, items: [...box.querySelectorAll('[data-i]')].map(x => x.innerText.replace(/\\s+/g, ' ').trim()) };
  })()`);
  const pick = (id, index = 0, ev = 'mousedown') => page.evaluate(`(() => {
    const inp = document.getElementById(${JSON.stringify(id)});
    const box = [...inp.parentNode.children].find(x => x.classList && x.classList.contains('ac'));
    const el = box.querySelectorAll('[data-i]')[${index}];
    el.dispatchEvent(new MouseEvent(${JSON.stringify(ev)}, { bubbles: true, cancelable: true }));
    return true;
  })()`);

  // Fewer than 3 distinct orders -> hidden (ANA PRIMERIĆ has 2 orders, FIRMA DEMO DOO 2 orders).
  assert.equal((await acType('f_korisnik', 'ANA')).items.length, 0);
  assert.equal((await acType('f_korisnik', 'ana')).display, 'none');
  assert.equal((await acType('f_korisnik', 'firma')).items.length, 0);
  // One character or empty -> nothing.
  assert.equal((await acType('f_korisnik', 'm')).items.length, 0);
  assert.equal((await acType('f_korisnik', '')).items.length, 0);
  // Exactly 3 distinct orders: MARKO TESTIĆ (orders 1-24, 9-26, 12-26; 4 documents counted once per order).
  const marko = await acType('f_korisnik', 'mark');
  assert.equal(marko.display, 'block');
  assert.deepEqual(marko.items, ['MARKO TESTIĆ ZEMUN · 0600000001 · 3×']);
  await pick('f_korisnik');
  const filled = await page.evaluate("({ korisnik: document.getElementById('f_korisnik').value, mesto: document.getElementById('f_mesto_korisnika').value, tel: document.getElementById('f_telefon').value })");
  assert.deepEqual(filled, { korisnik: 'MARKO TESTIĆ', mesto: 'ZEMUN', tel: '0600000001' });
  // Picking again does not overwrite a non-empty phone.
  await page.evaluate("__T.set('f_telefon', '0609999999', 'input'); true");
  await acType('f_korisnik', 'mark');
  await pick('f_korisnik');
  assert.equal(await page.evaluate("document.getElementById('f_telefon').value"), '0609999999');

  // Seller fallback when customer text matches the seller; Enter key selects.
  await page.evaluate("(() => { __T.set('f_prodavac', 'KUPAC FIRMA', 'input'); __T.set('f_korisnik', '', 'input'); return true; })()");
  const same = await acType('f_korisnik', 'kup');
  assert.equal(same.items.length, 1);
  assert.match(same.items[0], /^KUPAC FIRMA\s*isto kao prodavac$/);
  await page.evaluate(`(() => {
    const inp = document.getElementById('f_korisnik');
    inp.value = 'kup'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return true;
  })()`);
  const viaEnter = await page.evaluate("({ korisnik: document.getElementById('f_korisnik').value, prodavac: document.getElementById('f_prodavac').value, mesto: document.getElementById('f_mesto_korisnika').value })");
  assert.equal(viaEnter.korisnik, 'KUPAC FIRMA');
  assert.equal(viaEnter.prodavac, 'KUPAC FIRMA');
  assert.equal(viaEnter.mesto, 'ZEMUN');

  // When seller equals the typed name exactly, no duplicate "isto kao prodavac" suggestion is offered.
  await page.evaluate("(() => { __T.set('f_prodavac', 'MARKO TESTIĆ', 'input'); return true; })()");
  const exact = await acType('f_korisnik', 'marko');
  assert.ok(!exact.items.some((x) => /^MARKO TESTIĆ.*3×/.test(x)), 'customer already represented by seller is not duplicated');
  assert.equal(exact.items.length, 1);
  assert.match(exact.items[0], /^MARKO TESTIĆ\s*isto kao prodavac$/);
  // With an unrelated seller, all customers with >= 3 orders are offered.
  await page.evaluate("(() => { __T.set('f_prodavac', 'NEPOVEZAN PRODAVAC', 'input'); return true; })()");
  const customer = await acType('f_korisnik', 'marko');
  assert.deepEqual(customer.items, ['MARKO TESTIĆ ZEMUN · 0600000001 · 3×']);

  // Model autocomplete (2-char minimum) ranks entries and applies battery database data on pick.
  assert.equal((await acType('f_model', 'v')).items.length, 0);
  const modelList = await acType('f_model', 'varta');
  assert.ok(modelList.items.length >= 2);
  assert.ok(modelList.items.every((x) => x.startsWith('VARTA')));
  const picked = await pick('f_model');
  const afterModel = await page.evaluate(`({
    model: document.getElementById('f_model').value, v: document.getElementById('f_v').value,
    ah: document.getElementById('f_ah').value, cca: document.getElementById('f_cca').value,
    gar: document.getElementById('f_garancija').value, isAGM: isAGM()
  })`);
  assert.match(afterModel.model, /^VARTA /);
  assert.ok(afterModel.v.length > 0);
  assert.ok(afterModel.cca.length > 0);
  assert.ok(afterModel.ah.length > 0);
  assert.ok(afterModel.gar.length > 0);

  // Place autocomplete keeps typed value as first option and offers known places; seller list uses PV.all().
  const place = await acType('f_mesto_korisnika', 'zem');
  assert.ok(place.items.some((x) => /^ZEM\s*kako je upisano$/.test(x)));
  assert.ok(place.items.some((x) => x.startsWith('ZEMUN')));
  const seller = await acType('f_prodavac', 'demo');
  assert.equal(seller.items.length, 8);
  assert.equal(seller.items[0], 'PRODAVAC DEMO 01');
});

test('sellers list: base list, added sellers, removal, restore and bulk import dedupe', async () => {
  const page = app.page;
  const r = await page.evaluate(`(async () => {
    const out = {};
    out.base = PV.base().length;
    out.added = PV.added().length;
    out.all = PV.all().length;
    out.inBase = PV.all().includes('2D BATTERY');
    out.add1 = await PV.add('  novi   prodavac  ');
    out.add2 = await PV.add('NOVI PRODAVAC');
    out.bulk = await PV.add('PRODAVAC DEMO 01\\nNOVI PRODAVAC\\nDRUGI PRODAVAC\\nDRUGI PRODAVAC');
    out.afterAdd = { all: PV.all().length, hasNew: PV.all().includes('NOVI PRODAVAC'), hasDrugi: PV.all().includes('DRUGI PRODAVAC'), added: PV.added().length };
    await PV.remove('NOVI PRODAVAC');
    out.removedAdded = { inAll: PV.all().includes('NOVI PRODAVAC'), added: PV.added().includes('NOVI PRODAVAC') };
    await PV.remove('2D BATTERY');
    out.removedBase = { inAll: PV.all().includes('2D BATTERY'), removed: PV.removed() };
    out.readdBase = await PV.add('2d battery');
    out.afterReadd = { inAll: PV.all().includes('2D BATTERY'), removed: PV.removed().includes('2D BATTERY'), added: PV.added().includes('2D BATTERY') };
    await PV.remove('2D BATTERY');
    PV.render();
    out.beforeRestore = { inAll: PV.all().includes('2D BATTERY'), restoreHidden: document.getElementById('pv_restore').hidden, restoreText: document.getElementById('pv_restore').textContent };
    out.restore = await PV.restore();
    out.afterRestore = { inAll: PV.all().includes('2D BATTERY'), removed: PV.removed() };
    return out;
  })()`);
  assert.equal(r.base, 171);
  assert.equal(r.added, 12);
  assert.equal(r.all, 183);
  assert.equal(r.inBase, true);
  assert.deepEqual(r.add1, { n: 1, skip: 0 });
  assert.deepEqual(r.add2, { n: 0, skip: 1 });
  assert.deepEqual(r.bulk, { n: 1, skip: 3 });
  assert.equal(r.restore, true);
  assert.equal(r.afterAdd.hasNew, true);
  assert.equal(r.afterAdd.hasDrugi, true);
  assert.equal(r.afterAdd.added, 14);
  assert.deepEqual(r.removedAdded, { inAll: false, added: false });
  assert.deepEqual(r.removedBase, { inAll: false, removed: ['2D BATTERY'] });
  assert.deepEqual(r.readdBase, { n: 1, skip: 0 });
  assert.deepEqual(r.afterReadd, { inAll: true, removed: false, added: false });
  assert.deepEqual(r.beforeRestore, { inAll: false, restoreHidden: false, restoreText: 'Vrati uklonjene (1)' });
  assert.equal(r.afterRestore.inAll, true);
  assert.deepEqual(r.afterRestore.removed, []);

  // Rendering filters the list and shows counts.
  const rendered = await page.evaluate(`(() => {
    document.getElementById('s_pv')?.scrollIntoView?.();
    document.getElementById('pv_q').value = 'demo 01';
    document.getElementById('pv_q').dispatchEvent(new Event('input', { bubbles: true }));
    return { rows: document.querySelectorAll('#pv_list .pvrow').length, text: document.getElementById('pv_list').innerText.replace(/\\s+/g, ' '), info: document.getElementById('pv_info').textContent };
  })()`);
  assert.equal(rendered.rows, 1);
  assert.match(rendered.text, /PRODAVAC DEMO 01/);
  assert.match(rendered.info, /^184 na listi · 13 dodatih/);
});
