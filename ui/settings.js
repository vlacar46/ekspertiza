'use strict';
/* UI: settings form rendering, servicemen/signatures and first-run setup wizard. */
function loadSettings(){const s={...DEF,...LS.get('ekspertiza_podesavanja_servisa',{})};applyThemeSettings(s);applyLook(s.izgled||'modern');applyFx(s.efekti===true);G={...GDEF,...(s.granice||{})};LIM.forEach(([k])=>{if(!(G[k]>0))G[k]=GDEF[k];$('g_'+k).value=fmt(G[k])});applyLimits();
  ['naziv','adresa','mesto','tel','email'].forEach(k=>$('s_'+k).value=s[k]||'');$('s_serviseri_list').value=s.serviseri||'';$('s_oprema').value=s.oprema||'';$('s_vansud').value=s.vansud||'';fillServiseri();$('s_logo_on').checked=s.logoPdf!==false;logoPending=undefined;logoPreview(s.logoData||'');
  TXF.forEach(f=>{const v=s.tx?.[f.p]??(f.p.startsWith('revers.')?s.revers?.[f.p.slice(7)]:undefined);$(f.id).value=typeof v==='string'&&v.trim()?v:f.o});$('s_rv_rok').value=parseInt(s.reversRok)>0?s.reversRok:ORIG.revers.rokDana;
  applyTexts();reversInfo()}
function reversInfo(){const R=T().revers;$('rTxt').innerHTML=`<b>Saglasnost:</b> ${esc(R.saglasnost)}<br><b>${esc(R.napomenaNaslov)}</b> ${esc(R.napomena)}<br><small class="mute">Ovi tekstovi se štampaju na reversu. Menjaju se u Podešavanja → Dokumenti.</small>`}
function fillServiseri(){const l=$('s_serviseri_list').value.split(',').map(x=>x.trim().toUpperCase()).filter(Boolean),sel=$('m_serviser'),cur=LS.get('aktivni_serviser','');
  sel.innerHTML=l.map(x=>`<option>${esc(x)}</option>`).join('');sel.value=l.includes(cur)?cur:l[0]||'';setServiser()}
function setServiser(){const v=$('m_serviser').value;$('active-serviser-name').textContent=v;LS.set('aktivni_serviser',v);
  const w=v.split(/\s+/).filter(Boolean);$('nsName').textContent=v||'nije izabran';$('nsAv').textContent=(w.length>1?w[0][0]+w[w.length-1][0]:(w[0]||'–').slice(0,2)).toUpperCase();$('nServ').title='Aktivni serviser: '+(v||'—')}
function setTab(t){Q('#setTabs button').forEach(b=>b.classList.toggle('on',b.dataset.tab===t));Q('#dSet [data-pane]').forEach(p=>p.hidden=p.dataset.pane!==t)}
function fit512(f){return new Promise((res,rej)=>{const r=new FileReader();r.onerror=rej;r.onload=()=>{const im=new Image();im.onerror=rej;
  im.onload=()=>{const c=document.createElement('canvas');c.width=512;c.height=256;const x=c.getContext('2d'),k=Math.min(512/im.width,256/im.height),w=im.width*k,h=im.height*k;
    x.drawImage(im,(512-w)/2,(256-h)/2,w,h);if(Math.abs(im.width/im.height-2)>.05)toast('Slika je prilagođena na 512 × 256.');res(c.toDataURL('image/png'))};im.src=r.result};r.readAsDataURL(f)})}
// serviseri: čuvaju se kao i ranije (imena velikim slovima, razdvojena zarezom u skrivenom polju ta), potpisi u Sig; prikaz je lista sa ikonama
const SB=(ic,t,a='')=>`<button type="button" class="sbtn${/data-sdel|data-sigdel/.test(a)?' danger':''}" ${a} title="${t}" aria-label="${t}"><svg class="ic"><use href="#${ic}"/></svg></button>`;
function sigList(ta,box){const names=[...new Set(ta.value.split(',').map(x=>x.trim().toUpperCase()).filter(Boolean))],ed=box.dataset.edit||'',NEW='\u0000';
  const form=(v)=>`<div class="sigrow sedit"><input class="u" data-sname value="${esc(v)}" maxlength="60" placeholder="Ime i prezime servisera" autocomplete="off">${SB('i-check','Sačuvaj','data-sok')}${SB('i-x','Odustani','data-scancel')}</div>`;
  box.innerHTML=names.map(n=>{if(ed===n)return form(n);const g=Sig.get(n);
    return`<div class="sigrow"><b>${esc(n)}</b>${g?`<img src="${g}" alt="potpis">`:'<span class="mute">nema potpisa</span>'}<label class="sbtn" title="${g?'Zameni potpis':'Učitaj potpis'}"><svg class="ic"><use href="#i-upload"/></svg><input type="file" accept="image/*" hidden data-sig="${esc(n)}"></label>${g?SB('i-x','Ukloni potpis',`data-sigdel="${esc(n)}"`):''}${SB('i-edit','Izmeni ime',`data-sedit="${esc(n)}"`)}${SB('i-trash','Izbriši servisera',`data-sdel="${esc(n)}"`)}</div>`}).join('')
    +(ed===NEW?form(''):'')+`<button type="button" class="btn sadd" data-sadd><svg class="ic"><use href="#i-add"/></svg>Dodaj servisera</button>`;
  const again=()=>sigList(ta,box),clean=x=>x.replace(/,/g,' ').replace(/\s+/g,' ').trim().toUpperCase();
  const commit=()=>{const inp=box.querySelector('[data-sname]');if(!inp)return;const nv=clean(inp.value),old=ed===NEW?'':ed;
    if(!nv){inp.classList.add('err');return toast('Unesite ime servisera.')}
    if(nv!==old&&names.includes(nv)){inp.classList.add('err');return toast('Taj serviser već postoji.')}
    if(old){ta.value=names.map(x=>x===old?nv:x).join(', ');if(nv!==old){const g=Sig.get(old);if(g)Sig.set(nv,g);Sig.set(old,'')}}else ta.value=names.concat(nv).join(', ');
    box.dataset.edit='';again()};
  const f=box.querySelector('[data-sname]');if(f){f.focus();f.select()}
  box.onkeydown=e=>{if(!e.target.matches('[data-sname]'))return;if(e.key==='Enter'){e.preventDefault();e.stopPropagation();commit()}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();box.dataset.edit='';again()}};
  box.onchange=async e=>{const i=e.target.closest('[data-sig]');if(!i||!i.files[0])return;try{Sig.set(i.dataset.sig,await fit512(i.files[0]))}catch(x){toast('Slika nije učitana.')}again()};
  box.onclick=e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
    if(d.sigdel!==undefined){Sig.set(d.sigdel,'');again()}
    else if(d.sadd!==undefined){box.dataset.edit=NEW;again()}
    else if(d.sedit!==undefined){box.dataset.edit=d.sedit;again()}
    else if(d.sdel!==undefined){if(!confirm(`Izbrisati servisera ${d.sdel} i njegov potpis?`))return;ta.value=names.filter(x=>x!==d.sdel).join(', ');Sig.set(d.sdel,'');again()}
    else if(d.sok!==undefined)commit();
    else if(d.scancel!==undefined){box.dataset.edit='';again()}}}
/* ---------- prvo pokretanje: čarobnjak za podešavanje ---------- */
function setupMaybe(){let has=false;try{has=LS.get('setup_done',false)||!!LS.get('ekspertiza_podesavanja_servisa',null)}catch(e){}
  if(has)return;$('dSetup').showModal();$('su_naziv').focus()}
function initSetup(){const D=$('dSetup'),up=id=>$(id).value.trim().toUpperCase();
  D.addEventListener('cancel',e=>e.preventDefault());
  $('stSkip').onclick=()=>{LS.set('setup_done',true);D.close()};
  $('stNext').onclick=()=>{if(!$('su_naziv').value.trim()){$('su_naziv').classList.add('err');return toast('Unesite naziv servisa.')}$('su_naziv').classList.remove('err');$('st1').hidden=true;$('st2').hidden=false;sigList($('su_serv'),$('su_sig'));$('su_sig').dataset.edit='\u0000';sigList($('su_serv'),$('su_sig'))};
  $('stBack').onclick=()=>{$('st2').hidden=true;$('st1').hidden=false};
  $('stDone').onclick=()=>{const sv=$('su_serv').value.split(',').map(x=>x.trim()).filter(Boolean);if(!sv.length)return toast('Dodajte bar jednog servisera.')
    LS.set('ekspertiza_podesavanja_servisa',{naziv:up('su_naziv'),adresa:up('su_adresa'),mesto:up('su_mesto'),tel:$('su_tel').value.trim(),email:$('su_email').value.trim(),serviseri:sv.join(', ')});
    LS.set('setup_done',true);loadSettings();D.close();toast('Servis je podešen. Može da se menja u ⚙.');$('f_korisnik').focus()}}
EK.ui.settings = { loadSettings, reversInfo, fillServiseri, setServiser, setTab, fit512, SB, sigList, setupMaybe, initSetup };
