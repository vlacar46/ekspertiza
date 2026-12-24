'use strict';
/* PDF: fit-to-page helper and print/PDF rendering coordination (print engine stays in js/generator_pdf.js). */
function fitK(d, wmm = 182, hmm = 273, safety = .95, noHead = false) {
  const w = document.createElement('div');
  w.style.cssText = `position:fixed;left:-10000px;top:0;width:${wmm}mm`;
  document.body.appendChild(w);
  const lim = hmm / 25.4 * 96 * safety;
  let k = 1;
  for (let i = 0; i < 10; i++) {
    w.innerHTML = Opravdana.toHtml(d, k, noHead);
    const h = w.offsetHeight;
    if (h <= lim || k <= .45) break;
    k = Math.max(.45, k * lim / h * .98);
  }
  w.remove();
  return k;
}
async function renderPdfDocument(ime) {
  if (DOC === 'REVERS') {
    const d = Revers.collect();
    await GeneratorPDF.render(Revers.toHtml(d, T()), ime + '.pdf', GeneratorDOCX.fill(T().revers.stranica, d), GeneratorPDF.headerHtml(d, T()));
    return true;
  }
  if (DOC === 'OPRAVDANA') {
    const d = Opravdana.collect(), O = T().opravdana;
    if (!d.odluka) { toast('Izaberite odluku o reklamaciji.'); return false; }
    await GeneratorPDF.render(Opravdana.toPdf(d, T()), ime + '.pdf', O.stranica, GeneratorPDF.headerHtml(d, T()));
    return true;
  }
  T().podnozje.stranica = `${DOCS[DOC]} {brojEkspertize} | Strana `;
  await GeneratorPDF.generate();
  return true;
}

EK.pdf = EK.pdf || {};
EK.pdf.export = { fitK, renderPdfDocument };
