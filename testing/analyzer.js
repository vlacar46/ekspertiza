'use strict';
/* Testing: pure analyzer over a plain facts DTO (no DOM/storage).
   Mirrors the former analyze() branches and keys exactly. */
function analyzeBattery(inp, g, p) {
  const m = inp.mode, lim = p.minNaponTesta, cap = p.zdravljeUpozorenjePct;
  const V = num(inp.v) || 12, sc = V / 12, U = inp.U, u = num(U);
  const a = { m, lim, cap, sc, U, u };
  a.stanje = isNaN(u) ? '' : u < g.duboko ? 'deep' : u < g.ispraznjen ? 'low' : u > g.prepunjen ? 'over' : 'ok';
  a.ud = inp.dop; a.dop = !!a.ud; a.udLow = a.dop && num(a.ud) < g.posleDopuneMin * sc;
  const u15 = inp.u15, v15 = num(u15);
  a.u15 = u15; a.t = (m === 'KAPACITET' || m === 'BEZ' || isNaN(v15)) ? '' : v15 <= lim ? 'fail' : v15 > g.napon15Dobar ? 'good' : 'border';
  const pc = num(inp.pc); a.pc = pc; a.c20 = inp.c20;
  a.c = ((m === 'KAPACITET' || m === 'OBA') && !isNaN(pc)) ? (pc >= cap ? 'pass' : pc < 70 ? 'fail70' : 'fail') : '';
  const dm = num(inp.dm); a.dm = inp.dm; a.mass = !isNaN(dm) ? (dm > p.gubitakMaseUpozorenjePct ? 'loss' : 'ok') : '';
  a.liquid = !inp.agm && m !== 'BEZ'; a.brown = []; a.white = []; a.dens = [];
  if (a.liquid) {
    const cells = arr => (arr || []).map((value, ix) => ({ ix: ix + 1, v: num(fdens(String(value ?? ''))) })).filter(x => !isNaN(x.v));
    const dd = cells(inp.dopuna), dp = cells(inp.prijem);
    a.dens = dd.length > 1 || (dd.length && !dp.length) ? dd : dp;
    if (a.dens.length > 1) {
      const mn = a.dens.reduce((x, y) => y.v < x.v ? y : x);
      a.min = mn.v; a.minCell = mn.ix; a.max = Math.max(...a.dens.map(x => x.v));
      a.kratak = spreadHitValue(a.max, a.min, g.spread);
    }
    a.low = dd.length > 0 && dd.some(x => x.v < g.gustinaMin);
    const cols = (inp.boja || []).map(v => String(v ?? '').toUpperCase());
    const w = re => cols.map((c, i) => re.test(c) ? i + 1 : 0).filter(Boolean);
    a.ncols = cols.length; a.brown = w(/BRAO/); a.white = w(/BEL/);
    a.anyCol = cols.some(Boolean);
    a.clear = a.anyCol && !a.brown.length && !a.white.length && cols.every(c => !c || /PROVID/.test(c));
  }
  a.hasTest = !!(a.t || a.c); a.tfail = a.t === 'fail'; a.cfail = a.c === 'fail' || a.c === 'fail70';
  a.hard = a.tfail || a.cfail || !!a.kratak;
  a.soft = a.brown.length > 0 || a.white.length > 0 || !!a.low || a.mass === 'loss' || a.udLow;
  a.clean = a.hasTest && !a.hard && !a.soft;
  let k = '';
  if (a.mass === 'loss') k = 'eks_prepunjavanje'; else if (a.kratak) k = ''; else if (a.brown.length) k = 'eks_zamucen_elektrolit';
  else if (a.white.length || a.low) k = 'eks_sulfatizacija_gustine';
  else if (a.stanje === 'deep' && (a.tfail || a.cfail || a.udLow)) k = 'eks_duboko_prazan_neispravan';
  else if (a.udLow) k = 'eks_sulfatizacija_gustine';
  else if (a.cfail) k = 'eks_istrosen_stacionar'; else if (a.tfail) k = 'eks_agmistrosen';
  else if (a.hasTest) k = a.t ? 'eks_ispravan_akumulator' : 'eks_ispravan_stacionar';
  else if (a.stanje === 'deep') k = 'eks_duboko_prazan_neispravan';
  a.key = k;
  return a;
}

EK.testing.analyzer = { analyzeBattery };
