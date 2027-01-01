'use strict';
/* Ekspertiza UX layer (v5.2.0 UX upgrade):
   - keyboard-first navigation: Enter/Shift+Enter, F1 help/search, F2 save, Alt+1..6, Alt+N,
     Ctrl+S/Ctrl+F/Alt+F, contextual Esc and modal focus wrapping;
   - safe navigation: truthful draft status, three-way leave dialog, full-form dirty detection,
     custom confirm for destructive actions with native-confirm fallback for legacy tests;
   - inline field errors with focus/aria, required markers and contextual labels;
   - dashboard roving focus, recent orders and camera status UI.
   No document/golden output or storage schema is changed by this file. */
(function () {
  const $id = id => document.getElementById(id);
  const $q = (sel, root) => (root || document).querySelector(sel);
  const $qa = (sel, root) => [...(root || document).querySelectorAll(sel)];
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /* ---------------- dialog stack / focus helpers ---------------- */
  let dialogSeq = 0;
  const nativeShowModal = (window.HTMLDialogElement && HTMLDialogElement.prototype && HTMLDialogElement.prototype.showModal) || null;
  if (nativeShowModal && !HTMLDialogElement.prototype.__ekUxWrapped) {
    HTMLDialogElement.prototype.showModal = function () {
      const wasOpen = this.open;
      const prev = document.activeElement;
      const ret = nativeShowModal.apply(this, arguments);
      if (!wasOpen) {
        this._openSeq = ++dialogSeq;
        if (this._returnFocus === undefined) this._returnFocus = (prev && prev !== document.body ? prev : null);
      }
      return ret;
    };
    HTMLDialogElement.prototype.__ekUxWrapped = true;
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden) return false;
    if (el.closest && el.closest('[hidden]')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    return !!(el.getClientRects && el.getClientRects().length);
  }
  function topDialog() {
    const list = $qa('dialog[open]');
    if (!list.length) return null;
    return list.reduce((a, b) => ((b._openSeq || 0) >= (a._openSeq || 0) ? b : a), list[0]);
  }
  function focusEl(el) {
    if (!el || !el.isConnected || el.disabled) return false;
    try { el.focus({ preventScroll: false }); } catch (e) { try { el.focus(); } catch (_) {} }
    if (el.tagName === 'INPUT') {
      const ty = String(el.type || 'text').toLowerCase();
      if (['text', 'search', 'tel', 'email', 'url', 'password', 'number'].includes(ty) && el.select) {
        try { el.select(); } catch (_) {}
      }
    }
    return true;
  }
  function dialogFocusables(dlg) {
    if (!dlg) return [];
    const sel = 'a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
    return $qa(sel, dlg).filter(el => {
      if (el.disabled || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.tabIndex < 0) return false;
      return isVisible(el);
    });
  }
  function showModalSafe(dlg, initial, opener) {
    if (!dlg) return false;
    if (!dlg.open) {
      const op = arguments.length >= 3 ? opener : (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
      dlg._returnFocus = op || null;
      if (dlg.showModal) {
        try { dlg.showModal(); } catch (e) { try { dlg.show(); } catch (_) {} }
      } else {
        try { dlg.setAttribute('open', ''); } catch (_) {}
      }
    }
    let target = null;
    if (initial) {
      target = typeof initial === 'string' ? dlg.querySelector(initial) : initial;
      if (target && (!isVisible(target) || target.disabled)) target = null;
    }
    if (!target) target = dialogFocusables(dlg)[0] || null;
    if (target) focusEl(target);
    else { try { dlg.focus(); } catch (_) {} }
    return true;
  }

  function dialogReturnWatcher() {
    $qa('dialog').forEach(dlg => {
      if (!dlg.hasAttribute('aria-labelledby')) {
        const h = dlg.querySelector('h2');
        if (h) {
          if (!h.id) h.id = (dlg.id || 'dlg') + 'Title';
          dlg.setAttribute('aria-labelledby', h.id);
        }
      }
      if (dlg.__ekUxCloseWatched) return;
      dlg.__ekUxCloseWatched = true;
      dlg.addEventListener('close', () => {
        if (dlg.id === 'dPdfAll') cleanupPdfAllIfNeeded(dlg);
        if (dlg.id === 'dSet') { /* saved/discarded state is reset by save or tryCloseDialog */ }
        const r = dlg._returnFocus;
        dlg._returnFocus = undefined;
        if (!r || !r.isConnected || !isVisible(r)) return;
        try { r.focus({ preventScroll: true }); } catch (_) {}
      });
    });
  }

  /* ---------------- confirm / leave dialogs ---------------- */
  function windowConfirmOverridden() {
    try { return !/\{\s*\[native code\]\s*\}/.test(Function.prototype.toString.call(window.confirm)); }
    catch (e) { return false; }
  }
  function confirmDialog(opts, opener) {
    opts = opts || {};
    const dlg = $id('dConfirm');
    if (!dlg) return Promise.resolve(window.confirm(opts.message || opts.title || 'Potvrdi?'));
    const title = $id('confirmTitle'), msg = $id('confirmMsg'), ok = $id('confirmOk'), cancel = $id('confirmCancel');
    title.textContent = opts.title || 'Potvrda';
    msg.textContent = opts.message || '';
    ok.textContent = opts.confirmLabel || 'Potvrdi';
    ok.classList.toggle('dangerbtn', opts.danger !== false);
    cancel.textContent = opts.cancelLabel || 'Otkaži';
    return new Promise(resolve => {
      let done = false;
      const cleanup = () => {
        ok.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        dlg.removeEventListener('close', onClose);
      };
      const finish = v => {
        if (done) return; done = true; cleanup();
        if (v === true) dlg._returnFocus = null; // confirmed actions set their own logical next focus
        if (dlg.open) { try { dlg.close(); } catch (_) {} }
        resolve(v);
      };
      const onOk = () => finish(true);
      const onCancel = () => finish(false);
      const onClose = () => finish(false);
      ok.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
      dlg.addEventListener('close', onClose);
      if (opener !== undefined) showModalSafe(dlg, cancel, opener);
      else showModalSafe(dlg, cancel);
    });
  }
  /** Resolves true/false; uses custom dialog in the real app, native confirm only when a test/user supplied a confirm override. */
  function confirmAsync(opts, opener) {
    opts = opts || {};
    if (windowConfirmOverridden()) {
      let ok = false;
      try { ok = !!window.confirm(opts.message || opts.title || 'Potvrdi?'); } catch (_) {}
      return Promise.resolve(ok);
    }
    return confirmDialog(opts, opener);
  }
  /** Custom dialog in the real app; synchronous native confirm when a test/user supplied a confirm override. */
  function confirmThen(opts, onYes, opener) {
    if (windowConfirmOverridden()) {
      let ok = false;
      try { ok = !!window.confirm((opts && (opts.message || opts.title)) || 'Potvrdi?'); } catch (_) {}
      if (ok) onYes();
      return false;
    }
    confirmDialog(opts, opener).then(ok => { if (ok) onYes(); });
    return true;
  }
  function askLeaveDialog() {
    const dlg = $id('dLeave');
    if (!dlg) return Promise.resolve('cancel');
    const msg = $id('leaveMsg');
    const nb = ($id('f_id_br') && $id('f_id_br').value.trim()) || '';
    msg.textContent = 'Nalog' + (nb ? ' ' + nb : '') + ' još nije sačuvan. Sačuvati unos pre izlaska?';
    return new Promise(resolve => {
      let done = false;
      const cancel = $id('leaveCancel'), discard = $id('leaveDiscard'), save = $id('leaveSave');
      const cleanup = () => {
        cancel.removeEventListener('click', onCancel);
        discard.removeEventListener('click', onDiscard);
        save.removeEventListener('click', onSave);
        dlg.removeEventListener('close', onClose);
      };
      const finish = v => {
        if (done) return; done = true; cleanup();
        if (dlg.open) { try { dlg.close(); } catch (_) {} }
        resolve(v);
      };
      const onCancel = () => finish('cancel');
      const onDiscard = () => finish('discard');
      const onSave = () => finish('save');
      const onClose = () => finish('cancel');
      cancel.addEventListener('click', onCancel);
      discard.addEventListener('click', onDiscard);
      save.addEventListener('click', onSave);
      dlg.addEventListener('close', onClose);
      showModalSafe(dlg, cancel);
    });
  }
  function toastAction(msg, label, fn, ms) {
    const t = $id('toast');
    if (!t) return;
    t.textContent = '';
    t.appendChild(document.createTextNode(msg));
    if (label && typeof fn === 'function') {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast-act'; b.textContent = label;
      b.addEventListener('click', () => {
        clearTimeout(toast.t);
        t.className = '';
        fn();
      });
      t.appendChild(b);
    }
    t.className = 'show';
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.className = ''; }, ms || 7000);
  }

  /* ---------------- field validation / required markers ---------------- */
  function errorElFor(el) {
    if (!el || !el.id) return null;
    let s = $id('ferr_' + el.id);
    if (!s) {
      s = document.createElement('small');
      s.id = 'ferr_' + el.id;
      s.className = 'ferr';
      s.hidden = true;
      if (el.parentNode) el.parentNode.insertBefore(s, el.nextSibling);
    }
    return s;
  }
  function decisionErrorEl() {
    const grp = $q('#sec-nalaz .chips.radios');
    if (!grp) return null;
    let s = $id('ferr_decision');
    if (!s) {
      s = document.createElement('small');
      s.id = 'ferr_decision';
      s.className = 'ferr';
      s.hidden = true;
      grp.parentNode.insertBefore(s, grp.nextSibling);
    }
    return s;
  }
  function clearFieldError(el) {
    if (!el || !el.classList) return;
    el.classList.remove('err');
    if (el.hasAttribute('aria-invalid')) el.removeAttribute('aria-invalid');
    const s = el.id ? $id('ferr_' + el.id) : null;
    if (s) { s.hidden = true; s.textContent = ''; }
    if (el.type === 'radio' || el.type === 'checkbox') {
      const grp = $q('#sec-nalaz .chips.radios');
      if (grp) {
        const fs = $id('ferr_decision');
        if (fs) { fs.hidden = true; fs.textContent = ''; }
        if ($q('[name=o_odluka]:checked')) grp.classList.remove('err-group');
      }
    }
    const summary = $id('formErrors');
    if (summary && !$qa('#form .err').length && !$qa('#form .err-group').length) {
      summary.hidden = true;
      summary.textContent = '';
    }
  }
  function showFieldErrors(badIds, message, opts) {
    opts = opts || {};
    const form = $id('form');
    if (!form) return '';
    $qa('#form .err', form).forEach(el => {
      el.classList.remove('err');
      el.removeAttribute('aria-invalid');
      const s = el.id ? $id('ferr_' + el.id) : null;
      if (s) { s.hidden = true; s.textContent = ''; }
    });
    $qa('#form .err-group', form).forEach(el => el.classList.remove('err-group'));
    const fd = $id('ferr_decision'); if (fd) { fd.hidden = true; fd.textContent = ''; }
    const messages = [];
    const seen = new Set();
    (badIds || []).forEach(id => {
      if (!id || seen.has(id)) return;
      const el = $id(id); if (!el) return;
      seen.add(id);
      el.classList.add('err');
      el.setAttribute('aria-invalid', 'true');
      const val = String(el.value || '').trim();
      let msg;
      if (el.classList.contains('d')) msg = val ? 'Neispravan datum. Unesite ddmmgg (npr. 251225).' : 'Unesite datum u formatu ddmmgg (npr. 251225).';
      else {
        msg = ({
          f_id_br: 'Unesite broj naloga.', f_korisnik: 'Unesite korisnika.', f_model: 'Unesite brend i model.',
          f_d_prijem: 'Unesite datum prijema (ddmmgg).', f_serijski: 'Unesite serijski broj.', f_d_prodaja: 'Unesite datum prodaje (ddmmgg).',
          m_zakljucak: 'Unesite konačan zaključak.', m_misljenje: 'Unesite mišljenje servisa.', f_d_proizvodnja: 'Proverite datum proizvodnje (ddmmgg).'
        })[id] || 'Obavezno polje.';
      }
      const s = errorElFor(el);
      if (s) {
        s.textContent = msg; s.hidden = false;
        const old = String(el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).filter(x => x !== s.id);
        old.push(s.id); el.setAttribute('aria-describedby', old.join(' '));
      }
      messages.push(msg);
    });
    if (opts.decision) {
      const grp = $q('#sec-nalaz .chips.radios');
      if (grp) grp.classList.add('err-group');
      const s = decisionErrorEl();
      if (s) { s.textContent = 'Izaberite jednu odluku o reklamaciji.'; s.hidden = false; }
      messages.push('Izaberite odluku o reklamaciji.');
    }
    const sum = $id('formErrors');
    if (sum) {
      if (messages.length) {
        sum.hidden = false;
        sum.innerHTML = '<strong>' + escH(message || ('Ispravite ' + messages.length + ' polja.')) + '</strong><ul>' +
          [...new Set(messages)].map(m => '<li>' + escH(m) + '</li>').join('') + '</ul>';
      } else {
        sum.hidden = true; sum.textContent = '';
      }
    }
    return $id((badIds && badIds[0]) || '');
  }
  function clearFormErrors() { showFieldErrors([], '', {}); }
  function requiredIdsForCurrent() {
    if (typeof DOC === 'undefined' || DOC === 'NALOG') return ['f_id_br', 'f_korisnik', 'f_model', 'f_d_prijem'];
    return typeof requiredDocumentFields === 'function' ? requiredDocumentFields(DOC) : [];
  }
  function markRequiredFields() {
    const form = $id('form');
    if (!form) return;
    $qa('.f.req', form).forEach(l => l.classList.remove('req'));
    $qa('#form [required], #form [aria-required]', form).forEach(el => {
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') el.removeAttribute('required');
      el.removeAttribute('aria-required');
    });
    const grp = $q('#sec-nalaz .chips.radios');
    if (grp) {
      grp.removeAttribute('aria-required');
      const lf = grp.closest('.f'); if (lf) lf.classList.remove('req');
    }
    requiredIdsForCurrent().forEach(id => {
      const el = $id(id); if (!el) return;
      el.required = true;
      el.setAttribute('aria-required', 'true');
      const lab = el.closest && el.closest('label.f');
      if (lab) lab.classList.add('req');
    });
    if (typeof DOC !== 'undefined' && DOC === 'OPRAVDANA' && grp) {
      grp.setAttribute('role', 'radiogroup');
      grp.setAttribute('aria-labelledby', 'odlukaLabel');
      grp.setAttribute('aria-required', 'true');
      const lf = grp.closest('.f'); if (lf) lf.classList.add('req');
    }
    const hint = $id('formDateHint');
    if (hint) {
      $qa('#form input.d', form).forEach(inp => {
        const ids = String(inp.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
        if (!ids.includes('formDateHint')) { ids.unshift('formDateHint'); inp.setAttribute('aria-describedby', ids.join(' ')); }
      });
    }
  }
  function validateForF2() {
    if (typeof VIEW === 'undefined' || VIEW !== 'form') return false;
    if (typeof DOC === 'undefined' || DOC === 'NALOG') return true;
    const need = requiredIdsForCurrent();
    const bad = need.filter(i => { const el = $id(i); return !el || !String(el.value || '').trim(); });
    $qa('#form .d').forEach(x => { if (x.value && !pd(x.value) && !bad.includes(x.id)) bad.push(x.id); });
    const decision = DOC === 'OPRAVDANA' && !document.querySelector('[name=o_odluka]:checked');
    if (bad.length || decision) {
      const msg = bad.length ? 'Dopunite označena polja (' + bad.length + ').' : 'Izaberite odluku o reklamaciji.';
      showFieldErrors(bad, msg, { decision });
      if (bad.length) {
        const f = $id(bad[0]);
        if (f) { try { f.scrollIntoView({ block: 'center' }); } catch (_) {} focusEl(f); }
        toast(msg);
      } else {
        const r = $id('od_kratak'); if (r) focusEl(r);
        toast(msg);
      }
      return false;
    }
    clearFormErrors();
    return true;
  }

  /* ---------------- Enter / Shift+Enter navigation ---------------- */
  function isTextInputType(ty) {
    ty = String(ty || 'text').toLowerCase();
    return !['checkbox', 'radio', 'hidden', 'button', 'submit', 'reset', 'file', 'image', 'date', 'datetime-local', 'month', 'week', 'time', 'range', 'color'].includes(ty);
  }
  function isTextEntryControl(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return true;
    return el.tagName === 'INPUT' && isTextInputType(el.type);
  }
  function enterControls(scope) {
    if (!scope) return [];
    return $qa('input,textarea', scope).filter(el => {
      if (el.disabled || el.readOnly) return false;
      if (el.tabIndex < 0) return false;
      if (el.closest('[hidden]')) return false;
      if (!isTextEntryControl(el)) return false;
      return isVisible(el);
    });
  }
  function primaryAction(scope) {
    if (!scope) return null;
    if (scope.id === 'form') {
      const b = $id(typeof DOC !== 'undefined' && DOC === 'NALOG' ? 'bNalSave' : 'bPdf');
      return b && isVisible(b) ? b : null;
    }
    if (scope.id === 'dOrder') {
      const b = scope.querySelector('#ordBtns button');
      if (b && isVisible(b)) return b;
    }
    if (scope.id === 'dSetup') {
      const step = scope.querySelector('#st1:not([hidden]), #st2:not([hidden])');
      const b = step && step.querySelector('button.pri');
      if (b && isVisible(b)) return b;
    }
    const btns = $qa('.dact button, button.pri', scope).filter(isVisible);
    return btns.find(b => b.classList.contains('pri')) ||
      btns.find(b => !b.hasAttribute('data-close')) ||
      btns[btns.length - 1] || null;
  }
  function isAcOpenFor(inp) {
    if (!inp || !inp.parentNode) return false;
    const box = [...inp.parentNode.children].find(x => x.classList && x.classList.contains('ac'));
    return !!(box && box.style.display !== 'none' && box.querySelector('[data-i]'));
  }
  function handleEnterKey(e) {
    if (e.key !== 'Enter' || e.defaultPrevented || e.repeat || e.isComposing) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('button') || t.closest('#docs') || t.closest('#tplmenu')) return;
    const scope = t.closest('dialog[open]') || t.closest('#form');
    if (!scope) return;
    if (t.tagName === 'TEXTAREA') {
      if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) { /* Ctrl+Enter advances */ }
      else return; // plain Enter (and Shift+Enter) inserts newline
    } else if (t.tagName === 'INPUT' && isTextInputType(t.type)) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
    } else return; // select, checkbox, radio, date and other controls keep native Enter behavior
    if (t.id === 'helpQ' || t.closest('#helpList')) return; // help search handles its own Enter/ArrowDown
    if (t.matches && t.matches('[data-sname]')) return; // inline serviceman rename handles Enter/Escape itself
    if (t.dataset && t.dataset.ac === '1' && !e.shiftKey && isAcOpenFor(t)) return; // let autocomplete choose suggestion
    if (t.id === 'hq') {
      e.preventDefault();
      const first = $q('#hl button');
      if (first) focusEl(first);
      return;
    }
    const list = enterControls(scope);
    const idx = list.indexOf(t);
    if (idx < 0) return;
    e.preventDefault();
    const dir = e.shiftKey ? -1 : 1;
    const nx = list[idx + dir];
    if (nx) { focusEl(nx); return; }
    if (dir > 0) {
      const p = primaryAction(scope);
      if (p) focusEl(p);
    }
  }

  /* ---------------- form dirty / status / save ---------------- */
  let nalogBaseline = '';
  function snapSig() {
    try { return typeof sigOf === 'function' && typeof Hist !== 'undefined' ? sigOf(Hist.snap()) : ''; }
    catch (e) { return ''; }
  }
  function setNalogBaseline(v) { nalogBaseline = typeof v === 'string' ? v : snapSig(); }
  function clearNalogBaseline() { nalogBaseline = ''; }
  function isFormDirty() {
    if (typeof VIEW === 'undefined' || VIEW !== 'form') return false;
    if (typeof DOC !== 'undefined' && DOC === 'NALOG') {
      if (!nalogBaseline) {
        const s = typeof Hist !== 'undefined' ? Hist.snap() : null;
        const f = s && s.f || {};
        return !!(f.f_korisnik || f.f_model || f.f_adresa || f.f_mesto_korisnika || f.f_email || f.f_telefon || f.f_serijski || f.f_prodavac || f.f_komentar || f.f_v || f.f_ah || f.f_cca || f.f_d_prodaja || f.f_d_proizvodnja || f.t_u_prijem || f.f_d_prijem !== (typeof today === 'function' ? today() : ''));
      }
      return snapSig() !== nalogBaseline;
    }
    return snapSig() !== (typeof BASE !== 'undefined' ? BASE : '');
  }
  function fmtClock(d) { return d.toLocaleTimeString('sr-RS', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function updateDraftStatus() {
    const sb = $id('sbDraft');
    if (!sb) return;
    const cnt = $id('sbCount');
    if (cnt && typeof Hist !== 'undefined') {
      const c = (typeof archiveEntityCounts === 'function')
        ? archiveEntityCounts()
        : { orders: Hist.peek().length, documents: Hist.peek().length };
      cnt.textContent = 'Arhiva: ' + c.orders + ' naloga · ' + c.documents + ' dok.';
    }
    if (typeof VIEW !== 'undefined' && VIEW === 'form' && typeof DOC !== 'undefined' && DOC === 'NALOG') {
      const nb = ($id('f_id_br') && $id('f_id_br').value.trim()) || '—';
      const saved = typeof NAL_EDIT !== 'undefined' && !!NAL_EDIT;
      if (isFormDirty()) {
        sb.textContent = 'Nije sačuvano — F2 / Ctrl+S čuva nalog' + (saved ? ' (izmene)' : '');
        sb.style.color = 'var(--r)';
      } else if (saved) {
        sb.textContent = 'Nalog ' + nb + ' je sačuvan — izmene se ne čuvaju automatski';
        sb.style.color = '';
      } else {
        sb.textContent = 'Novi nalog još nije sačuvan — F2 / Ctrl+S';
        sb.style.color = 'var(--r)';
      }
      return;
    }
    sb.style.color = '';
    if (typeof VIEW !== 'undefined' && VIEW === 'form' && typeof DOC !== 'undefined') {
      let draft = null;
      try { draft = typeof LS !== 'undefined' ? LS.get('draft_v3', null) : null; } catch (e) {}
      if (draft && draft.vreme) {
        const same = (() => { try { return snapSig() === sigOf(draft); } catch (e) { return false; } })();
        if (same) {
          sb.textContent = 'Nacrt sačuvan u ' + fmtClock(new Date(draft.vreme)) + ' · F2 čuva u istoriju';
        } else if (isFormDirty()) {
          sb.textContent = 'Izmene se upisuju u nacrt… · F2 čuva u istoriju';
        } else {
          sb.textContent = 'Nacrt sačuvan u ' + fmtClock(new Date(draft.vreme));
        }
      } else {
        sb.textContent = isFormDirty() ? 'Nacrt se čuva automatski' : 'Nema nesačuvanih izmena';
      }
      return;
    }
    if (typeof VIEW !== 'undefined' && VIEW === 'dash') {
      sb.textContent = 'Podaci se čuvaju lokalno (IndexedDB)';
      return;
    }
    sb.textContent = 'Nacrt se automatski čuva';
  }
  function discardForm() {
    try { if (typeof newDoc === 'function') newDoc(false); } catch (e) {}
    try {
      if (typeof LS !== 'undefined') {
        const p = LS.set('draft_v3', null);
        if (p && typeof p.catch === 'function') p.catch(e => { if (typeof reportStorageError === 'function') reportStorageError(e, 'Nacrt nije obrisan:'); });
      }
    } catch (e) { console.error(e); }
    nalogBaseline = '';
    clearFormErrors();
    try { if (typeof BASE !== 'undefined') BASE = ''; } catch (e) {}
    updateDraftStatus();
  }
  function leaveThen(action) {
    const run = () => (typeof action === 'function' ? action() : undefined);
    if (!isFormDirty()) return Promise.resolve(run());
    return askLeaveDialog().then(choice => {
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        if (typeof saveNalog !== 'function') return false;
        return Promise.resolve(saveNalog({ stay: true, fromLeave: true })).then(ok => (ok ? run() : false));
      }
      discardForm();
      return run();
    });
  }
  let saveBusy = false;
  async function saveCurrent() {
    if (saveBusy) { toast('Čuvanje je već u toku.'); return false; }
    const dlg = topDialog();
    if (dlg) {
      if (dlg.id === 'dSet') {
        const b = $id('bSetSave');
        if (b) { b.click(); return true; }
        return false;
      }
      toast('Čuvanje nije dostupno u ovom dijalogu.');
      return false;
    }
    if (typeof VIEW === 'undefined' || VIEW !== 'form') { toast('Nema aktivne forme za čuvanje.'); return false; }
    if (typeof DOC === 'undefined' || DOC === 'NALOG') {
      if (typeof saveNalog !== 'function') return false;
      saveBusy = true;
      try { return await saveNalog({ stay: true }); }
      finally { saveBusy = false; updateDraftStatus(); }
    }
    if (!validateForF2()) return false;
    saveBusy = true;
    try {
      const s = typeof Hist !== 'undefined' ? Hist.snap() : null;
      if (!s || !Hist.hasContent(s)) { toast('Forma je prazna.'); return false; }
      if (typeof conflicting === 'function' && typeof Hist.peek === 'function') {
        const cc = conflicting(s, Hist.peek());
        if (cc.length) {
          if (typeof confirmConflictAsync === 'function') { if (!(await confirmConflictAsync())) return false; }
          else if (typeof conflictWarningMessage === 'function' && !confirm(conflictWarningMessage(s, cc))) return false;
        }
      }
      const ok = Hist.save(true);
      if (!ok) { toast('Forma je prazna.'); return false; }
      const p = Hist.lastSavePromise;
      if (p && typeof p.then === 'function') {
        try { await p; }
        catch (e) {
          try { if (typeof EkspertizaDB !== 'undefined') EkspertizaDB.flush().catch(() => {}); } catch (_) {}
          if (typeof reportStorageError === 'function') reportStorageError(e, 'Čuvanje nije uspelo:');
          else toast('Čuvanje nije uspelo: ' + ((e && e.message) || e));
          updateDraftStatus(); return false;
        }
      }
      try { BASE = sigOf(Hist.snap()); } catch (e) {}
      toast('Sačuvano u istoriji.');
      updateDraftStatus();
      return true;
    } finally { saveBusy = false; }
  }
  function requestNewNalog() {
    if (typeof VIEW !== 'undefined' && VIEW === 'form' && typeof DOC !== 'undefined' && DOC === 'NALOG' && isFormDirty()) {
      leaveThen(() => { if (typeof newNalog === 'function') newNalog(); });
      return;
    }
    if (typeof newNalog === 'function') newNalog();
  }

  /* ---------------- F1 help / command search ---------------- */
  function currentContextLabel() {
    const dlg = topDialog();
    if (dlg) {
      if (dlg.id === 'dHelp') return 'Pomoć i prečice';
      const h = dlg.querySelector('h2');
      if (h) return 'Dijalog: ' + h.textContent.trim();
    }
    if (typeof VIEW !== 'undefined' && VIEW === 'form') {
      const ae = document.activeElement;
      const sec = ae && ae.closest ? ae.closest('#form section') : null;
      const secId = sec && sec.id;
      const nav = secId ? $q('#nav [data-go="' + secId + '"] span') : null;
      if (nav && nav.textContent.trim()) return 'Sekcija: ' + nav.textContent.trim();
      const act = $q('#nav [data-go].on span');
      if (act && act.textContent.trim()) return 'Sekcija: ' + act.textContent.trim();
      return typeof DOC !== 'undefined' && DOC === 'NALOG' ? 'Novi radni nalog' : 'Forma dokumenta';
    }
    if (typeof VIEW !== 'undefined' && VIEW === 'dash') return 'Radni nalozi';
    return 'Ekspertiza';
  }
  function helpContextTips() {
    const dlg = topDialog();
    if (dlg && dlg.id !== 'dHelp') {
      return ['Dijalog je otvoren: Tab i Shift+Tab kruže samo unutar dijaloga, a Esc ga zatvara bez akcije u pozadini.',
        'F2 čuva samo kada je čuvanje smisleno u aktivnom dijalogu (npr. Podešavanja); nema izvoza ni slanja u pozadini.'];
    }
    if (typeof VIEW !== 'undefined' && VIEW === 'form') {
      if (typeof DOC !== 'undefined' && DOC === 'NALOG') {
        return ['Novi nalog se ne čuva automatski. F2 ili Ctrl+S čuva nalog i ostaje na formi; „Sačuvaj nalog“ ga čuva i otvara ga u listi naloga.',
          'Esc na nalogu sa unetim podacima pita: Sačuvaj / Odbaci / Otkaži. Enter ide na sledeće polje, Shift+Enter na prethodno.',
          'Alt+1..6 vode na sekcije (Predmet, Testiranje, Elektrolit, Revers, Nalaz/Odluka, Fotografije).'];
      }
      const docName = (typeof DOCS !== 'undefined' && DOCS[DOC]) || DOC;
      return ['Dokument: ' + docName + '. F2 ili Ctrl+S čuva dokument u istoriji; Ctrl+Shift+P izvozi PDF, Ctrl+E Word, Ctrl+P PDF.',
        'Obavezna polja su označena zvezdicom (*); neispravna polja dobijaju poruku ispod polja i prvo takvo polje dobija fokus.',
        'Alt+1..6 skaču na sekcije i dok je fokus u polju za unos. Esc u polju pretrage/e-mail predloga samo zatvara listu predloga.'];
    }
    if (typeof VIEW !== 'undefined' && VIEW === 'dash') {
      return ['Strelicama gore/dole, Home i End birate nalog; Enter otvara izbor dokumenata za označeni nalog.',
        '/ ili Ctrl+F fokusira pretragu; Enter iz pretrage prelazi na prvi pronađeni nalog.',
        'Alt+N otvara novi nalog, Alt+1..6 su dostupni u formi, Ctrl+Alt+H otvara Dokumente, Ctrl+Alt+O Podešavanja.'];
    }
    return ['Koristite F1 za pomoć i pretragu funkcija i prečica.'];
  }
  function helpItems() {
    const items = [
      { key: 'F1', title: 'Pomoć i pretraga', desc: 'Otvara ovaj prozor sa kontekstualnom pomoći, pretragom funkcija i prečica; Esc vraća fokus.', run: () => openHelp() },
      { key: 'F2', title: 'Sačuvaj', desc: 'Čuva nalog (ostaje na formi), dokument u istoriju ili aktivna podešavanja — bez izvoza i bez akcije u pozadini dijaloga.', run: () => saveCurrent() },
      { key: 'Ctrl+S', title: 'Sačuvaj (alternativa)', desc: 'Isto kao F2: čuva nalog, dokument ili podešavanja.', run: () => saveCurrent() },
      { key: 'Enter', title: 'Sledeće polje', desc: 'U formi i dijalozima prelazi na sledeće tekstualno polje; na poslednjem polju fokusira glavno dugme (ne aktivira ga).', run: () => {} },
      { key: 'Shift+Enter', title: 'Prethodno polje', desc: 'Vraća fokus na prethodno tekstualno polje. Običan Enter u višerednom tekstu pravi novi red.', run: () => {} },
      { key: 'Esc', title: 'Zatvori / nazad', desc: 'Zatvara meni ili dijalog i vraća fokus; u formi štiti nesačuvan unos pre izlaska na početni ekran.', run: () => {} },
      { key: 'Alt+1..6', title: 'Sekcije forme', desc: 'Predmet, Testiranje, Elektrolit, Revers, Nalaz/Odluka, Fotografije — radi i dok kucate u polju.', run: () => {} },
      { key: 'Alt+N', title: 'Novi nalog', desc: 'Otvara novi radni nalog; ako je tekući nalog izmenjen, pita Sačuvaj / Odbaci / Otkaži.', run: () => requestNewNalog() },
      { key: 'Ctrl+F', title: 'Pretraga naloga', desc: 'Fokusira pretragu radnih naloga; iz forme vas prethodno bezbedno izvodi sa čuvanjem/zaštitom unosa.', run: () => goSearch() },
      { key: 'Alt+F', title: 'Pretraga naloga (alternativa)', desc: 'Isto kao Ctrl+F.', run: () => goSearch() },
      { key: '/', title: 'Pretraga na dashboardu', desc: 'Kada niste u polju za unos, fokusira polje pretrage naloga.', run: () => goSearch() },
      { key: 'Ctrl+P', title: 'Izvezi PDF', desc: 'Izvoz aktivnog dokumenta kao PDF (nije dostupno za nalog i dok je dijalog otvoren).', run: () => { const b = $id('bPdf'); if (b && isVisible(b) && !(typeof DOC !== 'undefined' && DOC === 'NALOG')) b.click(); else toast('PDF izvoz je dostupan u dokumentu.'); } },
      { key: 'Ctrl+Shift+P', title: 'Izvezi PDF (postojeće)', desc: 'Isti PDF izvoz kao Ctrl+P.', run: () => { const b = $id('bPdf'); if (b && isVisible(b) && !(typeof DOC !== 'undefined' && DOC === 'NALOG')) b.click(); else toast('PDF izvoz je dostupan u dokumentu.'); } },
      { key: 'Ctrl+E', title: 'Izvezi Word', desc: 'Izvoz aktivnog dokumenta kao .docx.', run: () => { const b = $id('bDocx'); if (b && isVisible(b) && !(typeof DOC !== 'undefined' && DOC === 'NALOG')) b.click(); else toast('Word izvoz je dostupan u dokumentu.'); } },
      { key: 'Ctrl+Alt+N', title: 'Novi nalog (ista akcija kao Alt+N)', desc: 'Isti bezbedni tok kao Alt+N: ako je tekući nalog izmenjen, pita Sačuvaj / Odbaci / Otkaži.', run: () => requestNewNalog() },
      { key: 'Ctrl+Alt+H', title: 'Dokumenti / arhiva', desc: 'Otvara arhivu sa pretragom i filterom tipa dokumenta.', run: () => { const b = $id('bHist'); if (b) b.click(); } },
      { key: 'Ctrl+Alt+O', title: 'Podešavanja', desc: 'Otvara podešavanja servisa (Ctrl+Alt+O).', run: () => { const b = $id('bSet'); if (b) b.click(); } },
      { key: 'Ctrl+Alt+D', title: 'Početni ekran', desc: 'Vraća na listu radnih naloga (uz zaštitu nesačuvanog naloga).', run: () => { if (typeof goDash === 'function') goDash(); } },
      { key: 'Alt+↑ / ↓ / Home / End', title: 'Kretanje kroz naloge', desc: 'Na početnom ekranu pomera fokus kroz redove naloga; Enter otvara izabrani nalog.', run: () => {} },
      { key: '← / → / Home / End (galerija)', title: 'Listanje fotografija', desc: 'U pregledu fotografije menja fotografiju; +/− menja uvećanje, 0 vraća na 100%, Esc zatvara.', run: () => {} },
      { key: 'Ctrl+/', title: 'Pregled prečica', desc: 'Otvara ovaj prozor sa pretragom svih funkcija i prečica.', run: () => openHelp() }
    ];
    return items;
  }
  function normText(s) {
    try { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
    catch (e) { return String(s || '').toLowerCase().trim(); }
  }
  function renderHelp(query) {
    const listEl = $id('helpList'); if (!listEl) return;
    const q = normText(query || '');
    const all = helpItems();
    const items = all.filter(x => !q || normText(x.key + ' ' + x.title + ' ' + x.desc).includes(q));
    listEl._items = items;
    const ctxLabel = currentContextLabel();
    const ctx = $id('helpCtx'); if (ctx) ctx.textContent = ctxLabel;
    const tips = helpContextTips();
    let html = '';
    if (!q) {
      html += '<div class="help-ctxbox"><div class="help-sect">' + escH(ctxLabel) + '</div>' +
        tips.map(t => '<p class="help-tip">' + escH(t) + '</p>').join('') + '</div>';
    }
    html += items.length ? items.map((x, i) =>
      '<button type="button" class="help-row" role="listitem" data-help="' + i + '" aria-label="' + escH(x.key + ': ' + x.title) + '">' +
      '<kbd>' + escH(x.key) + '</kbd><span><span class="ht">' + escH(x.title) + '</span><span class="hdesc">' + escH(x.desc) + '</span></span></button>'
    ).join('') : '<div class="help-empty">Nema rezultata. Pokušajte drugi pojam (npr. „sačuvaj“, „PDF“, „nalog“).</div>';
    listEl.innerHTML = html;
  }
  function openHelp() {
    const dlg = $id('dHelp'); if (!dlg) return;
    if (dlg.open) { const q = $id('helpQ'); if (q) focusEl(q); return; }
    const q = $id('helpQ'); if (q) q.value = '';
    renderHelp('');
    showModalSafe(dlg, '#helpQ');
  }
  function closeHelp(runItem) {
    const dlg = $id('dHelp'); if (!dlg) return;
    if (runItem && typeof runItem.run === 'function') dlg._returnFocus = null; // action decides focus next
    if (dlg.open) { try { dlg.close(); } catch (_) {} }
    if (runItem && typeof runItem.run === 'function') setTimeout(() => { runItem.run(); }, 0);
  }
  function goSearch() {
    if (typeof VIEW === 'undefined') return false;
    if (topDialog()) return false;
    const focusQ = () => { const q = $id('dq'); if (q) focusEl(q); };
    if (VIEW === 'dash') { focusQ(); return true; }
    if (VIEW !== 'form') return false;
    if (typeof DOC !== 'undefined' && DOC === 'NALOG') {
      if (isFormDirty()) {
        leaveThen(() => { if (typeof showView === 'function') showView('dash'); focusQ(); });
        return true;
      }
      try { if (typeof newDoc === 'function') newDoc(false); } catch (e) {}
      if (typeof showView === 'function') showView('dash');
      focusQ();
      return true;
    }
    try {
      const id = $id('f_id_br');
      if (id && id.value.trim() && typeof Hist !== 'undefined') Hist.save();
    } catch (e) {}
    if (typeof showView === 'function') showView('dash');
    focusQ();
    return true;
  }

  /* ---------------- menus / dashboard keys ---------------- */
  function handleDashKeys(e) {
    if (typeof VIEW === 'undefined' || VIEW !== 'dash') return false;
    const ae = document.activeElement;
    if (ae && ae.id === 'dq' && (e.key === 'Enter' || e.key === 'ArrowDown')) {
      const rows = dashRows();
      if (rows.length) { e.preventDefault(); focusRow(rows[0]); }
      else if (e.key === 'Enter') e.preventDefault();
      return true;
    }
    const row = ae && ae.closest ? ae.closest('#dList .ord') : null;
    if (row) {
      const rows = dashRows(); const i = rows.indexOf(row);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        let n = i;
        if (e.key === 'ArrowDown') n = Math.min(rows.length - 1, i + 1);
        else if (e.key === 'ArrowUp') n = Math.max(0, i - 1);
        else if (e.key === 'Home') n = 0;
        else n = rows.length - 1;
        e.preventDefault(); focusRow(rows[n]); return true;
      }
    }
    return false;
  }
  function dashRows() { return $qa('#dList .ord'); }
  function setRoving(active) {
    const rows = dashRows(); if (!rows.length) return;
    if (!active || !rows.includes(active)) active = rows[0];
    rows.forEach(r => { r.tabIndex = r === active ? 0 : -1; });
    if (typeof DASH !== 'undefined') DASH.focusKey = active.dataset.k || '';
  }
  function decorateDashboard() {
    const rows = dashRows(); if (!rows.length) return;
    const active = (typeof DASH !== 'undefined' && DASH.focusKey && rows.find(r => r.dataset.k === DASH.focusKey)) || rows[0];
    setRoving(active);
    if (typeof DASH !== 'undefined') { DASH.focusKey = active.dataset.k || ''; }
  }
  function focusRow(row) {
    if (!row) return false;
    setRoving(row);
    try { row.focus({ preventScroll: false }); } catch (e) { try { row.focus(); } catch (_) {} }
    try { row.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    return true;
  }
  function focusDashboardTarget(key) {
    const rows = dashRows();
    if (!rows.length) { focusEl($id('dq')); return; }
    const k = key || (typeof DASH !== 'undefined' && (DASH.lastKey || DASH.focusKey));
    const row = rows.find(r => r.dataset.k === k) || rows[0];
    focusRow(row);
  }
  function focusFirstFormField() {
    const form = $id('form'); if (!form) return false;
    const list = $qa('input,textarea,select', form).filter(el => {
      if (el.disabled || el.readOnly || el.tabIndex < 0) return false;
      const ty = String(el.type || '').toLowerCase();
      if (el.tagName === 'INPUT' && ['hidden', 'button', 'submit', 'reset', 'file', 'image'].includes(ty)) return false;
      if (el.closest('[hidden]')) return false;
      return isVisible(el);
    });
    const target = list[0];
    if (target) { focusEl(target); return true; }
    const h = $q('#form .card h3');
    if (h) { try { h.setAttribute('tabindex', '-1'); h.focus(); } catch (e) {} }
    return false;
  }

  /* ---------------- settings enhancements ---------------- */
  let settingsDirty = false;
  function resetSettingsDirty() { settingsDirty = false; }
  function isSettingsDirty() { return settingsDirty; }
  function markSettingsDirty() {
    if (topDialog() && topDialog().id === 'dSet') settingsDirty = true;
  }
  function tryCloseDialog(dlg) {
    if (!dlg) return true;
    if (dlg.id === 'dPhotoView' && typeof closePhotoView === 'function') { closePhotoView(); return true; }
    if (dlg.id === 'dSet' && settingsDirty) {
      confirmDialog({
        title: 'Nesačuvane izmene', message: 'Podešavanja nisu sačuvana. Odbaciti izmene i zatvoriti prozor?',
        confirmLabel: 'Odbaci izmene', cancelLabel: 'Nastavi podešavanje'
      }).then(ok => { if (ok) { settingsDirty = false; try { dlg.close(); } catch (_) {} } });
      return false;
    }
    try { dlg.close(); } catch (_) {}
    return true;
  }
  function filterSettingsDocs() {
    const pane = $q('#dSet [data-pane="dokumenti"]'); const inp = $id('setDocSearch');
    if (!pane || !inp) return;
    const q = normText(inp.value || '');
    const info = $id('setDocSearchInfo');
    const labels = $qa('label.f', pane);
    const groups = $qa('.txg', pane);
    if (!q) {
      labels.forEach(l => { l.hidden = false; });
      groups.forEach(g => { g.hidden = false; if (g.dataset.searchOpened === '1') { g.open = false; delete g.dataset.searchOpened; } });
      if (info) info.textContent = '';
      return;
    }
    let shown = 0;
    labels.forEach(l => {
      const field = l.querySelector('input,textarea');
      const hay = normText(l.textContent + ' ' + ((field && field.value) || ''));
      const match = hay.includes(q);
      l.hidden = !match;
      if (match) shown++;
    });
    let openGroups = 0;
    groups.forEach(g => {
      const any = $qa('label.f', g).some(l => !l.hidden);
      g.hidden = !any;
      if (any) {
        if (!g.open) g.dataset.searchOpened = '1';
        g.open = true; openGroups++;
      }
    });
    if (info) info.textContent = shown ? ('Prikazano ' + shown + ' ' + (shown === 1 ? 'polje' : 'polja') + ' u ' + openGroups + ' grupi.') : 'Nema rezultata za pretragu.';
  }
  function initSettingsEnhancements() {
    const tabs = $qa('#setTabs button');
    tabs.forEach(b => {
      b.setAttribute('role', 'tab');
      if (!b.id) b.id = 'setTab_' + b.dataset.tab;
      b.setAttribute('aria-controls', 'setPane_' + b.dataset.tab);
      if (!b.hasAttribute('tabindex')) b.tabIndex = b.classList.contains('on') ? 0 : -1;
    });
    $qa('#dSet .tabpane').forEach(p => {
      const k = p.dataset.pane;
      if (!p.id) p.id = 'setPane_' + k;
      p.setAttribute('role', 'tabpanel');
      p.setAttribute('aria-labelledby', 'setTab_' + k);
    });
    const tablist = $id('setTabs');
    if (tablist) {
      tablist.addEventListener('keydown', e => {
        const cur = e.target.closest && e.target.closest('button[data-tab]');
        if (!cur) return;
        const list = $qa('#setTabs button');
        let i = list.indexOf(cur), n = i;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % list.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + list.length) % list.length;
        else if (e.key === 'Home') n = 0;
        else if (e.key === 'End') n = list.length - 1;
        else return;
        e.preventDefault();
        const next = list[n];
        if (typeof setTab === 'function') setTab(next.dataset.tab);
        next.focus();
      });
    }
    const dlg = $id('dSet');
    if (!dlg) return;
    const isExcludedSetting = t => {
      if (!t || !t.closest) return true;
      if (t.closest('[data-pane="prodavci"]')) return true;
      if (t.closest('[data-pane="podaci"]')) return true;
      if (t.id && (/^pv_/.test(t.id) || /^pa_/.test(t.id) || t.id === 'setDocSearch')) return true;
      return false;
    };
    dlg.addEventListener('input', e => { if (!isExcludedSetting(e.target)) { settingsDirty = true; } });
    dlg.addEventListener('change', e => { if (!isExcludedSetting(e.target)) { settingsDirty = true; } });
    dlg.addEventListener('click', e => {
      const t = e.target;
      if (t.closest && t.closest('#bLogoPick, #bLogoReset, #s_sig button, #s_sig [data-sig], [data-pane="izgled"] button, [data-pane="granice"] button, #bResetTxt, [data-txreset]')) {
        settingsDirty = true;
      }
    });
    const q = $id('setDocSearch');
    if (q) q.addEventListener('input', filterSettingsDocs);
  }

  /* ---------------- camera status visibility ---------------- */
  let camNotifiedError = '';
  function camFriendlyError(code) {
    if (!code) return '';
    const map = {
      bridge_unavailable: 'Bridge nije dostupan (proverite da li je launcher pokrenut).',
      network_error: 'Lokalna veza sa launcher-om nije dostupna.',
      storage_error: 'Fotografija nije upisana u lokalnu bazu (prostor ili greška upisa).',
      target_changed: 'Aktivni nalog se promenio tokom prenosa — fotografija nije dodeljena pogrešnom nalogu.',
      hash_mismatch: 'Primljeni original fotografije nije prošao proveru integriteta (SHA-256).',
      invalid_jpeg: 'Primljeni fajl nije ispravan JPEG original.',
      order_missing: 'Izabrani nalog više ne postoji ili je preimenovan.',
      camera_forbidden: 'Kamera sesija nije prihvaćena (pokrenite ponovo iz aplikacije).',
      camera_no_token: 'Nedostaje token kamera sesije.',
      target_expired: 'Lease aktivnog naloga je istekao; ponovo se uspostavlja.',
      target_conflict: 'Drugi prozor trenutno koristi kameru za isti nalog.',
      bridge_error: 'Bridge je prijavio grešku.',
      timeout: 'Vremensko ograničenje veze sa kamerom.'
    };
    return map[code] || String(code);
  }
  function camSourceLabel(p) {
    if (!p) return 'Nepoznat izvor';
    if (p.source === 'camera' || (typeof p.sourceId === 'string' && /^device/.test(p.sourceId))) return 'Kamera / telefon';
    if (p.source === 'manual') return 'Ručno dodato';
    return 'Nepoznat izvor';
  }
  function renderCameraStatusUI(force) {
    const pill = $id('bCameraStatus'), label = $id('camPill'), note = $id('camNote');
    if (!pill || !label) return;
    const cam = window.EkspertizaCamera;
    let st = null;
    try { if (cam && typeof cam.getState === 'function') st = cam.getState(); } catch (e) {}
    const started = !!(st && st.started);
    const photoN = (typeof PHOTOS !== 'undefined' && Array.isArray(PHOTOS)) ? PHOTOS.length : 0;
    let cls = '', text = 'Kamera: nije aktivna', title = 'Camera integracija nije aktivna. Pokrenite aplikaciju iz launcher-a sa Camera opcijom.';
    let noteText = '';
    let bridgeText = 'Nije aktivna', phoneText = '—', orderText = '—', targetText = '—', pendingText = '0', errText = '';
    if (started) {
      const bridgeOk = !!st.bridgeConnected;
      const err = st.lastError || '';
      const errTextF = camFriendlyError(err);
      const pending = Number(st.pendingCount || (st.processing && st.processing.length) || 0);
      const proc = Array.isArray(st.processing) ? st.processing.length : 0;
      const devices = Number(st.devicesCount != null ? st.devicesCount : (bridgeOk ? 1 : 0));
      const active = st.activeOrder || (st.published ? { orderNo: st.published.orderNo, document: typeof DOC !== 'undefined' ? DOC : '' } : null);
      const orderNo = (active && active.orderNo) || (st.published && st.published.orderNo) || '';
      const docName = active && active.document && typeof DOCS !== 'undefined' && DOCS[active.document] ? DOCS[active.document] : '';
      const suspended = !!st.suspended;
      bridgeText = bridgeOk ? 'Povezan' : 'Nije povezan';
      if (st.bridgeVersion) bridgeText += ' · ' + st.bridgeVersion;
      phoneText = devices > 0 ? (devices + ' ' + (devices === 1 ? 'uređaj povezan' : 'uređaja povezano')) : 'Nema povezanih telefona';
      orderText = orderNo ? (orderNo + (docName ? ' · ' + docName : '')) : 'Nema aktivnog naloga';
      targetText = st.published ? ('Aktivan do ' + fmtClock(new Date(st.published.leaseExpiresAt))) : 'Nema aktivnog target-a';
      pendingText = String(pending) + (proc ? ' (u obradi: ' + proc + ')' : '');
      errText = err ? errTextF : '';
      const ackText = st.lastAck ? (st.lastAck.orderNo + ' · ' + (st.lastAck.alreadyPresent ? 'već prisutna' : 'primljena') + ' · ' + fmtClock(new Date(st.lastAck.at || Date.now()))) : 'Nema još primljenih fotografija';
      if (suspended) {
        cls = 'warn'; text = 'Kamera: pauzirana';
      } else if (!bridgeOk || err) {
        cls = 'err'; text = 'Kamera: ' + (bridgeOk ? 'greška' : 'Bridge nije povezan');
      } else if (orderNo && st.published) {
        cls = 'ok'; text = 'Kamera: ' + orderNo + ' · ' + photoN + ' foto' + (pending ? ' · ' + pending + ' u redu' : '');
      } else {
        cls = 'ok'; text = 'Kamera: spremna' + (pending ? ' · ' + pending + ' u redu' : '');
      }
      title = 'Ekspertiza Camera — ' + text + '\nBridge: ' + bridgeText + (err ? ' (' + errTextF + ')' : '') +
        '\nTelefon: ' + phoneText + '\nAktivni nalog: ' + orderText + '\nTarget: ' + targetText +
        '\nFotografije u nalogu: ' + photoN + '\nPrenos u toku / čeka: ' + pendingText + '\nPoslednji ACK: ' + ackText +
        (st.lastNack ? '\nPoslednji NACK: ' + camFriendlyError(st.lastNack) : '') +
        (st.catalogCount ? '\nKatalog naloga na telefonu: ' + st.catalogCount : '');
      noteText = (cls === 'err' ? '⚠ ' : '') + 'Kamera: ' + (suspended ? 'pauzirana' : (bridgeOk ? (devices ? 'Bridge i telefon povezani' : 'Bridge povezan, telefon nije prijavljen') : 'Bridge nije povezan')) +
        (orderNo ? ' · ' + orderNo : '') + ' · ' + photoN + ' ' + (photoN === 1 ? 'fotografija' : 'fotografija') +
        (pending ? ' · ' + pending + ' u redu' : '') + (err ? ' · ' + errTextF : '');
      if (dlgCameraOpen()) {
        const box = $id('camDetails');
        if (box) {
          const rows = [
            ['Bridge', bridgeText, bridgeOk && !err ? 'oktext' : 'errtext'],
            ['Telefon', phoneText, devices > 0 ? 'oktext' : ''],
            ['Aktivni nalog', orderText, orderNo ? 'oktext' : ''],
            ['Target kamere', targetText, st.published ? 'oktext' : ''],
            ['Fotografije u nalogu', photoN + (typeof PHOTO_KEY !== 'undefined' && PHOTO_KEY ? ' (' + PHOTO_KEY + ')' : ''), ''],
            ['Prenos u toku / čeka', pendingText, pending ? 'warn' : ''],
            ['Poslednji ACK', ackText, st.lastAck ? 'oktext' : ''],
            ['Poslednji NACK', st.lastNack ? camFriendlyError(st.lastNack) : 'Nema', st.lastNack ? 'errtext' : ''],
            ['Poslednja greška', errText || 'Nema', errText ? 'errtext' : ''],
            ['Katalog naloga', String(st.catalogCount || 0) + ' naloga poslato telefonu', '']
          ];
          box.innerHTML = rows.map(([k, v, c]) => '<div class="crow"><b>' + escH(k) + '</b><span class="' + c + '">' + escH(v) + '</span></div>').join('');
        }
      }
      if (err && err !== camNotifiedError) {
        camNotifiedError = err;
        toast('Kamera: ' + errTextF);
      } else if (!err) camNotifiedError = '';
    } else {
      camNotifiedError = '';
      if (dlgCameraOpen()) {
        const box = $id('camDetails');
        if (box) box.innerHTML = '<div class="crow"><b>Status</b><span>Kamera integracija nije aktivna u ovom prozoru.</span></div>' +
          '<div class="crow"><b>Kako uključiti</b><span>Pokrenite Ekspertizu preko launcher-a sa opcijom Ekspertiza Camera i povežite telefon preko Bridge-a.</span></div>';
      }
    }
    const cacheKey = [cls, text, title, noteText, started ? 1 : 0].join('|');
    pill.dataset.lastKey = pill.dataset.lastKey || '';
    if (!force && pill.dataset.lastKey === cacheKey && pill.dataset.lastStarted === (started ? '1' : '0')) {
      if (note) { note.hidden = !started; if (note.textContent !== noteText) note.textContent = noteText; note.className = 'camnote mute' + (cls === 'err' ? ' warn' : ''); }
      return;
    }
    pill.dataset.lastKey = cacheKey; pill.dataset.lastStarted = started ? '1' : '0';
    pill.classList.remove('ok', 'warn', 'err');
    if (cls) pill.classList.add(cls);
    label.textContent = text;
    pill.title = title;
    pill.setAttribute('aria-label', title.replace(/\n/g, '; '));
    if (note) {
      note.hidden = !started;
      note.textContent = noteText;
      note.className = 'camnote mute' + (cls === 'err' ? ' warn' : '');
    }
  }
  function dlgCameraOpen() { const d = $id('dCamera'); return !!(d && d.open); }
  function openCameraStatus() {
    const dlg = $id('dCamera'); if (!dlg) return;
    if (dlg.open) { renderCameraStatusUI(true); return; }
    const btn = dlg.querySelector('[data-close]');
    showModalSafe(dlg, btn, $id('bCameraStatus'));
    renderCameraStatusUI(true);
  }
  function initCameraUI() {
    const pill = $id('bCameraStatus');
    if (pill) pill.addEventListener('click', openCameraStatus);
    const refresh = $id('camRefresh');
    if (refresh) refresh.addEventListener('click', () => {
      const cam = window.EkspertizaCamera;
      const st = cam && typeof cam.getState === 'function' ? cam.getState() : null;
      if (st && st.started) {
        try { if (typeof cam.tick === 'function') cam.tick(); } catch (e) {}
        try { if (typeof cam.tickCatalog === 'function') cam.tickCatalog(true); } catch (e) {}
        try { if (typeof cam.processPending === 'function') cam.processPending(); } catch (e) {}
        toast('Osvežavam status kamere…');
        setTimeout(() => renderCameraStatusUI(true), 350);
      } else {
        toast('Kamera integracija nije aktivna.');
      }
    });
    renderCameraStatusUI(true);
    setInterval(() => {
      if (dlgCameraOpen() || pill) renderCameraStatusUI(false);
    }, 500);
  }

  /* ---------------- PDF cleanup / Escape ---------------- */
  function cleanupPdfAllIfNeeded(dlg) {
    try {
      if (typeof PA !== 'undefined' && PA && PA.run) {
        PA.stop = true; PA.run = false; PA.finished = false;
      }
    } catch (e) {}
    try { if (typeof GeneratorPDF !== 'undefined' && GeneratorPDF) GeneratorPDF.sink = null; } catch (e) {}
    try { window.__batchPdf = false; } catch (e) {}
    if (dlg && dlg.open) { try { dlg.close(); } catch (e) {} }
  }
  function abortPdfAll(dlg) {
    let needFocus = false;
    try {
      if (typeof PA !== 'undefined' && PA && PA.run) {
        PA.stop = true;
        try { PA.close(); } catch (e) { cleanupPdfAllIfNeeded(dlg); }
        try { if (typeof GeneratorPDF !== 'undefined' && GeneratorPDF) GeneratorPDF.sink = null; } catch (e) {}
        window.__batchPdf = false;
        PA.run = false; PA.finished = false;
        needFocus = true;
      } else {
        dlg._returnFocus = null;
        try { dlg.close(); } catch (e) {}
      }
    } catch (e) { cleanupPdfAllIfNeeded(dlg); needFocus = true; }
    if (needFocus) {
      const v = typeof VIEW !== 'undefined' ? VIEW : '';
      setTimeout(() => {
        if (v === 'form') focusFirstFormField();
        else focusDashboardTarget();
      }, 0);
    }
  }
  function handleEscape(e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const dlg = topDialog();
    if (dlg) {
      if (dlg.id === 'dSetup') return; // setup wizard handles cancel itself; must not be dismissed
      const ae0 = document.activeElement;
      if (ae0 && ae0.matches && ae0.matches('[data-sname]')) return; // inline rename handles Esc itself
      e.preventDefault();
      if (dlg.id === 'dHelp') { closeHelp(); return; }
      if (dlg.id === 'dPhotoView') { if (typeof closePhotoView === 'function') closePhotoView(); else dlg.close(); return; }
      if (dlg.id === 'dConfirm') { const c = $id('confirmCancel'); if (c) c.click(); return; }
      if (dlg.id === 'dLeave') { const c = $id('leaveCancel'); if (c) c.click(); return; }
      if (dlg.id === 'dPdfAll') { abortPdfAll(dlg); return; }
      if (dlg.id === 'dSet') { tryCloseDialog(dlg); return; }
      dlg.close();
      return;
    }
    const docs = $id('docs'), tpl = $id('tplmenu');
    if (docs && !docs.hidden) { if (typeof docMenu === 'function') docMenu(false); focusEl($id('bDocType')); e.preventDefault(); return; }
    if (tpl && !tpl.hidden) { tpl.hidden = true; focusEl($id('bTplAll')); e.preventDefault(); return; }
    const ae = document.activeElement;
    if (ae && ae.dataset && ae.dataset.ac === '1' && ae.closest && ae.closest('#form')) return; // autocomplete input consumes Esc and stays in field
    if (ae && ae.closest && ae.closest('.ac')) return;
    if (typeof VIEW !== 'undefined' && VIEW === 'form') {
      e.preventDefault();
      if (typeof goDash === 'function') goDash();
      return;
    }
    if (ae && ae.closest && ae.closest('#dList .ord')) {
      e.preventDefault(); focusEl($id('dq')); return;
    }
  }

  /* ---------------- global keyboard ---------------- */
  function isEditableTarget(t) {
    if (!t || !t.tagName) return false;
    if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
    if (t.tagName === 'INPUT') {
      const ty = String(t.getAttribute('type') || 'text').toLowerCase();
      return !['checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'hidden', 'range'].includes(ty);
    }
    return !!t.isContentEditable;
  }
  function shortcutSection(n) {
    if (topDialog() || typeof VIEW === 'undefined' || VIEW !== 'form') return false;
    const btns = $qa('#nav [data-go]');
    const b = btns[n - 1];
    if (!b || b.hidden) return false;
    b.click();
    return true;
  }
  function pdfOrWord(kind) {
    if (topDialog()) { toast('Zatvorite dijalog pre izvoza.'); return; }
    if (typeof VIEW !== 'undefined' && VIEW === 'form' && typeof DOC !== 'undefined' && DOC !== 'NALOG') {
      if (kind === 'docx') { const b = $id('bDocx'); if (b && isVisible(b)) b.click(); else exportDoc('docx'); return; }
      if (kind === 'pdf' && DOC === 'REVERS') { const b = $id('bPdf'); if (b && isVisible(b)) b.click(); else exportDoc('pdf'); return; }
      if (kind === 'pdf' && DOC === 'OPRAVDANA') {
        const d = $id('od_kratak');
        if (!document.querySelector('[name=o_odluka]:checked')) {
          validateForF2(); // shows inline decision error and exact toast
          return;
        }
      }
      if (kind === 'pdf') { const b = $id('bPdf'); if (b && isVisible(b)) b.click(); else exportDoc('pdf'); return; }
    }
    toast(kind === 'docx' ? 'Word izvoz je dostupan u dokumentu.' : 'PDF izvoz je dostupan u dokumentu.');
  }
  function handleKeydown(e) {
    if (e.defaultPrevented) return;
    const k = String(e.key || '');
    if (e.repeat) return;
    // Tab wraps inside the topmost modal dialog.
    if (k === 'Tab') {
      const dlg = topDialog();
      if (!dlg) return;
      const fs = dialogFocusables(dlg);
      if (!fs.length) { e.preventDefault(); return; }
      const cur = document.activeElement;
      const idx = fs.indexOf(cur);
      if (idx < 0) {
        e.preventDefault();
        focusEl(e.shiftKey ? fs[fs.length - 1] : fs[0]);
        return;
      }
      if (!e.shiftKey && idx === fs.length - 1) { e.preventDefault(); focusEl(fs[0]); return; }
      if (e.shiftKey && idx === 0) { e.preventDefault(); focusEl(fs[fs.length - 1]); return; }
      return;
    }
    if (k === 'F1' && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); openHelp(); return; }
    if (k === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); saveCurrent(); return; }
    if (e.ctrlKey && !e.altKey && !e.metaKey && (k === '/' || e.code === 'Slash')) { e.preventDefault(); openHelp(); return; }
    // Ctrl+S / Cmd+S: same safe save as F2 (no background action behind a dialog).
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && /^s$/i.test(k)) {
      e.preventDefault(); saveCurrent(); return;
    }
    // Ctrl+Shift+P (legacy PDF shortcut) and Ctrl+P.
    if (e.ctrlKey && !e.altKey && !e.metaKey && /^p$/i.test(k)) {
      e.preventDefault(); pdfOrWord('pdf'); return;
    }
    // Ctrl+E (Word).
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && /^e$/i.test(k)) {
      e.preventDefault(); pdfOrWord('docx'); return;
    }
    // Ctrl+F / Alt+F search; Ctrl+Alt+F legacy search only outside editable fields (AltGr protection).
    if ((e.ctrlKey || e.altKey) && !e.metaKey && !e.shiftKey && /^f$/i.test(k)) {
      if (e.ctrlKey && e.altKey) {
        if (isEditableTarget(e.target)) return;
        e.preventDefault(); goSearch(); return;
      }
      e.preventDefault(); goSearch(); return;
    }
    // Alt+1..6 sections work even inside input fields (not inside dialogs).
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^[1-6]$/.test(k)) {
      if (topDialog()) return;
      if (shortcutSection(Number(k))) e.preventDefault();
      return;
    }
    // Alt+N new order with three-way safe leave protection.
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^n$/i.test(k)) {
      if (topDialog()) return;
      e.preventDefault(); requestNewNalog(); return;
    }
    if (k === 'Escape') { handleEscape(e); return; }
    if (k === 'Enter') {
      if (handleDashKeys(e)) return;
      handleEnterKey(e);
      return;
    }
    if (handleDashKeys(e)) return;
  }

  /* ---------------- click/menu helper hooks ---------------- */
  function initMisc() {
    const skip = $id('skipToOrders');
    if (skip) skip.addEventListener('click', e => {
      e.preventDefault();
      if (typeof VIEW !== 'undefined' && VIEW === 'dash') {
        const rows = dashRows();
        if (rows.length) focusRow(rows[0]); else focusEl($id('dq'));
      }
    });
    const helpQ = $id('helpQ');
    if (helpQ) {
      helpQ.addEventListener('input', () => renderHelp(helpQ.value));
      helpQ.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'Enter') {
          const first = $q('#helpList .help-row');
          if (first) { e.preventDefault(); e.stopPropagation(); focusEl(first); }
          else if (e.key === 'Enter') e.preventDefault();
        } else if (e.key === 'Escape') { e.stopPropagation(); }
      });
    }
    const helpList = $id('helpList');
    if (helpList) {
      helpList.addEventListener('keydown', e => {
        const rows = $qa('.help-row', helpList);
        if (!rows.length) return;
        const cur = e.target.closest && e.target.closest('.help-row');
        const i = cur ? rows.indexOf(cur) : -1;
        if (e.key === 'ArrowDown') { e.preventDefault(); focusEl(rows[Math.min(rows.length - 1, Math.max(0, i + 1))]); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) focusEl(helpQ); else focusEl(rows[i - 1]); }
        else if (e.key === 'Home') { e.preventDefault(); focusEl(rows[0]); }
        else if (e.key === 'End') { e.preventDefault(); focusEl(rows[rows.length - 1]); }
      });
      helpList.addEventListener('click', e => {
        const b = e.target.closest('.help-row'); if (!b) return;
        const items = helpList._items || []; const item = items[Number(b.dataset.help)];
        closeHelp(item);
      });
    }
    // docs menu: arrow/Home/End navigation and Escape return to trigger.
    const docs = $id('docs');
    if (docs) docs.addEventListener('keydown', e => {
      const btns = $qa('button', docs); const cur = e.target.closest && e.target.closest('button');
      if (!cur || !btns.length) return;
      const i = btns.indexOf(cur); let n = i;
      if (e.key === 'ArrowDown') n = (i + 1) % btns.length;
      else if (e.key === 'ArrowUp') n = (i - 1 + btns.length) % btns.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = btns.length - 1;
      else return;
      e.preventDefault(); e.stopPropagation(); btns[n].focus();
    });
    const bDocType = $id('bDocType');
    if (bDocType) bDocType.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (docs && docs.hidden && typeof docMenu === 'function') docMenu(true);
        const btns = docs ? $qa('button', docs) : [];
        if (btns.length) setTimeout(() => focusEl(e.key === 'ArrowUp' ? btns[btns.length - 1] : btns[0]), 0);
      }
    });
  }

  function initUx() {
    initMisc();
    initSettingsEnhancements();
    initCameraUI();
    dialogReturnWatcher();
    decorateDashboard();
    updateDraftStatus();
    // Clear inline error as soon as the user edits a field.
    const clearOnEdit = e => {
      const t = e.target;
      if (!t || !t.closest || !t.closest('#form')) return;
      if (t.type === 'radio') { if (t.checked) clearFieldError(t); return; }
      if (t.type === 'checkbox') {
        const grp = $q('#sec-nalaz .chips.radios');
        if (grp && t.closest && t.closest('#sec-nalaz')) grp.classList.remove('err-group');
        const fs = $id('ferr_decision'); if (fs) { fs.hidden = true; fs.textContent = ''; }
        return;
      }
      if (t.classList && (t.classList.contains('err') || t.hasAttribute('aria-invalid'))) clearFieldError(t);
      else if (t.id && $id('ferr_' + t.id)) clearFieldError(t);
    };
    document.addEventListener('input', e => { clearOnEdit(e); updateDraftStatus(); });
    document.addEventListener('change', e => { clearOnEdit(e); updateDraftStatus(); });
    document.addEventListener('focusin', e => {
      const row = e.target && e.target.closest ? e.target.closest('#dList .ord') : null;
      if (row) { setRoving(row); if (typeof DASH !== 'undefined') DASH.focusKey = row.dataset.k || ''; }
    });
    document.addEventListener('keydown', handleKeydown, true);
    // Browser prompt for closing/reloading a tab with unsaved NALOG edits (justifies dirty detection).
    window.addEventListener('beforeunload', e => {
      if (typeof VIEW !== 'undefined' && VIEW === 'form' && typeof DOC !== 'undefined' && DOC === 'NALOG' && isFormDirty()) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    });
  }

  window.Ekspertiza = window.Ekspertiza || {};
  window.Ekspertiza.ui = window.Ekspertiza.ui || {};
  window.Ekspertiza.ui.ux = {
    showModalSafe, dialogFocusables, confirmDialog, confirmAsync, confirmThen, askLeaveDialog,
    windowConfirmOverridden, toastAction, clearFieldError, showFieldErrors, clearFormErrors,
    markRequiredFields, validateForF2, setNalogBaseline, clearNalogBaseline, isFormDirty,
    updateDraftStatus, discardForm, leaveThen, saveCurrent, requestNewNalog, goSearch,
    openHelp, closeHelp, handleEnterKey, enterControls, shortcutSection, focusFirstFormField,
    decorateDashboard, focusDashboardTarget, focusRow, setRoving, dashRows,
    openCameraStatus, renderCameraStatusUI, camSourceLabel, camFriendlyError,
    resetSettingsDirty, isSettingsDirty, tryCloseDialog, filterSettingsDocs,
    abortPdfAll, cleanupPdfAllIfNeeded, primaryAction
  };
  window.showModalSafe = showModalSafe;
  window.confirmDialog = confirmDialog;
  window.toastAction = toastAction;
  window.Ekspertiza.ui.dashboard = window.Ekspertiza.ui.dashboard || {};
  window.Ekspertiza.ui.ux._isSettingsDialogDirty = () => settingsDirty;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUx);
  else initUx();
})();
