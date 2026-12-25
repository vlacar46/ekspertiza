import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp, sleep } from '../support/harness.mjs';

const app = useSharedApp('small');
let page;

const VK = { Tab: 9, Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, F1: 112, F2: 113, ' ': 32, '/': 191, '+': 187, '-': 189, '0': 48 };
const CODE = { Tab: 'Tab', Enter: 'Enter', Escape: 'Escape', ArrowDown: 'ArrowDown', ArrowUp: 'ArrowUp', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Home: 'Home', End: 'End', F1: 'F1', F2: 'F2', ' ': 'Space', '/': 'Slash', '+': 'Equal', '-': 'Minus', '0': 'Digit0' };
async function press(key, { shift = false, ctrl = false, alt = false } = {}) {
  const base = { key, code: CODE[key] || key, windowsVirtualKeyCode: VK[key] || 0, nativeVirtualKeyCode: VK[key] || 0, modifiers: (shift ? 8 : 0) | (ctrl ? 2 : 0) | (alt ? 1 : 0) };
  if (key === 'Enter') await page.conn.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r' });
  else if (key === ' ') await page.conn.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: ' ' });
  else if (key.length === 1) await page.conn.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: key });
  else await page.conn.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await page.conn.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(60);
}
async function focus(sel) { await page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no ' + ${JSON.stringify(sel)}); e.focus(); return true; })()`); await sleep(20); }
async function click(sel) { await page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no ' + ${JSON.stringify(sel)}); e.click(); return true; })()`); await sleep(80); }
async function typeSet(id, val) { await page.evaluate(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(val)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`); await sleep(20); }
const activeId = () => page.evaluate(`document.activeElement && (document.activeElement.id || document.activeElement.dataset.doc || document.activeElement.dataset.k || document.activeElement.tagName)`);

test('UX keyboard: dashboard roving focus, modal wrap/restore, F1 contextual help/search', async () => {
  page = app.page;
  await page.evaluate(`document.activeElement && document.activeElement.blur(); true`);
  await press('Tab');
  assert.equal(await activeId(), 'skipToOrders');
  await press('Enter');
  assert.equal(await activeId(), '11-26');
  await press('ArrowDown'); assert.equal(await activeId(), '10-26');
  await press('End'); assert.equal(await activeId(), '1-24');
  await press('Home'); assert.equal(await activeId(), '11-26');
  await press('Enter');
  assert.equal(await page.evaluate(`document.getElementById('dOrder').open && document.activeElement.dataset.doc`), 'REVERS');
  const focusables = await page.evaluate(`EK.ui.ux.dialogFocusables(document.getElementById('dOrder')).map(x => x.dataset.hist || x.dataset.doc || x.id || x.tagName)`);
  await page.evaluate(`(() => { const f = EK.ui.ux.dialogFocusables(document.getElementById('dOrder')); f[0].focus(); return true; })()`);
  await press('Tab', { shift: true });
  assert.equal(await activeId(), 'ordBack', 'Shift+Tab wraps inside the dialog');
  await press('Tab');
  assert.equal(await page.evaluate(`document.activeElement.dataset.hist || document.activeElement.dataset.doc`), focusables[0], 'Tab wraps back to first focusable');
  await press('Escape');
  assert.equal(await page.evaluate(`dOrder.open`), false);
  await page.evaluate(`(() => { const r = document.querySelector('#dList .ord[data-k="11-26"]'); r.focus(); return true; })()`);
  await press('F1');
  let st = await page.evaluate(`({ open: dHelp.open, focus: document.activeElement.id, ctx: helpCtx.textContent, rows: document.querySelectorAll('#helpList .help-row').length, tips: document.querySelectorAll('#helpList .help-tip').length })`);
  assert.equal(st.open, true); assert.equal(st.focus, 'helpQ'); assert.match(st.ctx, /Radni nalozi/); assert.ok(st.rows >= 10); assert.ok(st.tips >= 2);
  await page.evaluate(`(() => { helpQ.value = 'pdf'; helpQ.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  st = await page.evaluate(`[...document.querySelectorAll('#helpList .help-row')].map(x => x.innerText.replace(/\\s+/g, ' ').trim())`);
  assert.ok(st.length >= 2 && st.every((x) => /pdf/i.test(x)));
  await press('ArrowDown'); assert.match(await page.evaluate(`document.activeElement.className`), /help-row/);
  await press('Escape');
  assert.equal(await page.evaluate(`dHelp.open`), false);
  assert.equal(await activeId(), '11-26', 'Esc restores focus to opener row');
  assert.deepEqual(page.exceptions, []);
});

test('UX keyboard: Enter/Shift+Enter flow, native select/radio, template confirm + undo, contextual Odluka', async () => {
  page = app.page;
  await page.evaluate(`openOrder('1-24', 'EKSPERTIZA'); true`); await sleep(220);
  let st = await page.evaluate(`({ view: VIEW, doc: DOC, active: document.activeElement.id, secEl: document.getElementById('sec-el').open, req: [...document.querySelectorAll('#form .req')].map(l => l.querySelector('input,textarea,select')?.id).filter(Boolean) })`);
  assert.equal(st.view, 'form'); assert.equal(st.doc, 'EKSPERTIZA'); assert.ok(st.active); assert.equal(st.secEl, false);
  assert.ok(st.req.includes('m_zakljucak'));
  await focus('#f_prodavac'); await press('Enter'); assert.equal(await activeId(), 'f_korisnik');
  await press('Enter', { shift: true }); assert.equal(await activeId(), 'f_prodavac');
  await focus('#f_garancija'); await press('Enter'); assert.equal(await activeId(), 'f_garancija', 'select keeps native Enter');
  await focus('#damage_case'); await press('Enter'); assert.equal(await activeId(), 'damage_case', 'checkbox keeps native Enter');
  await focus('#m_misljenje'); const before = await page.evaluate(`(() => { const e = m_misljenje; e.setSelectionRange(e.value.length, e.value.length); return e.value.length; })()`);
  await press('Enter'); assert.equal(await activeId(), 'm_misljenje'); assert.ok((await page.evaluate(`m_misljenje.value.length`)) >= before);
  await press('Enter', { ctrl: true }); assert.equal(await activeId(), 'm_zakljucak');
  await focus('#f_model'); await typeSet('f_model', 'ZZZ');
  await press('Escape'); st = await page.evaluate(`({ view: VIEW, active: document.activeElement.id })`);
  assert.equal(st.view, 'form'); assert.equal(st.active, 'f_model', 'Esc in autocomplete with empty list does not leave form');
  // inline date validation + focus first invalid
  await typeSet('f_d_prijem', '2026-13-45'); await focus('#m_zakljucak'); await press('F2');
  st = await page.evaluate(`({ view: VIEW, errs: [...document.querySelectorAll('#form .err')].map(x => x.id), ferr: ferr_f_d_prijem.textContent, hidden: ferr_f_d_prijem.hidden, summary: formErrors.hidden, active: document.activeElement.id, toast: document.getElementById('toast').textContent, aria: f_d_prijem.getAttribute('aria-invalid') })`);
  assert.equal(st.view, 'form'); assert.deepEqual(st.errs, ['f_d_prijem']); assert.match(st.ferr, /ddmmgg/); assert.equal(st.hidden, false); assert.equal(st.summary, false); assert.equal(st.active, 'f_d_prijem'); assert.equal(st.aria, 'true'); assert.match(st.toast, /Dopunite/);
  await typeSet('f_d_prijem', '23.12.2026.'); assert.equal(await page.evaluate(`f_d_prijem.classList.contains('err')`), false);
  // template overwrite needs confirmation; cancel preserves, accept applies and undo restores
  await typeSet('m_misljenje', 'MOJ TEKST'); await focus('#bTplAll'); await press('Enter'); await sleep(60); await press('Enter'); await sleep(80);
  st = await page.evaluate(`({ open: dConfirm.open, focus: document.activeElement.id, val: m_misljenje.value, title: confirmTitle.textContent })`);
  assert.equal(st.open, true); assert.equal(st.focus, 'confirmCancel'); assert.equal(st.val, 'MOJ TEKST'); assert.match(st.title, /Zameniti tekst/);
  await click('#confirmCancel'); assert.equal(await page.evaluate(`m_misljenje.value`), 'MOJ TEKST'); assert.equal(await activeId(), 'bTplAll');
  await click('#bTplAll'); await sleep(60); await press('Enter'); await sleep(80); await click('#confirmOk'); await sleep(100);
  st = await page.evaluate(`({ val: m_misljenje.value, undo: !!document.querySelector('#toast .toast-act'), focus: document.activeElement.id })`);
  assert.notEqual(st.val, 'MOJ TEKST'); assert.equal(st.undo, true); assert.equal(st.focus, 'm_misljenje');
  await click('#toast .toast-act'); await sleep(60);
  assert.equal(await page.evaluate(`m_misljenje.value`), 'MOJ TEKST');
  assert.equal(await page.evaluate(`VIEW`), 'form');
  // Odluka context for OPRAVDANA
  await page.evaluate(`openOrder('4-25', 'OPRAVDANA'); true`); await sleep(220);
  st = await page.evaluate(`({ doc: DOC, nav: document.querySelector('#nav [data-go="sec-nalaz"] span').textContent, h3: nalazTitle.textContent, secEl: document.getElementById('sec-el').open, groupReq: document.querySelector('#sec-nalaz .chips.radios').getAttribute('aria-required'), req: [...document.querySelectorAll('#form .req')].map(l => l.querySelector('input,textarea,select')?.id).filter(Boolean) })`);
  assert.equal(st.doc, 'OPRAVDANA'); assert.equal(st.nav, 'Odluka'); assert.equal(st.h3, 'Odluka o reklamaciji'); assert.equal(st.secEl, false); assert.equal(st.groupReq, 'true'); assert.ok(st.req.includes('f_serijski') && st.req.includes('f_d_prodaja') && !st.req.includes('m_zakljucak'));
  assert.deepEqual(page.exceptions, []);
});

test('UX data safety: truthful NALOG status, F2 save/stay, three-way leave and settings dirty/F2/tab semantics', async () => {
  page = app.page;
  await page.evaluate(`document.activeElement && document.activeElement.blur(); true`);
  await press('N', { alt: true });
  let st = await page.evaluate(`({ view: VIEW, doc: DOC, focus: document.activeElement.id, draft: sbDraft.textContent, color: sbDraft.style.color, dirty: EK.ui.ux.isFormDirty() })`);
  assert.equal(st.view, 'form'); assert.equal(st.doc, 'NALOG'); assert.equal(st.focus, 'f_id_br'); assert.match(st.draft, /još nije sačuvan/); assert.doesNotMatch(st.draft, /Nacrt sačuvan/); assert.equal(st.color, 'var(--r)'); assert.equal(st.dirty, false);
  for (const [id, v] of [['f_prodavac', 'PRODAVAC X'], ['f_adresa', 'ULICA 1'], ['f_mesto_korisnika', 'ZEMUN'], ['f_d_prodaja', '15.01.2026.']]) await typeSet(id, v);
  assert.equal(await page.evaluate(`EK.ui.ux.isFormDirty()`), true, 'full-form dirty detection includes fields outside Hist.hasContent');
  await focus('#f_adresa'); await press('Escape'); await sleep(60);
  st = await page.evaluate(`({ open: dLeave.open, focus: document.activeElement.id, msg: leaveMsg.textContent, ids: [...document.querySelectorAll('#dLeave button')].map(b => b.id) })`);
  assert.equal(st.open, true); assert.equal(st.focus, 'leaveCancel'); assert.match(st.msg, /13-26/); assert.deepEqual(st.ids, ['leaveCancel', 'leaveDiscard', 'leaveSave']);
  await click('#leaveCancel'); st = await page.evaluate(`({ open: dLeave.open, view: VIEW, adresa: f_adresa.value, focus: document.activeElement.id })`);
  assert.equal(st.open, false); assert.equal(st.view, 'form'); assert.equal(st.adresa, 'ULICA 1'); assert.equal(st.focus, 'f_adresa');
  await press('F2'); await sleep(80);
  st = await page.evaluate(`({ view: VIEW, focus: document.activeElement.id, errs: [...document.querySelectorAll('#form .err')].map(x => x.id), f1: ferr_f_korisnik.textContent, n: Object.keys(Nal.all()).length })`);
  assert.equal(st.view, 'form'); assert.deepEqual(st.errs, ['f_korisnik', 'f_model']); assert.match(st.f1, /korisnika/i); assert.equal(st.focus, 'f_korisnik'); assert.equal(st.n, 12);
  await typeSet('f_korisnik', 'NOVI KUPAC'); await typeSet('f_model', 'VARTA TEST P0 60'); await focus('#f_komentar'); await press('F2'); await sleep(280);
  st = await page.evaluate(`({ view: VIEW, doc: DOC, focus: document.activeElement.id, toast: document.getElementById('toast').textContent, dirty: EK.ui.ux.isFormDirty(), n: Object.keys(Nal.all()).length, row: Nal.get('13-26')?.f?.f_korisnik, draft: sbDraft.textContent })`);
  assert.equal(st.view, 'form'); assert.equal(st.doc, 'NALOG'); assert.equal(st.focus, 'f_komentar'); assert.equal(st.toast, 'Nalog 13-26 je sačuvan.'); assert.equal(st.dirty, false); assert.equal(st.n, 13); assert.equal(st.row, 'NOVI KUPAC'); assert.match(st.draft, /je sačuvan/);
  await typeSet('f_komentar', 'IZMENA POSLE CUvanja'); await press('F2'); await sleep(220);
  st = await page.evaluate(`({ n: Object.keys(Nal.all()).length, kom: Nal.get('13-26')?.f?.f_komentar, dirty: EK.ui.ux.isFormDirty() })`);
  assert.equal(st.n, 13, 'repeat F2 updates in place'); assert.match(st.kom, /IZMENA/); assert.equal(st.dirty, false);
  await typeSet('f_komentar', 'NE SACUVAJ OVO'); await focus('#f_adresa'); await press('Escape'); await sleep(40); await click('#leaveDiscard'); await sleep(160);
  st = await page.evaluate(`({ view: VIEW, focus: document.activeElement.dataset.k || document.activeElement.id, kom: Nal.get('13-26')?.f?.f_komentar })`);
  assert.equal(st.view, 'dash'); assert.equal(st.kom, 'IZMENA POSLE CUvanja'); assert.equal(st.focus, '13-26');
  // settings: tab semantics, search filter, dirty Esc confirm, F2 save, service name validation
  await click('#bSet'); await sleep(70);
  st = await page.evaluate(`({ open: dSet.open, active: document.activeElement.dataset.tab, roles: [...document.querySelectorAll('#setTabs button')].map(b => [b.getAttribute('role'), b.tabIndex, b.getAttribute('aria-selected')]) })`);
  assert.equal(st.open, true); assert.equal(st.active, 'servis'); assert.deepEqual(st.roles[0], ['tab', 0, 'true']); assert.deepEqual(st.roles[1], ['tab', -1, 'false']);
  await press('ArrowRight'); assert.equal(await page.evaluate(`document.activeElement.dataset.tab`), 'dokumenti');
  await typeSet('setDocSearch', 'oprema');
  st = await page.evaluate(`({ visible: [...document.querySelectorAll('#dSet [data-pane="dokumenti"] label.f')].filter(l => !l.hidden).length, total: document.querySelectorAll('#dSet [data-pane="dokumenti"] label.f').length, info: setDocSearchInfo.textContent })`);
  assert.ok(st.visible >= 1 && st.visible < st.total); assert.match(st.info, /Prikazano/);
  await typeSet('setDocSearch', ''); await click('#setTabs [data-tab="servis"]'); await typeSet('s_naziv', 'IZMENJEN NAZIV');
  await press('Escape'); await sleep(80);
  st = await page.evaluate(`({ confirm: dConfirm.open, title: confirmTitle.textContent, focus: document.activeElement.id, setOpen: dSet.open })`);
  assert.equal(st.confirm, true); assert.match(st.title, /Nesačuvane izmene/); assert.equal(st.focus, 'confirmCancel'); assert.equal(st.setOpen, true);
  await click('#confirmCancel'); await press('Escape'); await sleep(60); await click('#confirmOk'); await sleep(100);
  st = await page.evaluate(`({ setOpen: dSet.open, focus: document.activeElement.id, saved: LS.get('ekspertiza_podesavanja_servisa', {}).naziv || '' })`);
  assert.equal(st.setOpen, false); assert.equal(st.focus, 'bSet'); assert.doesNotMatch(st.saved, /IZMENJEN/);
  await click('#bSet'); await sleep(60); await typeSet('s_naziv', 'NOVI SERVIS DOO'); await focus('#s_naziv'); await press('F2'); await sleep(150);
  st = await page.evaluate(`({ setOpen: dSet.open, toast: document.getElementById('toast').textContent, saved: LS.get('ekspertiza_podesavanja_servisa', {}).naziv, focus: document.activeElement.id })`);
  assert.equal(st.setOpen, false); assert.equal(st.toast, 'Podešavanja sačuvana.'); assert.equal(st.saved, 'NOVI SERVIS DOO'); assert.equal(st.focus, 'bSet');
  // signature upload is a real focusable button
  await click('#bSet'); await sleep(60);
  await page.evaluate(`(() => { const add = document.querySelector('#s_sig [data-sadd]'); if (add) add.click(); return true; })()`); await sleep(40);
  await page.evaluate(`(() => { const i = document.querySelector('#s_sig [data-sname]'); i.value = 'TEST SERVISER'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await press('Enter'); await sleep(80);
  st = await page.evaluate(`({ btn: !!document.querySelector('#s_sig [data-sigpick="TEST SERVISER"]'), tab: document.querySelector('#s_sig [data-sigpick="TEST SERVISER"]')?.tabIndex, labels: document.querySelectorAll('#s_sig label.sbtn').length })`);
  assert.equal(st.btn, true); assert.equal(st.tab, 0); assert.equal(st.labels, 0);
  await focus('#s_sig [data-sigpick="TEST SERVISER"]');
  await page.evaluate(`(() => { const inp = document.querySelector('#s_sig input[data-sig="TEST SERVISER"]'); window.__sigPick = 0; inp.click = () => { window.__sigPick++; }; return true; })()`);
  await press('Enter'); await press(' '); assert.equal(await page.evaluate(`window.__sigPick`), 2);
  await click('#dSet [data-close]'); await sleep(60); await click('#confirmOk'); await sleep(60);
  assert.deepEqual(page.exceptions, []);
});

test('UX photos: keyboard gallery/zoom, safe delete confirm + undo, real upload trigger, original manual bytes, dPdfAll Esc cleanup', async () => {
  page = app.page;
  await page.evaluate(`openOrder('12-26', 'EKSPERTIZA'); true`); await sleep(200);
  await page.waitFor(`PHOTOS.length === 2 && document.querySelectorAll('#thumbs .th-open').length === 2`, { timeout: 10000 });
  let st = await page.evaluate(`({ rm: [...document.querySelectorAll('#thumbs [data-rm]')].map(b => b.getAttribute('aria-label')), addTab: document.querySelector('#photoDrop [data-ph-add]').tabIndex })`);
  assert.equal(st.rm[0], 'Ukloni fotografiju 1'); assert.equal(st.addTab, 0);
  await focus('#thumbs [data-view="0"]'); await press('Enter'); await sleep(80);
  st = await page.evaluate(`({ open: dPhotoView.open, focus: document.activeElement.id, title: photoViewTitle.textContent, info: photoViewInfo.textContent })`);
  assert.equal(st.open, true); assert.equal(st.focus, 'photoClose'); assert.equal(st.title, 'Fotografija 1 / 2'); assert.match(st.info, /1 \/ 2/); assert.match(st.info, /Izvor:/);
  await press('ArrowRight'); assert.equal(await page.evaluate(`photoViewTitle.textContent`), 'Fotografija 2 / 2');
  await press('+'); assert.match(await page.evaluate(`photoViewInfo.textContent`), /Uvećanje: 125%/);
  await press('0'); assert.doesNotMatch(await page.evaluate(`photoViewInfo.textContent`), /Uvećanje/);
  await press('End'); await press('Home'); assert.equal(await page.evaluate(`photoViewTitle.textContent`), 'Fotografija 1 / 2');
  await press('Escape'); await sleep(70);
  st = await page.evaluate(`({ open: dPhotoView.open, focus: document.activeElement.dataset.view || document.activeElement.id })`);
  assert.equal(st.open, false); assert.equal(st.focus, '0');
  // Delete from gallery cancels safely, then confirms, removes and offers undo
  await focus('#thumbs [data-view="0"]'); await press('Enter'); await sleep(60);
  await click('#photoDelete'); await sleep(80);
  st = await page.evaluate(`({ confirm: dConfirm.open, title: confirmTitle.textContent, msg: confirmMsg.textContent, focus: document.activeElement.id, n: PHOTOS.length, viewer: dPhotoView.open })`);
  assert.equal(st.confirm, true); assert.match(st.title, /Ukloniti fotografiju/); assert.match(st.msg, /fotografiju 1 od 2/); assert.equal(st.focus, 'confirmCancel'); assert.equal(st.n, 2); assert.equal(st.viewer, true);
  await click('#confirmCancel'); await sleep(50);
  st = await page.evaluate(`({ confirm: dConfirm.open, viewer: dPhotoView.open, n: PHOTOS.length, focus: document.activeElement.id })`);
  assert.equal(st.confirm, false); assert.equal(st.viewer, true); assert.equal(st.n, 2); assert.equal(st.focus, 'photoDelete');
  await click('#photoDelete'); await sleep(60); await click('#confirmOk'); await sleep(220);
  st = await page.evaluate(`({ n: PHOTOS.length, viewer: dPhotoView.open, focus: document.activeElement.dataset.view || document.activeElement.id, undo: !!document.querySelector('#toast .toast-act') })`);
  assert.equal(st.n, 1); assert.equal(st.viewer, false); assert.equal(st.focus, '0'); assert.equal(st.undo, true);
  await click('#toast .toast-act'); await sleep(220);
  assert.equal(await page.evaluate(`PHOTOS.length`), 2);
  assert.equal(await page.evaluate(`EkspertizaDB.getPhotos('nalog:12-26').then(a => a.length)`), 2);
  // Thumbnail × with Enter: cancel leaves intact; confirm removes and keeps focus on remaining thumbnail
  await focus('#thumbs [data-rm="1"]'); await press('Enter'); await sleep(80);
  st = await page.evaluate(`({ confirm: dConfirm.open, focus: document.activeElement.id, msg: confirmMsg.textContent })`);
  assert.equal(st.confirm, true); assert.equal(st.focus, 'confirmCancel'); assert.match(st.msg, /fotografiju 2 od 2/);
  await click('#confirmCancel'); await press('Enter'); await sleep(60); await click('#confirmOk'); await sleep(220);
  st = await page.evaluate(`({ n: PHOTOS.length, focus: document.activeElement.dataset.view || document.activeElement.id, undo: !!document.querySelector('#toast .toast-act') })`);
  assert.equal(st.n, 1); assert.equal(st.focus, '0'); assert.equal(st.undo, true);
  // Upload button triggers hidden input on Enter/Space
  await page.evaluate(`(() => { const inp = document.querySelector('[data-ph]'); window.__photoPick = 0; inp.click = () => { window.__photoPick++; }; return true; })()`);
  await focus('#photoDrop [data-ph-add]'); await press('Enter'); await press(' '); assert.equal(await page.evaluate(`window.__photoPick`), 2);
  // Manual upload preserves original PNG bytes/dimensions and metadata
  await page.evaluate(`openOrder('11-26', 'EKSPERTIZA'); true`); await sleep(200);
  await page.evaluate(`(async () => { const c = document.createElement('canvas'); c.width = 8; c.height = 8; const x = c.getContext('2d'); x.fillStyle = '#0f0'; x.fillRect(0, 0, 8, 8); const blob = await new Promise(r => c.toBlob(r, 'image/png')); await addPhotos([new File([blob], 'original.png', { type: 'image/png' })]); return true; })()`);
  await page.waitFor(`PHOTOS.length === 1`, { timeout: 10000 });
  st = await page.evaluate(`({ prefix: PHOTOS[0].d.slice(0, 22), w: PHOTOS[0].w, h: PHOTOS[0].h, src: PHOTOS[0].source, orig: PHOTOS[0].original })`);
  assert.equal(st.prefix, 'data:image/png;base64,'); assert.equal(st.w, 8); assert.equal(st.h, 8); assert.equal(st.src, 'manual'); assert.equal(st.orig, true);
  // dPdfAll Esc performs PA cleanup and releases state
  await page.evaluate(`(() => { window.__paAfter = false; PA.run = true; PA.finished = false; PA.stop = false; PA.after = () => { window.__paAfter = true; }; window.__batchPdf = true; GeneratorPDF.sink = () => {}; showModalSafe(dPdfAll, '#pa_stop'); return true; })()`);
  await sleep(60); assert.equal(await page.evaluate(`dPdfAll.open`), true);
  await press('Escape'); await sleep(100);
  st = await page.evaluate(`({ open: dPdfAll.open, run: PA.run, stop: PA.stop, after: window.__paAfter, batch: window.__batchPdf, sink: GeneratorPDF.sink === null })`);
  assert.equal(st.open, false); assert.equal(st.run, false); assert.equal(st.stop, true); assert.equal(st.after, true); assert.equal(st.batch, false); assert.equal(st.sink, true);
  // inactive camera status is visible and its dialog is keyboard safe
  await click('#bCameraStatus'); await sleep(60);
  st = await page.evaluate(`({ open: dCamera.open, text: camDetails.innerText, closeFocused: document.activeElement.hasAttribute('data-close') })`);
  assert.equal(st.open, true); assert.match(st.text, /nije aktivna/i); assert.equal(st.closeFocused, true);
  await press('Escape'); await sleep(60);
  st = await page.evaluate(`({ open: dCamera.open, focus: document.activeElement.id, label: camPill.textContent })`);
  assert.equal(st.open, false); assert.equal(st.focus, 'bCameraStatus'); assert.equal(st.label, 'Kamera: nije aktivna');
  assert.deepEqual(page.exceptions, []);
});
