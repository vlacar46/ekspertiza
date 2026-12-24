/* Dokument "Prijem (revers)": potvrda o prijemu akumulatora koju potpisuje donosilac.
   - collect()  : čita formu (jedino mesto koje dira DOM)
   - toHtml(d)  : slaže HTML za PDF (štampa), koristi iste pomoćnike i izgled kao ekspertiza (GeneratorPDF.kit)
   Svi tekstovi su u DOCUMENT_TEXTS_ACTIVE.revers (data/dokument_tekstovi.js). */
const Revers = {
    collect() {
        const v = (id) => (document.getElementById(id)?.value || '').trim();
        const on = (id) => !!document.getElementById(id)?.checked;
        const g = GeneratorDOCX.collect();
        return { ...g, tipDokumenta: 'REVERS', uDopuna: '', gustinaDopuna: [], misljenje: '', zakljucak: '',
            komentar: v('r_komentar'),
            zam: on('r_zam'), zamVrednost: v('r_zam_vrednost'), zamKap: v('r_zam_kap'), zamVrsta: v('r_zam_vrsta'), zamNapon: v('r_zam_napon'),
            ...(typeof PREZ !== 'undefined' ? (p => ({ prez: !!p, prezDatum: p?.dat || '', prezNap: p?.nap || '' }))(PREZ.get(v('f_id_br'))) : { prez: false, prezDatum: '', prezNap: '' }),
            auto: on('r_auto'), anlaser: v('r_anlaser'), regler: v('r_regler'), praznjenje: v('r_praznjenje') };
    },

    toHtml(d, T = DOCUMENT_TEXTS_ACTIVE) {
        const G = GeneratorPDF, C = G.C, h = G.kit(T), R = T.revers, e = G.esc;
        const box = (c, extra = '') => `<div style="page-break-inside:avoid;margin:8px 0;padding:7px 11px;background:${C.soft};${extra}">${c}</div>`;
        const yn = (b) => b ? R.da : R.ne;

        const naslov = `<div style="margin:0 0 11px;padding:6px 12px;background:${C.soft};border-left:4px solid ${C.orange};border-bottom:1px solid ${C.line}">
            <div style="font-weight:bold;font-size:16pt;letter-spacing:.6px;color:${C.navy}">${e(h.fill(R.naslov, d))}</div>
            <div style="font-size:8pt;color:${C.muted};margin-top:1px">${e(R.podnaslov)}</div></div>`;

        const lines = [];
        if (d.uPrijem) lines.push(h.fill(T.stanjePriPrijemu.naponPrijem, d));
        if (d.tUOpt) T.testOpterecenja.stavke.filter(s => !s.includes('{uPocetni}')).forEach(s => lines.push(h.fill(s, { ...d, uPocetni: d.uPrijem }))); // početni napon je isti kao napon pri prijemu
        const stanje = lines.length ? h.sek(R.stanjeNaslov, d.tUOpt ? h.fill(T.testOpterecenja.uredjaj, d) : '', `<div style="display:flex;flex-wrap:wrap;gap:0 26px">${h.mer(lines.join('\n'))}</div>`) : '';

        const el = G.SEKCIJE.elektrolit({ ...d, gustinaDopuna: [] }, T, h);

        const komentar = d.komentar ? h.sek(R.komentarNaslov, '', `<div style="white-space:pre-wrap">${e(d.komentar)}</div>`) : '';

        // zamenski akumulator: izdat/vrednost u redovima, specifikacije objedinjene u jedan red (50 Ah / TEST / 12,9 V)
        const Z = R.zamena, zam = [`${Z.izdat}: ${yn(d.zam)}`];
        if (d.zam) {
            if (d.zamVrednost) zam.push(`${Z.vrednost}: ${d.zamVrednost}${/^[\d.,\s]+$/.test(d.zamVrednost) ? ' ' + Z.valuta : ''}`);
            const spec = [];
            if (d.zamKap) spec.push(`${d.zamKap} Ah`);
            if (d.zamVrsta) spec.push(d.zamVrsta);
            if (d.zamNapon) spec.push(`${d.zamNapon} V`);
            if (spec.length) zam.push(spec.join(' / '));
        }
        const body = (t) => `<div style="font-size:9.5pt;line-height:1.5;color:${C.text}">${t}</div>`;
        const zamena = h.naslovSek(Z.naslov) + body(h.mer(zam.join('\n')));

        // provera automobila: vrednosti objedinjene u jedan red (200 A / 14,2 V / 25 mA)
        const A = R.auto, au = [`${A.provera}: ${yn(d.auto)}`];
        if (d.auto) {
            const parts = [];
            if (d.anlaser) parts.push(`${d.anlaser} A`);
            if (d.regler) parts.push(`${d.regler} V`);
            if (d.praznjenje) parts.push(`${d.praznjenje} mA`);
            if (parts.length) au.push(parts.join(' / '));
        }
        const proveraAuta = h.naslovSek(A.naslov) + body(h.mer(au.join('\n')));
        const zamAuto = h.blok(`<table style="width:100%;table-layout:fixed;border-collapse:collapse"><tr><td style="width:58%;vertical-align:top;padding:0 12px 0 0">${zamena}</td><td style="vertical-align:top;padding:0">${proveraAuta}</td></tr></table>`);

        const saglasnost = box(`<div style="font-size:8.5pt;line-height:1.5;color:#3A4450">${e(R.saglasnost)}</div>`, `border-left:3px solid ${C.navy};`);
        const napomena = `<div style="page-break-inside:avoid;margin:6px 0 4px;font-size:8.5pt;line-height:1.5;color:#3A4450"><b style="color:${C.navy}">${e(R.napomenaNaslov)}</b> ${e(R.napomena)}</div>`;

        const potpisi = G.potpisi(G.rich(h.fill(T.podnozje.mesto, d)), [{ label: R.potpisi.donosilac }, { label: R.potpisi.servis, name: d.serviser, img: d.potpisSlika }], h);

        // preuzimanje akumulatora: sve u jednoj ravni (opis, datum i potpis jedan pored drugog)
        const P = { naslov: 'Preuzimanje akumulatora', datum: 'Datum preuzimanja', potvrda: 'Potvrđujem da sam preuzeo/la akumulator sa servisa.', potpis: 'Preuzeo (korisnik)', cekaOznaka: 'ČEKA PREUZIMANJE', preuzetoOznaka: 'PREUZETO', napomena: 'Napomena', ...(R.preuzimanje || {}) };
        const prDate = d.prez && d.prezDatum ? e(d.prezDatum) : '____ . ____ . ________.';
        const prez = `<div style="page-break-inside:avoid;margin-top:10px;padding:6px 11px 7px;border:1px dashed ${C.navy}">
            <div style="display:flex;align-items:flex-end;gap:18px">
                <div style="flex:1;min-width:0">
                    <div style="font-size:7.5pt;font-weight:bold;letter-spacing:.8px;color:${C.navy}">${e(P.naslov.toUpperCase())}</div>
                    <div style="font-size:8.5pt;line-height:1.4;color:#3A4450;margin-top:2px">${e(P.potvrda)}${d.prezNap ? ` <i>${e(P.napomena)}: ${e(d.prezNap)}</i>` : ''}</div>
                </div>
                <div style="width:38mm;flex:none">
                    <div style="font-size:8pt;color:${C.muted}">${e(P.datum)}</div>
                    <div style="font-weight:bold;font-size:9.5pt;color:${C.text};border-bottom:1px solid ${C.line};padding-bottom:1px">${prDate}</div>
                </div>
                <div style="width:54mm;flex:none;text-align:center">
                    <div style="height:6mm"></div>
                    <div style="border-top:1px solid ${C.text};padding-top:3px;font-size:8pt;line-height:11pt;color:${C.muted}">${e(P.potpis)}</div>
                </div>
            </div></div>`;

        const html = `<div style="font-family:${T.izgled.font}, sans-serif;font-size:9.5pt;line-height:1.4;color:${C.text};width:100%">${naslov}${G.SEKCIJE.korisnik(d, T, h)}${stanje}${el}${komentar}${zamAuto}${saglasnost}${napomena}${potpisi}${prez}</div>`;
        return this.fit(html, d, T);
    },

    // Skalira sve mere (pt/px/mm) u dokumentu radi uklapanja na jednu A4 stranu
    scale(html, k) {
        if (k === 1) return html;
        const f = (v) => String(Math.round(+v * k * 100) / 100);
        return html.replace(/style="([^"]*)"/g, (m, css) => 'style="' + css.replace(/(\d*\.?\d+)(pt|px|mm)\b/g, (_, v, u) => f(v) + u) + '"');
    },

    fit(html, d, T) {
        if (typeof document === 'undefined') return html;
        const w = document.createElement('div');
        w.style.cssText = 'position:fixed;left:-10000px;top:0;width:182mm;display:flow-root';
        document.body.appendChild(w);
        let lim;
        try {
            const L = GeneratorPDF.layout(GeneratorPDF.headerHtml(d, T));
            lim = (297 - L.top - 17 - 1.5) / 25.4 * 96; // 1.5 mm rezerve za razlike u fontu (štampa / vektorski PDF)
        } catch (e) { lim = 246 / 25.4 * 96; }
        let k = 1;
        for (let i = 0; i < 10; i++) {
            w.innerHTML = this.scale(html, k);
            const h = w.offsetHeight;
            if (h <= lim || k <= 0.45) break;
            k = Math.max(0.45, k * lim / h * 0.985);
        }
        const out = this.scale(html, k);
        w.remove();
        return out;
    }
};
