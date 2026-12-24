// Phase 0 golden-output capture and verification for the unchanged app.
// Usage:
//   node tests/golden/capture.mjs           capture goldens into tests/golden/outputs/small
//   node tests/golden/capture.mjs --verify  re-capture in a temp dir and compare with tests/golden/manifest.json
// Never touches production data: always seeds the deterministic small fixture in a fresh temp browser profile.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../support/server.mjs';
import { BrowserSession, sleep } from '../support/browser.mjs';
import { openApp, openOrderDoc, FIXTURE_ISO } from '../support/app.mjs';
import {
  sha256, canonicalDocx, canonicalPdf, canonicalPdfZip, canonicalXlsx,
  summarizeSnapshotJson, summarizeSettingsJson,
} from '../support/canonical.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = __dirname;
const OUTPUT_DIR = path.join(GOLDEN_DIR, 'outputs', 'small');
const MANIFEST_PATH = path.join(GOLDEN_DIR, 'manifest.json');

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

function safeName(s) { return String(s).replace(/[\\/:*?"<>|]/g, '_'); }

async function captureAll(outDir) {
  await fsp.rm(outDir, { recursive: true, force: true });
  await fsp.mkdir(outDir, { recursive: true });
  const dlDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ekspertiza-p0-golden-dl-'));
  const server = await startServer({ port: 0, quiet: true });
  const browser = await new BrowserSession({}).launch();
  const outputs = [];

  const add = async ({ id, file, format, description, source, buffer, verification, extra = {} }) => {
    const dest = path.join(outDir, file);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, buffer);
    const rec = {
      id, file, format, description, source,
      bytes: buffer.length,
      sha256: sha256(buffer),
      verification,
      ...extra,
    };
    if (format === 'pdf') {
      const c = canonicalPdf(buffer);
      rec.canonicalSha256 = c.canonicalSha256;
      rec.streamContentSha256 = c.streamContentSha256;
      rec.structure = c.structure;
      delete rec.structure.streamContentSha256;
    } else if (format === 'docx') {
      const c = canonicalDocx(buffer);
      rec.canonicalDigest = c.canonicalDigest;
      rec.canonicalEntries = c.canonicalEntries;
      rec.structure = c.structure;
      delete rec.structure.documentXmlSha256;
    } else if (format === 'xlsx') {
      const c = canonicalXlsx(buffer);
      rec.canonicalDigest = c.canonicalDigest;
      rec.canonicalEntries = c.canonicalEntries;
      rec.structure = c.structure;
    } else if (format === 'pdf-zip') {
      const c = canonicalPdfZip(buffer);
      rec.canonicalDigest = c.canonicalDigest;
      rec.entries = c.entries;
      rec.structure = c.structure;
    } else if (format === 'backup-json') {
      rec.structure = summarizeSnapshotJson(buffer.toString('utf8'));
    } else if (format === 'settings-json') {
      rec.structure = summarizeSettingsJson(buffer.toString('utf8'));
    }
    outputs.push(rec);
    return rec;
  };

  try {
    const page = await openApp(browser, server, { dataset: 'small' });
    await page.setDownloadDir(dlDir);
    await page.evaluate(PRINT_HOOK);

    const download = async (trigger, timeout = 30000) => {
      const r = await page.waitForDownload(trigger, { dir: dlDir, timeout });
      const buf = await fsp.readFile(r.path);
      return { ...r, buffer: buf };
    };

    // --- Excel (dashboard export) ---
    {
      const d = await download(() => page.evaluate("document.getElementById('dXls').click(); true"));
      await add({ id: 'excel-dashboard', file: 'Nalozi-2026-12-23.xlsx', format: 'xlsx',
        description: 'Dashboard Excel export (all 39 columns, 12 small-fixture orders)',
        source: 'click #dXls -> exportExcel()', buffer: d.buffer, verification: 'xlsx',
        extra: { suggestedFilename: d.filename } });
    }

    // --- Settings export (default + with history) ---
    {
      const d = await download(() => page.evaluate("document.getElementById('bkOut').click(); true"));
      await add({ id: 'settings-default', file: 'Ekspertiza-podesavanja-2026-12-23.json', format: 'settings-json',
        description: 'Settings export (#bkOut) with default #bk_hist state',
        source: 'click #bkOut -> exportSettings()', buffer: d.buffer, verification: 'sha256',
        extra: { suggestedFilename: d.filename } });

      await page.evaluate("document.getElementById('bk_hist').checked = true; true");
      const d2 = await download(() => page.evaluate("document.getElementById('bkOut').click(); true"));
      await add({ id: 'settings-with-history', file: 'Ekspertiza-podesavanja-sa-istorijom-2026-12-23.json', format: 'settings-json',
        description: 'Settings export with #bk_hist checked (includes istorija_ekspertiza)',
        source: 'set #bk_hist=true; click #bkOut -> exportSettings()', buffer: d2.buffer, verification: 'sha256',
        extra: { suggestedFilename: d2.filename } });
      await page.evaluate("document.getElementById('bk_hist').checked = false; true");
    }

    // --- Full backups (with photos, without photos) ---
    {
      const d = await download(() => page.evaluate("document.getElementById('bkDownloadPh').click(); true"));
      await add({ id: 'backup-with-photos', file: 'Ekspertiza-v5-backup-2026-12-23.json', format: 'backup-json',
        description: 'Full IndexedDB backup including photos (#bkDownloadPh)',
        source: 'click #bkDownloadPh -> exportFullBackup(true)', buffer: d.buffer, verification: 'sha256',
        extra: { suggestedFilename: d.filename } });

      const d2 = await download(() => page.evaluate("document.getElementById('bkDownload').click(); true"));
      await add({ id: 'backup-without-photos', file: 'Ekspertiza-v5-backup-bez-fotografija-2026-12-23.json', format: 'backup-json',
        description: 'Full IndexedDB backup excluding photos (#bkDownload)',
        source: 'click #bkDownload -> exportFullBackup(false)', buffer: d2.buffer, verification: 'sha256',
        extra: { suggestedFilename: d2.filename } });
    }

    // --- Documents: print HTML golden + DOCX downloads ---
    const capturePrint = async ({ id, broj, doc, description }) => {
      await openOrderDoc(page, broj, doc);
      const base = await page.evaluate('fname()');
      await page.evaluate("window.__printCount = 0; window.__printHtml = ''; true");
      const res = await page.evaluate("(async () => { const ok = await exportDoc('pdf', true); return { ok: ok === true, toast: document.getElementById('toast').textContent }; })()");
      await page.waitFor('window.__printCount > 0', { timeout: 15000 });
      const cap = await page.evaluate("({ count: window.__printCount, html: window.__printHtml })");
      if (!res.ok || !cap.html) throw new Error(`Print capture failed for ${broj} ${doc}: ${JSON.stringify(res)}`);
      await add({ id, file: `${safeName(base)}.print.html`, format: 'print-html',
        description, source: `openOrder(${broj}, ${doc}) -> exportDoc('pdf', true) via GeneratorPDF.render; print() intercepted, captured iframe HTML`,
        buffer: Buffer.from(cap.html, 'utf8'), verification: 'sha256',
        extra: { printCalls: cap.count, suggestedFilename: `${base}.pdf` } });
      return base;
    };

    const captureDocx = async ({ id, broj, doc, description }) => {
      await openOrderDoc(page, broj, doc);
      const d = await download(() => page.evaluate("document.getElementById('bDocx').click(); true"));
      const rec = await add({ id, file: d.filename, format: 'docx', description,
        source: `openOrder(${broj}, ${doc}) -> click #bDocx -> exportDoc('docx', true)`,
        buffer: d.buffer, verification: 'docx', extra: { suggestedFilename: d.filename } });
      return rec;
    };

    await capturePrint({ id: 'pdf-print-ekspertiza-1-24', broj: '1-24', doc: 'EKSPERTIZA',
      description: 'Ekspertiza print HTML (print/Save-as-PDF route in GeneratorPDF)' });
    await capturePrint({ id: 'pdf-print-servisni-3-25', broj: '3-25', doc: 'SERVISNI IZVEŠTAJ',
      description: 'Servisni izveštaj print HTML (same GeneratorPDF sections, different decision title)' });
    await capturePrint({ id: 'pdf-print-opravdana-4-25', broj: '4-25', doc: 'OPRAVDANA',
      description: 'Opravdana reklamacija print HTML (Opravdana.toPdf + fitted page CSS)' });
    await capturePrint({ id: 'pdf-print-revers-2-24', broj: '2-24', doc: 'REVERS',
      description: 'Prijem (revers) print HTML (Revers.toHtml, PDF-only export)' });

    await captureDocx({ id: 'docx-ekspertiza-1-24', broj: '1-24', doc: 'EKSPERTIZA',
      description: 'Ekspertiza Word export (GeneratorDOCX.generate/kit)' });
    await captureDocx({ id: 'docx-servisni-3-25', broj: '3-25', doc: 'SERVISNI IZVEŠTAJ',
      description: 'Servisni izveštaj Word export (GeneratorDOCX with SERVISNI IZVEŠTAJ title)' });
    await captureDocx({ id: 'docx-opravdana-4-25', broj: '4-25', doc: 'OPRAVDANA',
      description: 'Opravdana reklamacija Word export (Opravdana.toDocx)' });

    // --- Customer notification (mail) HTML ---
    {
      await openOrderDoc(page, '1-24', 'EKSPERTIZA');
      await page.evaluate("document.getElementById('bMail').click(); true");
      await page.waitFor("document.getElementById('dMail')?.open && document.getElementById('mprev').innerHTML.length > 0", { timeout: 10000 });
      const first = await page.evaluate("({ mi: document.getElementById('mi').value, html: document.getElementById('mprev').innerHTML })");
      await add({ id: 'mail-ekspertiza-1-24-default', file: `mail-1-24-${first.mi}.html`, format: 'mail-html',
        description: 'Customer notification HTML generated by mailGen() for EKSPERTIZA 1-24 default outcome',
        source: 'openOrder(1-24, EKSPERTIZA) -> click #bMail -> #mprev.innerHTML', buffer: Buffer.from(first.html, 'utf8'),
        verification: 'sha256', extra: { outcome: first.mi } });
      await page.evaluate("(() => { const el = document.getElementById('mi'); el.value = 'uvazena'; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
      const second = await page.evaluate("({ mi: document.getElementById('mi').value, html: document.getElementById('mprev').innerHTML })");
      await add({ id: 'mail-ekspertiza-1-24-uvazena', file: 'mail-1-24-uvazena.html', format: 'mail-html',
        description: 'Customer notification HTML for EKSPERTIZA 1-24 with outcome uvazena',
        source: "set #mi='uvazena' -> #mprev.innerHTML", buffer: Buffer.from(second.html, 'utf8'),
        verification: 'sha256', extra: { outcome: second.mi } });
      await page.evaluate("document.getElementById('dMail').close(); true");

      await openOrderDoc(page, '4-25', 'OPRAVDANA');
      await page.evaluate("document.getElementById('bMail').click(); true");
      await page.waitFor("document.getElementById('dMail')?.open && document.getElementById('mprev').innerHTML.length > 0", { timeout: 10000 });
      const third = await page.evaluate("({ mi: document.getElementById('mi').value, html: document.getElementById('mprev').innerHTML })");
      await add({ id: 'mail-opravdana-4-25', file: `mail-4-25-${third.mi}.html`, format: 'mail-html',
        description: 'Customer notification HTML for OPRAVDANA 4-25 (default outcome uvazena)',
        source: 'openOrder(4-25, OPRAVDANA) -> click #bMail -> #mprev.innerHTML', buffer: Buffer.from(third.html, 'utf8'),
        verification: 'sha256', extra: { outcome: third.mi } });
      await page.evaluate("document.getElementById('dMail').close(); true");
    }

    // --- Batch vector PDF export (all non-cancelled docs, ZIP fallback) ---
    {
      await page.evaluate("showView('dash'); document.getElementById('bSet').click(); setTab('podaci'); window.showDirectoryPicker = undefined; PA.info(); true");
      await sleep(150);
      const selected = await page.evaluate('PA.list().length');
      const d = await download(() => page.evaluate("document.getElementById('pa_start').click(); true"), 120000);
      await page.waitFor('PA.finished === true', { timeout: 15000 });
      const batchState = await page.evaluate("({ log: [...document.querySelectorAll('#pa_log li')].map(x => ({ ok: x.className === 'ok', text: x.textContent })), status: document.getElementById('pa_st').textContent })");
      await add({ id: 'batch-vector-pdf-zip', file: 'PDF-izvoz-2026-12-23.zip', format: 'pdf-zip',
        description: 'Batch vector PDF export (ZIP fallback, all selected small-fixture documents)',
        source: 'Podešavanja -> Podaci -> #pa_start with showDirectoryPicker disabled -> ZipW.build',
        buffer: d.buffer, verification: 'pdf-zip',
        extra: { suggestedFilename: d.filename, selected, batchStatus: batchState.status,
          exportedOk: batchState.log.filter((x) => x.ok).length, skipped: batchState.log.filter((x) => !x.ok).length } });
      await page.evaluate("(() => { try { document.getElementById('pa_stop').click(); } catch (e) {} return true; })()");
    }

    const fixtureManifest = JSON.parse(await fsp.readFile(path.join(GOLDEN_DIR, '..', 'fixtures', 'data', 'manifest.json'), 'utf8'));
    const small = fixtureManifest.datasets.find((d) => d.kind === 'small');
    outputs.sort((a, b) => a.file.localeCompare(b.file) || a.id.localeCompare(b.id));
    const manifest = {
      schema: 'ekspertiza-phase0-golden@1',
      dataset: 'small',
      fixture: small,
      fixtureIso: FIXTURE_ISO,
      timezone: 'Europe/Belgrade',
      capturedWith: {
        browserProduct: browser.version?.product || '',
        browserJsVersion: browser.version?.jsVersion || '',
        node: process.version,
      },
      limitations: [
        'Print PDF route (GeneratorPDF.render -> iframe.print) cannot emit a file in headless automation; goldens capture the exact print-ready HTML passed to the iframe. The browser print/Save-as-PDF dialog is listed in tests/docs/MANUAL-CHECKS.md.',
        'DOCX files are not byte-identical between runs because the bundled docx library assigns random media filenames and list ids; verification compares canonicalized ZIP/XML parts (all content parts hashed) plus entries list.',
        'Vector PDFs are byte-different only in trailer /ID and CreationDate; verification compares canonicalized PDF bytes and decompressed stream content hashes, and page counts.',
        'Batch ZIP container timestamps/headers are not compared; verification compares the sorted list of PDF entries and each PDF canonical/stream hash.',
      ],
      outputs,
    };
    return manifest;
  } finally {
    await browser.close();
    await server.close();
    await fsp.rm(dlDir, { recursive: true, force: true }).catch(() => {});
  }
}

function compareManifests(golden, live) {
  const diffs = [];
  const gmap = new Map(golden.outputs.map((o) => [o.id, o]));
  const lmap = new Map(live.outputs.map((o) => [o.id, o]));
  for (const id of gmap.keys()) if (!lmap.has(id)) diffs.push(`missing output id: ${id}`);
  for (const id of lmap.keys()) if (!gmap.has(id)) diffs.push(`unexpected output id: ${id}`);
  for (const [id, g] of gmap) {
    const l = lmap.get(id);
    if (!l) continue;
    const fail = (msg) => diffs.push(`${id} (${g.file}): ${msg}`);
    if (g.file !== l.file) fail(`filename ${g.file} != ${l.file}`);
    if (g.format !== l.format) fail(`format ${g.format} != ${l.format}`);
    if (g.verification === 'sha256') {
      if (g.sha256 !== l.sha256 || g.bytes !== l.bytes) fail(`exact bytes differ (sha ${g.sha256.slice(0, 16)} vs ${l.sha256.slice(0, 16)}, bytes ${g.bytes} vs ${l.bytes})`);
    } else if (g.verification === 'docx') {
      if (g.canonicalDigest !== l.canonicalDigest) {
        const ge = new Map((g.canonicalEntries || []).map((e) => [e.name, e.sha256]));
        const le = new Map((l.canonicalEntries || []).map((e) => [e.name, e.sha256]));
        const changed = [...new Set([...ge.keys(), ...le.keys()])].filter((n) => ge.get(n) !== le.get(n));
        fail(`canonical DOCX content differs in parts: ${changed.join(', ') || '(digest only)'}`);
      }
    } else if (g.verification === 'xlsx') {
      if (g.sha256 !== l.sha256) fail(`XLSX bytes differ (sha ${g.sha256.slice(0, 16)} vs ${l.sha256.slice(0, 16)})`);
      if (g.canonicalDigest !== l.canonicalDigest) fail('XLSX canonical parts differ');
    } else if (g.verification === 'pdf-zip') {
      if (g.canonicalDigest !== l.canonicalDigest) {
        const gnames = (g.entries || []).map((e) => e.name);
        const lnames = (l.entries || []).map((e) => e.name);
        const changed = (g.entries || []).filter((e) => {
          const m = (l.entries || []).find((x) => x.name === e.name);
          return !m || m.canonicalSha256 !== e.canonicalSha256 || m.streamContentSha256 !== e.streamContentSha256;
        }).map((e) => e.name);
        fail(`batch PDF entries differ: ${changed.join(', ') || 'entry names differ'} (names ${gnames.length} vs ${lnames.length})`);
      }
    } else {
      fail(`unknown verification mode ${g.verification}`);
    }
    if ((g.format === 'pdf-zip' || g.format === 'docx' || g.format === 'xlsx') && JSON.stringify(g.structure) !== JSON.stringify(l.structure)) {
      fail(`structure differs: ${JSON.stringify(g.structure)} != ${JSON.stringify(l.structure)}`);
    }
  }
  return diffs;
}

const isVerify = process.argv.includes('--verify');
if (isVerify) {
  const golden = JSON.parse(await fsp.readFile(MANIFEST_PATH, 'utf8'));
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ekspertiza-p0-golden-verify-'));
  try {
    const live = await captureAll(tmp);
    const diffs = compareManifests(golden, live);
    if (diffs.length) {
      console.error(`GOLDEN VERIFY FAILED (${diffs.length} difference${diffs.length === 1 ? '' : 's'}):`);
      for (const d of diffs) console.error(' - ' + d);
      process.exitCode = 1;
    } else {
      console.log(`GOLDEN VERIFY OK: ${live.outputs.length} outputs match tests/golden/manifest.json (${live.outputs.filter((o) => o.verification === 'sha256' || o.verification === 'xlsx').length} byte-exact, ${live.outputs.filter((o) => o.verification === 'docx' || o.verification === 'pdf-zip').length} canonicalized binary comparisons).`);
    }
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
} else {
  const manifest = await captureAll(OUTPUT_DIR);
  await fsp.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Captured ${manifest.outputs.length} golden outputs to ${path.relative(process.cwd(), OUTPUT_DIR)}`);
  for (const o of manifest.outputs) console.log(`  ${o.id.padEnd(32)} ${String(o.bytes).padStart(9)} B  ${o.file}`);
  console.log(`Manifest: ${path.relative(process.cwd(), MANIFEST_PATH)}`);
}
