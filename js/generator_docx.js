/* Generator Word dokumenta.
   - Svi tekstovi i granice dolaze iz data/dokument_tekstovi.js (DOCUMENT_TEXTS_ACTIVE).
   - collect()  : čita formu i vraća običan objekat (jedino mesto koje dira DOM)
   - build()    : pravi dokument iz tog objekta (bez DOM-a, može se testirati)
   - SEKCIJE    : jedna funkcija po sekciji; redosled je u DOCUMENT_TEXTS_ACTIVE.redosled */
const GeneratorDOCX = {
    logo: '',   // PNG data URL (postavlja app.js pre izvoza); isti logo kao u PDF-u

    collect() {
        const $ = (id) => document.getElementById(id);
        const v = (id) => ($(id)?.value || "").trim();
        const num = (s) => parseFloat(String(s).replace(',', '.'));
        const P = DOCUMENT_TEXTS_ACTIVE.parametri;
        const cca = v('f_cca');
        const ah = v('f_ah');
        const nominal = num(ah);
        const grid = (id) => Array.from(document.querySelectorAll(`#${id} input`)).map(i => i.value.trim());

        return {
            tipDokumenta: window.CURRENT_DOC === 'SERVISNI IZVEŠTAJ' ? 'SERVISNI IZVEŠTAJ' : 'EKSPERTIZA',
            brojEkspertize: v('f_id_br'),
            naziv: v('s_naziv'), adresa: v('s_adresa'), mesto: v('s_mesto'), tel: v('s_tel'), email: v('s_email'),
            datum: new Date().toLocaleDateString('sr-RS'),
            serviser: ($('active-serviser-name')?.textContent || "").trim(),
            prodavacIme: v('f_prodavac'), korisnikIme: v('f_korisnik'), adresaKorisnika: v('f_adresa'), mestoKorisnika: v('f_mesto_korisnika'), emailKorisnika: v('f_email'), telefonKorisnika: v('f_telefon'),
            korisnik: [v('f_korisnik'), v('f_mesto_korisnika')].filter(Boolean).join(", "),
            model: v('f_model'),
            ah,
            spec: [v('f_v') ? `${v('f_v')}V` : '', ah ? `${ah}Ah` : '', cca ? `${cca}A` : ''].filter(Boolean).join(' '),
            serijski: v('f_serijski'),
            dProizvodnja: v('f_d_proizvodnja'), dProdaja: v('f_d_prodaja'), dPrijem: v('f_d_prijem'), garancija: v('f_garancija'),
            eksploatacija: $('show-age')?.checked ? ($('starost_text')?.dataset.raw || "") : "",
            uPrijem: v('t_u_prijem'), uDopuna: v('t_u_posle_dopune'),
            tStruja: v('t_struja_testa'), tUOpt: v('t_u_opterecenje'),
            tStrujaPraznjenja: v('t_struja_praznjenja'),
            strujaC20: nominal > 0 ? (nominal / 20).toFixed(2).replace('.', ',') : "",
            tAh: v('t_izmereno_ah'), tPct: v('t_izmereno_procenat'), tC20: v('t_preracunato_c20'),
            mKat: v('f_m_kat'), mIzm: v('f_m_izm'), mDiff: v('f_m_diff'),
            gustinaPrijem: grid('grid_prijem'), gustinaDopuna: grid('grid_dopuna'), boje: grid('grid_boja'),
            misljenje: v('m_misljenje'), zakljucak: v('m_zakljucak'),
            peukertK: P.peukertK, minNaponTesta: String(P.minNaponTesta).replace('.', ',')
        };
    },

    fill(tpl, d) {
        return String(tpl).replace(/\{(\w+)\}/g, (_, k) => (d[k] !== undefined && d[k] !== null ? d[k] : ""));
    },

    kit(docx, T) {
        const S = T.izgled, Z = S.velicine, font = S.font;
        const none = { style: docx.BorderStyle.NONE };
        const thin = { style: docx.BorderStyle.SINGLE, size: 2, color: "000000" };
        const run = (text, o = {}) => new docx.TextRun({ text, font, size: Z.osnovna, ...o });

        // "Tekst **podebljano**\nnovi red" -> niz TextRun
        const rich = (text, o = {}) => {
            const out = [];
            String(text).split('\n').forEach((line, li) => {
                let br = li > 0; // novi red ostaje i kad linija počinje podebljanim tekstom
                line.split(/\*\*(.+?)\*\*/).forEach((part, i) => {
                    if (part === "") return;
                    out.push(run(part, { size: Z.srednja, ...o, bold: i % 2 ? true : o.bold, break: br ? 1 : undefined }));
                    br = false;
                });
            });
            return out;
        };
        const para = (children, o = {}) => new docx.Paragraph({ ...o, children, spacing: { line: S.razmakRedova, ...(o.spacing || {}) } });
        const title = (text, after = 110) => para([run(text, { bold: true, size: Z.srednja })], { spacing: { after } });
        const device = (text) => para([run(text, { italic: true })], { spacing: { after: 70 } });
        const gap = () => para([run("")], { spacing: { before: 30, after: 30 } });

        // Sekcija = tabela sa jednom ćelijom (da se ne cepa između strana)
        const block = (content, topPadding = 600) => new docx.Table({
            width: { size: 100, type: docx.WidthType.PERCENTAGE },
            borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
            rows: [new docx.TableRow({ cantSplit: true, children: [new docx.TableCell({
                borders: none, padding: { top: topPadding, bottom: 300, left: 0, right: 0 }, children: content })] })]
        });

        const pad = { top: 90, bottom: 90, left: 80, right: 80 };
        const fieldCell = (label, value, o = {}) => new docx.TableCell({
            padding: pad, columnSpan: o.span, borders: { top: o.top ? thin : undefined, bottom: thin, left: none, right: none },
            children: [para([run(label, { size: Z.oznaka }), run(value, { bold: true, size: Z.srednja, break: 1, color: o.color })])]
        });
        return { run, rich, para, title, device, gap, block, fieldCell, none, thin, Z, font };
    },

    poljaKorisnika(d, T) {
        return [['PRODAVAC:', d.prodavacIme], [T.oznake.korisnik, d.korisnikIme], ['ADRESA:', d.adresaKorisnika], ['MESTO:', d.mestoKorisnika], ['E-MAIL:', d.emailKorisnika], ['Telefon:', d.telefonKorisnika]].filter(x => String(x[1] ?? '').trim());
    },
    poljaAkumulatora(d, T) {
        const L = T.oznake;
        const fields = [
            [L.model, d.model], [L.specifikacija, d.spec], [L.garancija, d.garancija ? `${d.garancija} meseci` : ''],
            [L.serijski, d.serijski], [L.proizvodnja, d.dProizvodnja], [L.prodaja, d.dProdaja],
            [L.prijem, d.dPrijem], [L.eksploatacija, d.eksploatacija],
            [L.masa, (d.mKat || d.mIzm) ? `${d.mKat || '—'} / ${d.mIzm || '—'} kg` : '']
        ].filter(x => String(x[1] ?? '').trim());
        if (d.mDiff && (d.mKat || d.mIzm)) {
            const bad = parseFloat(String(d.mDiff).replace(',', '.')) > T.parametri.gubitakMaseUpozorenjePct;
            fields.push([L.gubitakMase, d.mDiff, { color: bad ? 'C0392B' : '000000' }]);
        }
        return fields;
    },
    /* ---------- Word izgled: prati PDF (GeneratorPDF) — iste boje, grupe, okviri, zaglavlje i podnožje ---------- */
    C: { navy: '1F3A5F', orange: 'E8710A', text: '1B2430', muted: '6B7785', line: 'D5DAE0', soft: 'F3F6FA' },
    W: 10319,                       // širina sadržaja: 182 mm (kao u PDF-u), u twip-ovima
    mm: (x) => Math.round(x * 56.693),
    lab(s) { s = String(s).replace(/:\s*$/, '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); },

    // grupe podataka kao u PDF-u: levo Korisnik + Akumulator, desno Identifikacija + Podaci o reklamaciji
    grupe(d, T) {
        const L = T.oznake, svi = this.poljaAkumulatora(d, T), kor = this.poljaKorisnika(d, T);
        const ident = [L.serijski, L.proizvodnja], rekl = [L.garancija, L.prodaja, L.prijem, L.eksploatacija];
        return {
            levo: [[T.grupe.korisnik, kor], [T.grupe.akumulator, svi.filter(f => !ident.includes(f[0]) && !rekl.includes(f[0]))]],
            desno: [[T.grupe.identifikacija, svi.filter(f => ident.includes(f[0]))], [T.grupe.reklamacija, svi.filter(f => rekl.includes(f[0]))]]
        };
    },

    kit(docx, T) {
        const G = this, C = G.C, W = G.W, Z = T.izgled.velicine, font = T.izgled.fontWord || 'Segoe UI';
        const B = docx.BorderStyle, DXA = docx.WidthType.DXA;
        const none = { style: B.NONE, size: 0, color: 'FFFFFF' };
        const noB = { top: none, bottom: none, left: none, right: none };
        const ln = (color, sz = 6, space = 0) => ({ style: B.SINGLE, size: sz, color, space });
        const r = (text, o = {}) => new docx.TextRun({ text: String(text ?? ''), font, size: Math.round((o.pt || 9.5) * 2), bold: o.bold, italics: o.it,
            color: o.color || C.text, characterSpacing: o.sp, break: o.br, underline: o.u ? {} : undefined });
        const p = (children, o = {}) => new docx.Paragraph({ children, alignment: o.al, keepNext: o.kn, keepLines: true, border: o.border, indent: o.ind,
            spacing: { before: o.b || 0, after: o.a || 0, line: Math.round((o.pt || 9.5) * (o.lh || 1.4) * 20), lineRule: docx.LineRuleType.EXACTLY } });
        const gap = (tw) => new docx.Paragraph({ children: [], spacing: { before: 0, after: 0, line: Math.max(20, Math.round(tw)), lineRule: docx.LineRuleType.EXACTLY } });
        const cell = (children, o = {}) => new docx.TableCell({ width: o.w ? { size: o.w, type: DXA } : undefined, columnSpan: o.span, verticalAlign: o.va,
            shading: o.fill ? { type: docx.ShadingType.CLEAR, fill: o.fill, color: 'auto' } : undefined,
            margins: o.m || { top: 0, bottom: 0, left: 0, right: 0 }, borders: o.borders || noB, children });
        const table = (rows, o = {}) => new docx.Table({ width: { size: o.w || W, type: DXA }, columnWidths: o.cols, layout: docx.TableLayoutType.FIXED, alignment: o.al,
            margins: { top: 0, bottom: 0, left: 0, right: 0 }, borders: { ...noB, insideHorizontal: none, insideVertical: none, ...(o.borders || {}) }, float: o.float, rows });
        const row = (cells, o = {}) => new docx.TableRow({ cantSplit: true, height: o.h ? { value: o.h, rule: docx.HeightRule.ATLEAST } : undefined, children: cells });
        // okvir: tabela sa jednom ćelijom (naslov, zaključak, odluka)
        const box = (o, children) => [table([row([cell(children, { fill: o.fill, borders: o.borders, m: o.m, w: o.w || W })])], { cols: [o.w || W], al: o.al, w: o.w }), gap(20)];

        // "Tekst **podebljano**" -> TextRun[]
        const rich = (text, o = {}) => { const out = []; String(text).split('\n').forEach((line, li) => { let br = li > 0;
            line.split(/\*\*(.+?)\*\*/).forEach((part, i) => { if (part === '') return; out.push(r(part, { ...o, bold: i % 2 ? true : o.bold, br: br ? 1 : undefined })); br = false; }); }); return out; };
        let br = 0;
        const sek = (naslov) => [p([r(++br + '.', { pt: 10.5, bold: true, color: C.orange }), r('   ' + naslov, { pt: 10.5, bold: true, color: C.navy, sp: 6 })],
            { b: 210, a: 90, kn: true, lh: 1.2, pt: 10.5, border: { bottom: ln(C.line, 6, 3) } })];
        const device = (t) => t ? [p([r(t, { pt: 7.5, it: true, color: C.muted })], { a: 75, kn: true, lh: 1.4, pt: 7.5 })] : [];
        // red merenja: "• oznaka: **rezultat**" — oznaka običnim, rezultat podebljanim slovima
        const mer = (text) => String(text).split('\n').filter(l => l.trim()).map(l => {
            const m = /^(•\s*)?(.*)$/.exec(l), b = m[2], runs = [];
            if (m[1]) runs.push(r('• ', { bold: true, color: C.orange }));
            if (b.includes('**')) runs.push(...rich(b));
            else { const i = b.indexOf(': '); if (i > 0) runs.push(r(b.slice(0, i + 1) + ' '), r(b.slice(i + 2), { bold: true, color: C.navy })); else runs.push(r(b)); }
            return p(runs, { b: 15, a: 15, lh: 1.5 });
        });
        // tabela sa zaglavljem (elektrolit); stil(r, c, tekst) -> { fill, color, bold, u, bg }
        const grid = (m, stil, lastGray) => {
            const n = m[0].length, first = Math.round(W * 1.3 / (n + 0.3)), rest = Math.floor((W - first) / (n - 1)), cols = [first, ...Array(n - 1).fill(rest)];
            cols[n - 1] += W - cols.reduce((a, b) => a + b, 0);
            return table(m.map((rw, ri) => row(rw.map((t, ci) => { const s = stil(ri, ci, t) || {};
                return cell([p([r(t, { pt: 9, bold: s.bold, color: s.color, u: s.u })], { al: ci ? docx.AlignmentType.CENTER : docx.AlignmentType.LEFT, lh: 1.2, pt: 9 })],
                    { w: cols[ci], fill: s.fill, va: docx.VerticalAlign.CENTER, m: { top: 75, bottom: 75, left: ci ? 45 : 90, right: 45 }, borders: { ...noB, bottom: ln(ri === 0 ? C.navy : C.line, 6) } }); }))),
                { cols, borders: { top: ln(C.navy, 6) } });
        };
        const tag = (t) => p([r(t, { pt: 8.5, bold: true, color: C.navy, sp: 8 })], { b: 150, a: 60, kn: true, lh: 1.2, pt: 8.5 });
        const naslovBox = (t) => box({ fill: C.soft, borders: { ...noB, left: ln(C.orange, 24), bottom: ln(C.line, 6) }, m: { top: 90, bottom: 90, left: 180, right: 120 } },
            [p([r(t, { pt: 16, bold: true, color: C.navy, sp: 12 })], { lh: 1.2, pt: 16 })]).concat([gap(150)]);
        // kutija sa odlukom: oznaka, glavna linija i (opciono) uokvirene dodatne linije
        const odlukaBox = (oznaka, glavna, ostale) => {
            const pill = (t) => { const w = Math.min(W - 800, t.length * 135 + 500);
                return [table([row([cell([p([r(t, { pt: 9.5, bold: true, color: 'B85600', sp: 16 })], { al: docx.AlignmentType.CENTER, lh: 1.4, pt: 9.5 })],
                    { w, m: { top: 30, bottom: 30, left: 150, right: 150 }, borders: { top: ln(C.orange), bottom: ln(C.orange), left: ln(C.orange), right: ln(C.orange) } })])],
                    { cols: [w], w, al: docx.AlignmentType.CENTER }), gap(90)]; };
            return [gap(210), ...box({ borders: { top: ln(C.navy, 24), bottom: ln(C.navy), left: ln(C.navy), right: ln(C.navy) }, m: { top: 165, bottom: 120, left: 210, right: 210 } }, [
                p([r(String(oznaka).replace(/:\s*$/, '').toUpperCase(), { pt: 7.5, bold: true, color: C.muted, sp: 20 })], { al: docx.AlignmentType.CENTER, a: 90, lh: 1.2, pt: 7.5 }),
                p([r(glavna, { pt: 15, bold: true, color: C.navy, sp: 8 })], { al: docx.AlignmentType.CENTER, a: 60, lh: 1.3, pt: 15 }),
                ...ostale.flatMap(pill)]), gap(90)];
        };
        // blok sa potpisima (isti raspored kao GeneratorPDF.potpisi). left: tekst sa \n; items: [{label, name, img}]
        const potpisi = (left, items, o = {}) => {
            const cw = G.mm(o.kolona || 62), anySig = items.some(x => x.img), box_ = G.mm(anySig ? (o.visinaSig || 15) : (o.visinaPrazno || 11)), rows = [];
            const col = (x) => cell([
                x.img ? new docx.Paragraph({ alignment: docx.AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children: [new docx.ImageRun({ data: G.imgBytes(x.img), type: 'png',
                    transformation: { width: Math.round((o.sirinaSig || 30) * 3.7795), height: Math.round((o.visinaSig || 15) * 3.7795) } })] }) : gap(box_),
                p([x.label ? r(x.label, { pt: 8, color: C.muted }) : r(x.name || ' ', { pt: 9, bold: true })], { al: docx.AlignmentType.CENTER, b: 45, lh: 1.25, pt: x.label ? 8 : 9, border: { top: ln(C.text, 6, 0) } }),
                ...(x.label ? [p([r(x.name || ' ', { pt: 9, bold: true })], { al: docx.AlignmentType.CENTER, lh: 1.25, pt: 9 })] : [])],
                { w: cw, va: docx.VerticalAlign.BOTTOM });
            const lw = W - cw * items.length;
            rows.push(row([cell([p(left, { lh: 1.5, pt: 9 })], { w: lw, va: docx.VerticalAlign.BOTTOM }), ...items.map(col)], {}));
            return table(rows, { cols: [lw, ...items.map(() => cw)], borders: o.bare ? {} : { top: ln(C.navy, 6) }, float: o.float });
        };
        return { r, p, gap, cell, table, row, box, rich, sek, device, mer, grid, tag, naslovBox, odlukaBox, potpisi, ln, none, noB, C, W, Z, font, fill: G.fill,
            resetSek() { br = 0; } };
    },

    // zaglavlje (logo + naziv servisa + linije) i podnožje (broj strane) kao u PDF-u
    okvir(docx, T, k, d, footerText) {
        const C = this.C, W = this.W, mm = this.mm, logo = this.logo;
        let logoCell = null, lw = 0;
        if (logo) {
            try {
                const bytes = this.imgBytes(logo), isPng = bytes[1] === 0x50;
                let w = 1, h = 1;
                if (isPng) { w = (bytes[16] << 24 | bytes[17] << 16 | bytes[18] << 8 | bytes[19]) >>> 0; h = (bytes[20] << 24 | bytes[21] << 16 | bytes[22] << 8 | bytes[23]) >>> 0; }
                const hpx = Math.round(14 * 3.7795), wpx = Math.max(1, Math.round(hpx * w / h));
                logoCell = new docx.Paragraph({ spacing: { before: 0, after: 0 }, children: [new docx.ImageRun({ data: bytes, type: isPng ? 'png' : 'jpg', transformation: { width: wpx, height: hpx } })] });
                lw = mm(17);
            } catch (e) { console.warn('Logo za Word nije učitan:', e); }
        }
        const tl = T.zaglavlje.map(l => this.fill(l, d));
        const text = [k.p([k.r(d.naziv, { pt: 14, bold: true, color: C.navy, sp: 6 })], { lh: 1.2, pt: 14 }),
            ...tl.map(l => k.p([k.r(l, { pt: 8, color: C.muted })], { lh: 1.45, pt: 8 }))];
        const c0 = lw || 0, orangeW = mm(30);
        const cols = c0 ? [c0, orangeW - c0 > 0 ? orangeW - c0 : 1, W - Math.max(orangeW, c0 + 1)] : [orangeW, W - orangeW];
        const header = new docx.Header({ children: [
            k.table(c0
                ? [k.row([k.cell([logoCell], { w: cols[0] }), k.cell(text, { w: cols[1] + cols[2], span: 2 })]),
                   k.row([k.cell([k.gap(40)], { w: cols[0] + cols[1], span: 2, borders: { ...k.noB, bottom: k.ln(C.orange, 8) } }), k.cell([k.gap(40)], { w: cols[2], borders: { ...k.noB, bottom: k.ln(C.navy, 4) } })], { h: 40 })]
                : [k.row([k.cell(text, { w: W, span: 2 })]),
                   k.row([k.cell([k.gap(40)], { w: cols[0], borders: { ...k.noB, bottom: k.ln(C.orange, 8) } }), k.cell([k.gap(40)], { w: cols[1], borders: { ...k.noB, bottom: k.ln(C.navy, 4) } })], { h: 40 })],
                { cols: c0 ? cols : cols }),
            k.gap(20)] });
        const footer = new docx.Footer({ children: [new docx.Paragraph({ alignment: 'center', style: 'foot', border: { top: k.ln(C.line, 6, 4) }, spacing: { before: 60 }, children: [
            k.r(footerText, { pt: 7, color: C.muted }),
            new docx.TextRun({ children: [docx.PageNumber.CURRENT], font: k.font, size: 14, color: C.muted }), k.r(' / ', { pt: 7, color: C.muted }),
            new docx.TextRun({ children: [docx.PageNumber.TOTAL_PAGES], font: k.font, size: 14, color: C.muted })] })] });
        const hh = (logo && lw ? 16.5 : (6 + tl.length * 4.2)) + 2.6, top = mm(8 + hh + 4), side = Math.round((11906 - W) / 2);
        const page = { size: { width: 11906, height: 16838 }, margin: { top, bottom: mm(17), left: side, right: side, header: mm(8), footer: mm(6) } };
        return { header, footer, page };
    },

    SEKCIJE: {
        naslov: (d, T, k) => k.naslovBox(k.fill(T.naslov, d)),

        korisnik: (d, T, k, docx) => {
            const g = GeneratorDOCX.grupe(d, T), W = k.W, C = k.C, mm = GeneratorDOCX.mm;
            const strana = (grupe) => { const rows = []; grupe.forEach(([naslov, f]) => { if (!f.length) return; if (rows.length) rows.push({ gap: 1 });
                rows.push({ head: naslov }); f.forEach(([label, value, o], i) => rows.push({ label, value, color: o?.color, only: label === T.oznake.korisnik && i === 0 })); }); return rows; };
            const L = strana(g.levo), R = strana(g.desno);
            if (!L.length && !R.length) return [];
            const half = Math.floor(W * 0.49), mid = W - half * 2, lab = Math.round(half * 0.42), val = half - lab, cols = [lab, val, mid, lab, half - lab];
            const bd = { ...k.noB, bottom: k.ln(C.line, 6) };
            const side = (x, w1, w2) => {
                if (!x) return [k.cell([k.gap(20)], { w: w1 + w2, span: 2 })];
                if (x.gap) return [k.cell([k.gap(135)], { w: w1 + w2, span: 2 })];
                if (x.head) return [k.cell([k.p([k.r(String(x.head).toUpperCase(), { pt: 7.5, bold: true, color: C.navy, sp: 16 })], { lh: 1.2, pt: 7.5 })],
                    { w: w1 + w2, span: 2, m: { top: 0, bottom: 30, left: 0, right: 0 }, borders: { ...k.noB, bottom: k.ln(C.navy, 6) } })];
                const v = k.r(x.value, { pt: 9.5, bold: true, color: x.color && x.color !== '000000' ? x.color : undefined });
                if (x.only) return [k.cell([k.p([v], { lh: 1.3, pt: 9.5 })], { w: w1 + w2, span: 2, m: { top: 45, bottom: 45, left: 0, right: 0 }, borders: bd })];
                return [k.cell([k.p([k.r(GeneratorDOCX.lab(x.label), { pt: 7.5, color: C.muted })], { lh: 1.3, pt: 7.5 })], { w: w1, m: { top: 45, bottom: 45, left: 0, right: 90 }, borders: bd }),
                    k.cell([k.p([v], { lh: 1.3, pt: 9.5 })], { w: w2, m: { top: 45, bottom: 45, left: 0, right: 0 }, borders: bd })];
            };
            const n = Math.max(L.length, R.length), rows = [];
            for (let i = 0; i < n; i++) rows.push(k.row([...side(L[i], cols[0], cols[1]), k.cell([k.gap(20)], { w: cols[2] }), ...side(R[i], cols[3], cols[4])]));
            return [k.table(rows, { cols }), k.gap(135)];
        },

        akumulator: () => [],

        prijem: (d, T, k) => {
            const t = T.stanjePriPrijemu;
            return [...k.sek(t.naslov), ...k.mer(k.fill(t.naponPrijem, d)),
                ...(d.uDopuna ? [k.p([k.r(t.dopunaObavestenje, { pt: 8, it: true, color: k.C.muted })], { b: 90, a: 30, pt: 8 }), ...k.mer(k.fill(t.naponDopuna, d))] : [])];
        },

        opterecenje: (d, T, k) => {
            if (!d.tUOpt) return [];
            const t = T.testOpterecenja, vars = { ...d, uPocetni: d.uDopuna || d.uPrijem };
            return [...k.sek(t.naslov), ...k.device(k.fill(t.uredjaj, d)), ...k.mer(t.stavke.map(s => k.fill(s, vars)).join('\n'))];
        },

        kapacitet: (d, T, k) => {
            const c = GeneratorDOCX.kapacitetTekst(d, T), t = T.testKapaciteta;
            if (!c) return [];
            return [...k.sek(t.naslov), ...k.device(t.uredjaj), ...k.mer(c.linije.join('\n')),
                ...(c.napomena ? [k.p([k.r(c.napomena, { pt: T.izgled.velicine.napomena / 2, it: true, color: k.C.muted })], { b: 105, lh: 1.45, pt: T.izgled.velicine.napomena / 2, ind: { left: 160 }, border: { left: k.ln(k.C.line, 12, 6) } })] : [])];
        },

        elektrolit: (d, T, k) => {
            const t = T.elektrolit, bad = T.parametri.losaBojaElektrolita, C = k.C;
            const tabela = (vals, naslov) => {
                if (!vals.some(x => x)) return [];
                const m = [[t.redCelija, ...vals.map((_, i) => String(i + 1))], [t.redGustina, ...vals.map(x => x || T.oznake.prazno)],
                    [t.redBoja, ...vals.map((_, i) => (d.boje[i] || '/').toUpperCase())]];
                return [k.tag(String(naslov).toUpperCase()), k.grid(m, (ri, ci, tx) => {
                    if (ri === 0) return { fill: C.navy, color: 'FFFFFF', bold: true };
                    if (ri === 1) return ci ? { bold: true } : { bold: true, color: C.muted };
                    return ci ? { fill: C.soft, bold: bad.some(x => tx.includes(x)), u: bad.some(x => tx.includes(x)) } : { fill: C.soft, bold: true, color: C.muted };
                })];
            };
            const a = tabela(d.gustinaPrijem, t.prijem), b = tabela(d.gustinaDopuna, t.dopuna);
            if (!a.length && !b.length) return [];
            return [...k.sek(t.naslov), ...a, ...b];
        },

        misljenje: (d, T, k) => [...k.sek(T.misljenje.naslov), ...(String(d.misljenje ?? '').trim() ? [
            k.p([k.r('MIŠLJENJE', { pt: 7.5, bold: true, color: k.C.muted, sp: 16 })], { b: 30, a: 60, kn: true, lh: 1.2, pt: 7.5 }),
            k.p(String(d.misljenje).split('\n').map((l, i) => k.r(l, { br: i ? 1 : undefined })), { lh: 1.55, pt: 9.5, ind: { left: 180 }, border: { left: k.ln(k.C.line, 12, 6) } })] : [])],

        zakljucak: (d, T, k) => [k.gap(60), ...k.box({ fill: k.C.soft, borders: { ...k.noB, left: k.ln(k.C.orange, 24) }, m: { top: 105, bottom: 120, left: 165, right: 165 } }, [
            k.p([k.r(T.zakljucak.oznaka.trim(), { pt: 7.5, bold: true, color: k.C.navy, sp: 18 })], { a: 30, lh: 1.2, pt: 7.5 }),
            k.p([k.r(d.zakljucak, { pt: 10.5, bold: true })], { lh: 1.4, pt: 10.5 })]), k.gap(90)],

        odluka: (d, T, k) => {
            const o = T.odluka?.[d.tipDokumenta];
            if (!o) return [];
            const [glavna, ...ostale] = o.linije;
            return k.odlukaBox(o.naslov, glavna.tekst, ostale.map(l => l.tekst));
        },

        pravnoObavestenje: (d, T, k) => {
            const t = T.pravnoObavestenje;
            if (!t) return [];
            return [k.p([k.r(t.naslov.trim(), { pt: 7.5, bold: true, color: k.C.muted })], { b: 90, a: 30, kn: true, lh: 1.3, pt: 7.5, border: { top: k.ln(k.C.line, 6, 6) } }),
                k.p([k.r(t.tekst, { pt: 8, color: '3A4450' })], { a: 120, lh: 1.45, pt: 8 })];
        }
    },

    build(d, docx, T = DOCUMENT_TEXTS_ACTIVE) {
        const k = this.kit(docx, T);
        k.fill = this.fill;
        const children = T.redosled.flatMap(name => {
            const fn = this.SEKCIJE[name];
            if (!fn) { console.warn("Nepoznata sekcija u 'redosled':", name); return []; }
            return fn(d, T, k, docx);
        });
        // podnožje sa potpisom servisera: na dnu poslednje strane (kao u PDF-u)
        children.push(k.gap(120), k.potpisi(k.rich(this.fill(T.podnozje.mesto, d), { pt: 9 }),
            [{ name: this.fill(T.podnozje.potpis, d), img: d.potpisSlika }],
            { kolona: 66, sirinaSig: 34, visinaSig: 17, visinaPrazno: 10,
              float: { horizontalAnchor: docx.TableAnchorType.MARGIN, verticalAnchor: docx.TableAnchorType.MARGIN, relativeHorizontalPosition: docx.RelativeHorizontalPosition.LEFT,
                       relativeVerticalPosition: docx.RelativeVerticalPosition.BOTTOM, overlap: docx.OverlapType.NEVER } }), k.gap(20));
        const ok = this.okvir(docx, T, k, d, this.fill(T.podnozje.stranica, d));
        return new docx.Document({
            styles: { default: { document: { run: { font: k.font, size: 19, color: this.C.text } } }, paragraphStyles: [{ id: 'foot', name: 'foot', run: { font: k.font, size: 14, color: this.C.muted } }] },
            sections: [{ properties: { page: ok.page }, headers: { default: ok.header }, footers: { default: ok.footer }, children }]
        });
    },

    kapacitetTekst(d, T) {
        if (!d.tAh && !d.tPct) return null;
        const t = T.testKapaciteta, n = (x) => parseFloat(String(x).replace(',', '.')), L = [this.fill(t.nominalni, d)];
        let napomena = "";
        if (d.tStrujaPraznjenja && d.tAh) {
            L.push(this.fill(t.izmereno, d), this.fill(t.rezultat, d));
            if (n(d.tStrujaPraznjenja) > n(d.strujaC20)) napomena = this.fill(t.napomenaPeukert, d);
        } else L.push(this.fill(t.samoProcenat, d), this.fill(t.samoProcenatC20, d));
        return { linije: L, napomena };
    },

    imeFajla(d, T = DOCUMENT_TEXTS_ACTIVE) {
        const tip = d.tipDokumenta.replace(/\s/g, '-').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        return this.fill(T.imeFajla, { ...d, tipDokumenta: tip }).replace(/\//g, '-') + ".docx";
    },

    async generate() {
        const d = this.collect();
        const doc = this.build(d, docx);
        saveAs(await docx.Packer.toBlob(doc), this.imeFajla(d));
    }
};
if (typeof module !== 'undefined') module.exports = GeneratorDOCX;
