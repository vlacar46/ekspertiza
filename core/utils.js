'use strict';
/* Core: shared pure helpers (no DOM, no storage). */
const EK = window.Ekspertiza = window.Ekspertiza || {};
const num = s => parseFloat(String(s ?? '').replace(',', '.'));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const deb = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
const fmt = x => String(x).replace('.', ',');
const clone = v => v == null ? v : JSON.parse(JSON.stringify(v));
const rvGet = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const rvSet = (o, p, v) => { const k = p.split('.'), l = k.pop(); k.reduce((a, x) => a[x], o)[l] = v; };

EK.core = { num, esc, deb, fmt, clone, rvGet, rvSet };
