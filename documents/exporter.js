'use strict';
/* Documents: validation and export coordination (PDF/Word specific rendering lives in pdf/ and documents/word-export.js). */
/* ---------- izvoz ---------- */
function validate(){const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;if(ux&&ux.clearFormErrors)ux.clearFormErrors();else Q('.err').forEach(x=>x.classList.remove('err'));
  const need=requiredDocumentFields(DOC);
  const bad=need.filter(i=>!$(i).value.trim());Q('#form .d').forEach(x=>{if(x.value&&!pd(x.value))bad.push(x.id)});
  if(bad.length){const msg='Dopunite označena polja ('+bad.length+').';if(ux&&ux.showFieldErrors)ux.showFieldErrors(bad,msg);else bad.forEach(i=>$(i).classList.add('err'));const f=$(bad[0]);f.scrollIntoView({block:'center'});f.focus();toast(msg);return false}
  if(DOC==='OPRAVDANA'&&!document.querySelector('[name=o_odluka]:checked')){if(ux&&ux.showFieldErrors)ux.showFieldErrors([],'Izaberite odluku o reklamaciji.',{decision:true});const r=$('od_kratak');if(r)r.focus();toast('Izaberite odluku o reklamaciji.');return false}
  return true}
const _c=GeneratorDOCX.collect.bind(GeneratorDOCX);
GeneratorDOCX.collect=function(){const d=_c(),m=mode();
  if(m==='KAPACITET'||m==='BEZ')d.tUOpt=d.tStruja='';
  if(m==='OPTERECENJE'||m==='BEZ')d.tAh=d.tPct=d.tC20=d.tStrujaPraznjenja='';
  if(m==='BEZ'||isAGM()){d.gustinaPrijem=[];d.gustinaDopuna=[];d.boje=[]}
  d.potpisSlika=Sig.get($('m_serviser').value);return d};
Opravdana.collect=function(){const g=GeneratorDOCX.collect(),v=id=>($(id)?.value||'').trim(),cells=id=>Q('#'+id+' input').map(i=>i.value.trim()),
    mo=v('f_model'),sp=mo.indexOf(' '),u15=v('t_u_opterecenje'),O=T().opravdana,l=$('o_losa').value;
  return{...g,broj:v('f_id_br'),telefon:v('f_telefon'),n:Q('#grid_prijem input').length,agm:isAGM(),servis:g.naziv,korisnik:v('f_korisnik'),brend:sp>0?mo.slice(0,sp):'',model:sp>0?mo.slice(sp+1):mo,v:v('f_v'),ah:v('f_ah'),serijski:v('f_serijski'),
    dProdaja:v('f_d_prodaja'),dPrijem:v('f_d_prijem'),gustine:isAGM()?[]:cells('grid_prijem'),boje:isAGM()?[]:cells('grid_boja'),losa:l===''?-1:+l,uPrijem:v('t_u_prijem'),
    uPre:v('t_u_posle_dopune')||v('t_u_prijem'),struja:v('t_struja_testa'),u15,rezim:mode(),granicaKap:fmt(G.zdravlje),strujaPraz:v('t_struja_praznjenja'),
    vreme:(v('t_h')||v('t_m')||v('t_s'))?`${num(v('t_h'))||0}:${String(num(v('t_m'))||0).padStart(2,'0')}:${String(num(v('t_s'))||0).padStart(2,'0')}`:'',
    ispod:mode()==='KAPACITET'?(isNaN(num(v('t_izmereno_procenat')))?'':num(v('t_izmereno_procenat'))<G.zdravlje?O.test.da:O.test.ne):isNaN(num(u15))?'':num(u15)<=O.granicaNapona?O.test.da:O.test.ne,
    odluka:document.querySelector('[name=o_odluka]:checked')?.value||'',komentar:v('o_komentar')}};
// nalazi faktor skaliranja k (<=1) tako da dokument širine wmm stane u visinu hmm (safety = deo visine koji smemo da popunimo)
async function exportDoc(kind,noSave){if(DOC==='NALOG')return;if(DOC==='REVERS'&&kind!=='pdf')return toast('Revers se izvozi samo kao PDF.');if(!validate())return;
  if(!noSave){
    if(typeof confirmConflictAsync==='function'){if(!(await confirmConflictAsync()))return false;}else if(!confirmConflict())return;
    const saved=Hist.save(true);
    if(!saved){toast('Dokument nema sadržaj za čuvanje u istoriji.');return false;}
    try{await Hist.lastSavePromise;await EkspertizaDB.flush();}
    catch(e){EkspertizaDB.flush().catch(()=>{});if(typeof reportStorageError==='function')reportStorageError(e,'Dokument nije sačuvan u istoriji:');else toast('Dokument nije sačuvan u istoriji: '+((e&&e.message)||e));return false;}
  }
  applyTexts();const ime=T().imeFajla=fname();GeneratorPDF.photos=kind==='pdf'?PHOTOS:[];GeneratorPDF.logo=GeneratorDOCX.logo=await pdfLogo();
  try{const ok=kind==='pdf'?await renderPdfDocument(ime):await renderWordDocument(ime);if(ok===false)return false;
    if(!window.__batchPdf)toast(noSave?'PDF je napravljen.':'Dokument je izvezen i sačuvan u istoriji.');return true}
  catch(e){console.error(e);toast('Greška pri izvozu: '+((e&&e.message)||e));return false}}
/* ---------- naziv fajla: vrsta dokumenta(broj)-korisnik ---------- */
function fname(){const san=x=>x.replace(/[\\/:*?"<>|{}]/g,'-').replace(/\s+/g,' ').trim();return`${DOC==='REVERS'?'Revers':DOCS[DOC]}(${san($('f_id_br').value)})-${san($('f_korisnik').value)}`}
EK.documents.exporter = { validate, exportDoc, fname };

