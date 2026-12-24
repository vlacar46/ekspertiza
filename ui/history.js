'use strict';
/* UI: history dialog rendering and actions. */
function histRender(){
  const all=Hist.peek(),{found,groups,shown}=groupHistorySnapshots(all,$('hq').value,Object.keys(DOCS));
  $('hCount').textContent=groups.length>shown.length?`Prikazano ${shown.length} od ${groups.length} naloga (ukupno dokumenata u arhivi: ${all.length}) — suzite pretragu.`:`Pronađeno: ${groups.length} ${groups.length===1?'nalog':'naloga'}, ${found.length} dok. (ukupno u arhivi: ${all.length})`;
  const stat=x=>{if(x.doc==='REVERS'){const p=PREZ.get(x.broj);return p?`<span class="hs ok">preuzeto${p.dat?' '+esc(p.dat.replace(/\.$/,'')):''}</span>`:''}
    if(x.ponisteno)return'<span class="hs">odluka poništena</span>';if(FINISH_DOCS.includes(x.doc))return docDone(x)?`<span class="hs ok">✓ odrađeno${verdict(x)===null?'':verdict(x)?' · opravdana':' · neopravdana'}</span>`:'<span class="hs">u izradi</span>';return''};
  $('hl').innerHTML=shown.length?`<div class="hg hhead"><span>Nalog</span><span>Korisnik / dokument</span><span>Model / sačuvano</span><span>Serijski br. / status</span><span>Prijem</span><span></span></div>`+shown.map(g=>{
    const nf=Nal.get(g.broj)?.f||{},top=g.docs[0],f={...g.docs.reduce((m,x)=>({...x.f,...m}),{}),...nf},kor=nf.f_korisnik||g.docs.map(x=>x.korisnik).find(Boolean)||'',mes=[f.f_mesto_korisnika,f.f_telefon].filter(Boolean).join(' · '),mod=nf.f_model||g.docs.map(x=>x.model).find(Boolean)||'';
    return`<div class="hgrp"><div class="hg hgh"><b class="hb">${esc(g.broj||'—')}</b><span class="hk">${esc(kor||'bez korisnika')}${mes?`<i>${esc(mes)}</i>`:''}</span><span class="hm">${brandIcon(mod)}${esc(mod||'—')}</span><span class="hs2">${esc(f.f_serijski||'—')}</span><span class="hd">${dfmt(pd(fd(f.f_d_prijem)))}</span><span class="hc">${g.docs.length} dok.</span></div>`+
      g.docs.map(x=>`<div class="hg hdoc"><span></span><span class="hn"><svg class="ic"><use href="#${DOC_ICN[x.doc]||'i-d-ekspertiza'}"/></svg>${esc(DOCS[x.doc]||'Ekspertiza')}</span><span class="ht">${esc(new Date(x.vreme).toLocaleString('sr-RS',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'}))}</span><span class="hst">${stat(x)}</span><span></span><span class="hbt">${FINISH_DOCS.includes(x.doc)&&!x.ponisteno&&!docDone(x)?'':`<button data-p="${x.id}" title="Napravi PDF originalnog dokumenta"><svg class="ic"><use href="#i-pdf"/></svg>PDF</button>`}<button data-l="${x.id}" title="Uvezi dokument u formu"><svg class="ic"><use href="#i-import"/></svg>Uvezi</button><button class="x" data-d="${x.id}" title="Obriši zapis"><svg class="ic"><use href="#i-trash"/></svg>Obriši</button></span></div>`).join('')+'</div>'}).join(''):'<p class="mute">Nema sačuvanih dokumenata.</p>'}
// PDF originalnog dokumenta iz istorije: dokument se privremeno učita u formu, izveze, pa se vrati prethodno stanje (istorija se ne menja)
async function histPdf(id){const sn=Hist.peek().find(x=>x.id==id);if(!sn)return;
  if(VIEW==='form'&&DOC==='NALOG'&&Hist.hasContent(Hist.snap()))return toast('Prvo sačuvajte ili zatvorite nalog koji unosite.');
  const prevView=VIEW,prevDoc=DOC,prev=Hist.snap();if(prevDoc!=='NALOG')Hist.save();
  Hist.apply(sn);await exportDoc('pdf',true);
  if(prevView==='form'&&prevDoc!=='NALOG'&&Hist.hasContent(prev))Hist.apply(prev);else if(prevView==='form'){newDoc(false);setDoc('NALOG',1);showView('form')}else showView(prevView)}
$('hl').onclick=e=>{const b=e.target.closest('button');if(!b)return;const l=b.dataset.l,p=b.dataset.p,d=b.dataset.d;if(l){const s=Hist.peek().find(x=>x.id==l);if(s){$('dHist').close();openOrder(s.broj||('#'+s.id),s.doc)}}
  else if(p)histPdf(p);
  else if(d&&confirm('Obrisati zapis?')){const all=Hist.all(),del=all.find(x=>x.id==d),rest=all.filter(x=>x.id!=d);LS.set(Hist.K,rest);
    if(del&&del.doc===DOC&&del.broj===$('f_id_br').value.trim())BASE=sigOf(Hist.snap()); // obrisan dokument koji je otvoren u formi se ne vraća pri prelasku na drugi dokument
    if(del?.broj&&!rest.some(x=>x.broj===del.broj)&&del.broj!==$('f_id_br').value.trim())EkspertizaDB.deletePhotos('nalog:'+del.broj).catch(()=>{});histRender()}};
$('hq').oninput=histRender;
EK.ui.history = { histRender, histPdf };

