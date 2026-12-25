'use strict';
/* UI: autocomplete widget (ARIA combobox/listbox) and form search wiring. */
let acSeq=0;
function ac(inp,items,pick){
  const box=document.createElement('div');box.className='ac';box.id='ac_'+(++acSeq);box.setAttribute('role','listbox');
  inp.parentNode.appendChild(box);
  inp.dataset.ac='1';
  inp.setAttribute('role','combobox');inp.setAttribute('aria-autocomplete','list');inp.setAttribute('aria-expanded','false');inp.setAttribute('aria-controls',box.id);inp.setAttribute('autocomplete','off');
  let list=[],ix=0;
  const close=()=>{box.style.display='none';list=[];inp.setAttribute('aria-expanded','false');inp.removeAttribute('aria-activedescendant')};
  const draw=()=>{
    if(!list.length){close();box.innerHTML='';return}
    box.innerHTML=list.map((x,i)=>`<div id="${box.id}_i${i}" class="${i===ix?'on':''}" role="option" aria-selected="${i===ix?'true':'false'}" data-i="${i}">${x.html}</div>`).join('');
    box.style.display='block';inp.setAttribute('aria-expanded','true');inp.setAttribute('aria-activedescendant',box.id+'_i'+ix);
    const on=box.querySelector('.on');if(on&&on.scrollIntoView)try{on.scrollIntoView({block:'nearest'})}catch(e){}
  };
  inp.addEventListener('input',()=>{list=items(inp.value.toUpperCase().trim());ix=0;draw()});
  inp.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return}
    if(!list.length)return;
    if(e.key==='ArrowDown'){e.preventDefault();e.stopPropagation();ix=(ix+1)%list.length;draw()}
    else if(e.key==='ArrowUp'){e.preventDefault();e.stopPropagation();ix=(ix-1+list.length)%list.length;draw()}
    else if(e.key==='Home'){e.preventDefault();e.stopPropagation();ix=0;draw()}
    else if(e.key==='End'){e.preventDefault();e.stopPropagation();ix=list.length-1;draw()}
    else if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.stopPropagation();const x=list[ix];close();pick(x)}
    else if(e.key==='Tab'){close()}
  });
  box.addEventListener('mousedown',e=>{const d=e.target.closest('[data-i]');if(d){e.preventDefault();const x=list[+d.dataset.i];close();pick(x)}});
  inp.addEventListener('blur',()=>setTimeout(close,120));
}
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
