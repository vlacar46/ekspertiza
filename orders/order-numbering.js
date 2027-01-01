'use strict';
/* Orders: numbering rules with a pure core and thin storage adapter. */
function nextOrderNumber(year, lastYear, savedNumber, orderNumbers) {
  const saved = lastYear === null || lastYear === year ? parseInt(savedNumber, '') || 0 : 0;
  const fromHistory = (orderNumbers || []).reduce((m, b) => {
    const z = new RegExp('^(\\d+)-' + year + '$').exec(String(b || ''));
    return z ? Math.max(m, +z[1]) : m;
  }, 0);
  return `${Math.max(saved, fromHistory) + 1}-${year}`;
}
function nextBr() {
  const y = yy();
  const nums = [...Hist.peek().map(x => x.broj), ...Object.keys(Nal.peekAll())];
  return nextOrderNumber(y, LS.get('zadnji_br_god', null), LS.get('zadnji_br', ''), nums);
}
function rememberBrUpdates(broj) {
  const m = /^(\d+)-(\d{2})$/.exec(String(broj || '').trim());
  if (!m) return [];
  const god = LS.get('zadnji_br_god', null);
  const old = god === null || god === m[2] ? parseInt(LS.get('zadnji_br', '')) || 0 : 0;
  return [{ key: 'zadnji_br', value: Math.max(old, +m[1]) }, { key: 'zadnji_br_god', value: m[2] }];
}
function rememberBr(broj) {
  const updates = rememberBrUpdates(broj);
  if (updates.length) { const p = LS.setManyOwned(updates); p.catch(e => { console.error('Broj naloga nije zapamćen:', e); }); }
}

EK.orders = EK.orders || {};
EK.orders.numbering = { nextOrderNumber, nextBr, rememberBr, rememberBrUpdates };
