import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useSharedApp, sleep, tempDownloadDir } from '../support/harness.mjs';
import { canonicalDocx, sha256 } from '../support/canonical.mjs';

const app = useSharedApp('small');
const GOLDEN_MANIFEST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'golden', 'manifest.json');
let goldenCache = null;
async function goldenOutput(id) {
  if (!goldenCache) goldenCache = JSON.parse(await fsp.readFile(GOLDEN_MANIFEST, 'utf8'));
  const o = goldenCache.outputs.find((x) => x.id === id);
  assert.ok(o, `golden output ${id} present in tests/golden/manifest.json`);
  return o;
}

// Intercepts the iframe.print() call used by GeneratorPDF.render, capturing the print-ready HTML.
// The real Save-as-PDF dialog itself is a manual check (tests/docs/MANUAL-CHECKS.md).
const PRINT_HOOK = `(() => {
  if (window.__printHookInstalled) return true;
  window.__printHookInstalled = true;
  window.__printCount = 0;
  window.__printHtml = '';
  const orig = document.createElement.bind(document);
  document.createElement = function (tag, ...rest) {
    const el = orig(tag, ...rest);
    if (String(tag).toLowerCase() === 'iframe') {
      setTimeout(() => {
        try {
          const w = el.contentWindow;
          if (!w) return;
          w.print = () => {
            window.__printCount++;
            try { window.__printHtml = el.contentDocument.documentElement.outerHTML; } catch (e) { window.__printHtml = ''; }
          };
        } catch (e) {}
      }, 0);
    }
    return el;
  };
  return true;
})()`;

async function openDoc(page, broj, doc) {
  await page.evaluate(`(async () => {
    openOrder(${JSON.stringify(broj)}, ${JSON.stringify(doc)});
    await new Promise(r => setTimeout(r, 40));
    return true;
  })()`);
}

test('validate() enforces per-document required fields, marks invalid dates, and exportDoc refuses wrong kind or missing decision', async () => {
  const page = app.page;

  // REVERS: PDF only. A DOCX request is refused before validation with a toast.
  await openDoc(page, '2-24', 'REVERS');
  const reversDocx = await page.evaluate(`(async () => { const r = await exportDoc('docx', true); return { r: r === true, toast: document.getElementById('toast').textContent }; })()`);
  assert.equal(reversDocx.r, false);
  assert.equal(reversDocx.toast, 'Revers se izvozi samo kao PDF.');
  await page.evaluate("window.__printHookInstalled = true; window.__printCount = 0; true");

  // Clearing a required REVERS field blocks export and marks the field.
  const revMissing = await page.evaluate(`(async () => {
    const el = document.getElementById('f_korisnik');
    el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true }));
    const r = await exportDoc('pdf', true);
    return { r: r === true, toast: document.getElementById('toast').textContent, errs: [...document.querySelectorAll('#form .err')].map(x => x.id) };
  })()`);
  assert.equal(revMissing.r, false);
  assert.equal(revMissing.toast, 'Dopunite označena polja (1).');
  assert.deepEqual(revMissing.errs, ['f_korisnik']);

  // Invalid non-empty date is added to the invalid list (same count message).
  const badDate = await page.evaluate(`(async () => {
    const k = document.getElementById('f_korisnik'); k.value = 'ANA PRIMERIĆ'; k.dispatchEvent(new Event('input', { bubbles: true }));
    const el = document.getElementById('f_d_prijem'); el.value = '2026-13-45'; el.dispatchEvent(new Event('input', { bubbles: true }));
    const r = await exportDoc('pdf', true);
    return { r: r === true, toast: document.getElementById('toast').textContent, errs: [...document.querySelectorAll('#form .err')].map(x => x.id) };
  })()`);
  assert.equal(badDate.r, false);
  assert.equal(badDate.toast, 'Dopunite označena polja (1).');
  assert.deepEqual(badDate.errs, ['f_d_prijem']);

  // REVERS valid: validate passes without requiring m_zakljucak.
  const revValid = await page.evaluate(`(() => {
    document.getElementById('f_d_prijem').value = '02.11.2024.'; document.getElementById('f_d_prijem').dispatchEvent(new Event('input', { bubbles: true }));
    const ok = validate();
    return { ok, errs: [...document.querySelectorAll('#form .err')].map(x => x.id) };
  })()`);
  assert.equal(revValid.ok, true);
  assert.deepEqual(revValid.errs, []);

  // EKSPERTIZA: in-progress 11-26 has empty m_zakljucak -> blocked with that single field.
  await openDoc(page, '11-26', 'EKSPERTIZA');
  const inProgress = await page.evaluate(`(async () => {
    const before = { zak: document.getElementById('m_zakljucak').value, view: VIEW, doc: DOC };
    const r = await exportDoc('pdf', true);
    return { before, r: r === true, toast: document.getElementById('toast').textContent, errs: [...document.querySelectorAll('#form .err')].map(x => x.id), histSame: Hist.peek().filter(x => x.broj === '11-26').length };
  })()`);
  assert.equal(inProgress.before.zak, '');
  assert.equal(inProgress.r, false);
  assert.equal(inProgress.toast, 'Dopunite označena polja (1).');
  assert.deepEqual(inProgress.errs, ['m_zakljucak']);
  assert.equal(inProgress.histSame, 2);
  const afterFill = await page.evaluate(`(() => {
    const el = document.getElementById('m_zakljucak'); el.value = 'AKUMULATOR JE ELEKTRO-ISPRAVAN'; el.dispatchEvent(new Event('input', { bubbles: true }));
    return { ok: validate(), errs: [...document.querySelectorAll('#form .err')].map(x => x.id) };
  })()`);
  assert.equal(afterFill.ok, true);
  assert.deepEqual(afterFill.errs, []);

  // OPRAVDANA: existing 4-25 loads mode/decision; all six fields are required and a decision must be selected.
  await openDoc(page, '4-25', 'OPRAVDANA');
  const oprLoaded = await page.evaluate(`({ od: document.querySelector('[name=o_odluka]:checked')?.value || '', mode: mode(), ser: document.getElementById('f_serijski').value, prod: document.getElementById('f_d_prodaja').value })`);
  assert.deepEqual(oprLoaded, { od: 'kapacitet', mode: 'KAPACITET', ser: 'P0E0000004', prod: '20.05.2024.' });
  const oprNoDecision = await page.evaluate(`(async () => {
    const before = JSON.stringify(Hist.peek());
    document.querySelectorAll('[name=o_odluka]').forEach(r => { r.checked = false; });
    const r = await exportDoc('docx', true);
    return { r: r === true, toast: document.getElementById('toast').textContent, unchanged: before === JSON.stringify(Hist.peek()) };
  })()`);
  assert.equal(oprNoDecision.r, false);
  assert.equal(oprNoDecision.toast, 'Izaberite odluku o reklamaciji.');
  assert.equal(oprNoDecision.unchanged, true);

  // Required-field checks specific to OPRAVDANA (f_serijski, f_d_prodaja) plus invalid date detection.
  const oprFields = await page.evaluate(`(() => {
    document.getElementById('od_kapacitet').checked = true;
    const res = {};
    for (const id of ['f_serijski', 'f_d_prodaja']) {
      const el = document.getElementById(id); const orig = el.value;
      el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true }));
      const ok = validate();
      res[id] = { ok, errs: [...document.querySelectorAll('#form .err')].map(x => x.id) };
      el.value = orig; el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    res.clean = validate();
    return res;
  })()`);
  assert.deepEqual(oprFields.f_serijski, { ok: false, errs: ['f_serijski'] });
  assert.deepEqual(oprFields.f_d_prodaja, { ok: false, errs: ['f_d_prodaja'] });
  assert.equal(oprFields.clean, true);

  // File name construction and sanitisation (observed: NALOG has no DOCS entry -> "undefined(...)").
  const names = await page.evaluate(`(() => {
    document.getElementById('f_id_br').value = 'A/B:C'; document.getElementById('f_korisnik').value = ' X/Y?Z  ';
    const opr = fname();
    document.getElementById('f_id_br').value = '1-2'; document.getElementById('f_korisnik').value = '';
    setDoc('REVERS', 1); const rev = fname();
    setDoc('NALOG', 1); const nalog = fname();
    return { opr, rev, nalog };
  })()`);
  assert.equal(names.opr, 'Opravdana reklamacija(A-B-C)-X-Y-Z');
  assert.equal(names.rev, 'Revers(1-2)-');
  assert.equal(names.nalog, 'undefined(1-2)-');
  // exportDoc returns immediately for a NALOG (no toast, no throw).
  const nalogExport = await page.evaluate(`(async () => { const r = await exportDoc('pdf', true); return { r: r === true, toast: document.getElementById('toast').textContent }; })()`);
  assert.equal(nalogExport.r, false);
});

test('document export downloads DOCX/XLSX and dispatches print HTML matching golden digests', async (t) => {
  const page = app.page;
  const dir = await tempDownloadDir(t);
  await page.setDownloadDir(dir);
  await page.evaluate(PRINT_HOOK);

  // OPRAVDANA DOCX via the real toolbar button; saved into history (existing snapshot updated, count unchanged).
  await openDoc(page, '4-25', 'OPRAVDANA');
  const beforeHist = await page.evaluate("Hist.peek().length");
  const docx = await page.waitForDownload(() => page.evaluate("document.getElementById('bDocx').click(); true"), { dir, timeout: 30000 });
  const docxBuf = await fsp.readFile(docx.path);
  assert.equal(docx.filename, 'Opravdana reklamacija(4-25)-JELENA UZORAK.docx');
  assert.equal(docxBuf.subarray(0, 2).toString('latin1'), 'PK');
  const docxCanon = canonicalDocx(docxBuf);
  const goldDocx = await goldenOutput('docx-opravdana-4-25');
  assert.equal(docxCanon.canonicalDigest, goldDocx.canonicalDigest);
  const { documentXmlSha256, ...docxStructure } = docxCanon.structure;
  assert.equal(typeof documentXmlSha256, 'string');
  assert.deepEqual(docxStructure, goldDocx.structure);
  const saved = await page.evaluate(`({ toast: document.getElementById('toast').textContent, count: Hist.peek().length, docs: Hist.peek().filter(x => x.broj === '4-25' && x.doc === 'OPRAVDANA').length })`);
  assert.equal(saved.toast, 'Dokument je izvezen i sačuvan u istoriji.');
  assert.equal(saved.count, beforeHist);
  assert.equal(saved.docs, 1);

  // EKSPERTIZA PDF print route (1-24): captured iframe HTML is byte-identical to the golden print HTML.
  await openDoc(page, '1-24', 'EKSPERTIZA');
  await page.evaluate("window.__printCount = 0; window.__printHtml = ''; true");
  const eksp = await page.evaluate("(async () => { const r = await exportDoc('pdf', true); return { ok: r === true, toast: document.getElementById('toast').textContent }; })()");
  await page.waitFor('window.__printCount > 0', { timeout: 15000 });
  const ekspPrint = await page.evaluate("({ count: window.__printCount, html: window.__printHtml, filename: T().imeFajla })");
  assert.deepEqual(eksp, { ok: true, toast: 'PDF je napravljen.' });
  assert.equal(ekspPrint.count, 1);
  assert.equal(ekspPrint.filename, 'Ekspertiza(1-24)-MARKO TESTIĆ');
  const goldEksp = await goldenOutput('pdf-print-ekspertiza-1-24');
  assert.equal(sha256(Buffer.from(ekspPrint.html, 'utf8')), goldEksp.sha256);
  assert.equal(Buffer.byteLength(ekspPrint.html, 'utf8'), goldEksp.bytes);
  assert.match(ekspPrint.html, /EKSPERTIZA : 1-24/);
  assert.match(ekspPrint.html, /MARKO TESTIĆ/);
  assert.match(ekspPrint.html, /ELEKTRO-ISPRAVAN/);

  // REVERS PDF print route (2-24) matches its golden print HTML too.
  await openDoc(page, '2-24', 'REVERS');
  await page.evaluate("window.__printCount = 0; window.__printHtml = ''; true");
  const rev = await page.evaluate("(async () => { const r = await exportDoc('pdf', true); return { ok: r === true, filename: T().imeFajla }; })()");
  await page.waitFor('window.__printCount > 0', { timeout: 15000 });
  const revHtml = await page.evaluate("window.__printHtml");
  assert.deepEqual(rev, { ok: true, filename: 'Revers(2-24)-ANA PRIMERIĆ' });
  const goldRev = await goldenOutput('pdf-print-revers-2-24');
  assert.equal(sha256(Buffer.from(revHtml, 'utf8')), goldRev.sha256);

  // PDF toolbar action on a saved document (#bPdf -> exportDoc('pdf') without noSave) reports history save.
  await openDoc(page, '5-25', 'EKSPERTIZA');
  await page.evaluate("window.__printCount = 0; window.__printHtml = ''; true");
  await page.evaluate("document.getElementById('bPdf').click(); true");
  await page.waitFor('window.__printCount > 0', { timeout: 15000 });
  assert.equal(await page.evaluate("document.getElementById('toast').textContent"), 'Dokument je izvezen i sačuvan u istoriji.');

  // Dashboard Excel export (#dXls) -> byte-identical to golden XLSX (DASH.rows still holds the unfiltered small fixture).
  const xlsx = await page.waitForDownload(() => page.evaluate("document.getElementById('dXls').click(); true"), { dir, timeout: 30000 });
  assert.equal(xlsx.filename, 'Nalozi-2026-12-23.xlsx');
  const xlsxBuf = await fsp.readFile(xlsx.path);
  const goldXlsx = await goldenOutput('excel-dashboard');
  assert.equal(xlsxBuf.length, goldXlsx.bytes);
  assert.equal(sha256(xlsxBuf), goldXlsx.sha256);
});

test('customer notification defaults by document/verdict and re-renders on outcome or order number change', async () => {
  const page = app.page;
  const openMail = async (broj, doc) => {
    await openDoc(page, broj, doc);
    await page.evaluate("document.getElementById('bMail').click(); true");
    await page.waitFor("document.getElementById('dMail')?.open && document.getElementById('mprev').innerHTML.length > 0", { timeout: 10000 });
    return page.evaluate("({ open: document.getElementById('dMail').open, mi: document.getElementById('mi').value, mn: document.getElementById('mn').value, text: document.getElementById('mprev').innerText.replace(/\\s+/g, ' ').trim() })");
  };
  const closeMail = () => page.evaluate("document.getElementById('dMail').close(); true");

  const e1 = await openMail('1-24', 'EKSPERTIZA');
  assert.equal(e1.open, true);
  assert.equal(e1.mi, 'ispravan');
  assert.equal(e1.mn, '1-24');
  assert.match(e1.text, /^IZVEŠTAJ O ZAVRŠENOJ REKLAMACIJI Radni nalog: 1-24/);
  // Synthetic fixture models are not in bazaAkumulatora, so mailGen prints the model verbatim (no Ah/A suffix).
  assert.match(e1.text, /po radnom nalogu 1-24 \(VARTA TEST P0 60\) završen/);
  assert.match(e1.text, /akumulator u potpunosti ispravan/);
  assert.match(e1.text, /nije predmet reklamacije/);
  assert.match(e1.text, /TEST ULICA 12, ZEMUN/);
  assert.match(e1.text, /Radno vreme: 08:00 - 16:00h/);

  // Outcome dropdown re-renders preview; edited order number is echoed (no sanitisation in mail).
  const outcomes = await page.evaluate(`(() => {
    const set = (id, v, ev) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event(ev, { bubbles: true })); };
    set('mn', 'X/9-26', 'input');
    const out = { mn: document.getElementById('mn').value };
    for (const mi of ['uvazena', 'ispravan', 'neadekvatno', 'ostecenje']) {
      set('mi', mi, 'change');
      out[mi] = document.getElementById('mprev').innerText.replace(/\\s+/g, ' ').trim();
    }
    return out;
  })()`);
  assert.equal(outcomes.mn, 'X/9-26');
  assert.match(outcomes.uvazena, /^OBAVEŠTENJE O UVAŽENOJ REKLAMACIJI Radni nalog: X\/9-26/);
  assert.match(outcomes.uvazena, /reklamacija za Vaš akumulator po radnom nalogu X\/9-26 \(VARTA TEST P0 60\) uvažena/);
  assert.match(outcomes.uvazena, /zamena akumulatora novim akumulatorom/);
  assert.match(outcomes.ispravan, /ne poseduje proizvođačku grešku/);
  assert.match(outcomes.neadekvatno, /usled neadekvatnog održavanja ili nepravilne upotrebe/);
  assert.match(outcomes.ostecenje, /fizičko oštećenje/);
  for (const key of ['ispravan', 'neadekvatno', 'ostecenje']) {
    assert.match(outcomes[key], /^IZVEŠTAJ O ZAVRŠENOJ REKLAMACIJI/);
    assert.doesNotMatch(outcomes[key], /uvažena/);
  }
  await closeMail();

  // SERVISNI IZVEŠTAJ whose saved conclusion mentions maintenance/exploitation defaults to "neadekvatno".
  const s3 = await openMail('3-25', 'SERVISNI IZVEŠTAJ');
  assert.equal(s3.mi, 'neadekvatno');
  assert.equal(s3.mn, '3-25');
  assert.match(s3.text, /LONG TEST P0 6V 180/);
  assert.match(s3.text, /nepravilne upotrebe akumulatora/);
  await closeMail();

  // OPRAVDANA always defaults to "uvazena", regardless of stored conclusion.
  const o4 = await openMail('4-25', 'OPRAVDANA');
  assert.equal(o4.mi, 'uvazena');
  assert.equal(o4.mn, '4-25');
  assert.match(o4.text, /^OBAVEŠTENJE O UVAŽENOJ REKLAMACIJI/);
  assert.match(o4.text, /\(VARTA TEST P0 80 AGM\)/);
  await closeMail();

  // REVERS and in-progress EKSPERTIZA (empty conclusion) default to "ispravan": the dialog is available for any form document.
  const r2 = await openMail('2-24', 'REVERS');
  assert.equal(r2.mi, 'ispravan');
  assert.equal(r2.mn, '2-24');
  assert.match(r2.text, /^IZVEŠTAJ O ZAVRŠENOJ REKLAMACIJI/);
  await closeMail();
  const e11 = await openMail('11-26', 'EKSPERTIZA');
  assert.equal(e11.mi, 'ispravan');
  assert.equal(e11.mn, '11-26');
  assert.match(e11.text, /\(ROCKET TEST P0 70\)/, 'model not in battery database is printed verbatim without Ah/A suffix');
  await closeMail();

  // Reopening earlier document recalculates default from the form again.
  const again = await openMail('1-24', 'EKSPERTIZA');
  assert.equal(again.mi, 'ispravan');
  assert.equal(again.mn, '1-24');
  await closeMail();
});

test('batch PDF selection (PA.list) applies type, cancelled, completeness and date filters with stable ordering', async () => {
  const page = app.page;
  const r = await page.evaluate(`(() => {
    const pack = () => PA.list().map(({ o, x }) => o.broj + '/' + x.doc);
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
    const out = {};
    out.typeOptions = [...document.getElementById('pa_tip').options].map(o => o.value);
    out.all = pack();
    set('pa_tip', 'REVERS'); out.revers = pack();
    set('pa_tip', 'EKSPERTIZA'); out.eksp = pack();
    set('pa_tip', 'SERVISNI IZVEŠTAJ'); out.servis = pack();
    set('pa_tip', 'OPRAVDANA'); out.opr = pack();
    out.infoOpr = document.getElementById('pa_info').textContent;
    document.getElementById('pa_pon').checked = true; document.getElementById('pa_pon').dispatchEvent(new Event('change', { bubbles: true }));
    out.oprWithCancelled = pack();
    set('pa_tip', ''); out.allWithCancelled = pack();
    document.getElementById('pa_pon').checked = false; document.getElementById('pa_pon').dispatchEvent(new Event('change', { bubbles: true }));
    set('pa_od', '2026-01-01'); set('pa_do', '2026-12-31'); out.range2026 = pack();
    set('pa_od', '2025-01-01'); set('pa_do', '2025-12-31'); out.range2025 = pack();
    set('pa_od', '2020-01-01'); set('pa_do', '2020-12-31'); out.rangeEmpty = pack();
    out.infoEmpty = document.getElementById('pa_info').textContent;
    out.startDisabled = document.getElementById('pa_start').disabled;
    return out;
  })()`);
  assert.deepEqual(r.typeOptions, ['', 'REVERS', 'EKSPERTIZA', 'SERVISNI IZVEŠTAJ', 'OPRAVDANA']);
  assert.deepEqual(r.all, [
    '1-24/EKSPERTIZA', '2-24/REVERS', '3-25/REVERS', '3-25/SERVISNI IZVEŠTAJ', '4-25/REVERS', '4-25/OPRAVDANA',
    '5-25/EKSPERTIZA', '6-25/EKSPERTIZA', '8-26/REVERS', '8-26/EKSPERTIZA', '10-26/REVERS', '11-26/REVERS', '12-26/REVERS', '12-26/EKSPERTIZA',
  ]);
  // Excluded by default: cancelled OPRAVDANA 6-25 and unfinished EKSPERTIZA 11-26.
  assert.deepEqual(r.revers, ['2-24/REVERS', '3-25/REVERS', '4-25/REVERS', '8-26/REVERS', '10-26/REVERS', '11-26/REVERS', '12-26/REVERS']);
  assert.deepEqual(r.eksp, ['1-24/EKSPERTIZA', '5-25/EKSPERTIZA', '6-25/EKSPERTIZA', '8-26/EKSPERTIZA', '12-26/EKSPERTIZA']);
  assert.deepEqual(r.servis, ['3-25/SERVISNI IZVEŠTAJ']);
  assert.deepEqual(r.opr, ['4-25/OPRAVDANA']);
  assert.equal(r.infoOpr, 'Biće izvezeno: 1 dokument.');
  // Including cancelled documents adds 6-25 OPRAVDANA but still excludes unfinished 11-26 EKSPERTIZA.
  assert.deepEqual(r.oprWithCancelled, ['4-25/OPRAVDANA', '6-25/OPRAVDANA']);
  assert.equal(r.allWithCancelled.length, 15);
  assert.ok(!r.allWithCancelled.includes('11-26/EKSPERTIZA'));
  // Date range filters compare ISO date prefixes (UTC calendar day of vreme).
  assert.deepEqual(r.range2026, ['8-26/REVERS', '8-26/EKSPERTIZA', '10-26/REVERS', '11-26/REVERS', '12-26/REVERS', '12-26/EKSPERTIZA']);
  assert.deepEqual(r.range2025, ['3-25/REVERS', '3-25/SERVISNI IZVEŠTAJ', '4-25/REVERS', '4-25/OPRAVDANA', '5-25/EKSPERTIZA', '6-25/EKSPERTIZA']);
  assert.deepEqual(r.rangeEmpty, []);
  assert.equal(r.infoEmpty, 'Nema dokumenata za izvoz.');
  assert.equal(r.startDisabled, true);

  const safe = await page.evaluate(`(() => {
    const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
    set('pa_tip', ''); set('pa_od', ''); set('pa_do', '');
    return { safe: PA.safe('a/b:c*d?e"f<g>h|i  j'), args: PA.list().length };
  })()`);
  assert.equal(safe.safe, 'a_b_c_d_e_f_g_h_i j');
  assert.equal(safe.args, 14);
});

test('dashboard Excel rows reflect current filter/search order and per-order status columns', async () => {
  const page = app.page;
  const r = await page.evaluate(`(() => {
    const { H, rows } = excelRows();
    const pick = (r) => ({ broj: r[0], status: r[1], left: r[2], prijem: r[3], rok: r[4], zav: r[5], prodavac: r[6], korisnik: r[7], model: r[12], gar: r[21], uGar: r[22], dok: r[23], prez: r[24], ishod: r[35], odluka: r[36], serv: r[38] });
    return { Hlen: H.length, H0: H[0], Hlast: H[H.length - 1], rows: rows.map(pick) };
  })()`);
  assert.equal(r.Hlen, 39);
  assert.equal(r.H0, 'Broj naloga');
  assert.equal(r.Hlast, 'Serviser');
  assert.equal(r.rows.length, 12);
  // Spreadsheet rows follow the dashboard sort order (open orders first by deadline, then done).
  assert.deepEqual(r.rows.map((x) => x.broj), ['11-26', '10-26', '7-26', '2-24', '12-26', '9-26', '8-26', '6-25', '5-25', '4-25', '3-25', '1-24']);
  const by = (b) => r.rows.find((x) => x.broj === b);
  assert.deepEqual(by('1-24'), { broj: '1-24', status: 'Završen', left: '', prijem: '14.03.24', rok: '22.03.24', zav: '16.03.24', prodavac: 'PRODAVAC DEMO 01', korisnik: 'MARKO TESTIĆ', model: 'VARTA TEST P0 60', gar: 24, uGar: 'DA', dok: 'Ekspertiza ✓', prez: '', ishod: 'Ispravan akumulator', odluka: '', serv: 'PETAR TESTIĆ' });
  assert.deepEqual(by('2-24'), { broj: '2-24', status: 'Otvoren', left: -773, prijem: '02.11.24', rok: '10.11.24', zav: '', prodavac: 'PRODAVAC DEMO 02', korisnik: 'ANA PRIMERIĆ', model: 'EXIDE TEST P0 70 AGM', gar: 36, uGar: 'DA', dok: 'Revers', prez: '', ishod: '', odluka: '', serv: 'PETAR TESTIĆ' });
  assert.deepEqual(by('9-26'), { broj: '9-26', status: 'Zatvoren ručno', left: '', prijem: '20.03.26', rok: '28.03.26', zav: '01.04.26', prodavac: 'PRODAVAC DEMO 01', korisnik: 'MARKO TESTIĆ', model: 'EXIDE TEST P0 70 GEL', gar: 36, uGar: 'DA', dok: '', prez: '', ishod: '', odluka: '', serv: '' });
  assert.equal(by('10-26').prez, 'PREUZETO');
  assert.equal(by('12-26').prez, 'ČEKA PREUZIMANJE');
  assert.equal(by('12-26').dok, 'Revers, Ekspertiza ✓');
  assert.equal(by('12-26').ishod, 'Ispravan akumulator');
  assert.equal(by('11-26').dok, 'Revers, Ekspertiza');
  assert.equal(by('11-26').ishod, '');
  assert.equal(by('6-25').dok, 'Ekspertiza ✓, Opravdana');
  assert.equal(by('6-25').ishod, 'Eksploatacija / održavanje');
  assert.equal(by('4-25').dok, 'Revers, Opravdana ✓');
  assert.equal(by('4-25').ishod, 'Opravdana reklamacija');
  assert.equal(by('4-25').odluka, 'kapacitet');
  assert.equal(by('3-25').ishod, 'Neopravdana');
  assert.equal(by('3-25').dok, 'Revers, Izveštaj ✓');
  // Export follows dashboard filter: Otvoreni -> 4 rows, and empty search result blocks export with toast.
  const filtered = await page.evaluate(`(async () => {
    document.querySelector('#dFilters [data-k="open"]').click();
    const open = excelRows().rows.map(r => r[0]);
    document.querySelector('#dFilters [data-k="all"]').click();
    const dq = document.getElementById('dq'); dq.value = 'nema-broja'; dq.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 220));
    const before = { n: excelRows().rows.length, toast: document.getElementById('toast').textContent };
    exportExcel();
    const out = { open, emptyRows: before.n, emptyToast: document.getElementById('toast').textContent };
    dq.value = ''; dq.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 220));
    out.restored = excelRows().rows.length;
    return out;
  })()`);
  assert.deepEqual(filtered.open, ['11-26', '10-26', '7-26', '2-24']);
  assert.equal(filtered.emptyRows, 0);
  assert.equal(filtered.emptyToast, 'Nema naloga za izvoz.');
  assert.equal(filtered.restored, 12);
});
