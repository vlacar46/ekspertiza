'use strict';
/* UI: history dialog rendering and actions. */
const HIST_PAGE=20,HIST_MORE=50,histLimits=new Map();
function histDocRow(x){
  const stat=x=>{if(x.doc==='REVERS'){const p=PREZ.get(x.broj);return p?`<span class="hs ok">preuzeto${p.dat?' '+esc(p.dat.replace(/\.$/,'')):''}</span>`:''}
    if(x.ponisteno)return'<span class="hs">odluka poništena</span>';if(FINISH_DOCS.includes(x.doc))return docDone(x)?`<span class="hs ok">✓ odrađeno${verdict(x)===null?'':verdict(x)?' · opravdana':' · neopravdana'}</span>`:'<span class="hs">u izradi</span>';return''};
  return`<div class="hg hdoc"><span></span><span class="hn"><svg class="ic"><use href="#${DOC_ICN[x.doc]||'i-d-ekspertiza'}"/></svg>${esc(DOCS[x.doc]||'Ekspertiza')}</span><span class="ht">${esc(new Date(x.vreme).toLocaleString('sr-RS',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'}))}</span><span class="hst">${stat(x)}</span><span></span><span class="hbt">${FINISH_DOCS.includes(x.doc)&&!x.ponisteno&&!docDone(x)?'':`<button type="button" data-p="${x.id}" title="Napravi PDF originalnog dokumenta" aria-label="PDF originalnog dokumenta"><svg class="ic"><use href="#i-pdf"/></svg>PDF</button>`}<button type="button" data-l="${x.id}" title="Uvezi dokument u formu" aria-label="Uvezi dokument u formu"><svg class="ic"><use href="#i-import"/></svg>Uvezi</button><button type="button" class="x" data-d="${x.id}" title="Obriši zapis" aria-label="Obriši zapis iz arhive"><svg class="ic"><use href="#i-trash"/></svg>Obriši</button></span></div>`;
}
function histRender(){
  const all=Hist.peek(),type=$('hType')?$('hType').value:'',pool=type?all.filter(x=>x.doc===type):all;
  const {found,groups,shown}=groupHistorySnapshots(pool,$('hq').value,Object.keys(DOCS));
  $('hCount').textContent=groups.length>shown.length?`Prikazano ${shown.length} od ${groups.length} naloga (ukupno dokumenata u arhivi: ${all.length}) — suzite pretragu.`:`Pronađeno: ${groups.length} ${groups.length===1?'nalog':'naloga'}, ${found.length} dok. (ukupno u arhivi: ${all.length})`;
  $('hl').innerHTML=shown.length?`<div class="hg hhead"><span>Nalog</span><span>Korisnik / dokument</span><span>Model / sačuvano</span><span>Serijski br. / status</span><span>Prijem</span><span></span></div>`+shown.map(g=>{
    const nf=Nal.get(g.broj)?.f||{},f={...g.docs.reduce((m,x)=>({...x.f,...m}),{}),...nf},kor=nf.f_korisnik||g.docs.map(x=>x.korisnik).find(Boolean)||'',mes=[f.f_mesto_korisnika,f.f_telefon].filter(Boolean).join(' · '),mod=nf.f_model||g.docs.map(x=>x.model).find(Boolean)||'';
    const lim=histLimits.get(String(g.k))||HIST_PAGE,docs=g.docs.slice(0,lim),more=g.docs.length-docs.length;
    return`<div class="hgrp"><div class="hg hgh"><b class="hb">${esc(g.broj||'—')}</b><span class="hk">${esc(kor||'bez korisnika')}${mes?`<i>${esc(mes)}</i>`:''}</span><span class="hm">${brandIcon(mod)}${esc(mod||'—')}</span><span class="hs2">${esc(f.f_serijski||'—')}</span><span class="hd">${dfmt(pd(fd(f.f_d_prijem)))}</span><span class="hc">${g.docs.length} dok.</span></div>`+
      docs.map(histDocRow).join('')+
      (more?`<div class="hmore"><button type="button" data-hmore="${esc(String(g.k))}">Prikaži još ${Math.min(HIST_MORE,more)} dokumenata (preostalo ${more})</button></div>`:'')+'</div>'}).join(''):'<p class="mute">Nema sačuvanih dokumenata.</p>'}
// PDF originalnog dokumenta iz istorije: dokument se privremeno učita u formu, izveze, pa se vrati prethodno stanje (istorija se ne menja)
async function histPdf(id){const sn=Hist.peek().find(x=>x.id==id);if(!sn)return;
  if(VIEW==='form'&&DOC==='NALOG'&&Hist.hasContent(Hist.snap()))return toast('Prvo sačuvajte ili zatvorite nalog koji unosite.');
  const prevView=VIEW,prevDoc=DOC,prev=Hist.snap();if(prevDoc!=='NALOG')Hist.save();
  Hist.apply(sn);await exportDoc('pdf',true);
  if(prevView==='form'&&prevDoc!=='NALOG'&&Hist.hasContent(prev))Hist.apply(prev);else if(prevView==='form'){newDoc(false);setDoc('NALOG',1);showView('form')}else showView(prevView);
  const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;if(ux){if(prevView==='form'&&ux.focusFirstFormField)ux.focusFirstFormField();else if(!document.querySelector('dialog[open]')&&ux.focusDashboardTarget)ux.focusDashboardTarget()}}
$('hl').onclick=e=>{const b=e.target.closest('button');if(!b)return;const l=b.dataset.l,p=b.dataset.p,d=b.dataset.d,hmore=b.dataset.hmore;
  if(hmore!==undefined){histLimits.set(String(hmore),(histLimits.get(String(hmore))||HIST_PAGE)+HIST_MORE);histRender();return;}
  if(l){const s=Hist.peek().find(x=>x.id==l);if(s){const hd=$('dHist');if(hd){hd._returnFocus=null;hd.close()}openOrder(s.broj||('#'+s.id),s.doc)}}
  else if(p)histPdf(p);
  else if(d){const cur=Hist.peek(),del=cur.find(x=>x.id==d);if(!del)return;
    const rest=cur.filter(x=>x.id!=d),isLast=!!(del.broj&&!rest.some(x=>x.broj===del.broj)),openNo=$('f_id_br')?$('f_id_br').value.trim():'';
    const photosDeleted=isLast&&del.broj!==openNo;
    const msg='Obrisati dokument „'+(DOCS[del.doc]||del.doc)+'“ naloga '+(del.broj||'—')+' iz arhive?'+
      (isLast?(photosDeleted?' Ovo je poslednji dokument naloga; fotografije naloga se takođe brišu.':' Ovo je poslednji dokument naloga; fotografije ostaju sačuvane.'):' Ostali dokumenti i fotografije ostaju sačuvani.');
    const doIt=async()=>{
      if(b.disabled)return;b.disabled=true;
      const all=Hist.peek(),toKeep=all.filter(x=>x.id!=d),beforeBtns=Q('#hl button[data-d]'),idx=beforeBtns.findIndex(x=>String(x.dataset.d)===String(d));
      try{await LS.set(Hist.K,toKeep);await EkspertizaDB.flush();}
      catch(e){EkspertizaDB.flush().catch(()=>{});b.disabled=false;if(typeof reportStorageError==='function')reportStorageError(e,'Dokument nije obrisan iz arhive:');else toast('Dokument nije obrisan: '+((e&&e.message)||e));return;}
      if(del.doc===DOC&&del.broj===openNo)BASE=sigOf(Hist.snap());
      if(photosDeleted){try{await EkspertizaDB.deletePhotos('nalog:'+del.broj);}catch(e){toast('Dokument je obrisan, ali fotografije naloga nisu uklonjene: '+((e&&e.message)||e),4500);}}
      histRender();
      const after=Q('#hl button[data-d]'),f=after[Math.min(Math.max(idx,0),after.length-1)]||$('hq');if(f)f.focus();
      toast('Dokument je obrisan iz arhive.');
    };
    const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
    if(ux&&ux.confirmThen)ux.confirmThen({title:'Obriši dokument?',message:msg,confirmLabel:'Obriši dokument',cancelLabel:'Otkaži'},doIt,b);
    else if(confirm(msg))doIt();
  }};
$('hq').oninput=()=>{histLimits.clear();histRender();};
(function initHistoryFilter(){const t=$('hType');if(!t)return;t.innerHTML='<option value="">Svi tipovi dokumenata</option>'+Object.entries(DOCS).map(([k,v])=>`<option value="${esc(k)}">${esc(v)}</option>`).join('');t.onchange=()=>{histLimits.clear();histRender()}})();
EK.ui.history = { histRender, histPdf, histLimits };
