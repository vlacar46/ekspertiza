'use strict';
/* Core: date/number parsing and formatting helpers (pure except current date). */
function pad2(n) { return String(n).padStart(2, '0'); }
function fd(s) {
  s = String(s || '').trim(); if (!s) return '';
  const y = new Date().getFullYear(), dg = s.replace(/\D/g, ''); let d, m, g;
  if (/^\d+$/.test(s)) {
    if (dg.length === 4) { d = dg.slice(0, 2); m = dg.slice(2); g = y; }
    else if (dg.length === 6) { d = dg.slice(0, 2); m = dg.slice(2, 4); g = 2000 + +dg.slice(4); }
    else if (dg.length === 8) { d = dg.slice(0, 2); m = dg.slice(2, 4); g = dg.slice(4); }
    else return s;
  } else {
    const p = s.split(/[.,\/\- ]+/).filter(Boolean);
    if (p.length < 2 || p.length > 3) return s;
    [d, m] = p; g = p[2] ? (p[2].length <= 2 ? 2000 + +p[2] : +p[2]) : y;
  }
  d = +d; m = +m; g = +g;
  const dt = new Date(g, m - 1, d);
  if (dt.getFullYear() !== g || dt.getMonth() !== m - 1 || dt.getDate() !== d) return s;
  return `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${g}.`;
}
const pd = s => { const m = /^(\d\d)\.(\d\d)\.(\d{4})\.$/.exec(s); return m ? new Date(+m[3], m[2] - 1, +m[1]) : null; };
const fdens = v => { v = v.trim().replace('.', ','); return /^\d{2}$/.test(v) ? '1,' + v : /^\d{3}$/.test(v) ? '1,' + v.slice(1) : v; };
const yy = () => String(new Date().getFullYear()).slice(-2);
const fbr = v => { v = v.trim(); return v && !/[-\/]/.test(v) ? `${v}-${yy()}` : v; };
const today = () => { const d = new Date(); return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}.`; };
function monthsBetween(a, b) {
  let m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  if (b.getDate() < a.getDate()) m--;
  return Math.max(0, m);
}
const dfmt = d => d ? `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}.` : '—';
const dnum = x => x === '' || x == null || isNaN(parseFloat(String(x).replace(',', '.'))) ? null : parseFloat(String(x).replace(',', '.'));

EK.core.dates = { pad2, fd, pd, fdens, yy, fbr, today, monthsBetween, dfmt, dnum };
