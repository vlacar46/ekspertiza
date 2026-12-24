/* Dokument "Opravdana reklamacija": model dokumenta + Word/PDF izvoz (forma je u index.html/app.js).
   Tekstovi: DOCUMENT_TEXTS_ACTIVE.opravdana (data/dokument_tekstovi.js). */
const Opravdana = {
    T: () => DOCUMENT_TEXTS_ACTIVE.opravdana,

    model(d) {
        const T = this.T(), L = T.oznake, E = T.elektrolit, S = T.test, K = T.kapacitet, kap = d.rezim === 'KAPACITET', fill = GeneratorDOCX.fill;
        const e = (x) => x || '/', u = (x, s) => x ? `${x} ${s}` : '/', lim = String(T.granicaNapona).replace('.', ','), up = (x) => x.toUpperCase() + ':';
        const n = d.n || d.gustine.length, idx = Array.from({ length: n }, (_, i) => i);
        const rim = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
        const razlog = d.odluka ? fill(T.odluke[d.odluka], { celija: d.losa >= 0 ? (rim[d.losa] || String(d.losa + 1)) : '' }).trim() : '';
        const spec = [d.v && d.v + 'V', d.ah && d.ah + 'Ah'].filter(Boolean).join(' ');
        const brojevi = [E.celija, ...idx.map(i => String(i + 1))], stanje = [E.stanje, ...idx.map(i => i === d.losa ? E.losa : E.ok)];
        // AGM nema tečni elektrolit: nema gustine ni boje, samo stanje ćelija
        const grid = d.agm ? [brojevi, stanje] : [brojevi, [E.gustina, ...d.gustine.map(e)], [E.boja, ...d.boje.map(e)], stanje];
        // Tabela elektrolita se štampa samo ako ima unetih gustina/boja ili ako je izabran kratak spoj (tada prikazuje ćeliju sa kratkim spojem)
        const kratak = d.odluka === 'kratak' || d.losa >= 0;
        const showEl = kratak || (!d.agm && (d.gustine.some(x => x) || d.boje.some(x => x)));
        const komentar = String(d.komentar ?? '').trim();
        return [
            { head: [d.servis, ...DOCUMENT_TEXTS_ACTIVE.zaglavlje.map(l => fill(l, d))] },
            { title: T.naslov + (d.broj ? ': ' + d.broj : '') },
            { info: [d.telefon ? [[up(L.korisnik), e(d.korisnik)], [L.telefon, d.telefon]] : [[up(L.korisnik), e(d.korisnik), 2]],
                     [[up(L.model), e([d.brend, d.model].filter(Boolean).join(' '))], [L.specifikacija, e(spec)]],
                     [[up(L.serijski), e(d.serijski)], [up(L.prodaja), e(d.dProdaja)]],
                     [[L.garancija, d.garancija ? d.garancija + ' MESECI' : '/', 2]],
                     d.eksploatacija ? [[up(L.prijem), e(d.dPrijem)], [L.eksploatacija, d.eksploatacija]] : [[up(L.prijem), e(d.dPrijem), 2]]] },
            { h: d.agm ? 'STANJE ĆELIJA' : E.naslov, hide: !showEl },
            { grid, bad: d.losa, hide: !showEl },
            { h: kap ? K.naslov : S.naslov }, { p: kap ? fill(K.uredjaj, { granica: d.granicaKap }) : fill(S.uredjaj, { granica: lim }), it: true },
            { info: kap
                ? [[[S.uPrijem, u(d.uPrijem, 'V')], [S.uPre, u(d.uPre, 'V')]], [[K.struja, u(d.strujaPraz, 'A')], [K.vreme, e(d.vreme)]],
                   [[K.izmereno, u(d.tAh, 'Ah')], [K.c20, u(d.tC20, 'Ah')]], [[K.procenat, u(d.tPct, '%')], [fill(K.ispod, { granica: d.granicaKap }), e(d.ispod)]]]
                : [[[S.uPrijem, u(d.uPrijem, 'V')], [S.uPre, u(d.uPre, 'V')]], [[S.struja, u(d.struja, 'A')], [S.u15, u(d.u15, 'V')]],
                   [[fill(S.ispod, { granica: lim }), e(d.ispod)], null]] },
            { h: T.odlukaNaslov },
            { big: [{ t: T.odlukaGlavna, s: 40 }, ...(razlog ? [{ t: razlog, s: 30 }] : [])] },
            { h: T.komentar, hide: !komentar }, { p: d.komentar ?? '', hide: !komentar },
            { p: fill(T.mestoDatum, d), gap: true },
            { sign: [[T.potpisi.korisnik, d.korisnik], [T.potpisi.servis, d.serviser]] }
        ];
    },

    // Word: isti izgled i raspored kao PDF (toPdf) — boje, grupe podataka, okviri, zaglavlje sa logom i podnožje sa brojem strane
    toDocx(d, docx = window.docx) {
        const T0 = DOCUMENT_TEXTS_ACTIVE, G = GeneratorDOCX, k = G.kit(docx, T0), C = k.C, O = T0.opravdana, m = this.model(d), hs = m.filter(b => b.h);
        k.fill = G.fill;
        const out = [...k.naslovBox(m.find(b => b.title).title),
            ...G.SEKCIJE.korisnik({ ...d, model: [d.brend, d.model].filter(Boolean).join(' ') }, T0, k, docx)];
        const gr = m.find(b => b.grid), last = gr.grid.length - 1;
        if (!gr.hide) out.push(...k.sek(hs[0].h), k.grid(gr.grid, (r, c) => {
            if (r === 0) return { fill: C.navy, color: 'FFFFFF', bold: true };
            const bad = gr.bad >= 0 && c === gr.bad + 1;
            if (bad) return { fill: 'F8D7DA', color: '8E1F2B', bold: true };
            const st = {};
            if (c === 0) { st.bold = true; st.color = C.muted; }
            else if (r === last) st.bold = true;
            if (r === 2 && last === 3) st.fill = C.soft;
            return st;
        }));
        const info = m.filter(b => b.info)[1], uredjaj = m.find(b => b.p !== undefined && b.it), half = Math.floor(k.W / 2);
        const celija = (c) => k.cell(c ? k.mer(`• ${c[0]}: ${c[1]}`) : [k.gap(20)], { w: half });
        out.push(...k.sek(hs[1].h), ...k.device(uredjaj ? uredjaj.p : ''), k.table(info.info.map(r => k.row([celija(r[0]), celija(r[1])])), { cols: [half, k.W - half] }));
        const [glavna, ...ostale] = m.find(b => b.big).big;
        out.push(...k.odlukaBox(hs[2].h, glavna.t, ostale.map(x => x.t)));
        const kom = m.find(b => b.p !== undefined && !b.it && !b.gap);
        if (!kom.hide) out.push(...k.sek(hs[3].h.replace(/:\s*$/, '')), k.p(String(d.komentar).split('\n').map((l, i) => k.r(l, { br: i ? 1 : undefined })), { lh: 1.5, pt: 9.5 }));
        out.push(k.gap(120));
        out.push(k.potpisi([k.r(G.fill(O.mestoDatum, d), { pt: 9 })], [{ label: O.potpisi.korisnik, name: d.korisnik }, { label: O.potpisi.servis, name: d.serviser, img: d.potpisSlika }]), k.gap(20));
        const ok = G.okvir(docx, T0, k, d, O.stranica);
        return new docx.Document({ styles: { default: { document: { run: { font: k.font, size: 19, color: C.text } } }, paragraphStyles: [{ id: 'foot', name: 'foot', run: { font: k.font, size: 14, color: C.muted } }] },
            sections: [{ properties: { page: ok.page }, headers: { default: ok.header }, footers: { default: ok.footer }, children: out }] });
    },

    // PDF: isti izgled kao ostali dokumenti (zaglavlje servisa ide u marginu svake strane, ostalo koristi GeneratorPDF.kit)
    toPdf(d, T0 = DOCUMENT_TEXTS_ACTIVE) {
        const G = GeneratorPDF, C = G.C, h = G.kit(T0), e = G.esc, O = T0.opravdana, m = this.model(d), hs = m.filter(b => b.h);
        const naslov = `<div style="margin:0 0 11px;padding:6px 12px;background:${C.soft};border-left:4px solid ${C.orange};border-bottom:1px solid ${C.line}">
            <span style="font-weight:bold;font-size:16pt;letter-spacing:.6px;color:${C.navy}">${e(m.find(b => b.title).title)}</span></div>`;
        const korisnik = G.SEKCIJE.korisnik({ ...d, model: [d.brend, d.model].filter(Boolean).join(' ') }, T0, h);

        const gr = m.find(b => b.grid), last = gr.grid.length - 1;
        const td = (x, st = '', first = false) => `<td style="border-bottom:1px solid ${C.line};padding:5px 3px;text-align:${first ? 'left' : 'center'};font-size:9pt;${first ? 'padding-left:6px;' : ''}${st}">${e(x)}</td>`;
        const head = `background:${C.navy};color:#fff;font-weight:bold;border-bottom:1px solid ${C.navy};`;
        const tabela = `<table style="width:100%;border-collapse:collapse;border-top:1px solid ${C.navy}">${gr.grid.map((row, r) => `<tr>${row.map((t, c) => {
            const bad = gr.bad >= 0 && c === gr.bad + 1 && r > 0;
            let st = r === 0 ? head : '';
            if (r > 0 && c === 0) st += `font-weight:bold;color:${C.muted};`;
            if (r > 0 && r < last && r === 2 && last === 3) st += `background:${C.soft};`;
            if (bad) st += 'background:#F8D7DA;color:#8E1F2B;font-weight:bold;';
            else if (r === last && c > 0) st += 'font-weight:bold;';
            return td(t, st, c === 0);
        }).join('')}</tr>`).join('')}</table>`;
        const elektrolit = gr.hide ? '' : h.blok(h.naslovSek(hs[0].h) + tabela);

        const info = m.filter(b => b.info)[1], uredjaj = m.find(b => b.p !== undefined && b.it);
        const cellTxt = (c) => c ? h.mer(`• ${c[0]}: ${c[1]}`) : '';
        const rows = info.info.map(r => `<tr><td style="width:50%;vertical-align:top;padding:0 8px 0 0">${cellTxt(r[0])}</td><td style="vertical-align:top;padding:0">${cellTxt(r[1])}</td></tr>`).join('');
        const test = h.sek(hs[1].h, uredjaj ? uredjaj.p : '', `<table style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:9.5pt;line-height:1.5">${rows}</table>`);

        const big = m.find(b => b.big).big, [glavna, ...ostale] = big;
        const odluka = h.blok(`<div style="margin:14px 0 6px;padding:11px 14px 12px;text-align:center;border:1px solid ${C.navy};border-top:4px solid ${C.navy};border-radius:2px">
            <div style="font-size:7.5pt;font-weight:bold;letter-spacing:1px;color:${C.muted};text-transform:uppercase;margin-bottom:6px">${e(hs[2].h.replace(/:\s*$/, ''))}</div>
            <div style="font-weight:bold;font-size:15pt;line-height:1.3;letter-spacing:.4px;color:${C.navy}">${e(glavna.t)}</div>
            ${ostale.map(l => `<div style="display:inline-block;margin-top:6px;padding:2px 10px;font-weight:bold;font-size:9.5pt;line-height:1.4;letter-spacing:.8px;color:#B85600;border:1px solid ${C.orange};border-radius:2px">${e(l.t)}</div>`).join('')}</div>`);

        const kom = m.find(b => b.p !== undefined && !b.it && !b.gap);
        const komentar = kom.hide ? '' : h.sek(hs[3].h.replace(/:\s*$/, ''), '', `<div style="white-space:pre-wrap">${e(d.komentar)}</div>`);
        const potpisi = G.potpisi(e(h.fill(O.mestoDatum, d)), [{ label: O.potpisi.korisnik, name: d.korisnik }, { label: O.potpisi.servis, name: d.serviser, img: d.potpisSlika }], h);
        return `<div style="font-family:${T0.izgled.font}, sans-serif;font-size:9.5pt;line-height:1.4;color:${C.text};width:100%">${naslov}${korisnik}${elektrolit}${test}${odluka}${komentar}${potpisi}</div>`;
    },

    toHtml(d, k = 1, noHead = false) {
        const Z = DOCUMENT_TEXTS_ACTIVE.izgled.velicine, pt = (x) => (x / 2 * k).toFixed(2) + 'pt', px = (n) => Math.round(n * k) + 'px', e = GeneratorPDF.esc;
        const bb = 'border-bottom:1px solid #000;';
        const cell = (c) => c ? `<td colspan="${c[2] || 1}" style="${bb}padding:${px(5)} 0;width:${50 * (c[2] || 1)}%;vertical-align:top"><div style="font-size:${pt(Z.oznaka)}">${e(c[0])}</div><b style="font-size:${pt(Z.srednja)}">${e(c[1])}</b></td>`
            : `<td style="${bb}width:50%">&nbsp;</td>`;
        const td = (t, st = '') => `<td style="padding:${px(4)} ${px(3)};border-top:1px solid #000;${bb}text-align:center;font-size:${pt(Z.oznaka)};${st}">${e(t)}</td>`;
        const body = this.model(d).map(b => {
            if (b.hide) return '';
            if (b.head) return noHead ? '' : `<div style="text-align:center;margin-bottom:${px(12)}">${b.head.map((t, i) => `<div style="${i ? `font-size:${pt(Z.oznaka)}` : `font-weight:bold;font-size:${pt(Z.serviserNaziv)}`}">${e(t)}</div>`).join('')}</div>`;
            if (b.title) return `<h1 style="text-align:center;font-size:${pt(Z.naslov)};margin:0 0 ${px(8)}">${e(b.title)}</h1>`;
            if (b.h) return `<div style="font-weight:bold;font-size:${pt(Z.srednja)};margin:${px(10)} 0 ${px(4)}">${e(b.h)}</div>`;
            if (b.info) return `<table style="width:100%;border-collapse:collapse;border-top:1px solid #000;margin-bottom:${px(6)}">${b.info.map(r => `<tr>${r.map(cell).join('')}</tr>`).join('')}</table>`;
            if (b.grid) { const last = b.grid.length - 1; return `<table style="width:100%;border-collapse:collapse">${b.grid.map((row, r) => `<tr>${row.map((t, c) =>
                td(t, `${r === 0 ? 'background:#333;color:#fff;font-weight:bold;' : ((b.bad >= 0 && c === b.bad + 1) ? 'background:#F5B7B1;' + (r === last ? 'font-weight:bold;' : '') : (r === 2 && last === 3 ? 'background:#E6E6E6;' : ''))}${c === 0 ? 'font-weight:bold;' : ''}`)).join('')}</tr>`).join('')}</table>`; }
            if (b.big) return `<div style="text-align:center;margin:${px(6)} 0 ${px(8)}">${b.big.map(x => `<div style="font-weight:bold;font-size:${pt(x.s)};line-height:1.35;margin-bottom:${px(4)}">${e(x.t)}</div>`).join('')}</div>`;
            if (b.p !== undefined) return `<div style="${b.it ? `font-style:italic;margin-bottom:${px(4)};` : 'white-space:pre-wrap;'}font-size:${pt(Z.oznaka)};${b.gap ? `margin-top:${px(14)};` : ''}">${e(b.p)}</div>`;
            if (b.sign) { const sg = d.potpisSlika, sp = sg ? px(66) : px(34); return `<div data-bottom="1" style="display:flex;gap:${px(30)}">${b.sign.map(([l, n], i) => `<div style="flex:1;text-align:center"><div style="height:${sp};display:flex;align-items:flex-end;justify-content:center">${i === 1 && sg ? `<img src="${sg}" style="height:${px(64)};width:${px(128)};margin-bottom:-2px">` : ''}</div><div style="border-top:1px solid #000;padding-top:${px(4)};font-size:${pt(Z.oznaka)}"><b>${e(l)}</b><div>${e(n || '')}</div></div></div>`).join('')}</div>`; }
            return '';
        }).join('');
        return `<div style="font-family:${DOCUMENT_TEXTS_ACTIVE.izgled.font}, sans-serif;font-size:${pt(Z.srednja)};color:#000">${body}</div>`;
    }
};
if (typeof module !== 'undefined') module.exports = Opravdana;
