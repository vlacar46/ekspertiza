'use strict';
/* Documents: Word document rendering coordination (DOCX generation itself stays in js/generator_docx.js and js/opravdana.js). */
async function renderWordDocument(ime) {
  if (DOC === 'OPRAVDANA') {
    const d = Opravdana.collect();
    if (!d.odluka) { toast('Izaberite odluku o reklamaciji.'); return false; }
    saveAs(await docx.Packer.toBlob(Opravdana.toDocx(d, docx)), ime + '.docx');
    return true;
  }
  T().podnozje.stranica = `${DOCS[DOC]} {brojEkspertize} | Strana `;
  await GeneratorDOCX.generate();
  return true;
}

EK.documents = EK.documents || {};
EK.documents.word = { renderWordDocument };
