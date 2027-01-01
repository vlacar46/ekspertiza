'use strict';
/* Orders: pure document/order rules and shared constants. */
const DOCS = { 'REVERS': 'Prijem (revers)', 'EKSPERTIZA': 'Ekspertiza', 'SERVISNI IZVEŠTAJ': 'Servisni izveštaj', 'OPRAVDANA': 'Opravdana reklamacija' };
const FINISH_DOCS = ['EKSPERTIZA', 'SERVISNI IZVEŠTAJ', 'OPRAVDANA'];
const DOC_CHIPS = [['REVERS', 'Revers', 'Rev'], ['EKSPERTIZA', 'Ekspertiza', 'Eks'], ['SERVISNI IZVEŠTAJ', 'Izveštaj', 'Izv'], ['OPRAVDANA', 'Opravdana', 'Opr']];
const DOC_ICN = { REVERS: 'i-d-revers', EKSPERTIZA: 'i-d-ekspertiza', 'SERVISNI IZVEŠTAJ': 'i-d-izvestaj', OPRAVDANA: 'i-d-opravdana' };
const NAL_IDS = ['f_id_br', 'f_prodavac', 'f_korisnik', 'f_adresa', 'f_mesto_korisnika', 'f_email', 'f_telefon', 'f_model', 'f_v', 'f_ah', 'f_cca', 'f_serijski', 'f_garancija', 'f_d_proizvodnja', 'f_d_prodaja', 'f_d_prijem', 't_u_prijem', 'f_komentar'];
const brojKey = b => { const z = /^(\d+)-(\d+)$/.exec(String(b || '')); return z ? +z[2] * 1e6 + +z[1] : null; };
function verdict(x) { return x.doc === 'OPRAVDANA' ? true : x.doc === 'EKSPERTIZA' || x.doc === 'SERVISNI IZVEŠTAJ' ? false : null; }
function blockedBy(docs, k) { return !docs[k] && FINISH_DOCS.includes(k) ? FINISH_DOCS.find(x => x !== k && docs[x]) || '' : ''; }
function docDone(x) { if (x.ponisteno) return false; return x.doc === 'OPRAVDANA' ? !!x.f?.od : x.doc === 'REVERS' ? false : !!String(x.zakljucak || '').trim(); }
function conflicting(s, list) {
  if (!s.broj || !FINISH_DOCS.includes(s.doc) || !docDone(s) || verdict(s) === null) return [];
  const v = verdict(s);
  return list.filter(x => x.broj === s.broj && x.doc !== s.doc && docDone(x) && verdict(x) !== null && verdict(x) !== v);
}
function conflictWarningMessage(s, list) {
  return `Nalog ${s.broj} već ima suprotnu odluku (${list.map(x => DOCS[x.doc] + ': ' + (verdict(x) ? 'opravdana' : 'neopravdana')).join(', ')}). Ovaj dokument je ${verdict(s) ? 'opravdana' : 'neopravdana'} reklamacija, pa će se ranija odluka poništiti. Nastaviti?`;
}
function confirmConflict() {
  const s = Hist.snap(), c = conflicting(s, Hist.peek());
  if (!c.length) return true;
  return confirm(conflictWarningMessage(s, c));
}
async function confirmConflictAsync() {
  const s = Hist.snap(), c = conflicting(s, Hist.peek());
  if (!c.length) return true;
  const msg = conflictWarningMessage(s, c);
  const ux = window.Ekspertiza && EK.ui && EK.ui.ux;
  if (ux && typeof ux.confirmAsync === 'function') {
    return await ux.confirmAsync({ title: 'Suprotna odluka već postoji', message: msg, confirmLabel: 'Sačuvaj i poništi raniju odluku', cancelLabel: 'Otkaži' }, document.getElementById('bSnap') || document.activeElement);
  }
  return confirm(msg);
}
function stripVerdict(f) {
  const o = { ...(f || {}) };
  ['m_misljenje', 'm_zakljucak', 'od', 'o_man'].forEach(k => { if (k in o) o[k] = ''; });
  return o;
}
function requiredDocumentFields(doc) {
  return doc === 'REVERS' ? ['f_id_br', 'f_korisnik', 'f_model', 'f_d_prijem']
    : doc === 'OPRAVDANA' ? ['f_id_br', 'f_korisnik', 'f_model', 'f_serijski', 'f_d_prodaja', 'f_d_prijem']
    : ['f_id_br', 'f_korisnik', 'f_model', 'f_d_prijem', 'm_zakljucak'];
}

EK.orders = EK.orders || {};
EK.orders.rules = { DOCS, FINISH_DOCS, DOC_CHIPS, DOC_ICN, NAL_IDS, brojKey, verdict, blockedBy, docDone, conflicting, conflictWarningMessage, confirmConflict, confirmConflictAsync, stripVerdict, requiredDocumentFields };
