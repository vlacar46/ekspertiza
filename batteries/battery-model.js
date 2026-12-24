'use strict';
/* Batteries: model lookup/type/warranty metadata and Exide production-date decoding. */
const EXIDE_MESEC = { '37': 1, '38': 2, '39': 3, '40': 4, '73': 5, '74': 6, '75': 7, '76': 8, '77': 9, '78': 10, '79': 11, '80': 12 };
function exideDatum(raw, ref = new Date().getFullYear()) {
  const c = (raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (c.length !== 8) return '';
  const ds = c.slice(2, 4), mo = EXIDE_MESEC[c.slice(6, 8)], yd = c[5];
  if (!/^\d{2}$/.test(ds) || !mo || !/^\d$/.test(yd)) return '';
  let y = null, bs = Infinity;
  for (let g = ref - 12; g <= ref + 5; g++) {
    if (g % 10 !== +yd) continue;
    const diff = g - ref, sc = Math.abs(diff) + (diff > 1 ? (diff - 1) * 10 : 0);
    if (sc < bs) { bs = sc; y = g; }
  }
  const d = +ds, t = new Date(y, mo - 1, d);
  if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return '';
  return `${String(d).padStart(2, '0')}.${String(mo).padStart(2, '0')}.${y}.`;
}
const GARANCIJE = ['12', '24', '25', '30', '33', '36', '40'];
function findBattery(modelName) {
  const k = String(modelName || '').trim().toUpperCase();
  return bazaAkumulatora[k] || null;
}
function batteryTypeFor(modelName, spec) {
  if (spec && spec.tip) return spec.tip;
  const u = String(modelName || '').toUpperCase();
  return /LITIJUM|LIFEPO4|LITHIUM|LFP/.test(u) ? 'li-ion' : /AGM/.test(u) ? 'agm' : /EFB/.test(u) ? 'efb' : /\bGEL\b/.test(u) ? 'gel' : 'wet';
}
function warrantyValueFor(spec, defaultMonths) {
  const g = String((spec && spec.garancija) || defaultMonths);
  return GARANCIJE.includes(g) ? g : String(defaultMonths);
}

EK.batteries = { exideDatum, findBattery, batteryTypeFor, warrantyValueFor, GARANCIJE };
