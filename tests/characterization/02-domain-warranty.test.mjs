import test from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from '../support/harness.mjs';

const app = useSharedApp('small');

async function freshForm(page, mode = 'OPTERECENJE') {
  await page.evaluate(`(() => { newDoc(false); if (${JSON.stringify(mode)} !== 'OPTERECENJE') setMode(${JSON.stringify(mode)}, 1); refresh(); showView('form'); return true; })()`);
}

test('date parsing, age calculation, formatting and Exide serial date extraction', async () => {
  const page = app.page;
  await freshForm(page);
  const dates = await page.evaluate(`(() => {
    const prod = document.getElementById('f_d_prodaja');
    const prij = document.getElementById('f_d_prijem');
    prod.value = '15.1.24'; prod.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    prij.value = '23.12.2026.'; prij.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    const age = {
      prod: prod.value, prij: prij.value,
      text: document.getElementById('starost_text').textContent,
      months: document.getElementById('starost_text').dataset.m,
      showAge: document.getElementById('show-age').checked,
    };
    const mb = (a, b) => monthsBetween(new Date(...a), new Date(...b));
    return {
      age, mb1: mb([2024, 0, 15], [2024, 1, 14]), mb2: mb([2024, 0, 15], [2024, 1, 15]),
      exide1: exideDatum('A120X575', 2026), exide2: exideDatum('A120X575', 2020),
      exide3: exideDatum('A120X57', 2026), exide4: exideDatum('A120X579', 2026),
    };
  })()`);
  assert.equal(dates.age.prod, '15.01.2024.');
  assert.equal(dates.age.prij, '23.12.2026.');
  assert.equal(dates.age.months, '35');
  assert.match(dates.age.text, /Eksploatacija: 35 meseci/);
  assert.equal(dates.age.showAge, true);
  assert.equal(dates.mb1, 0, 'day before monthly anniversary is not a full month');
  assert.equal(dates.mb2, 1);
  assert.equal(dates.exide1, '20.07.2025.');
  assert.equal(dates.exide2, '20.07.2015.', 'reference-year heuristic picks nearest plausible year');
  assert.equal(dates.exide3, '');
  assert.equal(dates.exide4, '20.11.2025.', 'month code 79 = November');

  // Exide model + serial auto-fills production date and exposes a hint for a different date.
  await freshForm(page);
  const ui = await page.evaluate(`(() => {
    const model = document.getElementById('f_model');
    const ser = document.getElementById('f_serijski');
    model.value = 'EXIDE TEST P0 74'; model.dispatchEvent(new Event('input', { bubbles: true }));
    ser.value = 'A120X575'; ser.dispatchEvent(new Event('input', { bubbles: true }));
    ser.dispatchEvent(new Event('change', { bubbles: true }));
    const auto = document.getElementById('f_d_proizvodnja').value;
    const hint = document.getElementById('prodHint');
    const autofill = { auto, hidden: hint.hidden };
    document.getElementById('f_d_proizvodnja').value = '01.01.2025.';
    updateProd();
    const hinted = { hidden: hint.hidden, data: hint.dataset.d, text: hint.textContent };
    hint.click();
    return { autofill, hinted, afterClick: document.getElementById('f_d_proizvodnja').value };
  })()`);
  assert.equal(ui.autofill.auto, '20.07.2025.');
  assert.equal(ui.autofill.hidden, true);
  assert.equal(ui.hinted.hidden, false);
  assert.equal(ui.hinted.data, '20.07.2025.');
  assert.match(ui.hinted.text, /20\.07\.2025\./);
  assert.equal(ui.afterClick, '20.07.2025.');
});

test('warranty, age status, mass difference and Peukert C20 calculations', async () => {
  const page = app.page;
  await freshForm(page);
  const warranty = await page.evaluate(`(() => {
    const setD = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); };
    setD('f_d_prodaja', '10.01.2023.'); setD('f_d_prijem', '14.03.2024.');
    __T.set('f_model', 'VARTA TEST P0 60', 'input'); refresh();
    const base = { months: document.getElementById('starost_text').dataset.m, gm: garMeseci(), checks: document.getElementById('checks').textContent };
    const gar = document.getElementById('f_garancija');
    gar.value = '12'; gar.dispatchEvent(new Event('input', { bubbles: true }));
    const after = { manual: gar.dataset.manual, gm: garMeseci(), checks: document.getElementById('checks').textContent };
    delete gar.dataset.manual; gar.value = '';
    return { base, after, restoredGm: garMeseci() };
  })()`);
  assert.equal(warranty.base.months, '14');
  assert.equal(warranty.base.gm, 24);
  assert.match(warranty.base.checks, /u garanciji/);
  assert.equal(warranty.after.manual, '1');
  assert.equal(warranty.after.gm, 12);
  assert.match(warranty.after.checks, /van garancije/);
  assert.match(warranty.after.checks, /\+2 mes/);
  assert.equal(warranty.restoredGm, 24);

  await freshForm(page);
  const calc = await page.evaluate(`(() => {
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('f_ah', '60'); set('t_struja_praznjenja', '6'); set('t_h', '8'); set('t_m', '0'); set('t_s', '0');
    const out = {
      ah: document.getElementById('t_izmereno_ah').value,
      c20: document.getElementById('t_preracunato_c20').value,
      pct: document.getElementById('t_izmereno_procenat').value,
      k: P().peukertK,
    };
    set('t_izmereno_procenat', '80');
    out.afterPct = {
      c20: document.getElementById('t_preracunato_c20').value,
      ah: document.getElementById('t_izmereno_ah').value,
      pct: document.getElementById('t_izmereno_procenat').value,
    };
    return out;
  })()`);
  const expectedC20 = Math.pow(6, 1.18) * 8 / Math.pow(60 / 20, 1.18 - 1);
  const expectedPct = Math.round(expectedC20 / 60 * 100);
  assert.equal(calc.ah, '48,00');
  assert.ok(Math.abs(parseFloat(calc.c20.replace(',', '.')) - expectedC20) < 0.02, `C20 ${calc.c20} vs ${expectedC20}`);
  assert.equal(calc.pct, String(expectedPct));
  assert.equal(calc.afterPct.c20, '48,00');
  assert.equal(calc.afterPct.ah, '');
  assert.equal(calc.afterPct.pct, '80');

  await freshForm(page);
  const mass = await page.evaluate(`(() => {
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('f_m_kat', '20'); set('f_m_izm', '18,5');
    const A = analyze();
    return { diff: document.getElementById('f_m_diff').value, mass: A.mass, key: A.key, soft: A.soft };
  })()`);
  assert.equal(mass.diff, '7,5 %');
  assert.equal(mass.mass, 'loss');
  assert.equal(mass.key, 'eks_prepunjavanje');
  assert.equal(mass.soft, true);
});

test('analyze() scenarios and automatic text: healthy, deep discharge, capacity, brown electrolyte, shorted cell, damage', async () => {
  const page = app.page;
  const evaluateForm = (body) => page.evaluate(`(() => { ${body} })()`);

  // Healthy battery -> template recommendation.
  await freshForm(page);
  const healthy = await evaluateForm(`
    const set = (id, v, ev = 'input') => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event(ev, { bubbles: true })); };
    set('f_v', '12'); set('f_model', 'VARTA TEST P0 60'); set('t_u_prijem', '12,60'); set('t_u_opterecenje', '10,50');
    refresh();
    const A = analyze(), r = autoText();
    const tpl = TPL[A.key];
    const before = (LS.get('tpl_use', {})[tpl?.n] || 0);
    const btn = document.querySelector('#reco button');
    const btnText = btn?.textContent || '';
    if (btn) btn.click();
    const after = (LS.get('tpl_use', {})[tpl?.n] || 0);
    return { A: { clean: A.clean, key: A.key, t: A.t, hasTest: A.hasTest }, r: { fail: r.fail, key: r.key, len: r.text.length },
      checks: document.getElementById('checks').textContent, recoKey: recoKey(), hasTpl: !!tpl, btnText,
      tpl: tpl ? { n: tpl.n, m: tpl.m, z: tpl.z } : null,
      afterClick: { misljenje: document.getElementById('m_misljenje').value, zakljucak: document.getElementById('m_zakljucak').value, before, after } };
  `);
  assert.equal(healthy.A.clean, true);
  assert.equal(healthy.A.t, 'good');
  assert.equal(healthy.A.key, 'eks_ispravan_akumulator');
  assert.equal(healthy.r.fail, false);
  assert.equal(healthy.r.key, 'eks_ispravan_akumulator');
  assert.match(healthy.checks, /Tip:/);
  assert.equal(healthy.recoKey, 'eks_ispravan_akumulator');
  assert.equal(healthy.hasTpl, true);
  assert.ok(healthy.btnText.length > 0, 'recommendation button rendered');
  assert.equal(healthy.afterClick.misljenje, healthy.tpl.m, 'template applied');
  assert.equal(healthy.afterClick.zakljucak, healthy.tpl.z.toUpperCase());
  assert.equal(healthy.afterClick.after, healthy.afterClick.before + 1);

  // Deep discharge + failed load test.
  await freshForm(page);
  const deep = await evaluateForm(`
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('t_u_prijem', '9,80'); set('t_u_opterecenje', '9,20'); refresh();
    const A = analyze(), r = autoText();
    return { stanje: A.stanje, t: A.t, tfail: A.tfail, hard: A.hard, key: A.key, fail: r.fail, text: r.text };
  `);
  assert.equal(deep.stanje, 'deep');
  assert.equal(deep.t, 'fail');
  assert.equal(deep.tfail, true);
  assert.equal(deep.hard, true);
  assert.equal(deep.key, 'eks_duboko_prazan_neispravan');
  assert.equal(deep.fail, true);
  assert.match(deep.text, /U = 9,20 V/);

  // Capacity below threshold (KAPACITET mode, no load test section).
  await freshForm(page, 'KAPACITET');
  const cap = await evaluateForm(`
    document.getElementById('t_u_prijem').value = '12,40';
    document.getElementById('t_izmereno_procenat').value = '75';
    refresh();
    const A = analyze();
    return { c: A.c, cfail: A.cfail, t: A.t, key: A.key, pc: A.pc, hasTest: A.hasTest };
  `);
  assert.equal(cap.pc, 75);
  assert.equal(cap.c, 'fail');
  assert.equal(cap.cfail, true);
  assert.equal(cap.t, '');
  assert.equal(cap.key, 'eks_istrosen_stacionar');
  assert.equal(cap.hasTest, true);

  // Mass loss dominates the conclusion.
  await freshForm(page);
  const mass = await evaluateForm(`
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('t_u_prijem', '12,60'); set('f_m_kat', '20'); set('f_m_izm', '18,5'); refresh();
    const A = analyze(), r = autoText();
    return { mask: A.mass, key: A.key, fail: r.fail, soft: A.soft, hasMassText: /masa akumulatora/i.test(r.text) };
  `);
  assert.equal(mass.mask, 'loss');
  assert.equal(mass.key, 'eks_prepunjavanje');
  assert.equal(mass.soft, true);
  assert.equal(mass.fail, true);
  assert.equal(mass.hasMassText, true);

  // Brown electrolyte.
  await freshForm(page);
  const brown = await evaluateForm(`
    document.getElementById('t_u_prijem').value = '12,60';
    __T.grid('boja', ['BRAON', 'PROVIDNA', 'PROVIDNA', 'PROVIDNA', 'PROVIDNA', 'PROVIDNA']);
    __T.grid('prijem', ['1,26', '1,26', '1,26', '1,26', '1,26', '1,26']);
    refresh();
    const A = analyze(), r = autoText();
    return { brown: A.brown, white: A.white, key: A.key, soft: A.soft, text: r.text };
  `);
  assert.deepEqual(brown.brown, [1]);
  assert.deepEqual(brown.white, []);
  assert.equal(brown.key, 'eks_zamucen_elektrolit');
  assert.equal(brown.soft, true);
  assert.match(brown.text, /braon boje/i);

  // Shorted cell: density spread triggers autoLosa, marks the 3rd cell and selects short-circuit decision.
  await freshForm(page);
  const shorted = await evaluateForm(`
    document.getElementById('t_u_prijem').value = '12,40';
    __T.grid('prijem', ['1,28', '1,28', '1,18', '1,28', '1,28', '1,28']);
    refresh();
    const A = analyze(), r = autoText();
    return { kratak: A.kratak, minCell: A.minCell, key: A.key, losa: document.getElementById('o_losa').value,
      kratakRadio: document.getElementById('od_kratak').checked, fail: r.fail, text: r.text };
  `);
  assert.equal(shorted.kratak, true);
  assert.equal(shorted.minCell, 3);
  assert.equal(shorted.key, '');
  assert.equal(shorted.losa, '2');
  assert.equal(shorted.kratakRadio, true);
  assert.equal(shorted.fail, true);
  assert.match(shorted.text, /kratak spoj/i);

  // Physical damage is included in automatic text and conclusion.
  await freshForm(page);
  const damage = await evaluateForm(`
    document.getElementById('t_u_prijem').value = '12,60';
    document.getElementById('damage_case').checked = true;
    refresh();
    const r = autoText();
    document.getElementById('bAuto').click();
    return { fail: r.fail, caseDamage: r.damage.case, terminal: r.damage.terminal,
      misljenje: document.getElementById('m_misljenje').value,
      zakljucak: document.getElementById('m_zakljucak').value, toast: document.getElementById('toast').textContent };
  `);
  assert.equal(damage.fail, true);
  assert.equal(damage.caseDamage, true);
  assert.equal(damage.terminal, false);
  assert.match(damage.misljenje, /fizi[čc]ko o[šs]te[ćc]enje/i);
  assert.match(damage.zakljucak, /FIZI[ČC]KO O[ŠS]TE[ĆC]ENJE/);
  assert.match(damage.zakljucak, /NEOSNOVANA REKLAMACIJA/);
  assert.ok(damage.toast.length > 0);

  const misc = await evaluateForm(`
    __T.grid('boja', ['PROVIDNA','PROVIDNA','PROVIDNA','PROVIDNA','PROVIDNA','PROVIDNA']);
    __T.grid('prijem', ['1,26','1,26','1,26','1,26','1,26','1,26']);
    refresh();
    const clear = analyze();
    return { clearLiquid: clear.clear, spread05: spreadHit(1.28, 1.23), spread04: spreadHit(1.28, 1.24) };
  `);
  assert.equal(misc.clearLiquid, true);
  assert.equal(misc.spread05, true);
  assert.equal(misc.spread04, false);
});

// Captured after template click because DOKUMENT_TEKSTOVI is mutable; the helper returns the applied text.
let TPL_MISLJENJE = '';
test('AGM/GEL battery model fills specification fields and disables liquid electrolyte analysis', async () => {
  const page = app.page;
  const res = await page.evaluate(`(() => {
    const entries = Object.entries(bazaAkumulatora);
    const agm = entries.find(([k, v]) => ['agm', 'gel', 'li-ion'].includes(v.tip)) || entries[0];
    newDoc(false); setMode('OPTERECENJE', 1); showView('form');
    const applied = applyBatteryModel(agm[0], true);
    const state = {
      modelKey: agm[0], db: agm[1], applied,
      model: document.getElementById('f_model').value, v: document.getElementById('f_v').value,
      ah: document.getElementById('f_ah').value, cca: document.getElementById('f_cca').value,
      warranty: document.getElementById('f_garancija').value, garM: garMeseci(),
      isAGM: isAGM(), tip: battTip(), agmDataset: document.body.dataset.agm,
      gridCount: document.querySelectorAll('#grid_prijem input').length,
      ahDefault: document.getElementById('f_ah').value,
    };
    document.getElementById('t_u_prijem').value = '12,60';
    document.getElementById('t_u_opterecenje').value = '10,50';
    __T.grid('boja', ['BRAON', 'BRAON', 'BRAON', 'BRAON', 'BRAON', 'BRAON']);
    __T.grid('prijem', ['1,26', '1,28', '1,26', '1,26', '1,26', '1,26']);
    refresh();
    const A = analyze();
    const r = autoText();
    return { ...state, liquid: A.liquid, brown: A.brown, kratak: A.kratak, analysisKey: A.key, text: r.text };
  })()`);
  assert.ok(res.modelKey, 'battery database should have entries');
  assert.equal(res.applied, true);
  assert.equal(res.model, res.modelKey);
  assert.equal(res.v, String(res.db.v ?? ''));
  assert.equal(res.ah, String(res.db.ah ?? ''));
  assert.equal(res.cca, String(res.db.cca ?? ''));
  if (res.db.tip && ['agm', 'gel', 'li-ion'].includes(res.db.tip)) {
    assert.equal(res.isAGM, true);
    assert.equal(res.tip, res.db.tip);
    assert.equal(res.agmDataset, '1');
    assert.equal(res.liquid, false);
    assert.deepEqual(res.brown, []);
    assert.ok(!res.kratak, 'electrolyte spread is ignored for AGM/GEL');
    assert.equal(res.analysisKey, 'eks_ispravan_akumulator');
    assert.doesNotMatch(res.text, /braon boje/i);
  }
  // Unknown model names still fall back to name conventions.
  const tips = await page.evaluate(`(() => {
    const m = document.getElementById('f_model');
    const out = {};
    for (const [name, expected] of [['X AGM 70', 'agm'], ['X EFB 80', 'efb'], ['X GEL 60', 'gel'], ['LITHIUM LFP', 'li-ion'], ['X WET 60', 'wet']]) {
      m.value = name; out[name] = battTip();
    }
    return out;
  })()`);
  assert.deepEqual(tips, { 'X AGM 70': 'agm', 'X EFB 80': 'efb', 'X GEL 60': 'gel', 'LITHIUM LFP': 'li-ion', 'X WET 60': 'wet' });
});

test('recommendation key is limited to Ekspertiza and old legacy toggles clear derived fields', async () => {
  const page = app.page;
  const res = await page.evaluate(`(() => {
    newDoc(false); showView('form');
    document.getElementById('f_id_br').value = '13-26';
    document.getElementById('f_korisnik').value = 'TEST';
    document.getElementById('t_u_prijem').value = '12,60';
    document.getElementById('t_u_opterecenje').value = '10,50';
    refresh();
    const a = { doc: DOC, key: analyze().key, reco: recoKey() };
    setDoc('OPRAVDANA', 1); refresh();
    const b = { doc: DOC, reco: recoKey(), mode: mode() };
    setDoc('EKSPERTIZA', 1); setMode('OPTERECENJE', 1); refresh();
    // Legacy snapshot with old toggles switched off.
    Hist.apply({
      doc: 'EKSPERTIZA', broj: '13-26', korisnik: 'LEGACY', model: 'VARTA TEST P0 60',
      zakljucak: 'AKUMULATOR JE ELEKTRO-ISpravan', vreme: '2025-01-01T00:00:00.000Z',
      f: { f_id_br: '13-26', f_korisnik: 'LEGACY', f_model: 'VARTA TEST P0 60', f_v: '12',
        f_d_prijem: '23.12.2026.', 'test-type-select': 'OPTERECENJE',
        'dopuna-toggle': false, t_u_posle_dopune: '12,5',
        'masa-toggle': false, f_m_kat: '20', f_m_izm: '19' },
      c: { prijem: ['1,26', '1,26', '1,26', '1,26', '1,26', '1,26'], dopuna: ['1,40', '1,40', '1,40', '1,40', '1,40', '1,40'], boja: [] },
    });
    const legacy = {
      dopuna: document.getElementById('t_u_posle_dopune').value,
      dopGrid: __T.readGrid('dopuna'),
      massKat: document.getElementById('f_m_kat').value,
      massIzm: document.getElementById('f_m_izm').value,
      massDiff: document.getElementById('f_m_diff').value,
      a: analyze().key,
    };
    return { a, b, legacy };
  })()`);
  assert.equal(res.a.doc, 'EKSPERTIZA');
  assert.equal(res.a.key, 'eks_ispravan_akumulator');
  assert.equal(res.a.reco, 'eks_ispravan_akumulator');
  assert.equal(res.b.doc, 'OPRAVDANA');
  assert.equal(res.b.reco, '', 'recoKey only applies to EKSPERTIZA');
  assert.equal(res.legacy.dopuna, '');
  assert.ok(res.legacy.dopGrid.every((v) => v === ''));
  assert.equal(res.legacy.massKat, '');
  assert.equal(res.legacy.massIzm, '');
  assert.equal(res.legacy.massDiff, '');
});
