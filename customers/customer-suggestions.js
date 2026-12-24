'use strict';
/* Customers: pure autocomplete suggestion building (no DOM/storage reads). */
const toks = q => q.split(/[\s\-_]+/).filter(Boolean);
const sc = (k, q) => toks(q).filter(w => new RegExp('(^|[^0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(k)).length;

function suggestModels(q, db) {
  if (q.length < 2) return [];
  return Object.keys(db).filter(k => toks(q).every(w => k.includes(w)))
    .sort((a, b) => sc(b, q) - sc(a, q)).slice(0, 8)
    .map(k => ({ v: k, html: `<b>${esc(k)}</b><small>${db[k].ah || '—'}Ah · ${db[k].cca || '—'}A · ${(db[k].tip || 'wet').toUpperCase()} · ${db[k].garancija || '—'} mes.</small>` }));
}
function suggestPlaces(q, places) {
  if (q.length < 2) return [];
  return [{ v: q, html: `<b>${esc(q)}</b><small>kako je upisano</small>` }].concat(
    (places || []).filter(m => toks(q).every(w => m.s.includes(w))).slice(0, 8)
      .map(m => ({ v: m.naselje === m.opstina ? m.naselje : `${m.naselje}, ${m.opstina}`, html: `<b>${esc(m.naselje)}</b><small>${esc(m.opstina)}</small>` })),
  );
}
function suggestSellers(q, sellers) {
  if (q.length < 2) return [];
  return (sellers || []).filter(k => toks(q).every(w => k.includes(w)))
    .sort((a, b) => (b.startsWith(q) - a.startsWith(q)) || sc(b, q) - sc(a, q) || a.localeCompare(b, 'sr')).slice(0, 8)
    .map(k => ({ v: k, html: `<b>${esc(k)}</b>` }));
}
function suggestCustomers(q, sellerValue, snapshots, orders, korMin = 3) {
  if (!q) return [];
  const pv = String(sellerValue || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const same = pv && pv !== q && toks(q).every(w => pv.includes(w))
    ? [{ v: pv, m: '', tel: '', html: `<b>${esc(pv)}</b><small>isto kao prodavac</small>` }] : [];
  if (q.length < 2) return same;
  const o = {}, seen = new Set();
  const add = (broj, ime, m, tel, vr) => {
    const k = String(ime || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (!k || !k.includes(q)) return;
    const id = k + '|' + broj;
    const e = o[k] || (o[k] = { n: 0, m: '', tel: '', last: '' });
    if (!seen.has(id)) { seen.add(id); e.n++; }
    e.m = e.m || m || '';
    e.tel = e.tel || tel || '';
    if (!e.last || String(vr || '') > e.last) e.last = String(vr || '');
  };
  (snapshots || []).forEach(h => add(h.broj || ('#' + h.id), h.korisnik, h.f?.f_mesto_korisnika, h.f?.f_telefon, h.vreme));
  (orders || []).forEach(n => add(n.broj, n.f?.f_korisnik, n.f?.f_mesto_korisnika, n.f?.f_telefon, n.vreme));
  return same.concat(Object.entries(o).filter(([, e]) => e.n >= korMin)
    .sort((a, b) => b[1].n - a[1].n || b[1].last.localeCompare(a[1].last)).slice(0, 8)
    .map(([k, e]) => ({ v: k, m: e.m, tel: e.tel, html: `<b>${esc(k)}</b><small>${esc(e.m)}${e.tel ? ' · ' + esc(e.tel) : ''} · ${e.n}×</small>` }))
    .filter(x => x.v !== pv));
}

EK.customers = EK.customers || {};
EK.customers.suggestions = { toks, sc, suggestModels, suggestPlaces, suggestSellers, suggestCustomers };
