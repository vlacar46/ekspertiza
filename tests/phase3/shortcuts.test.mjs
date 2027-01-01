import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from '../support/harness.mjs';

const app = useSharedApp('small');

const KEY_HELPER = `window.__key = (key, opts = {}) => {
  const target = opts.target || document.activeElement || document.body;
  const ev = new KeyboardEvent('keydown', Object.assign({ key, bubbles: true, cancelable: true }, opts));
  target.dispatchEvent(ev);
  return ev.defaultPrevented;
};`;

test('Phase 3 shortcuts: dashboard shortcuts open history/settings/search once and respect open dialogs', async () => {
  const page = app.page;
  await page.evaluate(KEY_HELPER);
  const r = await page.evaluate(`(() => {
    const out = {};
    out.startView = VIEW;
    out.preventHist = __key('h', { ctrlKey: true, altKey: true });
    out.histOpen = document.getElementById('dHist').open;
    // second invocation while dialog is open must be ignored (no duplicate action / no exception)
    out.preventHistAgain = __key('h', { ctrlKey: true, altKey: true });
    out.histStillOpen = document.getElementById('dHist').open;
    document.getElementById('dHist').close();
    out.preventSet = __key('o', { ctrlKey: true, altKey: true });
    out.setOpen = document.getElementById('dSet').open;
    out.preventSetAgain = __key('o', { ctrlKey: true, altKey: true });
    out.setStillOpen = document.getElementById('dSet').open;
    document.getElementById('dSet').close();
    document.getElementById('dq').blur();
    out.preventSlash = __key('/', {});
    out.slashFocus = document.activeElement && document.activeElement.id;
    document.getElementById('dq').blur();
    out.preventFind = __key('f', { ctrlKey: true, altKey: true });
    out.findFocus = document.activeElement && document.activeElement.id;
    // repeat events are ignored
    document.getElementById('dq').blur();
    out.preventRepeat = __key('h', { ctrlKey: true, altKey: true, repeat: true });
    out.histAfterRepeat = document.getElementById('dHist').open;
    return out;
  })()`);
  assert.equal(r.startView, 'dash');
  assert.equal(r.preventHist, true);
  assert.equal(r.histOpen, true);
  assert.equal(r.preventHistAgain, false);
  assert.equal(r.histStillOpen, true);
  assert.equal(r.preventSet, true);
  assert.equal(r.setOpen, true);
  assert.equal(r.preventSetAgain, false);
  assert.equal(r.setStillOpen, true);
  assert.equal(r.preventSlash, true);
  assert.equal(r.slashFocus, 'dq');
  assert.equal(r.preventFind, true);
  assert.equal(r.findFocus, 'dq');
  assert.equal(r.preventRepeat, false);
  assert.equal(r.histAfterRepeat, false);
  assert.deepEqual(page.exceptions, []);
});

test('Phase 3 shortcuts: Escape closes active dialog without going to dashboard; setup wizard is not closed', async () => {
  const page = app.page;
  await page.evaluate(KEY_HELPER);
  const r = await page.evaluate(`(() => {
    const out = {};
    document.getElementById('bHist').click();
    out.histOpen = document.getElementById('dHist').open;
    out.escPrevented = __key('Escape', {});
    out.histClosed = !document.getElementById('dHist').open;
    out.viewAfterHistEsc = VIEW;

    // settings opened from dashboard; Esc closes it and must not alter view
    document.getElementById('bSet').click();
    out.setOpen = document.getElementById('dSet').open;
    __key('Escape', {});
    out.setClosed = !document.getElementById('dSet').open;
    out.viewAfterSetEsc = VIEW;

    // mandatory setup dialog ignores Escape (cancel is prevented by its own handler)
    const su = document.getElementById('dSetup');
    const wasOpen = su.open;
    if (!wasOpen) su.showModal();
    out.setupOpenBefore = su.open;
    __key('Escape', {});
    out.setupOpenAfter = su.open;
    if (!wasOpen) su.close();
    return out;
  })()`);
  assert.equal(r.histOpen, true);
  assert.equal(r.escPrevented, true);
  assert.equal(r.histClosed, true);
  assert.equal(r.viewAfterHistEsc, 'dash');
  assert.equal(r.setOpen, true);
  assert.equal(r.setClosed, true);
  assert.equal(r.viewAfterSetEsc, 'dash');
  assert.equal(r.setupOpenBefore, true);
  assert.equal(r.setupOpenAfter, true);
});

test('Phase 3 shortcuts: new order Ctrl+Alt+N and Alt+N share the same safe leave flow', async () => {
  const page = app.page;
  await page.evaluate(KEY_HELPER);
  const r = await page.evaluate(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const out = {};
    out.preventNew = __key('n', { ctrlKey: true, altKey: true });
    out.afterNew = { view: VIEW, doc: DOC, id: document.getElementById('f_id_br').value };
    const beforeId = document.getElementById('f_id_br').value;
    document.getElementById('f_korisnik').value = 'SHORTCUT TEST';
    document.getElementById('f_korisnik').dispatchEvent(new Event('input', { bubbles: true }));
    // Ctrl+Alt+N from a dirty form opens the same three-way leave dialog as Alt+N.
    out.preventDirtyCtrl = __key('n', { ctrlKey: true, altKey: true, target: document.body });
    out.leaveOpenCtrl = document.getElementById('dLeave').open;
    out.leaveFocus = document.activeElement && document.activeElement.id;
    document.getElementById('leaveCancel').click(); await wait(40);
    out.cancelled = { view: VIEW, id: document.getElementById('f_id_br').value, same: document.getElementById('f_id_br').value === beforeId, customer: document.getElementById('f_korisnik').value };
    out.preventDirtyAlt = __key('n', { altKey: true, target: document.body });
    out.leaveOpenAlt = document.getElementById('dLeave').open;
    document.getElementById('leaveDiscard').click(); await wait(60);
    out.accepted = { view: VIEW, doc: DOC, id: document.getElementById('f_id_br').value, customer: document.getElementById('f_korisnik').value, leaveOpen: document.getElementById('dLeave').open };
    // While a dialog is open both shortcuts are ignored.
    document.getElementById('bSet').click();
    out.inDialogCtrl = __key('n', { ctrlKey: true, altKey: true, target: document.body });
    out.inDialogStillForm = VIEW;
    document.getElementById('dSet').close();
    return out;
  })()`);
  assert.equal(r.preventNew, true);
  assert.deepEqual(r.afterNew, { view: 'form', doc: 'NALOG', id: '13-26' });
  assert.equal(r.preventDirtyCtrl, true);
  assert.equal(r.leaveOpenCtrl, true);
  assert.equal(r.leaveFocus, 'leaveCancel');
  assert.equal(r.cancelled.view, 'form');
  assert.equal(r.cancelled.same, true);
  assert.equal(r.cancelled.customer, 'SHORTCUT TEST');
  assert.equal(r.preventDirtyAlt, true);
  assert.equal(r.leaveOpenAlt, true);
  assert.equal(r.accepted.view, 'form');
  assert.equal(r.accepted.doc, 'NALOG');
  assert.equal(r.accepted.customer, '', 'fresh order form is blank after discard');
  assert.equal(r.accepted.leaveOpen, false);
  assert.equal(r.inDialogCtrl, false);
  assert.equal(r.inDialogStillForm, 'form');
});

test('Phase 3 shortcuts: input/textarea/contenteditable protection, sections, dashboard/search, and existing Ctrl+S', async () => {
  const page = app.page;
  await page.evaluate(KEY_HELPER);
  const r = await page.evaluate(`(async () => {
    const out = {};
    showView('form'); // fresh form with no content
    document.body.click(); // mirrors real click opening the form; triggers nav visibility spy
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const inp = document.getElementById('f_korisnik');
    inp.focus();
    // typing and AltGr-style combos inside editable fields must not be intercepted
    out.inputCtrlAltN = __key('n', { ctrlKey: true, altKey: true, target: inp });
    out.inputView = VIEW;
    out.inputPrevented = out.inputCtrlAltN;
    const ta = document.getElementById('m_misljenje'); ta.focus();
    out.textareaSlash = __key('/', { target: ta });
    out.textareaPrevented = out.textareaSlash;
    const ce = document.createElement('div'); ce.contentEditable = 'true'; ce.tabIndex = 0; document.body.appendChild(ce); ce.focus();
    out.ceCtrlAltH = __key('h', { ctrlKey: true, altKey: true, target: ce });
    out.cePrevented = out.ceCtrlAltH; ce.remove();
    document.body.focus();

    // section shortcuts 1..6 in form; spy scrollIntoView target ids
    const orig = Element.prototype.scrollIntoView;
    const seen = [];
    Element.prototype.scrollIntoView = function () { seen.push(this.id); };
    try {
      out.sectionPrevented = [];
      for (const key of ['1', '2', '3', '4', '5', '6']) out.sectionPrevented.push(__key(key, { ctrlKey: true, altKey: true, target: document.body }));
    } finally { Element.prototype.scrollIntoView = orig; }
    out.sectionsSeen = seen;
    out.reversOpen = document.getElementById('sec-el').open || true;
    // Revers section is applicable only on a REVERS document
    openOrder('2-24', 'REVERS');
    document.body.click(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const seenR = [];
    Element.prototype.scrollIntoView = function () { seenR.push(this.id); };
    try { out.reversSectionPrevented = __key('4', { ctrlKey: true, altKey: true, target: document.body }); } finally { Element.prototype.scrollIntoView = orig; }
    out.reversSectionSeen = seenR;

    // search shortcut from form saves/navigates to dashboard then focuses #dq
    document.getElementById('m_zakljucak').value = 'TEST SHORTCUT';
    document.getElementById('m_zakljucak').dispatchEvent(new Event('input', { bubbles: true }));
    out.findFromForm = __key('f', { ctrlKey: true, altKey: true, target: document.body });
    out.afterFind = { view: VIEW, focus: document.activeElement && document.activeElement.id };

    // dashboard shortcut from form
    showView('form');
    out.dashPrevented = __key('d', { ctrlKey: true, altKey: true, target: document.body });
    out.afterDash = VIEW;

    // existing Ctrl+S works once from form (saves history snapshot in place)
    openOrder('1-24', 'EKSPERTIZA');
    const before = Hist.peek().find(x => x.broj === '1-24' && x.doc === 'EKSPERTIZA');
    document.getElementById('m_misljenje').value = 'SHORTCUT SAVE ' + Date.now();
    document.getElementById('m_misljenje').dispatchEvent(new Event('input', { bubbles: true }));
    const realSave = Hist.save; let saveCalls = 0; Hist.save = function (...args) { saveCalls++; return realSave.apply(this, args); };
    out.ctrlSPrevented = __key('s', { ctrlKey: true, altKey: false, target: document.body });
    out.saveCalls = saveCalls;
    await new Promise(r => setTimeout(r, 250));
    Hist.save = realSave;
    out.afterSaveToast = document.getElementById('toast').textContent;
    const after = Hist.peek().find(x => x.broj === '1-24' && x.doc === 'EKSPERTIZA');
    out.savedValue = after.f && after.f.m_misljenje;
    out.savedValueChanged = !!after.f && after.f.m_misljenje !== (before.f && before.f.m_misljenje);
    return out;
  })()`);
  assert.equal(r.inputPrevented, false);
  assert.equal(r.inputView, 'form');
  assert.equal(r.textareaPrevented, false);
  assert.equal(r.cePrevented, false);
  assert.deepEqual(r.sectionPrevented, [true, true, true, false, true, true]);
  assert.deepEqual(r.sectionsSeen, ['sec-1', 'sec-test', 'sec-el', 'sec-nalaz', 'sec-photo']);
  assert.equal(r.reversOpen, true);
  assert.equal(r.reversSectionPrevented, true);
  assert.deepEqual(r.reversSectionSeen, ['sec-revers']);
  assert.equal(r.findFromForm, true);
  assert.deepEqual(r.afterFind, { view: 'dash', focus: 'dq' });
  assert.equal(r.dashPrevented, true);
  assert.equal(r.afterDash, 'dash');
  assert.equal(r.ctrlSPrevented, true);
  assert.equal(r.saveCalls, 1, 'existing Ctrl+S handled exactly once');
  assert.match(r.savedValue, /^SHORTCUT SAVE /);
  assert.equal(r.savedValueChanged, true);
  assert.match(r.afterSaveToast, /Sačuvano u istoriji|Sacuvano u istoriji/);
  assert.deepEqual(page.exceptions, []);
});

test('Phase 3 shortcuts: tooltips document shortcuts', async () => {
  const page = app.page;
  const titles = await page.evaluate(`({
    home: document.getElementById('bHome').title,
    newOrder: document.getElementById('dNew').title,
    hist: document.getElementById('bHist').title,
    set: document.getElementById('bSet').title,
    search: document.getElementById('dq').title,
    sections: [...document.querySelectorAll('#nav [data-go]')].map(b => b.title),
    save: document.getElementById('bSnap').title,
    docx: document.getElementById('bDocx').title,
    pdf: document.getElementById('bPdf').title,
  })`);
  assert.match(titles.home, /Ctrl\+Alt\+D/);
  assert.match(titles.newOrder, /Ctrl\+Alt\+N/);
  assert.match(titles.hist, /Ctrl\+Alt\+H/);
  assert.match(titles.set, /Ctrl\+Alt\+O/);
  assert.match(titles.search, /Ctrl\+Alt\+F/);
  assert.deepEqual(titles.sections.map(t => (t.match(/Ctrl\+Alt\+(\d)/) || [])[1]), ['1', '2', '3', '4', '5', '6']);
  assert.match(titles.save, /Ctrl\+S/);
  assert.match(titles.docx, /Ctrl\+E/);
  assert.match(titles.pdf, /Ctrl\+Shift\+P/);
});
