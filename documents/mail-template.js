'use strict';
/* Documents: pure customer-notification HTML builder. */
function buildMailHtml({ nal, pm, ish, adr }) {
  const ok = ish === 'uvazena';
  const R = {
    ispravan: 'ustanovljeno je da je akumulator u potpunosti ispravan, te da ne poseduje proizvođačku grešku (poput kratkog spoja ili prekida).',
    neadekvatno: 'ustanovljeno je da je do nepravilnosti u radu došlo usled neadekvatnog održavanja ili nepravilne upotrebe akumulatora.',
    ostecenje: 'ustanovljeno je da akumulator poseduje fizičko oštećenje nastalo u toku eksploatacije, što isključuje pravo na reklamaciju.',
  };
  const pick = 'Akumulator možete preuzeti svakog radnog dana u periodu od 08:00 do 16:00 časova.';
  const body = ok
    ? `<p>Obaveštavamo Vas da je reklamacija za Vaš akumulator po radnom nalogu <b>${esc(nal)}</b> (${esc(pm)}) uvažena.</p><p>Detaljnim pregledom u našem servisu ustanovljeno je da je akumulator imao proizvođačku grešku. Shodno tome, izvršena je zamena akumulatora novim akumulatorom.</p><p>Nov akumulator, zajedno sa pripadajućom servisnom dokumentacijom, možete preuzeti svakog radnog dana u periodu od 08:00 do 16:00 časova.</p>`
    : `<p>Obaveštavamo Vas da je reklamacioni postupak za Vaš akumulator po radnom nalogu <b>${esc(nal)}</b> (${esc(pm)}) završen.</p><p>Na osnovu stručnog pregleda u našem servisu, ${R[ish]}</p><p>Shodno navedenom, Vaš akumulator nije predmet reklamacije. ${pick}</p>`;
  return `<div style="font-family:Arial,sans-serif;max-width:600px;color:#333;line-height:1.6;border:1px solid #e0e0e0;border-radius:8px;padding:25px"><div style="border-bottom:2px solid #f26222;margin-bottom:20px;padding-bottom:10px"><h3 style="margin:0;font-size:18px;text-transform:uppercase;color:${ok ? '#28a745' : '#333'}">${ok ? 'Obaveštenje o uvaženoj reklamaciji' : 'Izveštaj o završenoj reklamaciji'}</h3><span style="font-size:13px;color:#777">Radni nalog: ${esc(nal)}</span></div><p>Poštovani,</p>${body}<div style="background:#fcfcfc;border-left:4px solid #f26222;padding:15px;margin:25px 0"><b>Lokacija za preuzimanje:</b><br>${esc(adr)}<br><small>Radno vreme: 08:00 - 16:00h</small></div></div>`;
}

EK.documents = EK.documents || {};
EK.documents.mailTemplate = { buildMailHtml };
