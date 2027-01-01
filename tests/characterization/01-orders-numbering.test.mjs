import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp, reloadApp, sleep } from '../support/harness.mjs';
import { openOrderDoc } from '../support/app.mjs';

const app = useSharedApp('small');

test('newNalog starts a blank NALOG with next number and today; saveNalog creates and persists the order', async () => {
  const page = app.page;
  const initial = await page.evaluate(`({
    next: nextBr(), hist: Hist.peek().length, nal: Object.keys(Nal.all()).length, rows: DASH.rows.length,
    setupOpen: !!document.getElementById('dSetup')?.open
  })`);
  assert.equal(initial.next, '13-26');
  assert.equal(initial.hist, 16);
  assert.equal(initial.nal, 12);
  assert.equal(initial.rows, 12);
  assert.equal(initial.setupOpen, false);

  await page.evaluate('newNalog(); true');
  const opened = await page.evaluate(`({
    view: VIEW, doc: DOC, id: document.getElementById('f_id_br').value,
    date: document.getElementById('f_d_prijem').value,
    idReadOnly: document.getElementById('f_id_br').readOnly,
    focusedId: document.activeElement?.id
  })`);
  assert.equal(opened.view, 'form');
  assert.equal(opened.doc, 'NALOG');
  assert.equal(opened.id, '13-26');
  assert.equal(opened.date, '23.12.2026.');
  assert.equal(opened.idReadOnly, false);

  const values = {
    f_id_br: '13-26', f_prodavac: 'PRODAVAC DEMO 02', f_korisnik: 'PETAR PETROVIĆ',
    f_adresa: 'TEST ULICA 13', f_mesto_korisnika: 'ZEMUN', f_email: 'petar@example.invalid',
    f_telefon: '0600000013', f_model: 'VARTA TEST P0 60', f_v: '12', f_ah: '60',
    f_cca: '540', f_serijski: 'P0NEW000013', f_garancija: '24', f_d_proizvodnja: '01.02.2025.',
    f_d_prodaja: '15.01.2026.', f_d_prijem: '23.12.2026.', t_u_prijem: '12,60',
    f_komentar: 'NOVI NALOG ZA TEST',
  };
  await page.evaluate(`(() => { const v = ${JSON.stringify(values)}; for (const [id, val] of Object.entries(v)) __T.set(id, val, 'input'); return true; })()`);
  await page.evaluate("__T.click('#bNalSave'); true");

  const saved = await page.evaluate(`({
    view: VIEW, dialogOpen: document.getElementById('dOrder').open,
    nal: Nal.get('13-26'), hist: Hist.peek().length,
    inDash: !!DASH.map.get('13-26'), toast: document.getElementById('toast').textContent,
    next: nextBr()
  })`);
  assert.equal(saved.view, 'dash');
  assert.equal(saved.dialogOpen, true);
  assert.ok(saved.nal, 'order should be stored in Nal');
  assert.equal(saved.nal.f.f_korisnik, 'PETAR PETROVIĆ');
  assert.equal(saved.nal.f.f_serijski, 'P0NEW000013');
  assert.equal(saved.nal.f.f_komentar, 'NOVI NALOG ZA TEST');
  assert.equal(saved.nal.f.f_id_br, '13-26');
  assert.equal(saved.hist, 16, 'saving NALOG does not add a history snapshot');
  assert.equal(saved.inDash, true);
  assert.equal(saved.next, '14-26', 'rememberBr advances numbering from Nal.put');
  assert.match(saved.toast, /13-26/);

  await page.evaluate("document.getElementById('dOrder').close(); newNalog(); true");
  assert.equal(await page.evaluate("document.getElementById('f_id_br').value"), '14-26');

  await page.evaluate("newDoc(false); showView('dash'); true");
  await reloadApp(page);
  const afterReload = await page.evaluate(`({
    nal: Nal.get('13-26'), rows: DASH.rows.length, hasRow: DASH.rows.some(o => o.key === '13-26'),
    next: nextBr()
  })`);
  assert.equal(afterReload.nal?.f?.f_korisnik, 'PETAR PETROVIĆ');
  assert.equal(afterReload.rows, 13);
  assert.equal(afterReload.hasRow, true);
  assert.equal(afterReload.next, '14-26');
});

test('saveNalog rejects missing fields and duplicate order number without changing stored data', async () => {
  const page = app.page;
  const before = await page.evaluate('JSON.stringify(Nal.all())');
  await page.evaluate('newNalog(); true');
  await page.evaluate("__T.set('f_id_br', '13-26', 'input'); __T.click('#bNalSave'); true");
  const missing = await page.evaluate(`({
    view: VIEW, errs: [...document.querySelectorAll('#form .err')].map(e => e.id),
    toast: document.getElementById('toast').textContent, nalCount: Object.keys(Nal.all()).length
  })`);
  assert.equal(missing.view, 'form');
  assert.ok(missing.errs.includes('f_korisnik'));
  assert.ok(missing.errs.includes('f_model'));
  assert.equal(missing.nalCount, 12);
  assert.equal(await page.evaluate('JSON.stringify(Nal.all())'), before);

  // Fill required fields, but use an existing number (1-24).
  await page.evaluate(`(() => {
    __T.set('f_id_br', '1-24', 'input');
    __T.set('f_korisnik', 'NOVI KORISNIK', 'input');
    __T.set('f_model', 'VARTA TEST P0 60', 'input');
    __T.set('f_d_prijem', '23.12.2026.', 'input');
    __T.click('#bNalSave');
    return true;
  })()`);
  const dup = await page.evaluate(`({
    view: VIEW, idErr: document.getElementById('f_id_br').classList.contains('err'),
    toast: document.getElementById('toast').textContent, nalCount: Object.keys(Nal.all()).length,
    existing: Nal.get('1-24')?.f?.f_korisnik, has13: !!Nal.get('13-26')
  })`);
  assert.equal(dup.view, 'form');
  assert.equal(dup.idErr, true);
  assert.match(dup.toast, /postoji/i);
  assert.equal(dup.nalCount, 12);
  assert.equal(dup.existing, 'MARKO TESTIĆ');
  assert.equal(dup.has13, false);

  // Changing to a free number saves normally.
  await page.evaluate("__T.set('f_id_br', '77-26', 'input'); __T.click('#bNalSave'); true");
  const ok = await page.evaluate(`({ nal: Nal.get('77-26'), view: VIEW, idErr: document.getElementById('f_id_br').classList.contains('err') })`);
  assert.equal(ok.view, 'dash');
  assert.equal(ok.nal.f.f_korisnik, 'NOVI KORISNIK');
  assert.equal(ok.idErr, false);
});

test('editNalog renames order number across Nal, history, closed map and photos', async () => {
  const page = app.page;
  await page.evaluate("document.getElementById('dOrder').close(); editNalog('12-26'); true");
  const loaded = await page.evaluate(`({
    view: VIEW, doc: DOC, id: document.getElementById('f_id_br').value, edit: NAL_EDIT,
    customer: document.getElementById('f_korisnik').value, model: document.getElementById('f_model').value
  })`);
  assert.equal(loaded.view, 'form');
  assert.equal(loaded.doc, 'NALOG');
  assert.equal(loaded.edit, '12-26');
  assert.equal(loaded.customer, 'MARKO TESTIĆ');
  assert.equal(loaded.model, 'EXIDE TEST P0 74');

  await page.evaluate("__T.set('f_id_br', '88-26', 'input'); __T.click('#bNalSave'); true");
  await page.waitFor(`(async () => (await EkspertizaDB.getPhotos('nalog:88-26')).length === 2)()`, { timeout: 10000 });
  await page.waitFor("JSON.stringify(Hist.peek().filter(x => x.broj === '88-26').map(x => x.doc).sort()) === JSON.stringify(['EKSPERTIZA','REVERS'])", { timeout: 10000 });
  const renamed = await page.evaluate(`(async () => ({
    oldNal: Nal.get('12-26'), newNal: Nal.get('88-26')?.f?.f_id_br,
    oldHist: Hist.peek().filter(x => x.broj === '12-26').length,
    newHist: Hist.peek().filter(x => x.broj === '88-26').map(x => ({ doc: x.doc, idBr: x.f.f_id_br })).sort((a,b)=>a.doc.localeCompare(b.doc)),
    oldPhotos: await EkspertizaDB.getPhotos('nalog:12-26'),
    newPhotos: (await EkspertizaDB.getPhotos('nalog:88-26')).length,
    dashKey: DASH.map.has('88-26')
  }))()`);
  assert.equal(renamed.oldNal, null);
  assert.equal(renamed.newNal, '88-26');
  assert.equal(renamed.oldHist, 0);
  assert.equal(renamed.newHist.length, 2);
  assert.ok(renamed.newHist.every((x) => x.idBr === '88-26'));
  assert.equal(renamed.oldPhotos.length, 0);
  assert.equal(renamed.newPhotos, 2);

  await page.evaluate("document.getElementById('dOrder').close(); true");
  await reloadApp(page);
  const persisted = await page.evaluate(`(async () => ({
    nal: Nal.get('88-26')?.f?.f_korisnik, old: Nal.get('12-26'),
    docs: Hist.peek().filter(x => x.broj === '88-26').length,
    photos: (await EkspertizaDB.getPhotos('nalog:88-26')).length,
    dash: DASH.map.has('88-26')
  }))()`);
  assert.equal(persisted.nal, 'MARKO TESTIĆ');
  assert.equal(persisted.old, null);
  assert.equal(persisted.docs, 2);
  assert.equal(persisted.photos, 2);
  assert.equal(persisted.dash, true);
});

test('document draft auto-saves and restores; unchanged new document is not added; saving an existing doc updates in place', async () => {
  const page = app.page;
  await openOrderDoc(page, '1-24', 'EKSPERTIZA');
  const initialCount = await page.evaluate('Hist.peek().length');
  const original = await page.evaluate("document.getElementById('m_misljenje').value");
  await page.evaluate(`(() => {
    const el = document.getElementById('m_misljenje');
    el.value = ${JSON.stringify(original + ' DRAFT TEST')};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(750);
  const draft = await page.evaluate(`({
    draft: EkspertizaDB.getLocal('draft_v3', null),
    savingText: document.getElementById('sbDraft')?.textContent || ''
  })`);
  assert.ok(draft.draft, 'draft_v3 should be stored after debounce');
  assert.equal(draft.draft.doc, 'EKSPERTIZA');
  assert.equal(draft.draft.broj, '1-24');
  assert.match(draft.draft.f.m_misljenje, /DRAFT TEST$/);

  await reloadApp(page);
  const restored = await page.evaluate(`({
    view: VIEW, doc: DOC, id: document.getElementById('f_id_br').value,
    text: document.getElementById('m_misljenje').value
  })`);
  // Current app behaviour: init applies the draft to the form, then always calls showView('dash').
  assert.equal(restored.view, 'dash');
  assert.equal(restored.doc, 'EKSPERTIZA');
  assert.equal(restored.id, '1-24');
  assert.match(restored.text, /DRAFT TEST$/);

  // Saving an existing history record updates it rather than duplicating.
  const beforeSave = await page.evaluate(`(() => { const s = Hist.peek(); return { count: s.length, rec: s.find(x => x.broj === '1-24' && x.doc === 'EKSPERTIZA') }; })()`);
  await page.evaluate("document.getElementById('bSnap').click(); true");
  const afterSave = await page.evaluate(`(() => { const s = Hist.peek(); return { count: s.length, rec: s.find(x => x.broj === '1-24' && x.doc === 'EKSPERTIZA') }; })()`);
  assert.equal(afterSave.count, beforeSave.count);
  assert.equal(afterSave.rec.id, beforeSave.rec.id);
  assert.match(afterSave.rec.f.m_misljenje, /DRAFT TEST$/);

  // A new document type that is opened and left untouched must not add an empty record.
  await page.evaluate("(() => { const o = DASH.map.get('1-24') || orderBy('1-24'); openOrder(o.key, 'REVERS'); return true; })()");
  await page.waitFor("VIEW === 'form' && DOC === 'REVERS'", { timeout: 10000 });
  const blankRevers = await page.evaluate(`({
    customer: document.getElementById('f_korisnik').value,
    serial: document.getElementById('f_serijski').value,
    verdict: document.getElementById('m_zakljucak').value,
    count: Hist.peek().length
  })`);
  assert.equal(blankRevers.customer, 'MARKO TESTIĆ');
  assert.equal(blankRevers.serial, 'P0E0000001');
  assert.equal(blankRevers.verdict, '', 'decision text is stripped when starting another doc from latest');
  assert.equal(blankRevers.count, initialCount);

  await page.evaluate("document.getElementById('bHome').click(); true");
  await sleep(150);
  const left = await page.evaluate(`({
    view: VIEW, count: Hist.peek().length,
    revers: Hist.peek().filter(x => x.broj === '1-24' && x.doc === 'REVERS').length
  })`);
  assert.equal(left.view, 'dash');
  assert.equal(left.count, initialCount);
  assert.equal(left.revers, 0);
});

test('numbering helpers: per-year memory, history scan, fbr formatting and manual close/reopen', async () => {
  const page = app.page;
  const fmt = await page.evaluate(`({
    next: nextBr(), f1: fbr('77'), f2: fbr('12-25'), f3: fbr(' 5 '),
    d1: fd('23122026'), d2: fd('1.2.2025'), d3: fd('29.02.2025'), d4: fd('29.02.2024')
  })`);
  assert.equal(fmt.next, '13-26');
  assert.equal(fmt.f1, '77-26');
  assert.equal(fmt.f2, '12-25');
  assert.equal(fmt.f3, '5-26');
  assert.equal(fmt.d1, '23.12.2026.');
  assert.equal(fmt.d2, '01.02.2025.');
  assert.equal(fmt.d3, '29.02.2025', 'invalid date without final dot is returned unchanged');
  assert.equal(fmt.d4, '29.02.2024.');

  const num = await page.evaluate(`(() => {
    rememberBr('500-26'); const a = nextBr();
    rememberBr('900-25'); const b = nextBr();
    rememberBr('7-26'); const c = nextBr();
    return { a, b, c, god: LS.get('zadnji_br_god'), saved: LS.get('zadnji_br') };
  })()`);
  assert.equal(num.a, '501-26');
  assert.equal(num.b, '13-26', 'previous year memory does not advance the new year; current history max is 12-26');
  assert.equal(num.c, '13-26', 'max(saved=7, history=12) stays 12');

  // Manually close an order without documents, persist, then reopen.
  await page.evaluate("openChooser('7-26'); true");
  await page.evaluate("document.getElementById('ordClose').click(); true");
  await page.waitFor("document.getElementById('dConfirm').open", { timeout: 5000 });
  await page.evaluate("document.getElementById('confirmOk').click(); true");
  await page.waitFor("closedMap()['7-26'] !== undefined", { timeout: 5000 });
  const closed = await page.evaluate(`({
    closedMap: closedMap()['7-26'], done: DASH.map.get('7-26')?.done,
    closedFlag: DASH.map.get('7-26')?.closed, dialogOpen: document.getElementById('dOrder').open
  })`);
  assert.ok(closed.closedMap, 'closed timestamp stored');
  assert.equal(closed.done, true);
  assert.equal(closed.closedFlag, true);
  assert.equal(closed.dialogOpen, false);

  await reloadApp(page);
  const persisted = await page.evaluate("({ done: DASH.map.get('7-26')?.done, closed: DASH.map.get('7-26')?.closed, fin: DASH.map.get('7-26')?.fin?.length })");
  assert.equal(persisted.done, true);
  assert.equal(persisted.closed, true);
  assert.equal(persisted.fin, 0);

  await page.evaluate("openChooser('7-26'); document.getElementById('ordClose').click(); true");
  await page.waitFor("closedMap()['7-26'] === undefined", { timeout: 5000 });
  const reopened = await page.evaluate("({ closedMap: closedMap()['7-26'], done: DASH.map.get('7-26')?.done, closed: DASH.map.get('7-26')?.closed })");
  assert.equal(reopened.closedMap, undefined);
  assert.equal(reopened.done, false);
  assert.equal(reopened.closed, false);
});
