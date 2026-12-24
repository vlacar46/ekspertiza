/* Vektorski PDF bez prozora za štampu.
   HTML dokumenta (isti kao za štampu) se rasporedi u skrivenom okviru sa ugrađenim fontom (Roboto, podskup sa srpskim slovima),
   zatim se iz izračunatog rasporeda crtaju: pozadine, linije, slike i TEKST (pravi tekst, može se označiti i pretraživati) pomoću jsPDF.
   Straničenje: zaglavlje se ponavlja na svakoj strani, podnožje sa brojem strane, prelom strane nikad ne seče red teksta ni sliku. */
const VectorPDF = {
    _ready: null, fonts: null, LIB: 'js/jspdf.umd.min.js', FONTS: 'js/pdf_fonts.js',
    PX2PT: 0.75, MM2PX: 96 / 25.4, MM2PT: 72 / 25.4,

    loadScript(src) {
        return new Promise((res, rej) => {
            const s = document.createElement('script'); s.src = src + '?v=52'; s.onload = res;
            s.onerror = () => rej(new Error(`Fajl „${src}“ nije dostupan na serveru. Proverite da je u folderu js pored app.js.`));
            document.head.appendChild(s);
        });
    },
    ensure() {
        if (this._ready) return this._ready;
        return this._ready = (async () => {
            if (!(window.jspdf && window.jspdf.jsPDF)) { await this.loadScript(this.LIB); if (!(window.jspdf && window.jspdf.jsPDF)) throw new Error(`Fajl „${this.LIB}“ je učitan, ali nije ispravna biblioteka (server verovatno vraća drugu stranicu).`); }
            if (!window.VPDF_FONTS) { await this.loadScript(this.FONTS); if (!window.VPDF_FONTS) throw new Error(`Fajl „${this.FONTS}“ nije ispravan.`); }
            this.fonts = {};
            for (const k of ['n', 'b', 'i']) { const s = atob(window.VPDF_FONTS[k]), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); this.fonts[k] = u.buffer; }
        })().catch(e => { this._ready = null; throw e; });
    },
    bin(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return s; },
    col(c) { const m = String(c || '').match(/[\d.]+/g); if (!m || m.length < 3) return null; const a = m.length > 3 ? +m[3] : 1; if (a <= 0) return null; const k = (v) => Math.round(+v * a + 255 * (1 - a)); return [k(m[0]), k(m[1]), k(m[2])]; },

    /* ---- izdvajanje primitiva iz izračunatog rasporeda ---- */
    extract(root, win) {
        const doc = win.document, R = root.getBoundingClientRect(), out = { shapes: [], images: [], texts: [], atoms: [], forced: [] };
        const asc = {}, ascent = (st, wt, sz) => {
            const k = st + wt + sz; if (k in asc) return asc[k];
            const d = doc.createElement('div'); d.style.cssText = `position:absolute;left:0;top:0;white-space:nowrap;line-height:normal;font-style:${st};font-weight:${wt};font-size:${sz}px;font-family:VPDF`;
            d.innerHTML = '<i style="display:inline-block;width:1px;height:0"></i><span>Xg</span>'; doc.body.appendChild(d);
            const base = d.firstChild.getBoundingClientRect().top, rg = doc.createRange(); rg.selectNodeContents(d.lastChild);
            const a = base - rg.getClientRects()[0].top; d.remove(); return asc[k] = a;
        };
        const els = [root, ...root.querySelectorAll('*')];
        for (const el of els) {
            const cs = win.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const r = el.getBoundingClientRect(), x = r.left - R.left, y = r.top - R.top, w = r.width, h = r.height;
            const sty = el.getAttribute && el.getAttribute('style') || '';
            if (/page-break-before:\s*always/.test(sty)) out.forced.push(y);
            if (!w || !h) continue;
            if (el.tagName === 'TR' && h < 600 || /page-break-inside:\s*avoid/.test(sty)) out.atoms.push({ top: y, bottom: y + h });
            const bg = this.col(cs.backgroundColor); if (bg && el !== root) out.shapes.push({ k: 'f', x, y, w, h, c: bg });
            const bw = { t: parseFloat(cs.borderTopWidth) || 0, r: parseFloat(cs.borderRightWidth) || 0, b: parseFloat(cs.borderBottomWidth) || 0, l: parseFloat(cs.borderLeftWidth) || 0 };
            for (const [s, nm] of [['t', 'Top'], ['r', 'Right'], ['b', 'Bottom'], ['l', 'Left']]) {
                const st = cs['border' + nm + 'Style'], c = this.col(cs['border' + nm + 'Color']);
                if (!bw[s] || !c || st === 'none' || st === 'hidden') continue;
                const dash = st === 'dashed' || st === 'dotted', t = bw[s];
                const g = s === 't' ? { x, y, w, h: t } : s === 'b' ? { x, y: y + h - t, w, h: t } : s === 'l' ? { x, y, w: t, h } : { x: x + w - t, y, w: t, h };
                out.shapes.push(dash ? { k: 'd', ...g, c, horiz: s === 't' || s === 'b', t, dot: st === 'dotted' } : { k: 'f', ...g, c });
            }
            if (el.tagName === 'IMG' && el.getAttribute('src')) out.images.push({ x, y, w, h, src: el.getAttribute('src'), el });
        }
        /* tekst: po karakterima (redovi se razdvajaju po vertikalnoj poziciji) */
        const tw = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT), rg = doc.createRange();
        for (let n; (n = tw.nextNode());) {
            const txt = n.nodeValue; if (!txt || !/\S/.test(txt)) continue;
            const el = n.parentElement, cs = win.getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const col = this.col(cs.color) || [0, 0, 0], size = parseFloat(cs.fontSize), wt = parseInt(cs.fontWeight) >= 600 || cs.fontWeight === 'bold' ? 700 : 400,
                it = cs.fontStyle === 'italic' || cs.fontStyle === 'oblique', up = cs.textTransform === 'uppercase', ls = parseFloat(cs.letterSpacing) || 0;
            let ul = false; for (let e = el; e && e !== root.parentElement; e = e.parentElement) { if (/underline/.test(win.getComputedStyle(e).textDecorationLine)) { ul = true; break; } }
            const a = ascent(it ? 'italic' : 'normal', wt, size); let cur = null;
            const push = () => { if (cur) { cur.text = cur.text.replace(/\s+$/, ''); if (cur.text) { cur.w = cur.right - cur.x; out.texts.push(cur); } } cur = null; };
            for (let i = 0; i < txt.length; i++) {
                rg.setStart(n, i); rg.setEnd(n, i + 1); const rs = rg.getClientRects(); if (!rs.length) continue;
                const rc = rs[0]; let ch = txt[i] === '\u00a0' ? ' ' : txt[i]; if (up) ch = ch.toUpperCase();
                if (cur && Math.abs(rc.top - cur.rtop) < rc.height * 0.5) { cur.text += ch; cur.right = rc.right - R.left; }
                else { push(); cur = { text: ch, x: rc.left - R.left, right: rc.right - R.left, rtop: rc.top, top: rc.top - R.top, bottom: rc.bottom - R.top, base: rc.top - R.top + a, size, wt, it, col, ls, ul }; if (/\s/.test(ch)) { cur.text = ''; cur.x = rc.right - R.left; } }
            }
            push();
        }
        out.texts.forEach(t => out.atoms.push({ top: t.top, bottom: t.bottom }));
        out.images.forEach(t => out.atoms.push({ top: t.y, bottom: t.y + t.h }));
        out.height = R.height; return out;
    },

    /* ---- straničenje: prelom nikad ne seče red teksta, sliku ni zaštićeni blok ---- */
    breaks(P, Hp) {
        const br = [0], forced = [...new Set(P.forced.map(v => Math.round(v * 10) / 10))].sort((a, b) => a - b); let y0 = 0;
        const atoms = P.atoms.filter(a => a.bottom - a.top < Hp * 0.95);
        while (y0 + Hp < P.height - 0.5) {
            const fz = forced.find(f => f > y0 + 1 && f <= y0 + Hp); let next;
            if (fz !== undefined) next = fz;
            else {
                next = y0 + Hp;
                for (let k = 0; k < 400; k++) { const s = atoms.filter(a => a.top < next - 0.5 && a.bottom > next + 0.5); if (!s.length) break; const t = Math.min(...s.map(a => a.top)); if (t <= y0 + Hp * 0.25) { next = y0 + Hp; break; } next = t; }
            }
            br.push(next); y0 = next;
        }
        br.push(Math.max(P.height, y0)); return br;
    },

    async imgData(src) {
        if (/^data:image\/(png|jpe?g);/i.test(src)) return { d: src, f: /png/i.test(src.slice(0, 20)) ? 'PNG' : 'JPEG' };
        const im = new Image(); im.src = src; await im.decode(); const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight, 1));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k)); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        return { d: c.toDataURL('image/png'), f: 'PNG' };
    },

    /* G = GeneratorPDF (za boje, layoutPhotos); vraća Uint8Array sa PDF-om */
    async build({ html, header, footer, photos, G }) {
        await this.ensure();
        const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:182mm;height:297mm;border:0;visibility:hidden';
        document.body.appendChild(fr);
        const urls = ['n', 'b', 'i'].map(k => URL.createObjectURL(new Blob([this.fonts[k]], { type: 'font/ttf' })));
        try {
            const w = fr.contentWindow, d = w.document; d.open();
            d.write(`<!doctype html><html><head><meta charset="utf-8"><style>
              @font-face{font-family:VPDF;src:url(${urls[0]});font-weight:400;font-style:normal}
              @font-face{font-family:VPDF;src:url(${urls[1]});font-weight:700;font-style:normal}
              @font-face{font-family:VPDF;src:url(${urls[2]});font-weight:400;font-style:italic}
              *{font-family:VPDF,sans-serif!important;font-kerning:none;font-variant-ligatures:none;text-rendering:geometricPrecision}
              html,body{margin:0;padding:0;background:#fff}#vh,#vb{width:182mm;position:relative}</style></head>
              <body><div id="vh">${header || ''}</div><div id="vb"></div></body></html>`); d.close();
            await Promise.all([d.fonts.load('400 12px VPDF'), d.fonts.load('700 12px VPDF'), d.fonts.load('italic 400 12px VPDF')]); await d.fonts.ready;
            await Promise.all([...d.images].map(i => i.decode ? i.decode().catch(() => { }) : 0));
            const vh = d.getElementById('vh'), vb = d.getElementById('vb');
            const hh = header ? vh.offsetHeight / this.MM2PX : 0, top = header ? 8 + hh + 4 : 10, H = 297 - top - 17;
            let photoPage = '';
            if (photos && photos.length) {
                const cells = G.layoutPhotos(photos, 182, H - 2);
                photoPage = `<div style="page-break-before:always;position:relative;width:182mm;height:${H - 2}mm">${cells.map((c, i) => `<img src="${photos[i].d}" alt="" style="position:absolute;left:${c.x}mm;top:${c.y}mm;width:${c.w}mm;height:${c.h}mm">`).join('')}</div>`;
            }
            vb.innerHTML = html + photoPage;
            await Promise.all([...vb.querySelectorAll('img')].map(i => i.decode ? i.decode().catch(() => { }) : 0)); await d.fonts.ready;

            const PH = header ? this.extract(vh, w) : { shapes: [], images: [], texts: [] }, PB = this.extract(vb, w);
            const Hp = H * this.MM2PX, br = this.breaks(PB, Hp), pages = br.length - 1;

            const { jsPDF } = window.jspdf, pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true, orientation: 'portrait' });
            pdf.addFileToVFS('Roboto-Regular.ttf', this.bin(this.fonts.n)); pdf.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
            pdf.addFileToVFS('Roboto-Bold.ttf', this.bin(this.fonts.b)); pdf.addFont('Roboto-Bold.ttf', 'Roboto', 'bold');
            pdf.addFileToVFS('Roboto-Italic.ttf', this.bin(this.fonts.i)); pdf.addFont('Roboto-Italic.ttf', 'Roboto', 'italic');
            const K = this.PX2PT, X0 = 10 * this.MM2PT, imgCache = new Map(), r2 = (v) => Math.round(v * 100) / 100;
            const imgs = [...PH.images, ...PB.images];
            for (const im of imgs) { if (!imgCache.has(im.src)) imgCache.set(im.src, await this.imgData(im.src)); }

            const drawSet = (P, y0, y1, oy) => {   /* y0..y1 = isečak u px (null = sve); oy = vertikalni pomak u pt */
                const inY = (a, b) => y0 === null ? [a, b] : [Math.max(a, y0), Math.min(b, y1)];
                for (const s of P.shapes) {
                    const [a, b] = inY(s.y, s.y + s.h); if (b - a <= 0.01 && !(s.k === 'd')) continue;
                    if (s.k === 'f') { pdf.setFillColor(...s.c); pdf.rect(r2(X0 + s.x * K), r2(oy + (a - (y0 || 0)) * K), r2(s.w * K), r2((b - a) * K), 'F'); }
                    else {
                        if (y0 !== null && (s.y + s.h < y0 || s.y > y1)) continue;
                        pdf.setDrawColor(...s.c); pdf.setLineWidth(s.t * K); pdf.setLineDashPattern(s.dot ? [s.t * K, s.t * K * 1.5] : [3 * s.t * K, 2 * s.t * K], 0);
                        if (s.horiz) { const yy = oy + (s.y + s.t / 2 - (y0 || 0)) * K; pdf.line(r2(X0 + s.x * K), r2(yy), r2(X0 + (s.x + s.w) * K), r2(yy)); }
                        else { const xx = X0 + (s.x + s.t / 2) * K; pdf.line(r2(xx), r2(oy + (a - (y0 || 0)) * K), r2(xx), r2(oy + (b - (y0 || 0)) * K)); }
                        pdf.setLineDashPattern([], 0);
                    }
                }
                for (const im of P.images) {
                    if (y0 !== null && (im.y < y0 - 0.5 || im.y >= y1)) continue; const c = imgCache.get(im.src);
                    try { pdf.addImage(c.d, c.f, r2(X0 + im.x * K), r2(oy + (im.y - (y0 || 0)) * K), r2(im.w * K), r2(im.h * K), undefined, 'FAST'); } catch (e) { console.warn('Slika nije dodata u PDF', e); }
                }
                for (const t of P.texts) {
                    if (y0 !== null && (t.top < y0 - 0.5 || t.top >= y1)) continue;
                    pdf.setFont('Roboto', t.wt === 700 ? 'bold' : t.it ? 'italic' : 'normal'); pdf.setFontSize(r2(t.size * K)); pdf.setTextColor(...t.col);
                    const bx = r2(X0 + t.x * K), by = r2(oy + (t.base - (y0 || 0)) * K), o = { baseline: 'alphabetic' }; if (t.ls) o.charSpace = r2(t.ls * K);
                    pdf.text(t.text, bx, by, o);
                    if (t.ul) { pdf.setDrawColor(...t.col); pdf.setLineWidth(r2(t.size * K * 0.06)); const uy = by + t.size * K * 0.12; pdf.line(bx, r2(uy), r2(bx + t.w * K), r2(uy)); }
                }
            };
            const C = G.C, hexc = (h) => { const m = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(m.substr(i, 2), 16)); };
            for (let p = 0; p < pages; p++) {
                if (p) pdf.addPage('a4', 'portrait');
                if (header) drawSet(PH, null, null, 8 * this.MM2PT);
                drawSet(PB, br[p], br[p + 1], top * this.MM2PT);
                // podnožje: linija + tekst (kao @page margin box)
                const fy = (297 - 17 + 3) * this.MM2PT;
                pdf.setDrawColor(...hexc(C.line)); pdf.setLineWidth(0.2 * this.MM2PT); pdf.line(X0, fy, X0 + 182 * this.MM2PT, fy);
                pdf.setFont('Roboto', 'normal'); pdf.setFontSize(7); pdf.setTextColor(...hexc(C.muted));
                pdf.text(`${footer || ''}${p + 1} / ${pages}`, X0 + 91 * this.MM2PT, fy + 1.5 * this.MM2PT + 7 * 0.93, { align: 'center', baseline: 'alphabetic' });
            }
            return new Uint8Array(pdf.output('arraybuffer'));
        } finally { urls.forEach(u => URL.revokeObjectURL(u)); fr.remove(); }
    }
};
