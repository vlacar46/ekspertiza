'use strict';
/* Statistics: pure classification and repeat/serial aggregation. */
function ishod(x) {
  if (x.doc === 'OPRAVDANA') return 'Opravdana reklamacija';
  const z = String(x.zakljucak || '').toUpperCase();
  if (!z.trim()) return 'Bez zaključka';
  if (/OŠTEĆ/.test(z)) return 'Fizičko oštećenje / spoljni uticaj';
  if (/ODRŽAVANJ|EKSPLOATACIJ|PRAŽNJENJ|PREPUNJ/.test(z)) return 'Eksploatacija / održavanje';
  if (/NEADEKVATN|DOKUMENTACIJ|VAN ROKA|NIJE PREDMET/.test(z)) return 'Nije predmet reklamacije';
  if (/\bISPRAVAN/.test(z)) return 'Ispravan akumulator';
  if (/KRATAK SPOJ|PREKID|(^|[^A-Z])PROIZVOĐAČK/.test(z) && !/NEMA/.test(z)) return 'Proizvođačka greška';
  return 'Ostalo';
}
const normSer = s => String(s || '').toUpperCase().replace(/[\s\-_.\/]/g, '');
function serijaMesec(x) {
  const f = x.f || {};
  let d = pd(fd(f.f_d_proizvodnja));
  if (!d && /EXIDE/i.test(x.model || '')) {
    const e = exideDatum(f.f_serijski);
    d = e ? pd(e) : null;
  }
  return d ? `${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}.` : '';
}
function statPonavljanja(all) {
  const byM = {};
  all.forEach(x => {
    const m = String(x.model || '').trim().toUpperCase();
    if (!m) return;
    const ser = normSer(x.f?.f_serijski), u = ishod(x);
    const key = ser || ('#' + (x.broj || x.id)), e = (byM[m] = byM[m] || {});
    const r = e[key] || (e[key] = { ser, broj: x.broj, mesec: serijaMesec(x), n: 0, opr: 0, bad: 0 });
    r.n++;
    if (!r.mesec) r.mesec = serijaMesec(x);
    if (u === 'Opravdana reklamacija' || u === 'Proizvođačka greška') r.opr++;
    if (u !== 'Ispravan akumulator' && u !== 'Nije predmet reklamacije') r.bad++;
  });
  const out = [];
  Object.entries(byM).forEach(([model, rec]) => {
    const items = Object.values(rec), found = [];
    items.filter(r => r.ser && r.n > 1).forEach(r => found.push({ t: 'Isti serijski broj', k: r.ser, n: r.n, opr: r.opr }));
    const mes = {};
    items.forEach(r => { if (r.mesec) (mes[r.mesec] = mes[r.mesec] || []).push(r); });
    Object.entries(mes).forEach(([k, l]) => {
      if (l.length > 1) found.push({ t: 'Ista serija (proizvodnja)', k, n: l.length, opr: l.reduce((a, r) => a + r.opr, 0) });
    });
    const ser = items.filter(r => r.ser.length >= 8); let rest = ser.slice();
    for (let L = Math.min(8, Math.max(...ser.map(r => r.ser.length), 0) - 1); L >= 5 && rest.length > 1; L--) {
      const g = {};
      rest.forEach(r => { (g[r.ser.slice(0, L)] = g[r.ser.slice(0, L)] || []).push(r); });
      Object.entries(g).forEach(([k, l]) => {
        if (l.length > 1) {
          found.push({ t: 'Isti početak serijskog br.', k: k + '…', n: l.length, opr: l.reduce((a, r) => a + r.opr, 0) });
          rest = rest.filter(r => !l.includes(r));
        }
      });
    }
    if (found.length) out.push({ model, total: items.length, found: found.sort((a, b) => b.n - a.n) });
  });
  return out.sort((a, b) => b.found[0].n - a.found[0].n || b.total - a.total);
}

EK.statistics = { ishod, normSer, serijaMesec, statPonavljanja };
