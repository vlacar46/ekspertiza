'use strict';
/* History: pure snapshot search and grouping. */
function historyMatch(x, q) {
  if (!q) return true;
  const has = v => typeof v === 'string' && v.toUpperCase().includes(q);
  return has(x.broj) || has(x.korisnik) || has(x.model) || has(x.zakljucak) ||
    has(x.f?.f_prodavac) || has(x.f?.f_serijski) || has(x.f?.f_mesto_korisnika) ||
    has(x.f?.f_telefon) || has(x.f?.f_komentar);
}
function groupHistorySnapshots(all, query, docOrder = Object.keys(DOCS)) {
  const q = String(query || '').toUpperCase().trim();
  const found = all.filter(x => historyMatch(x, q));
  const byOrder = new Map();
  found.forEach(x => {
    const k = x.broj || ('#' + x.id);
    let g = byOrder.get(k);
    if (!g) { g = { k, broj: x.broj || '', docs: [] }; byOrder.set(k, g); }
    g.docs.push(x);
  });
  const groups = [...byOrder.values()].map(g => {
    g.docs.sort((a, b) => docOrder.indexOf(a.doc) - docOrder.indexOf(b.doc) || b.vreme.localeCompare(a.vreme));
    g.last = g.docs.reduce((m, x) => x.vreme > m ? x.vreme : m, '');
    return g;
  }).sort((a, b) => {
    const x = brojKey(a.broj), y = brojKey(b.broj);
    if (x == null || y == null) return (x == null) - (y == null) || b.last.localeCompare(a.last);
    return y - x;
  });
  return { found, groups, shown: groups.slice(0, 60), total: all.length };
}

EK.history = { historyMatch, groupHistorySnapshots };
