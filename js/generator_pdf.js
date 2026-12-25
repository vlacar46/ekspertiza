/* PDF izvoz: isti podaci (GeneratorDOCX.collect) i isti tekstovi (DOCUMENT_TEXTS_ACTIVE) kao Word.
   Pravi HTML po sekcijama (isti redosled) pa se šalje na štampu / „Sačuvaj kao PDF“. */
const GeneratorPDF = {
    esc: (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    rich(t) { return this.esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>'); },

    C: { navy: '#1F3A5F', orange: '#E8710A', text: '#1B2430', muted: '#6B7785', line: '#D5DAE0', soft: '#F3F6FA' },

    lab(s) { s = String(s).replace(/:\s*$/, '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); },

    grupa(naslov, fields, T, h) {
        const C = this.C;
        if (!fields.length) return '';
        const rows = fields.map(([label, value, o], i) => {
            const val = `<b style="font-size:9.5pt;color:${o?.color && o.color !== '000000' ? '#' + o.color : C.text}">${h.e(value)}</b>`;
            const bd = `border-bottom:1px solid ${C.line}`;
            return label === T.oznake.korisnik && i === 0
                ? `<tr><td colspan="2" style="padding:3px 0;${bd}">${val}</td></tr>`
                : `<tr><td style="width:42%;padding:3px 6px 3px 0;font-size:7.5pt;color:${C.muted};vertical-align:top;${bd}">${h.e(this.lab(label))}</td><td style="padding:3px 0;vertical-align:top;${bd}">${val}</td></tr>`;
        }).join('');
        return `<div style="margin:0 0 9px"><div style="font-size:7.5pt;font-weight:bold;letter-spacing:.8px;color:${C.navy};padding-bottom:2px;border-bottom:1px solid ${C.navy}">${h.e(naslov.toUpperCase())}</div>
            <table style="width:100%;table-layout:fixed;border-collapse:collapse"><colgroup><col style="width:42%"><col></colgroup>${rows}</table></div>`;
    },

    SEKCIJE: {
        naslov: (d, T, h) => `<div style="margin:0 0 11px;padding:6px 12px;background:${h.C.soft};border-left:4px solid ${h.C.orange};border-bottom:1px solid ${h.C.line}">
            <span style="font-weight:bold;font-size:16pt;letter-spacing:.6px;color:${h.C.navy}">${h.e(h.fill(T.naslov, d))}</span></div>`,
        korisnik: (d, T, h) => {
            const L = T.oznake, G = GeneratorPDF;
            const kor = GeneratorDOCX.poljaKorisnika(d, T), svi = GeneratorDOCX.poljaAkumulatora(d, T);
            const ident = [L.serijski, L.proizvodnja], rekl = [L.garancija, L.prodaja, L.prijem, L.eksploatacija];
            const ide = svi.filter(f => ident.includes(f[0])), rek = svi.filter(f => rekl.includes(f[0]));
            const aku = svi.filter(f => !ident.includes(f[0]) && !rekl.includes(f[0]));
            const left = G.grupa(T.grupe.korisnik, kor, T, h) + G.grupa(T.grupe.akumulator, aku, T, h);
            const right = G.grupa(T.grupe.identifikacija, ide, T, h) + G.grupa(T.grupe.reklamacija, rek, T, h);
            if (!left && !right) return '';
            return h.blok(`<table style="width:100%;table-layout:fixed;border-collapse:collapse"><tr>
                <td style="width:49%;vertical-align:top;padding:0">${left}</td><td style="width:2%"></td><td style="width:49%;vertical-align:top;padding:0">${right}</td></tr></table>`);
        },
        akumulator: () => '',
        prijem: (d, T, h) => {
            const t = T.stanjePriPrijemu;
            return h.sek(t.naslov, '', h.mer(h.fill(t.naponPrijem, d)) + (d.uDopuna
                ? `<div style="margin:6px 0 2px;font-style:italic;font-size:8pt;color:${h.C.muted}">${h.e(t.dopunaObavestenje)}</div>${h.mer(h.fill(t.naponDopuna, d))}` : ''));
        },
        opterecenje: (d, T, h) => {
            if (!d.tUOpt) return '';
            const t = T.testOpterecenja;
            return h.sek(t.naslov, h.fill(t.uredjaj, d), h.mer(t.stavke.map(s => h.fill(s, { ...d, uPocetni: d.uDopuna || d.uPrijem })).join('\n')));
        },
        kapacitet: (d, T, h) => {
            const c = GeneratorDOCX.kapacitetTekst(d, T);
            if (!c) return '';
            return h.sek(T.testKapaciteta.naslov, T.testKapaciteta.uredjaj, h.mer(c.linije.join('\n')) +
                (c.napomena ? `<div style="margin-top:7px;padding-left:8px;border-left:2px solid ${h.C.line};font-style:italic;font-size:${h.pt(h.Z.napomena)};color:${h.C.muted};line-height:1.45">${h.e(c.napomena)}</div>` : ''));
        },
        elektrolit: (d, T, h) => {
            const t = T.elektrolit, bad = T.parametri.losaBojaElektrolita, C = h.C;
            const tabela = (vals, naslov) => {
                if (!vals.some(x => x)) return '';
                const td = (x, st = '', first = false) => `<td style="border-bottom:1px solid ${C.line};padding:5px 3px;text-align:${first ? 'left' : 'center'};font-size:9pt;${first ? 'padding-left:6px;' : ''}${st}">${h.e(x || T.oznake.prazno)}</td>`;
                const head = `background:${C.navy};color:#fff;font-weight:bold;border-bottom:1px solid ${C.navy};`, gray = `background:${C.soft};`;
                return `<div style="margin:10px 0 4px;font-weight:bold;font-size:8.5pt;letter-spacing:.4px;color:${C.navy}">${h.e(naslov.toUpperCase())}</div>
                <table style="width:100%;border-collapse:collapse;border-top:1px solid ${C.navy}"><tr>${td(t.redCelija, head, true)}${vals.map((_, i) => td(String(i + 1), head)).join('')}</tr>
                <tr>${td(t.redGustina, `font-weight:bold;color:${C.muted};`, true)}${vals.map(x => td(x, 'font-weight:bold;')).join('')}</tr>
                <tr>${td(t.redBoja, gray + `font-weight:bold;color:${C.muted};`, true)}${vals.map((_, i) => { const b = (d.boje[i] || '/').toUpperCase();
                    return td(b, gray + (bad.some(p => b.includes(p)) ? 'font-weight:bold;text-decoration:underline' : '')); }).join('')}</tr></table>`;
            };
            const a = tabela(d.gustinaPrijem, t.prijem), b = tabela(d.gustinaDopuna, t.dopuna);
            if (!a && !b) return '';
            return h.blok(h.naslovSek(t.naslov) + a + b);
        },
        misljenje: (d, T, h) => h.blok(h.naslovSek(T.misljenje.naslov) + (String(d.misljenje ?? '').trim()
            ? `<div style="font-size:7.5pt;font-weight:bold;letter-spacing:.8px;color:${h.C.muted};margin:2px 0 4px">MIŠLJENJE</div>
               <div style="font-size:9.5pt;line-height:1.55;color:${h.C.text};white-space:pre-wrap;padding-left:9px;border-left:2px solid ${h.C.line}">${h.e(d.misljenje)}</div>` : '')),
        zakljucak: (d, T, h) => h.blok(`<div style="margin-top:4px;padding:7px 11px 8px;background:${h.C.soft};border-left:4px solid ${h.C.orange}">
            <div style="font-size:7.5pt;font-weight:bold;letter-spacing:.9px;color:${h.C.navy};margin-bottom:2px">${h.e(T.zakljucak.oznaka.trim())}</div>
            <div style="font-weight:bold;font-size:10.5pt;line-height:1.4;color:${h.C.text}">${h.e(d.zakljucak)}</div></div>`),
        odluka: (d, T, h) => {
            const o = T.odluka?.[d.tipDokumenta], C = h.C;
            if (!o) return '';
            const [glavna, ...ostale] = o.linije;
            return h.blok(`<div style="margin:14px 0 6px;padding:11px 14px 12px;text-align:center;border:1px solid ${C.navy};border-top:4px solid ${C.navy};border-radius:2px">
                <div style="font-size:7.5pt;font-weight:bold;letter-spacing:1px;color:${C.muted};text-transform:uppercase;margin-bottom:6px">${h.e(o.naslov.replace(/:\s*$/, ''))}</div>
                <div style="font-weight:bold;font-size:15pt;line-height:1.3;letter-spacing:.4px;color:${C.navy}">${h.e(glavna.tekst)}</div>
                ${ostale.map(l => `<div style="display:inline-block;margin-top:6px;padding:2px 10px;font-weight:bold;font-size:9.5pt;line-height:1.4;letter-spacing:.8px;color:#B85600;border:1px solid ${C.orange};border-radius:2px">${h.e(l.tekst)}</div>`).join('')}</div>`);
        },
        pravnoObavestenje: (d, T, h) => T.pravnoObavestenje ? `<div data-legal-notice="1" style="page-break-inside:avoid;margin:6px 0 8px;padding-top:6px;border-top:1px solid ${h.C.line}"><div style="font-size:7.5pt;font-weight:bold;color:${h.C.muted};margin-bottom:2px">${h.e(T.pravnoObavestenje.naslov.trim())}</div>
            <div style="font-size:8pt;line-height:1.45;color:#3A4450">${h.e(T.pravnoObavestenje.tekst)}</div></div>` : ''
    },

    // red sa potpisima: svaki potpis ima iste visine (prostor za potpis, linija, oznaka, ime), pa su linije uvek u istoj ravni
    potpisi(left, items, h, bare = false) {
        const C = this.C, anySig = items.some(x => x.img), box = anySig ? 15 : 11, e = this.esc;
        const col = (x) => `<div style="width:62mm;text-align:center"><div style="position:relative;height:${box}mm">${x.img ? `<img src="${x.img}" style="position:absolute;left:50%;bottom:0;margin-left:-15mm;width:30mm;height:15mm">` : ''}</div>
            <div style="border-top:1px solid ${C.text}"></div><div style="padding-top:3px;font-size:8pt;line-height:11pt;color:${C.muted}">${e(x.label)}</div><div style="font-weight:bold;font-size:9pt;line-height:12pt;color:${C.text}">${x.name ? e(x.name) : '&nbsp;'}</div></div>`;
        return `<div style="page-break-inside:avoid;margin-top:${bare ? 0 : 6}px;padding-top:${bare ? 0 : 5}px;${bare ? '' : `border-top:1px solid ${C.navy};`}display:flex;justify-content:space-between;align-items:flex-end">
            <div style="font-size:9pt;line-height:1.5;color:${C.text}">${left}</div>${items.map(col).join('')}</div>`;
    },

    // zaglavlje servisa: crta se na vrhu SVAKE strane (u gornjoj margini), ne samo na prvoj
    headerHtml(d, T = DOCUMENT_TEXTS_ACTIVE) {
        const C = this.C, logo = this.logo ? `<img src="${this.logo}" alt="" style="position:absolute;left:0;top:0;height:14mm;width:auto">` : '';
        return `<div style="position:relative;box-sizing:border-box;${this.logo ? 'min-height:16.5mm;padding-left:17mm;' : ''}padding-bottom:2.6mm;font-family:${T.izgled.font}, sans-serif">${logo}
            <div style="font-weight:bold;font-size:14pt;letter-spacing:.3px;color:${C.navy}">${this.esc(d.naziv)}</div>
            ${T.zaglavlje.map(l => `<div style="font-size:8pt;line-height:1.45;color:${C.muted}">${this.esc(GeneratorDOCX.fill(l, d))}</div>`).join('')}
            <div style="position:absolute;left:0;right:0;bottom:0;height:.35mm;background:${C.navy}"></div>
            <div style="position:absolute;left:0;bottom:0;width:30mm;height:.9mm;background:${C.orange}"></div></div>`;
    },

    layout(header) {
        if (!header) return { top: 10, hh: 0, y: 8 };
        const w = document.createElement('div'); w.style.cssText = 'position:fixed;left:-10000px;top:0;width:182mm'; w.innerHTML = header; document.body.appendChild(w);
        const hh = w.offsetHeight * 25.4 / 96; w.remove();
        return { top: 8 + hh + 4, hh, y: 8 };
    },

    kit(T = DOCUMENT_TEXTS_ACTIVE) {
        const Z = T.izgled.velicine, C = this.C;
        let br = 0;
        const h = { Z, C, e: this.esc, rich: (t) => this.rich(t), fill: GeneratorDOCX.fill, pt: (x) => (x / 2) + 'pt',
            blok: (c) => `<div style="page-break-inside:avoid;margin:0 0 6px">${c}</div>`,
            naslovSek: (naslov) => `<div style="margin:14px 0 6px;padding-bottom:3px;border-bottom:1px solid ${C.line};font-weight:bold;font-size:10.5pt;letter-spacing:.3px;color:${C.navy}"><span style="color:${C.orange};margin-right:7px">${++br}.</span>${this.esc(naslov)}</div>`,
            // red merenja: oznaka običnim, rezultat podebljanim slovima ("• Napon: **x**" ostaje kako je zadato)
            mer: (text) => String(text).split('\n').filter(l => l.trim()).map(l => {
                const m = /^(•\s*)?(.*)$/.exec(l), b = m[2];
                let t;
                if (b.includes('**')) t = this.rich(b);
                else { const i = b.indexOf(': '); t = i > 0 ? `${this.esc(b.slice(0, i + 1))} <b style="color:${C.navy}">${this.esc(b.slice(i + 2))}</b>` : this.esc(b); }
                return `<div style="margin:2px 0">${m[1] ? `<span style="color:${C.orange};font-weight:bold">•</span> ` : ''}${t}</div>`;
            }).join(''),
            sek: (naslov, uredjaj, telo) => h.blok(h.naslovSek(naslov) +
                `${uredjaj ? `<div style="font-style:italic;font-size:7.5pt;line-height:1.4;color:${C.muted};margin:0 0 5px">${this.esc(uredjaj)}</div>` : ''}<div style="font-size:9.5pt;line-height:1.5;color:${C.text}">${telo}</div>`) };
        return h;
    },

    html(d, T = DOCUMENT_TEXTS_ACTIVE) {
        const C = this.C, h = this.kit(T);
        const podnozje = `<div data-bottom="1" style="border-top:1px solid ${C.navy};margin-top:14px;padding-top:7px;display:flex;justify-content:space-between;align-items:flex-end;page-break-inside:avoid">
            <div style="font-size:9pt;line-height:1.5;color:${C.text}">${this.rich(h.fill(T.podnozje.mesto, d))}</div>
            <div style="width:66mm;text-align:center"><div style="position:relative;height:${d.potpisSlika ? '17mm' : '10mm'}">${d.potpisSlika ? `<img src="${d.potpisSlika}" style="position:absolute;left:50%;bottom:0;margin-left:-17mm;width:34mm;height:17mm">` : ''}</div>
            <div style="border-top:1px solid ${C.text}"></div><div style="padding-top:3px;font-weight:bold;font-size:9pt;color:${C.text}">${this.esc(h.fill(T.podnozje.potpis, d))}</div></div></div>`;
        const telo = T.redosled.map(n => this.SEKCIJE[n]?.(d, T, h) || '').join('');
        return `<div style="font-family:${T.izgled.font}, sans-serif;font-size:9.5pt;line-height:1.4;color:${C.text};width:100%">${telo}${podnozje}</div>`;
    },

    generate() {
        const d = GeneratorDOCX.collect(), T = DOCUMENT_TEXTS_ACTIVE;
        return this.render(this.html(d, T), GeneratorDOCX.imeFajla(d).replace(/\.docx$/, '.pdf'), GeneratorDOCX.fill(T.podnozje.stranica, d), this.headerHtml(d, T));
    },

    // Ravnomerno raspoređuje cele sekcije na raspoložive strane. Umesto da se poslednja
    // sekcija automatski prebaci na novu stranu, deli sekcije u grupe slične ukupne visine.
    balancePages(el, H) {
        const root = el.firstElementChild;
        if (!root) return;
        const bottom = root.querySelector('[data-bottom]');
        const blocks = Array.from(root.children).filter(x => x !== bottom && !x.hasAttribute('data-legal-notice') && x.offsetHeight > 0);
        if (blocks.length < 2) return;
        const heights = blocks.map(x => x.offsetHeight);
        if (heights.some(x => x > H)) return; // prevelika sekcija mora prirodno da se prelomi
        const total = heights.reduce((a, b) => a + b, 0);
        let pages = 1, used = 0;
        for (const h of heights) { if (used && used + h > H) { pages++; used = 0; } used += h; }
        if (pages < 2) return;
        const target = total / pages, n = blocks.length;
        // DP: bira granice stranica koje minimizuju razliku u popunjenosti, bez prekoračenja H.
        const prefix = [0]; heights.forEach(x => prefix.push(prefix[prefix.length - 1] + x));
        const dp = Array.from({ length: pages + 1 }, () => Array(n + 1).fill(Infinity));
        const prev = Array.from({ length: pages + 1 }, () => Array(n + 1).fill(-1));
        dp[0][0] = 0;
        for (let p = 1; p <= pages; p++) for (let j = 1; j <= n; j++) {
            for (let i = p - 1; i < j; i++) {
                const sum = prefix[j] - prefix[i];
                if (sum > H || !Number.isFinite(dp[p - 1][i])) continue;
                const cost = dp[p - 1][i] + (sum - target) ** 2;
                if (cost < dp[p][j]) { dp[p][j] = cost; prev[p][j] = i; }
            }
        }
        if (!Number.isFinite(dp[pages][n])) return;
        const starts = []; let j = n;
        for (let p = pages; p > 1; p--) { const i = prev[p][j]; starts.push(i); j = i; }
        starts.reverse();
        const top = x => x.getBoundingClientRect().top - root.getBoundingClientRect().top;
        for (const index of starts) {
            const block = blocks[index], remainder = top(block) % H;
            const gap = remainder < 2 ? 0 : H - remainder;
            if (gap > 0) { const spacer = document.createElement('div'); spacer.style.height = `${gap}px`; block.before(spacer); }
        }
    },

    // Ako sadržaj dokumenta zauzima najmanje dve strane, obaveštenje o pravu
    // počinje na vrhu druge strane. Ne dodaje se nova strana kada dokument staje na jednu.
    placeLegalNotice(el, H) {
        const root = el.firstElementChild;
        if (!root) return;
        const notice = root.querySelector('[data-legal-notice]');
        if (!notice || root.scrollHeight <= H + 2) return;
        const top = notice.getBoundingClientRect().top - root.getBoundingClientRect().top;
        if (top >= H - 2) return; // već je na drugoj ili nekoj kasnijoj strani
        const gap = Math.max(0, H - top);
        if (gap > 2) {
            const spacer = document.createElement('div');
            spacer.style.height = `${gap}px`;
            notice.before(spacer);
        }
    },

    // Spušta element [data-bottom] (potpis) na dno poslednje A4 strane. Blokovi koji bi se presekli na prelomu stranice
    // prvo se guraju na sledeću stranu.
    pin(el, H = 273 / 25.4 * 96) {
        const f = el.querySelector('[data-bottom]'); if (!f) return;
        const top = (n) => n.getBoundingClientRect().top - el.getBoundingClientRect().top;
        const gap = (h) => { const s = document.createElement('div'); s.style.cssText = `height:${h}px`; return s; };
        el.querySelectorAll('[style*="page-break-inside:avoid"]').forEach(b => {
            if (b === f || f.contains(b)) return;
            const t = top(b), r = t % H;
            if (b.offsetHeight < H && r + b.offsetHeight > H - 2) b.before(gap(H - r + 1));
        });
        f.style.marginTop = '0';
        const end = top(f), fh = f.offsetHeight;
        let n = Math.max(1, Math.ceil((end + fh + 10) / H)), space = n * H - 4 - fh - end;
        if (space < 10) { n++; space += H; }
        f.before(gap(space));
    },

    photos: [],
    logo: '',

    layoutPhotos(photos, W, H, gap = 4) {
        let best = null;
        for (let cols = 1; cols <= photos.length; cols++) {
            const rows = Math.ceil(photos.length / cols), cw = (W - gap * (cols - 1)) / cols, ch = (H - gap * (rows - 1)) / rows; let area = 0;
            const cells = photos.map((p, i) => { const s = Math.min(cw / p.w, ch / p.h), w = p.w * s, h = p.h * s, c = i % cols, r = Math.floor(i / cols);
                area += w * h; return { x: c * (cw + gap) + (cw - w) / 2, y: r * (ch + gap) + (ch - h) / 2, w, h }; });
            if (!best || area > best.area) best = { area, cells };
        }
        return best.cells;
    },

    // PDF sa pravim (vektorskim) tekstom: dokument se otvara u skrivenom okviru i šalje na štampu.
    // U prozoru za štampu izabrati štampač ili „Sačuvaj kao PDF". Zaglavlje se ponavlja na svakoj strani (thead),
    // a podnožje sa brojem strane crta pregledač (@page margin box).
    async render(html, filename, footer, header) {
        if (this.sink) return this.sink({ html, filename, footer, header, photos: this.photos || [], G: this }); // direktan vektorski PDF u fajl (bez prozora za štampu)
        const C = this.C, T = DOCUMENT_TEXTS_ACTIVE, L = this.layout(header), H = 297 - L.top - 17;
        const q = (x) => String(x).replace(/["\\]/g, '\\$&');
        const photos = this.photos || [];
        let photoPage = '';
        if (photos.length) {
            const cells = this.layoutPhotos(photos, 182, H - 2);
            photoPage = `<div style="page-break-before:always;position:relative;width:182mm;height:${H - 2}mm">${cells.map((c, i) =>
                `<img src="${photos[i].d}" alt="" style="position:absolute;left:${c.x}mm;top:${c.y}mm;width:${c.w}mm;height:${c.h}mm">`).join('')}</div>`;
        }
        const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${this.esc(filename.replace(/\.pdf$/i, ''))}</title><style>
            @page{size:A4;margin:8mm 10mm 17mm 10mm;@bottom-left{content:"${q(footer)}" counter(page) " / " counter(pages);font:7pt ${T.izgled.font},sans-serif;color:${C.muted};width:182mm;text-align:center;border-top:.2mm solid ${C.line};padding-top:1.5mm;vertical-align:top;margin-top:3mm}}
            *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
            html,body{margin:0;padding:0;background:#fff}
            table.pg{width:182mm;border-collapse:collapse}table.pg>thead>tr>td{padding:0 0 4mm 0}table.pg>tbody>tr>td{padding:0;vertical-align:top}
            </style></head><body><table class="pg"><thead><tr><td>${header || ''}</td></tr></thead><tbody><tr><td>${html}${photoPage}</td></tr></tbody></table></body></html>`;
        const fr = document.createElement('iframe');
        fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0';
        document.body.appendChild(fr);
        const w = fr.contentWindow; w.document.open(); w.document.write(doc); w.document.close();
        const title = document.title; document.title = filename.replace(/\.pdf$/i, ''); // predlog imena fajla u prozoru za štampu
        await new Promise(r => setTimeout(r, 50));
        await Promise.all([...w.document.images].map(i => i.decode ? i.decode().catch(() => {}) : 0));
        const prevFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
        const restoreFocus = () => { if (prevFocus && prevFocus.isConnected && document.activeElement !== prevFocus) { try { prevFocus.focus({ preventScroll: true }); } catch (_) {} } };
        let cleaned = false;
        const done = () => { if (cleaned) return; cleaned = true; document.title = title; setTimeout(() => { fr.remove(); restoreFocus(); }, 500); };
        w.addEventListener('afterprint', done); setTimeout(done, 10 * 60 * 1000);
        w.focus(); w.print();
        restoreFocus();
    }
};
