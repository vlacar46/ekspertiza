/*
 * Phase 0 deterministic synthetic fixture generator.
 *
 * Produces deterministic synthetic backup snapshots under tests/fixtures/data/:
 *   dataset-small.json    12 orders (hand-designed coverage cases)
 *   dataset-1000.json     1,000 orders
 *   dataset-6000.json     6,000 orders (Phase 2 large realistic baseline)
 *   dataset-10000.json   10,000 orders
 *
 * Every person, company, seller, address, phone, e-mail, serial number and battery model in
 * these datasets is fictional and generated from a fixed seed. Production reference data
 * (data/baza_*) is never read or copied here. Records use only synthetic markers
 * (TESTIĆ, PRIMERIĆ, example.invalid, P0-… model codes, serial prefixes P0S/P0E/P0DUP).
 *
 * The output format is the unchanged application's own backup snapshot format
 * (ekspertiza-v5, format version 5) so tests can seed IndexedDB without touching production code.
 *
 * Usage:
 *   node tests/fixtures/generate-fixtures.mjs            generate and write
 *   node tests/fixtures/generate-fixtures.mjs --check    verify existing files match regeneration
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, 'data');

export const FIXTURE_REFERENCE_ISO = '2026-12-23T09:00:00.000Z';
export const FIXTURE_SEED = 20261223;
export const DATASET_SPECS = [
  ['small', 12],
  ['1000', 1000],
  ['10000', 10000],
  ['6000', 6000],
];

/* ------------------------------------------------------------------ */
/* deterministic helpers                                               */
/* ------------------------------------------------------------------ */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeRng(seed) {
  const r = mulberry32(seed);
  const api = () => r();
  api.int = (min, max) => min + Math.floor(r() * (max - min + 1));
  api.pick = (arr) => arr[Math.floor(r() * arr.length)];
  api.chance = (p) => r() < p;
  api.weighted = (pairs) => {
    const total = pairs.reduce((s, x) => s + x[1], 0);
    let v = r() * total;
    for (const [value, weight] of pairs) { if ((v -= weight) <= 0) return value; }
    return pairs[pairs.length - 1][0];
  };
  return api;
}
const pad = (n, w = 2) => String(n).padStart(w, '0');
const DAY = 86400000;
const UTC = (y, m, d, h = 10, mi = 0) => Date.UTC(y, m - 1, d, h, mi, 0, 0);
const ddmmyyyy = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}.`;
};
const numComma = (v, digits = 2) => String(Number(v).toFixed(digits)).replace('.', ',');
const addDays = (ms, n) => ms + Math.round(n * DAY);
const yearsToMonths = (fromMs, toMs) => {
  const a = new Date(fromMs), b = new Date(toMs);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) m--;
  return Math.max(0, m);
};

/* ------------------------------------------------------------------ */
/* reference data (all fictional)                                      */
/* ------------------------------------------------------------------ */
const SETTINGS = {
  tema: 'light',
  akcent: 'plava',
  izgled: 'modern',
  efekti: false,
  naziv: 'SERVIS PRIMER DOO',
  adresa: 'TEST ULICA 12',
  mesto: 'ZEMUN',
  tel: '0600000000',
  email: 'servis@example.invalid',
  serviseri: 'PETAR TESTIĆ, ANA PRIMERIĆ',
  logoPdf: true,
  logoData: '',
  tx: {},
  reversRok: '',
  oprema: '',
  vansud: '',
  granice: {},
};
const SIG_SERVISER = 'PETAR TESTIĆ';
const SELLERS = Array.from({ length: 12 }, (_, i) => `PRODAVAC DEMO ${pad(i + 1)}`);
const PLACES = ['ZEMUN', 'NOVI SAD', 'NIŠ', 'KRAGUJEVAC', 'SUBOTICA', 'ČAČAK', 'VALJEVO', 'ŠABAC', 'PANČEVO', 'SMEDEREVO'];
const FIRST_NAMES = ['MARKO', 'ANA', 'JELENA', 'NIKOLA', 'MILICA', 'PETAR', 'SOFIJA', 'LAZAR', 'IVANA', 'STEFAN', 'MARIJA', 'DAVOR'];
const LAST_NAMES = ['TESTIĆ', 'PRIMERIĆ', 'UZORAK', 'PROBNI', 'FIKTIVNI', 'DEMOJEVIĆ', 'UZORIĆ', 'PROBOVIĆ', 'PRIMEROVIĆ', 'TESTIČEVIĆ', 'FIKTIVAC', 'UZORKOVIĆ'];
const SELLER_FIRMS = ['FIRMA DEMO DOO', 'PRIMER TRANSPORT DOO', 'UZORAK GRADNJA DOO', 'TEST LOGISTIK DOO', 'FIKTIVNA TRGOVINA DOO', 'PROBNI SERVIS DOO'];

const MODELS = [
  { name: 'VARTA TEST P0 60', v: '12', ah: '60', cca: '540', tip: 'wet', warranty: '24' },
  { name: 'VARTA TEST P0 75 EFB', v: '12', ah: '75', cca: '730', tip: 'efb', warranty: '30' },
  { name: 'VARTA TEST P0 80 AGM', v: '12', ah: '80', cca: '800', tip: 'agm', warranty: '36' },
  { name: 'VARTA TEST P0 105 AGM', v: '12', ah: '105', cca: '950', tip: 'agm', warranty: '36' },
  { name: 'EXIDE TEST P0 70 AGM', v: '12', ah: '70', cca: '760', tip: 'agm', warranty: '36' },
  { name: 'EXIDE TEST P0 74', v: '12', ah: '74', cca: '680', tip: 'wet', warranty: '24' },
  { name: 'EXIDE TEST P0 100', v: '12', ah: '100', cca: '850', tip: 'wet', warranty: '24' },
  { name: 'EXIDE TEST P0 70 GEL', v: '12', ah: '70', cca: '600', tip: 'gel', warranty: '36' },
  { name: 'LONG TEST P0 6V 180', v: '6', ah: '180', cca: '900', tip: 'wet', warranty: '12' },
  { name: 'LONG TEST P0 90', v: '12', ah: '90', cca: '800', tip: 'wet', warranty: '24' },
  { name: 'ROMBAT TEST P0 65', v: '12', ah: '65', cca: '580', tip: 'wet', warranty: '24' },
  { name: 'ROMBAT TEST P0 85 EFB', v: '12', ah: '85', cca: '780', tip: 'efb', warranty: '30' },
  { name: 'POWER MAX TEST P0 95', v: '12', ah: '95', cca: '800', tip: 'wet', warranty: '24' },
  { name: 'ROCKET TEST P0 70', v: '12', ah: '70', cca: '640', tip: 'wet', warranty: '24' },
  { name: 'ROCKET TEST P0 90 EFB', v: '12', ah: '90', cca: '850', tip: 'efb', warranty: '30' },
  { name: 'RED TEK TEST P0 55', v: '12', ah: '55', cca: '480', tip: 'wet', warranty: '25' },
  { name: 'OPTIMA TEST P0 66 AGM', v: '12', ah: '66', cca: '800', tip: 'agm', warranty: '36' },
  { name: 'NBA TEST P0 72', v: '12', ah: '72', cca: '640', tip: 'wet', warranty: '24' },
  { name: 'LANDPORT TEST P0 100', v: '12', ah: '100', cca: '830', tip: 'wet', warranty: '24' },
  { name: 'TEST AKUMULATOR P0-01', v: '12', ah: '50', cca: '450', tip: 'wet', warranty: '24' },
];

const ZAK_ISPRAVAN = 'AKUMULATOR JE ELEKTRO-ISPRAVAN I NEMA PROIZVOĐAČKU GREŠKU. NEOSNOVANA REKLAMACIJA.';
const ZAK_EKSPLOATACIJA = 'AKUMULATOR JE TRAJNO SMANJENOG KAPACITETA USLED EKSPLOATACIJE I ODRŽAVANJA. NEOSNOVANA REKLAMACIJA.';
const ZAK_OSTECENJE = 'UTVRĐENO JE FIZIČKO OŠTEĆENJE AKUMULATORA. NEOSNOVANA REKLAMACIJA.';
const ZAK_VAN_ROKA = 'AKUMULATOR NIJE PREDMET REKLAMACIJE JER JE VAN GARANTNOG ROKA.';
const ZAK_KRATAK = 'AKUMULATOR POSEDUJE PROIZVOĐAČKU GREŠKU - KRATAK SPOJ ĆELIJE.';
const ZAKLJUCCI = [ZAK_ISPRAVAN, ZAK_EKSPLOATACIJA, ZAK_OSTECENJE, ZAK_VAN_ROKA, ZAK_KRATAK];
const OPIS_ISPRAVAN = 'Napon u stanju mirovanja i rezultati ispitivanja ukazuju na ispravne ćelije i zadovoljavajuću startnu sposobnost. Akumulator je elektro-ispravan i nema proizvođačku grešku.';
const OPIS_EKSPLOATACIJA = 'Utvrđen je pad kapaciteta i startne sposobnosti usled uslova eksploatacije i održavanja. Akumulator nema proizvođačku grešku.';
const OPIS_DUBOKO = 'Pocetni napon ukazuje na duboko pražnjenje. Nakon dopune i testa opterećenja utvrđen je pad kapaciteta i povećan unutrašnji otpor usled eksploatacije.';
const OPIS_OSTECENJE = 'Vizuelnim pregledom utvrđeno je fizičko oštećenje akumulatora. Takvo stanje isključuje pravo na reklamaciju.';
const OPIS_KRATAK = 'Gustina elektrolita odstupa u jednoj ćeliji, što ukazuje na kratak spoj ćelije i proizvođačku grešku.';

const PHOTO_DATA_1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const PHOTO_DATA_2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP8z8AAAwAB/AGtAgLtAAAAAElFTkSuQmCC';

function makeCustomer(id, rng = null) {
  if (id <= 8) {
    const small = [
      ['MARKO TESTIĆ', 'TEST ULICA 1', 'ZEMUN', 'marko.test@example.invalid', '0600000001'],
      ['ANA PRIMERIĆ', 'TEST ULICA 2', 'NOVI SAD', 'ana.primer@example.invalid', '0600000002'],
      ['FIRMA DEMO DOO', 'TEST BULEVAR 3', 'NIŠ', 'firma.demo@example.invalid', '0600000003'],
      ['JELENA UZORAK', 'TEST ULICA 4', 'KRAGUJEVAC', 'jelena.uzorak@example.invalid', '0600000004'],
      ['PETAR PROBNI', 'TEST ULICA 5', 'SUBOTICA', 'petar.probni@example.invalid', '0600000005'],
      ['MILICA FIKTIVNA', 'TEST ULICA 6', 'ČAČAK', 'milica.fiktivna@example.invalid', '0600000006'],
      ['NIKOLA DEMOJEVIĆ', 'TEST ULICA 7', 'VALJEVO', 'nikola.demo@example.invalid', '0600000007'],
      ['SOFIJA TESTIĆ', 'TEST ULICA 8', 'ŠABAC', 'sofija.test@example.invalid', '0600000008'],
    ][id - 1];
    return { id: `P0-${pad(id, 4)}`, name: small[0], address: small[1], place: small[2], email: small[3], tel: small[4] };
  }
  const index = id - 8;
  const tag = `P0-${pad(index, 4)}`;
  const firm = index % 5 === 0;
  const name = firm
    ? `${SELLER_FIRMS[index % SELLER_FIRMS.length]} ${tag}`
    : `${FIRST_NAMES[index % FIRST_NAMES.length]} ${LAST_NAMES[(index * 7 + 3) % LAST_NAMES.length]} ${tag}`;
  return {
    id: tag,
    name,
    address: `TEST ULICA ${1 + (index % 120)}${index % 7 === 0 ? 'A' : ''}`,
    place: PLACES[index % PLACES.length],
    email: `kupac.p0.${pad(index, 4)}@example.invalid`,
    tel: `060${String(1000000 + index * 37).slice(-7)}`,
  };
}

function formBase(order, mode, serial, comments = '') {
  const c = order.customer, p = order.profile;
  return {
    f_id_br: order.broj,
    f_prodavac: order.seller,
    f_korisnik: c.name,
    f_adresa: c.address,
    f_mesto_korisnika: c.place,
    f_email: c.email,
    f_telefon: c.tel,
    f_model: p.name,
    f_v: p.v,
    f_ah: p.ah,
    f_cca: p.cca,
    f_serijski: serial,
    f_garancija: p.warranty,
    f_d_proizvodnja: ddmmyyyy(order.dProd),
    f_d_prodaja: ddmmyyyy(order.dSale),
    f_d_prijem: ddmmyyyy(order.dPrijem),
    t_u_prijem: order.uPrijem || '12,45',
    f_komentar: comments || order.komentar || '',
    'test-type-select': mode,
    o_losa: '',
    m_misljenje: '',
    m_zakljucak: '',
    serv: SIG_SERVISER,
  };
}

function nalFields(f) {
  const out = {};
  for (const k of ['f_id_br', 'f_prodavac', 'f_korisnik', 'f_adresa', 'f_mesto_korisnika', 'f_email', 'f_telefon', 'f_model', 'f_v', 'f_ah', 'f_cca', 'f_serijski', 'f_garancija', 'f_d_proizvodnja', 'f_d_prodaja', 'f_d_prijem', 't_u_prijem', 'f_komentar']) out[k] = f[k] ?? '';
  return out;
}

/* Build measurement + narrative extras for a document. All numbers obey the
   unchanged app's formulas (C20 via Peukert k=1.18, mass loss percent, age). */
function buildExtras(order, docType, done, opts = {}, rng = makeRng(1)) {
  const p = order.profile, L = p.tip === 'agm' || p.tip === 'gel' || p.tip === 'li-ion';
  const f = {}, c = {};
  const nCells = p.v === '6' ? 3 : 6;
  const base = { ...formBase(order, 'OPTERECENJE', order.serial, opts.comment), ...(opts.form || {}) };
  Object.assign(f, base);
  if (opts.f) Object.assign(f, opts.f);
  if (opts.c) Object.assign(c, opts.c);
  let mode = opts.mode;
  const ah = parseFloat(p.ah), v = parseFloat(p.v);

  if (docType === 'REVERS') {
    f.m_misljenje = ''; f.m_zakljucak = ''; f.o_losa = '';
    if (opts.revers) Object.assign(f, opts.revers);
    return { f, c, mode: opts.mode || 'OPTERECENJE' };
  }

  if (docType === 'OPRAVDANA') {
    f.m_misljenje = ''; f.m_zakljucak = '';
    const odluka = opts.odluka || (done ? rng.weighted([['kapacitet', 45], ['prekid', 30], ['kratak', 25]]) : '');
    mode = opts.mode || (odluka === 'kapacitet' ? 'KAPACITET' : 'OPTERECENJE');
    f['test-type-select'] = mode;
    f.od = done ? odluka : '';
    f.o_losa = '';
    if (odluka === 'kratak') {
      const losa = opts.losa !== undefined ? opts.losa : 1;
      f.o_losa = String(losa);
      const dens = Array.from({ length: nCells }, (_, i) => (i === losa ? '1,12' : '1,26'));
      c.prijem = dens;
      c.boja = Array.from({ length: nCells }, (_, i) => (i === losa ? 'BRAON' : 'PROVIDNA'));
    } else if (!L && opts.electrolyte !== false) {
      c.prijem = Array.from({ length: nCells }, () => (odluka === 'prekid' ? '1,25' : '1,26'));
      c.boja = Array.from({ length: nCells }, () => 'PROVIDNA');
    }
    f.t_u_posle_dopune = f.t_u_posle_dopune || (rng.chance(0.6) ? '12,55' : '');
    const pct = opts.pct ?? (odluka === 'kapacitet' ? rng.int(45, 72) : rng.int(42, 74));
    const u15 = opts.u15 ?? (odluka === 'kapacitet' ? rng.int(104, 114) / 10 : rng.int(84, 96) / 10);
    if (mode === 'KAPACITET') {
      Object.assign(f, capacityFields(ah, pct, rng));
    } else {
      Object.assign(f, loadFields(p, ah, u15, rng));
    }
    f.o_komentar = opts.oKom || (done ? (odluka === 'kapacitet' ? 'ODOBRENA ZAMENA PO OSNOVU KAPACITETA' : odluka === 'kratak' ? 'ODOBRENA ZAMENA ZBOG KRATKOG SPOJA' : 'ODOBRENA ZAMENA ZBOG PREKIDA') : '');
    if (opts.f) Object.assign(f, opts.f);
    return { f, c, mode };
  }

  // EKSPERTIZA / SERVISNI IZVEŠTAJ
  mode = opts.mode || rng.weighted([['OPTERECENJE', 42], ['KAPACITET', 13], ['OBA', 35], ['BEZ', 10]]);
  f['test-type-select'] = mode;
  const scenario = opts.scenario || rng.weighted([['ispravan', 30], ['eksploatacija', 32], ['duboko', 16], ['ostecenje', 10], ['van_roka', 6], ['kratak', 6]]);
  let zak = opts.zakljucak, opis = opts.opis;
  if (done && !zak) {
    zak = { ispravan: ZAK_ISPRAVAN, eksploatacija: ZAK_EKSPLOATACIJA, duboko: ZAK_EKSPLOATACIJA, ostecenje: ZAK_OSTECENJE, van_roka: ZAK_VAN_ROKA, kratak: ZAK_KRATAK }[scenario];
  }
  if (done && !opis) {
    opis = { ispravan: OPIS_ISPRAVAN, eksploatacija: OPIS_EKSPLOATACIJA, duboko: OPIS_DUBOKO, ostecenje: OPIS_OSTECENJE, van_roka: OPIS_EKSPLOATACIJA, kratak: OPIS_KRATAK }[scenario];
  }
  if (done || opts.partialText) {
    f.m_zakljucak = dopunaZakljucka(zak || '', order, rng);
    f.m_misljenje = `${opis || 'Ispitivanje je u toku.'}${ageSen(order, rng)}`;
  } else if (opts.partialText) {
    f.m_misljenje = opis || '';
  }
  if (mode === 'OPTERECENJE' || mode === 'OBA') {
    const pass = scenario === 'ispravan';
    const u15 = opts.u15 ?? (scenario === 'kratak' ? 9.1 : pass ? rng.int(102, 113) / 10 : rng.int(86, 96) / 10);
    Object.assign(f, loadFields(p, ah, u15, rng, { cca: parseFloat(p.cca), deep: scenario === 'duboko' }));
  }
  if (mode === 'KAPACITET' || mode === 'OBA') {
    const pct = opts.pct ?? (scenario === 'ispravan' ? rng.int(82, 96) : rng.int(42, 76));
    Object.assign(f, capacityFields(ah, pct, rng));
  }
  if (mode === 'BEZ') { f.t_u_opterecenje = ''; f.t_struja_testa = ''; f.t_struja_praznjenja = ''; f.t_h = ''; f.t_m = ''; f.t_s = ''; f.t_izmereno_ah = ''; f.t_preracunato_c20 = ''; f.t_izmereno_procenat = ''; }
  if (opts.dopuna) {
    f.t_u_posle_dopune = opts.dopuna;
  } else if (opts.f?.t_u_posle_dopune === undefined && (scenario === 'duboko' || rng.chance(0.35))) {
    f.t_u_posle_dopune = numComma(Math.max(10.9, Math.min(12.9, num(f.t_u_prijem) + (scenario === 'duboko' ? rng.int(26, 33) / 10 : rng.int(1, 4) / 10))));
  } else if (f.t_u_posle_dopune === undefined) f.t_u_posle_dopune = '';
  // mass check: show on ~22% of docs or when scenario requires
  const needMass = opts.mass || scenario === 'duboko' || scenario === 'ostecenje' || rng.chance(0.22);
  if (needMass) {
    Object.assign(f, massFields(ah, opts.massLossPct !== undefined ? opts.massLossPct : (scenario === 'duboko' || scenario === 'eksploatacija' ? rng.int(55, 92) / 10 : scenario === 'ostecenje' ? rng.int(30, 48) / 10 : rng.int(5, 42) / 10)));
  }
  // electrolyte only for flooded / EFB; AGM, GEL and Li-ion have no free liquid
  if (!L && mode !== 'BEZ' && opts.electrolyte !== false) {
    const bad = scenario === 'duboko' || scenario === 'eksploatacija';
    const dens = Array.from({ length: nCells }, () => numComma(bad ? rng.int(114, 119) / 100 : rng.int(123, 128) / 100));
    if (scenario === 'kratak') {
      const losa = rng.int(0, nCells - 1);
      dens[losa] = '1,12';
      f.o_losa = String(losa);
      c.boja = Array.from({ length: nCells }, (_, i) => (i === losa ? 'BRAON' : 'PROVIDNA'));
    } else {
      c.boja = Array.from({ length: nCells }, () => (bad && rng.chance(0.35) ? 'BRAON' : scenario === 'van_roka' && rng.chance(0.2) ? 'BELA' : 'PROVIDNA'));
    }
    c.prijem = dens;
    c.dopuna = opts.densDopuna ? Array.from({ length: nCells }, () => opts.densDopuna) : [];
  }
  if (opts.damageCase) f.damage_case = true;
  if (opts.damageTerminal) f.damage_terminal = true;
  if (opts.f) Object.assign(f, opts.f);
  if (opts.c) Object.assign(c, opts.c);
  return { f, c, mode };
}

function num(s) { return parseFloat(String(s).replace(',', '.')); }
function dopunaZakljucka(z, order, rng) {
  if (!z) return '';
  if (z === ZAK_OSTECENJE && order.damageCase) return 'UTVRĐENO JE FIZIČKO OŠTEĆENJE KUĆIŠTA AKUMULATORA. NEOSNOVANA REKLAMACIJA.';
  return z;
}
function ageSen(order, rng) {
  const months = yearsToMonths(order.dSale, order.dPrijem);
  const g = parseInt(order.profile.warranty, 10);
  return months > g ? ` Od datuma prodaje do prijema proteklo je ${months} meseci, čime je garantni rok od ${g} meseci istekao.` : '';
}
function loadFields(p, ah, u15, rng, o = {}) {
  const factor = 0.5;
  const cca = o.cca || parseFloat(p.cca) || ah * 8;
  const struja = Math.round(cca * factor);
  const out = { t_struja_testa: String(struja), t_u_opterecenje: numComma(u15, 1) };
  if (!o.deep) out.t_u_prijem = out.t_u_prijem || numComma(rng.int(121, 128) / 10);
  return out;
}
function capacityFields(ah, pct, rng) {
  const I = ah / 20;
  const tH = Math.max(0.5, (pct / 100) * 20);
  const h = Math.floor(tH);
  const m = Math.round((tH - h) * 60);
  const measured = I * tH;
  const c20 = measured; // Peukert k=1.18 with I=Ah/20 -> C20 = I*t
  const proc = Math.round((c20 / ah) * 100);
  return {
    t_struja_praznjenja: numComma(I, 2),
    t_h: String(h), t_m: String(m), t_s: '0',
    t_izmereno_ah: numComma(measured, 2),
    t_preracunato_c20: numComma(c20, 2),
    t_izmereno_procenat: String(proc),
  };
}
function massFields(ah, lossPct) {
  const kat = ah >= 90 ? 26.5 : ah >= 70 ? 23.4 : ah <= 60 ? 18.2 : 20.8;
  const izm = kat * (1 - lossPct / 100);
  const diff = ((kat - izm) / kat) * 100;
  return { f_m_kat: numComma(kat, 1), f_m_izm: numComma(izm, 2), f_m_diff: numComma(diff, 1) + ' %' };
}

function makeSnapshot(order, docType, extras, vremeMs, id, done, flags = {}) {
  const f = { ...extras.f };
  if (docType === 'REVERS') { f.m_misljenje = ''; f.m_zakljucak = ''; f.o_losa = ''; f.od = ''; }
  else if (docType === 'OPRAVDANA') { f.m_misljenje = ''; f.m_zakljucak = ''; }
  else { f.od = ''; if (!f.o_losa) f.o_losa = ''; }
  const vreme = new Date(vremeMs).toISOString();
  const snap = {
    doc: docType,
    broj: order.broj,
    korisnik: order.customer.name,
    model: order.profile.name,
    zakljucak: f.m_zakljucak || '',
    vreme,
    f,
    c: extras.c || {},
    id,
  };
  if (flags.ponisteno) snap.ponisteno = true;
  snap.zav = done && !flags.ponisteno ? vreme : '';
  return snap;
}

/* ------------------------------------------------------------------ */
/* explicit small coverage cases                                       */
/* ------------------------------------------------------------------ */
function explicitOrders(startId) {
  let seq = startId;
  const mk = (spec) => {
    const customer = makeCustomer(spec.customer);
    const profile = MODELS.find((m) => m.name === spec.model);
    return { ...spec, customer, profile, dPrijem: spec.dPrijem, dSale: spec.dSale, dProd: spec.dProd, uPrijem: spec.uPrijem };
  };
  const orders = [];
  const snapshots = [];
  const preuzimanje = {};
  const closed = {};
  const pushDocs = (order, list) => {
    const arr = [];
    for (const d of list) {
      const ex = buildExtras(order, d.doc, d.done, { ...d, comment: order.komentar }, makeRng(++seq));
      const sq = makeSnapshot(order, d.doc, ex, d.vreme, 1700000000000 + seq, d.done, { ponisteno: d.ponisteno });
      arr.push(sq); snapshots.push(sq);
    }
    return arr;
  };

  // 1-24 — finished EKSPERTIZA (no revers), OPTERECENJE, healthy flooded battery
  {
    const o = mk({ broj: '1-24', customer: 1, seller: SELLERS[0], model: 'VARTA TEST P0 60', serial: 'P0E0000001', dPrijem: UTC(2024, 3, 14), dSale: UTC(2023, 1, 10), dProd: UTC(2022, 12, 5), uPrijem: '12,45', komentar: 'REDOVNA PROVERA' });
    const d = [{
      doc: 'EKSPERTIZA', done: true, vreme: UTC(2024, 3, 16, 11), variant: 'explicit-1', mode: 'OPTERECENJE', scenario: 'ispravan',
      u15: 10.8, pct: 92, partialText: true, f: { m_misljenje: 'Izvršen je pregled i test opterećenja. Napon pri prijemu 12,45 V, nakon 15 s 10,8 V, kapacitet proveren kroz test opterećenja.', m_zakljucak: ZAK_ISPRAVAN, damage_case: false, damage_terminal: false }, electrolyte: true,
    }];
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 2-24 — REVERS only, open (AGM, no electrolyte expected)
  {
    const o = mk({ broj: '2-24', customer: 2, seller: SELLERS[1], model: 'EXIDE TEST P0 70 AGM', serial: 'P0E0000002', dPrijem: UTC(2024, 11, 2, 9), dSale: UTC(2023, 6, 15), dProd: UTC(2023, 4, 10), uPrijem: '12,62', komentar: 'PRIJEM NA PROVERU' });
    const d = [{ doc: 'REVERS', done: false, vreme: UTC(2024, 11, 2, 10), revers: { r_komentar: 'PRIJEM NA PROVERU', r_zam: false, r_zam_vrednost: '', r_zam_kap: '', r_zam_vrsta: '', r_zam_napon: '', r_auto: false, r_anlaser: '', r_regler: '', r_praznjenje: '' } }];
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 3-25 — REVERS + SERVISNI IZVEŠTAJ, 6 V / 3 cells, KAPACITET, low capacity + slight mass loss
  {
    const o = mk({ broj: '3-25', customer: 3, seller: SELLERS[2], model: 'LONG TEST P0 6V 180', serial: 'P0E0000003', dPrijem: UTC(2025, 2, 18, 9), dSale: UTC(2024, 12, 1), dProd: UTC(2024, 10, 10), uPrijem: '6,25', komentar: 'GARANCIJA U TOKU' });
    const d = [
      { doc: 'REVERS', done: false, vreme: UTC(2025, 2, 18, 10), revers: { r_komentar: 'AKUMULATOR ZADRŽAN NA TESTIRANJU' } },
      { doc: 'SERVISNI IZVEŠTAJ', done: true, vreme: UTC(2025, 2, 24, 12), mode: 'KAPACITET', scenario: 'eksploatacija', pct: 55, dopuna: '6,38', massLossPct: 2.1, partialText: true, f: { m_misljenje: 'Izvršen je test kapaciteta na 6V akumulatoru sa tri ćelije. Izmereno je 99 Ah, što nakon preračuna na C20 iznosi 99 Ah, odnosno 55 % nominalnog kapaciteta. Masa je u dozvoljenom odstupanju.', m_zakljucak: ZAK_EKSPLOATACIJA } },
    ];
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 4-25 — REVERS + OPRAVDANA (kapacitet), done, AGM, waiting for pickup
  {
    const o = mk({ broj: '4-25', customer: 4, seller: SELLERS[3], model: 'VARTA TEST P0 80 AGM', serial: 'P0E0000004', dPrijem: UTC(2025, 6, 12, 9), dSale: UTC(2024, 5, 20), dProd: UTC(2024, 3, 15), uPrijem: '12,71', komentar: 'REKLAMACIJA KAPACITETA' });
    const d = [
      { doc: 'REVERS', done: false, vreme: UTC(2025, 6, 12, 10), revers: { r_komentar: 'REKLAMACIJA KAPACITETA' } },
      { doc: 'OPRAVDANA', done: true, vreme: UTC(2025, 6, 22, 12), mode: 'KAPACITET', odluka: 'kapacitet', pct: 62, dopuna: '12,65', oKom: 'ODOBRENA ZAMENA - KAPACITET 62%', partialText: true, f: { t_u_prijem: '12,71', t_u_posle_dopune: '12,65' } },
    ];
    orders.push({ ...o, docs: pushDocs(o, d), waitPrez: true });
  }
  // 5-25 — rich EKSPERTIZA (no revers), OBA, deep discharge, mass loss, brown electrolyte
  {
    const o = mk({ broj: '5-25', customer: 5, seller: SELLERS[4], model: 'EXIDE TEST P0 100', serial: 'P0E0000005', dPrijem: UTC(2025, 9, 3, 8), dSale: UTC(2024, 1, 15), dProd: UTC(2023, 11, 20), uPrijem: '9,20', komentar: 'DUBOKO PRAŽNJENJE' });
    const d = [{
      doc: 'EKSPERTIZA', done: true, vreme: UTC(2025, 9, 8, 15), mode: 'OBA', scenario: 'duboko', pct: 45, u15: 9.2, massLossPct: 6.5,
      f: { m_misljenje: 'Akumulator EXIDE TEST P0 100 je zaprimljen u duboko ispražnjenom stanju sa izmerenim naponom U = 9,20 V. Nakon kontrolne dopune napon je bio 11,80 V. Tokom testa opterećenja od 50% nominalne startne struje u trajanju od 15 sekundi akumulator nije zadržao napon iznad granične vrednosti; izmereno je 9,2 V. Test kapaciteta pokazao je C20 = 45,00 Ah (45 % nominalnog kapaciteta). Masa je za 6,5 % manja od proizvođačke specifikacije. Elektrolit je braon boje. Akumulator je trajno oštećen usled eksploatacije i nema proizvođačku grešku.', m_zakljucak: ZAK_EKSPLOATACIJA, damage_case: true, damage_terminal: false },
      c: { prijem: ['1,18', '1,17', '1,18', '1,17', '1,18', '1,17'], boja: ['BRAON', 'BRAON', 'BRAON', 'BRAON', 'BRAON', 'BRAON'] },
    }];
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 6-25 — conflicted history: older OPRAVDANA (poništena) + newer EKSPERTIZA
  {
    const o = mk({ broj: '6-25', customer: 6, seller: SELLERS[5], model: 'ROCKET TEST P0 90 EFB', serial: 'P0E0000006', dPrijem: UTC(2025, 9, 10, 9), dSale: UTC(2025, 2, 5), dProd: UTC(2024, 12, 1), uPrijem: '12,58', komentar: 'PREGLED I ODLUKA' });
    const d = [
      { doc: 'OPRAVDANA', done: true, ponisteno: true, vreme: UTC(2025, 9, 20, 12), mode: 'OPTERECENJE', odluka: 'kratak', losa: 1, u15: 9.3, oKom: 'PRVOBITNA ODLUKA - PONIŠTENA' },
      { doc: 'EKSPERTIZA', done: true, vreme: UTC(2025, 10, 2, 14), mode: 'OPTERECENJE', scenario: 'eksploatacija', u15: 9.1, partialText: true, f: { m_misljenje: 'Naknadnim ispitivanjem utvrđeno je da razlika u gustini elektrolita nije posledica kratkog spoja već eksploatacije. Akumulator je trajno smanjenog kapaciteta usled održavanja i upotrebe.', m_zakljucak: ZAK_EKSPLOATACIJA } },
    ];
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 7-26 — only Nalog, no documents, open
  {
    const o = mk({ broj: '7-26', customer: 7, seller: SELLERS[6], model: 'TEST AKUMULATOR P0-01', serial: 'P0E0000007', dPrijem: UTC(2026, 1, 5, 9), dSale: UTC(2025, 7, 10), dProd: UTC(2025, 5, 1), uPrijem: '12,38', komentar: 'NOVI NALOG BEZ DOKUMENATA' });
    orders.push({ ...o, docs: [] });
  }
  // 8-26 — REVERS + EKSPERTIZA (ispravan), AGM
  {
    const o = mk({ broj: '8-26', customer: 8, seller: SELLERS[7], model: 'VARTA TEST P0 105 AGM', serial: 'P0E0000008', dPrijem: UTC(2026, 2, 14, 9), dSale: UTC(2025, 6, 1), dProd: UTC(2025, 3, 15), uPrijem: '12,60', komentar: 'PROVERA STARTNE SNAGE' });
    const d = [
      { doc: 'REVERS', done: false, vreme: UTC(2026, 2, 14, 10), revers: { r_komentar: 'PROVERA STARTNE SNAGE' } },
      { doc: 'EKSPERTIZA', done: true, vreme: UTC(2026, 2, 17, 13), mode: 'OPTERECENJE', scenario: 'ispravan', u15: 10.8, partialText: true, f: { m_misljenje: 'AGM akumulator je testiran na 50% nominalne startne struje. Napon nakon 15 sekundi iznosio je 10,8 V, iznad granice od 9,5 V. Nema znakova oštećenja ćelija.', m_zakljucak: ZAK_ISPRAVAN } },
    ];
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 9-26 — Nalog closed manually without document
  {
    const o = mk({ broj: '9-26', customer: 1, seller: SELLERS[0], model: 'EXIDE TEST P0 70 GEL', serial: 'P0E0000009', dPrijem: UTC(2026, 3, 20, 9), dSale: UTC(2025, 4, 10), dProd: UTC(2025, 2, 1), uPrijem: '12,55', komentar: 'KLIJENT ODUSTAO OD REKLAMACIJE' });
    closed['9-26'] = new Date(UTC(2026, 4, 1, 12)).toISOString();
    orders.push({ ...o, docs: [] });
  }
  // 10-26 — REVERS with replacement battery, car check and recorded pickup, no finish doc
  {
    const o = mk({ broj: '10-26', customer: 2, seller: SELLERS[1], model: 'POWER MAX TEST P0 95', serial: 'P0E0000010', dPrijem: UTC(2026, 5, 12, 9), dSale: UTC(2025, 8, 20), dProd: UTC(2025, 6, 5), uPrijem: '12,50', komentar: 'POZAJMICA I PROVERA AUTA' });
    const d = [{
      doc: 'REVERS', done: false, vreme: UTC(2026, 5, 12, 11), revers: {
        r_komentar: 'IZDAT ZAMENSKI AKUMULATOR I IZVRŠENA PROVERA PUNJENJA',
        r_zam: true, r_zam_vrednost: '15000', r_zam_kap: '60', r_zam_vrsta: 'TEST STANDARD', r_zam_napon: '12',
        r_auto: true, r_anlaser: '180', r_regler: '14,2', r_praznjenje: '25',
      },
    }];
    preuzimanje['10-26'] = { dat: '15.05.2026.', nap: 'PREUZEO VLASNIK' };
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 11-26 — REVERS + unfinished EKSPERTIZA (open, in progress)
  {
    const o = mk({ broj: '11-26', customer: 3, seller: SELLERS[2], model: 'ROCKET TEST P0 70', serial: 'P0E0000011', dPrijem: UTC(2026, 6, 18, 9), dSale: UTC(2025, 1, 10), dProd: UTC(2024, 11, 15), uPrijem: '12,35', komentar: 'U RADU' });
    const d = [
      { doc: 'REVERS', done: false, vreme: UTC(2026, 6, 18, 10), revers: { r_komentar: 'U RADU' } },
      { doc: 'EKSPERTIZA', done: false, vreme: UTC(2026, 6, 19, 10), mode: 'OPTERECENJE', scenario: 'eksploatacija', u15: 9.4, partialText: false, f: { m_misljenje: 'Započeto ispitivanje akumulatora.', m_zakljucak: '' } },
    ];
    orders.push({ ...o, docs: pushDocs(o, d) });
  }
  // 12-26 — REVERS + EKSPERTIZA with photos; EXIDE serial encodes production date
  {
    const o = mk({ broj: '12-26', customer: 1, seller: SELLERS[0], model: 'EXIDE TEST P0 74', serial: 'A120X575', dPrijem: UTC(2026, 7, 28, 9), dSale: UTC(2025, 9, 15), dProd: UTC(2025, 7, 20), uPrijem: '12,52', komentar: 'SA FOTOGRAFIJAMA' });
    const d = [
      { doc: 'REVERS', done: false, vreme: UTC(2026, 7, 28, 10), revers: { r_komentar: 'PRILOŽENE FOTOGRAFIJE' } },
      { doc: 'EKSPERTIZA', done: true, vreme: UTC(2026, 7, 30, 14), mode: 'OPTERECENJE', scenario: 'ispravan', u15: 11.1, massLossPct: 2.2, partialText: true, f: { m_misljenje: 'Fotografisan je akumulator pre ispitivanja. Napon pri prijemu 12,52 V, nakon 15 s 11,1 V. Masa je u dozvoljenom odstupanju. Akumulator je elektro-ispravan.', m_zakljucak: ZAK_ISPRAVAN } },
    ];
    orders.push({ ...o, docs: pushDocs(o, d), hasPhotos: true });
  }
  return { orders, snapshots, preuzimanje, closed, nextSeq: seq };
}

/* ------------------------------------------------------------------ */
/* bulk generator                                                      */
/* ------------------------------------------------------------------ */
function generateDataset(kind, count) {
  const seed = FIXTURE_SEED + DATASET_SPECS.findIndex((x) => x[0] === kind) * 7919;
  const rng = makeRng(seed);
  const { orders, snapshots, preuzimanje, closed, nextSeq } = explicitOrders(1_700_000_000_000);
  let seq = nextSeq;
  const customers = [];
  for (let i = 1; i <= 8; i++) customers.push(makeCustomer(i));
  if (count > 12) {
    const extraCustomers = Math.max(80, Math.floor(count * 0.34));
    for (let i = 9; i < 9 + extraCustomers; i++) customers.push(makeCustomer(i));
  }
  const bulkCustomers = customers.slice(8);
  const popular = customers.slice(0, 6);
  for (let i = 0; i < 8 && i < bulkCustomers.length; i++) popular.push(bulkCustomers[i]);

  const perYear = { 24: 0, 25: 0, 26: 0 };
  const noteYear = (b) => { const m = /-(\d+)$/.exec(b); if (m && perYear[m[1]] !== undefined) perYear[m[1]] = Math.max(perYear[m[1]], parseInt(b, 10)); };
  orders.forEach((o) => noteYear(o.broj));
  let serialSeq = 0;
  const nextSerial = () => `P0S${pad(++serialSeq, 7)}`;
  const duplicateModel = MODELS[5]; // EXIDE TEST P0 74 — shared by periodic duplicate serial cases
  const duplicateSerials = ['P0DUP0001', 'P0DUP0002', 'P0DUP0003'];
  let dupIdx = 0;
  let lastDupSerial = null;

  for (let n = 12; n < count; n++) {
    // year selection keeps 2024/2025/2026 realistic while preserving numbering per year
    const yy = rng.weighted([['24', 28], ['25', 34], ['26', 38]]);
    const year = 2000 + parseInt(yy, 10);
    const broj = `${++perYear[yy]}-${yy}`;
    const maxDoy = yy === '26' ? 340 : 350;
    const doy = 5 + Math.floor(rng() * maxDoy);
    const dPrijem = Date.UTC(year, 0, 1) + doy * DAY + 9 * 3600000 + (n % 50) * 60000;
    const ageMonths = rng.int(2, 42);
    const dSale = addDays(dPrijem, -Math.round(ageMonths * 30.4 + rng.int(0, 25)));
    const dProd = addDays(dSale, -rng.int(7, 75));
    const repeat = rng.chance(0.14);
    const customer = repeat ? rng.pick(popular) : rng.pick(bulkCustomers);
    let profile, serial;
    if (n > 12 && n % 257 === 0) {
      profile = duplicateModel;
      serial = duplicateSerials[dupIdx++ % duplicateSerials.length];
    } else {
      profile = rng.pick(MODELS);
      serial = nextSerial();
    }
    const seller = rng.pick(SELLERS);
    const mode0 = profile.tip === 'agm' || profile.tip === 'gel' || profile.tip === 'li-ion';
    let uPrijem = rng.chance(0.16) ? numComma(rng.int(96, 104) / 10) : rng.chance(0.04) ? numComma(rng.int(133, 136) / 10) : numComma(rng.int(121, 129) / 10);
    const ageM = yearsToMonths(dSale, dPrijem);
    const kom = rng.chance(0.28) ? rng.pick(['HITNO', 'DOGOVOR SA KUPCOM', 'DOSTAVLJENO VOZILOM', 'GARANCIJA U TOKU', 'BEZ NAPOMENE']) : '';
    const order = { broj, customer, seller, profile, serial, dPrijem, dSale, dProd, uPrijem, komentar: kom, git: null };
    const docs = [];
    const state = rng.weighted([['nalog', 20], ['revers', 14], ['finish', 66]]);
    let reversAt = dPrijem + 3600000;
    const addRevers = (vreme, extra = {}) => {
      const ex = buildExtras(order, 'REVERS', false, { comment: kom, revers: { r_komentar: kom, ...extra } }, rng);
      const sq = makeSnapshot(order, 'REVERS', ex, vreme, 1700000000000 + (++seq), false);
      docs.push(sq); snapshots.push(sq);
    };
    const addFinish = (docType, vreme, done, extra = {}) => {
      if (!done && !rng.chance(0.7) && docType !== 'OPRAVDANA') {
        // unfinished EKSPERTIZA draft carries partial text only (opened from form, not done)
        extra = { ...extra, partialText: false, form: { m_misljenje: 'Ispitivanje je započeto.', m_zakljucak: '' }, zakljucak: '' };
      }
      const ex = buildExtras(order, docType, done, { comment: kom, ...extra }, rng);
      const sq = makeSnapshot(order, docType, ex, vreme, 1700000000000 + (++seq), done);
      docs.push(sq); snapshots.push(sq);
    };

    if (state === 'revers') {
      const withExtras = rng.chance(0.25);
      addRevers(reversAt, withExtras ? { r_zam: rng.chance(0.5), r_zam_vrednost: rng.chance(0.5) ? '12000' : '', r_zam_kap: '60', r_zam_vrsta: 'TEST STANDARD', r_zam_napon: '12', r_auto: true, r_anlaser: '180', r_regler: '14,2', r_praznjenje: '20' } : {});
    } else if (state === 'finish') {
      const withRevers = rng.chance(0.58);
      if (withRevers) addRevers(reversAt, rng.chance(0.2) ? { r_zam: true, r_zam_vrednost: '15000', r_zam_kap: '60', r_zam_vrsta: 'TEST STANDARD', r_zam_napon: '12', r_auto: rng.chance(0.5), r_anlaser: '180', r_regler: '14,2', r_praznjenje: '25' } : {});
      const docType = rng.weighted([['EKSPERTIZA', 58], ['SERVISNI IZVEŠTAJ', 17], ['OPRAVDANA', 25]]);
      const done = rng.chance(0.82);
      const finishAt = addDays(dPrijem, rng.int(1, 12)) + rng.int(3600000, 5 * 3600000);
      const finishVreme = Math.min(finishAt, Date.UTC(2026, 11, 20, 16));
      const extra = {};
      if (done && rng.chance(0.03)) extra.massLossPct = 6.1; // occasionally, but consistent with builder
      addFinish(docType, finishVreme, done, extra);
      if (docType === 'OPRAVDANA' && done && withRevers && rng.chance(0.45)) {
        preuzimanje[broj] = { dat: ddmmyyyy(addDays(finishVreme, rng.int(1, 4))), nap: rng.chance(0.5) ? 'PREUZEO VLASNIK' : 'PREUZETO U SERVISU' };
      }
    } else if (rng.chance(0.22)) {
      closed[broj] = new Date(addDays(dPrijem, rng.int(1, 6)) + 4 * 3600000).toISOString();
    }
    if (state === 'finish' && rng.chance(0.06) && docs.length) {
      // occasional unfinished final document appended after the done one should not exist;
      // skipped — unfinished docs are already produced by done=false above.
    }
    orders.push({ ...order, docs });
  }

  // Ensure explicit photo record plus synthetic photographs for a few generated orders.
  const photos = [];
  const addPhoto = (broj, set) => photos.push({ key: `nalog:${broj}`, photos: set, updated: UTC(2026, 12, 20, 12) });
  for (const o of orders) {
    if (o.hasPhotos) addPhoto(o.broj, [{ d: PHOTO_DATA_1, w: 1, h: 1 }, { d: PHOTO_DATA_2, w: 1, h: 1 }]);
    else if (count > 12 && !photos.some((p) => p.key === `nalog:${o.broj}`) && orders.indexOf(o) % Math.max(50, Math.floor(count / 10)) === 0) addPhoto(o.broj, [{ d: PHOTO_DATA_1, w: 1, h: 1 }]);
  }

  const nalozi = {};
  for (const o of orders) {
    const shares = { ...(o.docs[0]?.f || {}) };
    const f = nalFields({
      f_id_br: o.broj, f_prodavac: o.seller, f_korisnik: o.customer.name, f_adresa: o.customer.address,
      f_mesto_korisnika: o.customer.place, f_email: o.customer.email, f_telefon: o.customer.tel,
      f_model: o.profile.name, f_v: o.profile.v, f_ah: o.profile.ah, f_cca: o.profile.cca,
      f_seriijski: undefined, f_serijski: o.serial, f_garancija: o.profile.warranty,
      f_d_proizvodnja: ddmmyyyy(o.dProd), f_d_prodaja: ddmmyyyy(o.dSale), f_d_prijem: ddmmyyyy(o.dPrijem),
      t_u_prijem: o.uPrijem, f_komentar: o.komentar,
    });
    void shares;
    nalozi[o.broj] = { broj: o.broj, vreme: new Date(o.dPrijem).toISOString(), f };
  }

  const kv = [
    { key: 'draft_v3', value: null },
    { key: 'doc', value: 'EKSPERTIZA' },
    { key: 'aktivni_serviser', value: SIG_SERVISER },
    { key: 'custom_templates', value: [] },
    { key: 'ekspertiza_podesavanja_servisa', value: SETTINGS },
    { key: 'istorija_ekspertiza', value: snapshots },
    { key: 'nalozi', value: nalozi },
    { key: 'nalozi_zatvoreni', value: closed },
    { key: 'potpisi', value: {} },
    { key: 'prodavci_dodati', value: SELLERS.slice() },
    { key: 'prodavci_uklonjeni', value: [] },
    { key: 'preuzimanje', value: preuzimanje },
    { key: 'setup_done', value: true },
    { key: 'tpl_use', value: {} },
    { key: 'zadnji_br', value: Math.max(perYear['24'] || 0, perYear['25'] || 0, perYear['26'] || 0) },
    { key: 'zadnji_br_god', value: '26' },
  ];
  // keep deterministic key order
  kv.sort((a, b) => a.key.localeCompare(b.key));
  const snapshot = {
    format: 'ekspertiza-backup',
    version: 5,
    createdAt: FIXTURE_REFERENCE_ISO,
    photosIncluded: true,
    kv,
    photos,
    _meta: {
      synthetic: true,
      seed,
      referenceIso: FIXTURE_REFERENCE_ISO,
      orders: orders.length,
      documents: snapshots.length,
      customers: customers.length,
      models: MODELS.length,
      photos: photos.reduce((n, p) => n + p.photos.length, 0),
      note: 'All people, firms, addresses, phones, e-mails, serials and battery models are fictional test data. Not for production import.',
    },
  };
  return { snapshot, stats: snapshot._meta };
}

/* dataset-1000/10000 include only key rows? Keep format exact, metadata outside kv for transparency. */
function serializeDataset(snapshot) {
  return JSON.stringify(snapshot);
}

async function buildAll() {
  const out = [];
  for (const [kind, count] of DATASET_SPECS) {
    const { snapshot, stats } = generateDataset(kind, count);
    const text = serializeDataset(snapshot);
    const buf = Buffer.from(text, 'utf8');
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    out.push({ kind, file: `dataset-${kind}.json`, count, bytes: buf.length, sha256, stats, text });
  }
  return out;
}

async function main() {
  const check = process.argv.includes('--check');
  const built = await buildAll();
  // determinism self-check: regenerate everything a second time and compare hashes
  const again = await buildAll();
  for (let i = 0; i < built.length; i++) {
    if (built[i].sha256 !== again[i].sha256) throw new Error(`Non-deterministic fixture: ${built[i].file}`);
  }
  await fsp.mkdir(OUT_DIR, { recursive: true });
  const manifest = {
    generatedBy: 'tests/fixtures/generate-fixtures.mjs',
    deterministic: true,
    seed: FIXTURE_SEED,
    referenceIso: FIXTURE_REFERENCE_ISO,
    productionDataUsed: false,
    datasets: built.map((b) => ({
      kind: b.kind, file: b.file, orders: b.count, bytes: b.bytes, sha256: b.sha256,
      documents: b.stats.documents, customers: b.stats.customers, models: b.stats.models, photos: b.stats.photos,
    })),
  };
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';
  if (check) {
    let ok = true;
    for (const b of built) {
      try {
        const cur = await fsp.readFile(path.join(OUT_DIR, b.file));
        const sha = crypto.createHash('sha256').update(cur).digest('hex');
        if (sha !== b.sha256) { console.error(`MISMATCH ${b.file}: ${sha} != ${b.sha256}`); ok = false; }
        else console.log(`OK ${b.file} ${b.bytes} bytes ${sha.slice(0, 16)}…`);
      } catch (e) { console.error(`MISSING ${b.file}: ${e.message}`); ok = false; }
    }
    try {
      const cur = await fsp.readFile(path.join(OUT_DIR, 'manifest.json'), 'utf8');
      if (cur !== manifestText) { console.error('MISMATCH manifest.json'); ok = false; }
    } catch { console.error('MISSING manifest.json'); ok = false; }
    if (!ok) process.exitCode = 1;
    else console.log('Fixture determinism check passed.');
    return;
  }
  for (const b of built) {
    await fsp.writeFile(path.join(OUT_DIR, b.file), b.text, 'utf8');
    console.log(`wrote ${b.file}: ${b.count} orders, ${b.stats.documents} documents, ${b.bytes} bytes, sha256 ${b.sha256}`);
  }
  await fsp.writeFile(path.join(OUT_DIR, 'manifest.json'), manifestText, 'utf8');
  console.log('wrote manifest.json');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exitCode = 1; });
}
