'use strict';
/* UI: autocomplete widget and form search wiring. */
function ac(inp,items,pick){const box=document.createElement('div');box.className='ac';inp.parentNode.appendChild(box);let list=[],ix=0;
  const close=()=>{box.style.display='none';list=[]},draw=()=>{box.innerHTML=list.map((x,i)=>`<div class="${i===ix?'on':''}" data-i="${i}">${x.html}</div>`).join('');box.style.display=list.length?'block':'none'};
  inp.addEventListener('input',()=>{list=items(inp.value.toUpperCase().trim());ix=0;draw()});
  inp.addEventListener('keydown',e=>{if(!list.length)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();ix=(ix+(e.key==='ArrowDown'?1:-1)+list.length)%list.length;draw()}
    else if(e.key==='Enter'){e.preventDefault();e.stopPropagation();const x=list[ix];close();pick(x)}else if(e.key==='Escape'){e.stopPropagation();close()}});
  box.addEventListener('mousedown',e=>{const d=e.target.closest('[data-i]');if(d){e.preventDefault();const x=list[+d.dataset.i];close();pick(x)}});
  inp.addEventListener('blur',()=>setTimeout(close,120))}
function applyBatteryModel(name,force=false){
  const key=String(name||'').trim().toUpperCase(),b=bazaAkumulatora[key];if(!b)return false;
  $('f_model').value=key;
  const modelChanged=$('f_model').dataset.appliedModel!==key;
  [['f_v','v'],['f_ah','ah'],['f_cca','cca']].forEach(([id,k])=>{const el=$(id),val=String(b[k]??'');if(force||modelChanged||!el.value.trim())el.value=val});
  if(force||!$('f_garancija').dataset.manual){delete $('f_garancija').dataset.manual;setWarrantyFromModel(b)}
  $('f_model').dataset.appliedModel=key;onEN();syncCells();calcC20();refresh();return true;
}
function setupSearch(){
  ac($('f_model'),q=>suggestModels(q,bazaAkumulatora),
    x=>{applyBatteryModel(x.v,true);$('f_serijski').focus()});
  const MS=bazaMesta.map(m=>({...m,s:m.naselje+' '+m.opstina}));
  ac($('f_mesto_korisnika'),q=>suggestPlaces(q,MS),
    x=>{$('f_mesto_korisnika').value=x.v;$('f_model').focus()});
  ac($('f_prodavac'),q=>suggestSellers(q,PV.all()),
    x=>{$('f_prodavac').value=x.v;$('f_korisnik').focus()});
  // korisnik se predlaže tek kad ima bar 3 različita naloga (isti nalog sa revers+izveštaj+... se broji jednom)
  ac($('f_korisnik'),q=>suggestCustomers(q,$('f_prodavac').value,Hist.peek(),Object.values(Nal.peekAll()),3),
    x=>{$('f_korisnik').value=x.v;if(x.m)$('f_mesto_korisnika').value=x.m;if(x.tel&&!$('f_telefon').value)$('f_telefon').value=x.tel;$('f_model').focus()});
}
EK.ui = EK.ui || {}; EK.ui.autocomplete = { ac, applyBatteryModel, setupSearch };
