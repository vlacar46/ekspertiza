'use strict';
/* UI: additional keyboard shortcuts (Phase 3).
   Existing shortcuts (Ctrl+S, Ctrl+E, Ctrl+Shift+P, Escape, Enter navigation) remain in js/app.js.
   Rules: all new shortcuts are Ctrl+Alt+<key> (or "/" on dashboard), never fire inside editable fields,
   never fire while a dialog is open, ignore key repeat, and call existing app functions/buttons so there is
   a single action path (no duplicate triggers). */
(function () {
  var EDITABLE_INPUT_TYPES = { checkbox: 1, radio: 1, button: 1, submit: 1, reset: 1, color: 1, file: 1, hidden: 1, range: 1 };
  function isEditableTarget(t) {
    if (!t || !t.tagName) return false;
    var tag = t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') return !EDITABLE_INPUT_TYPES[String(t.getAttribute('type') || 'text').toLowerCase()];
    return !!t.isContentEditable;
  }
  function openDialog() { return document.querySelector('dialog[open]'); }
  function toastMsg(m) { if (typeof toast === 'function') toast(m); }

  function focusSearch() {
    if (openDialog()) return;
    if (typeof VIEW === 'undefined' || VIEW !== 'dash') {
      if (typeof goDash === 'function') goDash();
      if (typeof VIEW === 'undefined' || VIEW !== 'dash') return;
    }
    var q = document.getElementById('dq');
    if (q) {
      q.focus();
      if (q.select) q.select();
    }
    return true;
  }
  function newOrderSafe() {
    if (openDialog()) return false;
    var ux = window.Ekspertiza && window.Ekspertiza.ui && window.Ekspertiza.ui.ux;
    if (ux && typeof ux.requestNewNalog === 'function') { ux.requestNewNalog(); return true; }
    if (typeof VIEW !== 'undefined' && VIEW === 'form') {
      if (!confirm('Preći na novi nalog? Trenutni unos u formi biće sačuvan u istoriji ako je moguće, a prazan unos će biti izgubljen.')) return true;
    }
    if (typeof newNalog === 'function') newNalog();
    return true;
  }
  function goDashSafe() {
    if (openDialog()) return false;
    if (typeof goDash === 'function') goDash();
    return true;
  }
  function openHistorySafe() {
    if (openDialog()) return false;
    var b = document.getElementById('bHist');
    if (b) { b.click(); return true; }
    return false;
  }
  function openSettingsSafe() {
    if (openDialog()) return false;
    var b = document.getElementById('bSet');
    if (b) { b.click(); return true; }
    return false;
  }
  function focusSection(index) {
    if (openDialog() || typeof VIEW === 'undefined' || VIEW !== 'form') return false;
    var btns = document.querySelectorAll('#nav [data-go]');
    var b = btns[index - 1];
    if (!b || b.hidden) return false;
    b.click();
    return true;
  }

  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented) return;
    if (e.repeat) return;
    var target = e.target;
    var k = String(e.key || '').toLowerCase();
    var ctrl = e.ctrlKey || e.metaKey;

    // Escape closes the active dialog explicitly (except the mandatory first-run setup wizard).
    // stopImmediatePropagation prevents the app's "Escape goes to dashboard" handler from firing on the same keypress.
    if (e.key === 'Escape') {
      var dlg = openDialog();
      if (dlg && dlg.id !== 'dSetup') {
        e.preventDefault();
        e.stopImmediatePropagation();
        try { dlg.close(); } catch (_) {}
        return;
      }
      return;
    }

    // "/" on the dashboard (not while typing) focuses search; like browser "quick find".
    if (!ctrl && !e.altKey && e.key === '/' && !isEditableTarget(target) && !openDialog() && typeof VIEW !== 'undefined' && VIEW === 'dash') {
      e.preventDefault();
      focusSearch();
      return;
    }
    // Ctrl+Alt combos only; ignore when typing (AltGr/Ctrl+Alt may produce characters in some layouts).
    if (!(e.ctrlKey && e.altKey) || e.metaKey) return;
    if (isEditableTarget(target)) return;
    if (e.key >= '1' && e.key <= '6') {
      if (focusSection(Number(e.key))) e.preventDefault();
      return;
    }
    switch (k) {
      case 'n': if (newOrderSafe()) e.preventDefault(); break;
      case 'f': if (focusSearch()) e.preventDefault(); break;
      case 'h': if (openHistorySafe()) e.preventDefault(); break;
      case 'd': if (goDashSafe()) e.preventDefault(); break;
      case 'o': if (openSettingsSafe()) e.preventDefault(); break;
      default: break;
    }
  });

  EK.ui = EK.ui || {};
  EK.ui.shortcuts = { isEditableTarget: isEditableTarget, focusSearch: focusSearch, newOrderSafe: newOrderSafe, goDashSafe: goDashSafe, openHistorySafe: openHistorySafe, openSettingsSafe: openSettingsSafe, focusSection: focusSection };
})();
