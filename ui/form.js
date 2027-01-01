'use strict';
/* UI: document form, battery-test inputs, live checks, template and auto-text actions. */
let DOC = 'EKSPERTIZA', TPL = {}; window.CURRENT_DOC = DOC;
const MODES = { OPTERECENJE: 'Opterećenje', KAPACITET: 'Kapacitet', OBA: 'Opterećenje + Kapacitet', BEZ: 'Bez testa' };
const GR = { prijem: 'Gustina pri prijemu', dopuna: 'Gustina nakon dopune', boja: 'Boja elektrolita' };
const DENS = ['1,10', '1,14', '1,18', '1,22', '1,26', '1,28'], COL = ['PROVIDNA', 'BELA', 'BRAON', 'SIVA'];
const mode = () => $('test-type-select').value;
const isAGM = () => ['agm', 'gel', 'li-ion'].includes(battTip());
const dv = i => num(fdens(i.value));
const dens = id => Q('#grid_' + id + ' input').map(dv).filter(x => !isNaN(x));

/* ---------- segmenti ---------- */
function seg(el,obj,set){el.innerHTML=Object.entries(obj).map(([k,l])=>`<button type="button" data-k="${k}">${l}</button>`).join('');
  el.onclick=e=>{const k=e.target.closest('[data-k]')?.dataset.k;if(k)set(k)}}
const mark=(el,k)=>[...el.children].forEach(b=>b.classList.toggle('on',b.dataset.k===k));
function updateContextLabels(){
  const nav=$('nav')&&Q('#nav [data-go="sec-nalaz"]')[0],sp=nav&&nav.querySelector('span');
  if(sp)sp.textContent=DOC==='OPRAVDANA'?'Odluka':'Nalaz';
  if(nav){nav.title=DOC==='OPRAVDANA'?'Odluka o reklamaciji (Ctrl+Alt+5)':'Nalaz (Ctrl+Alt+5)';nav.setAttribute('aria-label',DOC==='OPRAVDANA'?'Odluka o reklamaciji':'Nalaz');}
  const h=$('nalazTitle');if(h)h.textContent=DOC==='OPRAVDANA'?'Odluka o reklamaciji':'Nalaz';
}
function setDoc(d,quiet){if(d!=='NALOG'&&!DOCS[d])d='EKSPERTIZA';DOC=d;window.CURRENT_DOC=d;document.body.dataset.doc=d==='NALOG'?'N':d==='OPRAVDANA'?'O':d==='REVERS'?'R':'E';mark($('docs'),d);updDocBtn();if(d!=='NALOG'){const p=LS.set('doc',d);if(p&&typeof p.catch==='function')p.catch(e=>{if(typeof reportStorageError==='function')reportStorageError(e,'Izbor dokumenta nije sačuvan:');});}$('f_id_br').readOnly=d!=='NALOG';
  // Elektrolit ostaje sklopljen po defaultu (i za REVERS/OPRAVDANA); otvara se klikom ili navigacijom.
  $('sec-el').open=false;
  updateContextLabels();
  if(window.Ekspertiza&&EK.ui&&EK.ui.ux){if(EK.ui.ux.markRequiredFields)EK.ui.ux.markRequiredFields();if(!quiet&&EK.ui.ux.clearFormErrors)EK.ui.ux.clearFormErrors();}
  renderTpls();if(!quiet)refresh()}

function setMode(m,quiet){$('test-type-select').value=m;document.body.dataset.mode=m;mark($('modes'),m);Q('#modes button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.k===m?'true':'false'));if(!quiet)refresh()}
// za zapise bez sačuvanog režima: režim se zaključuje iz popunjenih polja
function inferMode(){const L=!!fv('t_u_opterecenje'),K=!!(fv('t_izmereno_procenat')||fv('t_preracunato_c20')||fv('t_izmereno_ah'));return L&&K?'OBA':K?'KAPACITET':'OPTERECENJE'}
/* ---------- tip baterije i garancija (iz baze, uz rezervu po nazivu) ---------- */
function dbItem(){return findBattery($('f_model').value)}
function battTip(){return batteryTypeFor($('f_model').value,dbItem())}
function garMeseci(){const g=num($('f_garancija')?.value);return g>0?g:G.garancija}
function setWarrantyFromModel(b){const el=$('f_garancija');if(!el||el.dataset.manual==='1')return;el.value=warrantyValueFor(b,G.garancija)}
function updateProd(){const b=$('prodHint'),dt=/EXIDE/i.test($('f_model').value)?exideDatum($('f_serijski').value):'';
  b.hidden=!dt||$('f_d_proizvodnja').value.trim()===dt;if(!b.hidden){b.dataset.d=dt;b.textContent='Prema serijskom broju: '+dt}}
/* ---------- proračuni ---------- */
function calcAge(){const a=pd($('f_d_prodaja').value),b=pd($('f_d_prijem').value),o=$('starost_text');
  if(!a||!b){o.textContent='Eksploatacija: --';delete o.dataset.raw;delete o.dataset.m;return}
  const m=monthsBetween(a,b);
  const n=m%10===1&&m%100!==11?'mesec':[2,3,4].includes(m%10)&&![12,13,14].includes(m%100)?'meseca':'meseci';
  o.textContent=`Eksploatacija: ${m} ${n}`;o.dataset.raw=`${m} ${n}`;o.dataset.m=m;
  if(!$('show-age').dataset.manual)$('show-age').checked=m>=P().prikaziEksploatacijuOdMeseci}
function onEN(){const v=num($('f_cca').value),s=$('t_struja_testa');if(!isNaN(v)&&!s.dataset.edited)s.value=Math.round(v*G.strujaFaktor)}
function calcMass(){const k=num($('f_m_kat').value),m=num($('f_m_izm').value);$('f_m_diff').value=k>0&&!isNaN(m)?massLossPct(k,m).toFixed(1).replace('.',',')+' %':''}
function calcC20(src){const nom=num($('f_ah').value),I=num($('t_struja_praznjenja').value),k=P().peukertK,A=$('t_izmereno_ah'),C=$('t_preracunato_c20'),PC=$('t_izmereno_procenat');
  const clearDerived=()=>{C.value='';if(src!=='pct')PC.value='';if(A.dataset.auto==='1'){A.value='';delete A.dataset.auto}};
  if(!(nom>0)){clearDerived();return}const f2=x=>x.toFixed(2).replace('.',',');
  if(src==='pct'){const p=num(PC.value);if(!isNaN(p)&&p>=0){C.value=f2(p/100*nom);A.value='';delete A.dataset.auto}else clearDerived();return}
  if(!(I>0)){clearDerived();return}let t;
  if(src==='ah'){const a=num(A.value);if(!(a>0)){clearDerived();return}t=a/I}
  else{t=(num($('t_h').value)||0)+(num($('t_m').value)||0)/60+(num($('t_s').value)||0)/3600;if(!(t>0)){clearDerived();return}A.value=f2(I*t);A.dataset.auto='1'}
  const c=peukertC20(nom,I,k,t);C.value=f2(c);PC.value=Math.round(c/nom*100)}

/* ---------- elektrolit ---------- */
function buildEl(){$('el-cards').innerHTML=Object.entries(GR).map(([id,l])=>`<div class="sub" id="sub_${id}"><div class="subh"><b>${l}</b><span class="chips">${(id==='boja'?COL:DENS).map(v=>`<button type="button" data-chip="${id}" data-v="${v}">${v}</button>`).join('')}</span></div><div class="cells" id="grid_${id}"></div></div>`).join('');
  const el=$('el-cards');
  el.onclick=e=>{const b=e.target.closest('[data-chip]');if(!b)return;Q('#grid_'+b.dataset.chip+' input').forEach(i=>{i.value=b.dataset.v;i.dataset.edited='1'});refresh()};
  el.addEventListener('input',e=>{const x=e.target;if(!x.dataset.cell)return;if(x.dataset.cell==='boja')x.value=x.value.toUpperCase();
    if(x.dataset.i==='0')Q('#grid_'+x.dataset.cell+' input').forEach((o,j)=>{if(j&&!o.dataset.edited)o.value=x.value});x.dataset.edited='1';refresh()});
  el.addEventListener('paste',e=>{const x=e.target,t=(e.clipboardData.getData('text')||'').trim().split(/[\s;]+/);if(!x.dataset.cell||t.length<2)return;e.preventDefault();
    const c=Q('#grid_'+x.dataset.cell+' input');t.forEach((v,j)=>{const o=c[+x.dataset.i+j];if(o){o.value=x.dataset.cell==='boja'?v.toUpperCase():fdens(v);o.dataset.edited='1'}});refresh()});
  syncCells(true)}
function syncCells(force){const n=$('f_v').value.trim()==='6'?3:6;
  Object.keys(GR).forEach(id=>{const g=$('grid_'+id);if(!force&&g.children.length===n)return;const old=[...g.querySelectorAll('input')].map(i=>i.value);g.style.setProperty('--n',n);
    g.innerHTML=Array.from({length:n},(_,i)=>`<input data-cell="${id}" data-i="${i}" placeholder="${i+1}" inputmode="${id==='boja'?'text':'decimal'}">`).join('');
    g.querySelectorAll('input').forEach((x,i)=>{x.value=old[i]||'';if(x.value)x.dataset.edited='1'})});
  $('pick').style.setProperty('--n',n);$('pick').innerHTML=Array.from({length:n},(_,i)=>`<button type="button" data-i="${i}">${i+1}</button>`).join('');if(+$('o_losa').value>=n)$('o_losa').value=''}
const spreadHit=(mx,mn)=>spreadHitValue(mx,mn,G.spread);
function autoLosa(){if($('o_losa').dataset.manual)return;const v=Q('#grid_prijem input').map(dv);const ok=v.filter(x=>!isNaN(x));
  if(!isAGM()&&ok.length>1&&spreadHit(Math.max(...ok),Math.min(...ok)))$('o_losa').value=v.indexOf(Math.min(...ok));else if($('o_losa').value!==''){$('o_losa').value='';Q('[name=o_odluka]').forEach(r=>r.checked=false)}}
function updatePick(){const l=$('o_losa').value,has=l!=='';Q('#pick button').forEach(b=>{b.classList.toggle('on',b.dataset.i===l);b.classList.toggle('lock',has&&b.dataset.i!==l)});
  Q('[name=o_odluka]').forEach(r=>r.disabled=has);if(has)$('od_kratak').checked=true}
/* ---------- provere i preporuka ---------- */
function status(A=analyze()){const L=[],ok=(c,t)=>L.push(`<div class="${c}">${t}</div>`),lim=P().minNaponTesta,m=mode(),
    u=num($('t_u_prijem').value),u15=num($('t_u_opterecenje').value),pc=num($('t_izmereno_procenat').value),dm=num($('f_m_diff').value);
  if(!isNaN(u))ok(u<G.duboko?'bad':'good',`Napon pri prijemu ${fmt(u)} V${u<G.duboko?' · duboko prazan':''}`);
  if((m==='OPTERECENJE'||m==='OBA')&&!isNaN(u15))ok(u15>lim?'good':'bad',`Test opterećenja ${fmt(u15)} V ${u15>lim?'>':'≤'} ${fmt(lim)} V`);
  if((m==='KAPACITET'||m==='OBA')&&!isNaN(pc))ok(pc>=P().zdravljeUpozorenjePct?'good':'bad',`Kapacitet ${pc}%`);
  if(!isNaN(dm))ok(dm>P().gubitakMaseUpozorenjePct?'bad':'good',`Gubitak mase ${$('f_m_diff').value}`);
  const d=dens('prijem');if(m!=='BEZ'&&!isAGM()&&d.length>1){const sp=Math.max(...d)-Math.min(...d);const hit=spreadHit(Math.max(...d),Math.min(...d));ok(hit?'bad':'good',`Razlika gustina ${sp.toFixed(2).replace('.',',')} g/cm³${hit?' · moguć kratak spoj':''}`)}
  {if(A.brown.length)ok('bad','Elektrolit braon boje — degradacija ploča');if(A.white.length)ok('bad','Elektrolit bele boje — sulfatizacija');if(A.low)ok('bad',`Gustina nakon dopune ispod ${fmt(G.gustinaMin)} g/cm³`);if(A.udLow)ok('bad','Napon nakon dopune je nizak')}
  if(fv('f_model')){const gm=garMeseci(),em=parseInt($('starost_text').dataset.m);ok('neu',`Tip: ${battTip().toUpperCase()}`);
    if(isNaN(em))ok('neu',`Garancija ${gm} mes`);else ok(em<=gm?'good':'bad',`Garancija ${gm} mes · eksploatacija ${em} mes — ${em<=gm?'u garanciji':'van garancije (+'+(em-gm)+' mes)'}`)}
  $('checks').innerHTML=L.join('')}
/* ---------- analizator nalaza: jedini izvor činjenica za preporuku, automatski tekst i zaključak ---------- */
/* UI adapter: reads form values into the pure facts DTO for testing/analyzer.js. */
function analyze(){
  const gridValues=id=>Q('#grid_'+id+' input').map(i=>i.value);
  return analyzeBattery({
    mode:mode(), agm:isAGM(), v:fv('f_v'), U:fv('t_u_prijem'), dop:fv('t_u_posle_dopune'),
    u15:fv('t_u_opterecenje'), pc:fv('t_izmereno_procenat'), c20:fv('t_preracunato_c20'), dm:fv('f_m_diff'),
    dopuna:gridValues('dopuna'), prijem:gridValues('prijem'), boja:gridValues('boja'),
  },G,P());
}
function recoKey(A=analyze()){return DOC==='EKSPERTIZA'&&!isNaN(num(fv('t_u_prijem')))?A.key:''}
function reco(A){const k=recoKey(A),t=TPL[k];$('reco').innerHTML=t?`<button type="button" data-t="${k}">★ Preporuka: ${esc(t.n)}</button>`:''}

/* ---------- šabloni ---------- */
const autosize=el=>{el.style.height='auto';el.style.height=el.scrollHeight+4+'px'};
function renderTpls(){const B=typeof bazaTekstova!=='undefined'?bazaTekstova:{},all=[];
  Object.entries(B).forEach(([k,v])=>all.push({k,n:v.naziv,m:v.misljenje,z:v.zakljucak,g:k.startsWith('izv_')?'Servisni izveštaj':'Ekspertiza'}));
  LS.get('custom_templates',[]).forEach((c,i)=>all.push({k:'c'+i,n:c.naziv,m:c.misljenje,z:c.zakljucak,c:i,g:'Moji šabloni'}));
  TPL=Object.fromEntries(all.map(x=>[x.k,x]));
  $('tplmenu').innerHTML=['Ekspertiza','Servisni izveštaj','Moji šabloni'].filter(g=>all.some(x=>x.g===g)).map(g=>`<div class="mg">${g}</div>`+all.filter(x=>x.g===g).map(x=>`<div class="tplrow"><button type="button" data-t="${x.k}">${esc(x.n)}</button>${x.c!==undefined?`<button type="button" class="tpl-del" data-del="${x.c}" title="Obriši šablon" aria-label="Obriši šablon ${esc(x.n)}">×</button>`:''}</div>`).join('')).join('');reco()}
function applyTpl(k){const t=TPL[k];if(!t)return false;const a=$('m_misljenje'),z=$('m_zakljucak');
  const old={m:a.value,z:z.value,pos:a.dataset.pos};
  const doApply=()=>{
    const u=LS.get('tpl_use',{});u[t.n]=(u[t.n]||0)+1;const tp=LS.set('tpl_use',u);if(tp&&typeof tp.catch==='function')tp.catch(e=>{if(typeof reportStorageError==='function')reportStorageError(e,'Brojač šablona nije sačuvan:');});
    a.value=t.m;delete a.dataset.pos;z.value=t.z.toUpperCase();autosize(a);z.classList.remove('err');a.classList.remove('err');
    if(window.Ekspertiza&&EK.ui&&EK.ui.ux&&EK.ui.ux.clearFieldError){EK.ui.ux.clearFieldError(a);EK.ui.ux.clearFieldError(z)}
    a.focus();refresh();
    const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
    if(ux&&ux.toastAction)ux.toastAction('Šablon „'+(t.n||'')+'“ je primenjen.','Poništi',()=>{a.value=old.m;z.value=old.z;if(old.pos!==undefined&&old.pos!==null)a.dataset.pos=old.pos;else delete a.dataset.pos;autosize(a);refresh();a.focus()},7000);
    else toast('Šablon je primenjen.');
    return true;
  };
  if(!a.value.trim()&&!z.value.trim())return doApply();
  const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
  if(ux&&ux.confirmThen){ux.confirmThen({title:'Zameniti tekst šablonom?',message:'Polja „Mišljenje servisa“ i/ili „Konačan zaključak“ već sadrže tekst. Zameniti ih šablonom „'+(t.n||'')+'“?',confirmLabel:'Zameni tekst',cancelLabel:'Otkaži',danger:false},doApply,$('bTplAll'));return false}
  if(!confirm('Zameniti postojeći tekst šablonom?'))return false;
  return doApply();
}
$('reco')?.addEventListener('click',e=>{const b=e.target.closest('[data-t]');if(!b)return;e.preventDefault();applyTpl(b.dataset.t)});
$('bTplAll').onclick=()=>{const m=$('tplmenu');m.hidden=!m.hidden;$('bTplAll').setAttribute('aria-expanded',m.hidden?'false':'true');if(!m.hidden){const first=m.querySelector('button[data-t]');if(first)setTimeout(()=>first.focus({preventScroll:true}),0)}};
$('tplmenu').onclick=e=>{
  const del=e.target.closest('[data-del]');
  if(del){e.preventDefault();e.stopPropagation();const idx=+del.dataset.del;const l=LS.get('custom_templates',[]),name=(l[idx]&&l[idx].naziv)||'šablon';
    const doDel=async()=>{const list=LS.get('custom_templates',[]);list.splice(idx,1);try{await LS.set('custom_templates',list);}catch(e){if(typeof reportStorageError==='function')reportStorageError(e,'Šablon nije obrisan:');return;}renderTpls();$('tplmenu').hidden=true;$('bTplAll').setAttribute('aria-expanded','false');$('bTplAll').focus();toast('Šablon je obrisan.')};
    const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
    if(ux&&ux.confirmThen)ux.confirmThen({title:'Obrisati šablon?',message:'Obrisati šablon „'+name+'“?',confirmLabel:'Obriši šablon',cancelLabel:'Otkaži'},doDel,$('bTplAll'));
    else if(confirm('Obrisati šablon?'))doDel();
    return;
  }
  const b=e.target.closest('[data-t]');if(!b)return;
  e.preventDefault();e.stopPropagation();$('tplmenu').hidden=true;$('bTplAll').setAttribute('aria-expanded','false');applyTpl(b.dataset.t);
};
$('tplmenu').addEventListener('keydown',e=>{
  const btns=[...$('tplmenu').querySelectorAll('button')];const cur=e.target.closest&&e.target.closest('button');if(!cur||!btns.length)return;const i=btns.indexOf(cur);let n=i;
  if(e.key==='ArrowDown')n=(i+1)%btns.length;else if(e.key==='ArrowUp')n=(i-1+btns.length)%btns.length;else if(e.key==='Home')n=0;else if(e.key==='End')n=btns.length-1;else return;
  e.preventDefault();btns[n].focus();
});
document.addEventListener('click',e=>{
  if(!e.target.closest('#docMenuWrap')&&!$('docs').hidden)docMenu(false);
  if(!e.target.closest('#tplmenu')&&!e.target.closest('#bTplAll')&&!$('tplmenu').hidden){$('tplmenu').hidden=true;$('bTplAll').setAttribute('aria-expanded','false')}
});

/* ---------- pomoćna dugmad: ubacuju izmerene vrednosti u tekst mišljenja ---------- */
const fv=id=>$(id).value.trim();
/* ---------- fizička oštećenja kućišta i polnog izvoda ---------- */
function physicalDamage(){if(DOC==='OPRAVDANA')return{case:false,terminal:false};return {case:!!$('damage_case')?.checked,terminal:!!$('damage_terminal')?.checked}}
function physicalDamageText(d){const out=[];if(d.case)out.push('Vizuelnim pregledom utvrđeno je fizičko oštećenje kućišta (kutije) akumulatora.');if(d.terminal)out.push('Vizuelnim pregledom utvrđeno je fizičko oštećenje kleme, odnosno polnog izvoda akumulatora.');return out}
/* ---------- ★ automatski tekst mišljenja iz unetih podataka ---------- */
function autoText(){const a=analyze();if(!a.U||isNaN(a.u))return{err:'Unesite bar napon pri prijemu.'};
  const damage=physicalDamage(),hasDamage=damage.case||damage.terminal;
  const M=fv('f_model'),nc=Q('#grid_prijem input').length,sest=nc===3?'tri':'šest',out=[],tests=[],d2=x=>x.toFixed(2).replace('.',','),lim=fmt(a.lim);
  const st={deep:'u duboko ispražnjenom stanju ',low:'u ispražnjenom stanju ',over:'u prepunjavanom stanju '}[a.stanje]||'';
  const s1=`Akumulator${M?' '+M:''} je zaprimljen u servis ${st}sa izmerenim naponom U = ${a.U} V`;
  out.push(a.dop?`${s1}, nakon čega je izvršena kontrolna električna dopuna sa izmerenim naponom nakon stabilizacije U = ${a.ud} V.`:s1+'.');
  if(a.udLow)out.push(`Napon nakon dopune je ispod očekivane vrednosti od ${fmt(+(G.posleDopuneMin*a.sc).toFixed(2))} V, što ukazuje na smanjenu sposobnost akumulatora da zadrži napunjenost.`);
  if(a.stanje==='deep')out.push(a.hard||a.soft?'Prilikom dubokog pražnjenja akumulatora dolazi do sulfatizacije ploča, čime se trajno smanjuje njihova efektivna površina i povećava unutrašnji otpor. Takvo stanje je direktna posledica dubokog pražnjenja i neadekvatnog održavanja akumulatora.':'Početno duboko pražnjenje posledica je uslova korišćenja, a ne proizvođačke greške.');
  if(a.stanje==='over'&&a.mass!=='loss')out.push('Povišen napon pri prijemu ukazuje na to da je akumulator neposredno pre prijema bio punjen.');
  if(a.t){tests.push('testa opterećenja');const pre=`Tokom ispitivanja startne sposobnosti od ${Math.round(G.strujaFaktor*100)}% nominalne startne struje u trajanju od 15 sekundi, akumulator `;
    out.push(a.t==='fail'?`${pre}nije zadržao napon iznad granične vrednosti U > ${lim} V, tačnije U = ${a.u15} V${a.kratak?'.':', što ukazuje na povećan unutrašnji otpor i smanjenu startnu sposobnost.'}`
      :a.t==='border'?`${pre}je zadržao napon iznad granične vrednosti U > ${lim} V, tačnije U = ${a.u15} V, ali uz smanjenu rezervu startne snage.`
      :`${pre}je zadržao napon iznad granične vrednosti U > ${lim} V, tačnije U = ${a.u15} V, što dokazuje električnu ispravnost svih ${sest} ćelija i sposobnost akumulatora da obezbedi potrebnu startnu snagu prilikom pokretanja elektro-pokretača.`)}
  if(a.c){tests.push('testa kapaciteta');const r=`${a.c20?`C20 = ${a.c20} Ah (${a.pc} % nominalnog kapaciteta)`:`${a.pc} % nominalnog kapaciteta`}`;
    out.push(a.c==='pass'?`Tokom ispitivanja kapaciteta akumulator je dao rezultat ${r}, što je iznad granice od ${a.cap} %.`
      :a.c==='fail70'?`Tokom ispitivanja kapaciteta akumulator je dao rezultat ${r}, odnosno manje od 70 % nominalne vrednosti${a.kratak?'.':', što ukazuje na povećan unutrašnji otpor i izražen gubitak kapaciteta.'}`
      :`Tokom ispitivanja kapaciteta akumulator je dao rezultat ${r}, što je ispod granice od ${a.cap} %${a.kratak?'.':' i ukazuje na povećan unutrašnji otpor i smanjen kapacitet.'}`)}
  if(a.mass==='loss')out.push(`Prilikom prijema utvrđeno je da je masa akumulatora za ${a.dm} manja u odnosu na proizvođačku specifikaciju (kat. ${fv('f_m_kat')} kg, izm. ${fv('f_m_izm')} kg). Takvo smanjenje mase posledica je isparavanja i smanjenja količine elektrolita usled prepunjavanja i povišenih temperatura, čime je akumulator trajno oštećen i narušene su njegove radne karakteristike.`);
  else if(a.mass==='ok')out.push(`Gubitak mase iznosi ${a.dm}, u okviru dozvoljenog odstupanja.`);
  if(a.liquid&&(a.dens.length||a.anyCol)){out.push('Radi utvrđivanja uzroka reklamacije izvršena je provera elektrolita.');
    if(a.kratak)out.push(`Utvrđena je razlika u gustini elektrolita među ćelijama (${d2(a.min)}–${d2(a.max)} g/cm³), pri čemu je najniža gustina u ćeliji br. ${a.minCell}, što ukazuje na kratak spoj u toj ćeliji.`);
    else if(a.low)out.push(`Gustina elektrolita ispod ${d2(G.gustinaMin)} g/cm³ (najniža ${d2(a.min)} g/cm³) posledica je dubokog pražnjenja i neadekvatnog održavanja akumulatora.`);
    else if(a.dens.length>1)out.push(`Gustina elektrolita je ujednačena u svim ćelijama (${a.min===a.max?d2(a.min):d2(a.min)+'–'+d2(a.max)} g/cm³).`);
    const where=x=>x.length===a.ncols?`u ${a.ncols===3?'sve tri':'svih šest'} ćelija`:`u ćelijama br. ${x.join(', ')}`;
    if(a.brown.length)out.push(`Zamućen elektrolit braon boje, prisutan ${where(a.brown)}, posledica je rada akumulatora u uslovima ekstremne eksploatacije i strujnog preopterećenja. U takvim uslovima dolazi do pregrevanja i oštećenja strukture pozitivnih ploča i odvajanja aktivnog materijala. Skrunjen aktivni materijal, koji uzrokuje zamućenje elektrolita, trajno smanjuje efektivnu površinu ploča i povećava unutrašnji otpor. Rezultat opisanih procesa dovodi do nepovratnog pada kapaciteta i startne sposobnosti akumulatora.`);
    if(a.white.length)out.push(`Elektrolit bele boje, prisutan ${where(a.white)}, posledica je izražene sulfatizacije akumulatora nastale usled dubokog pražnjenja.`);
    if(a.clear)out.push('Elektrolit je providne boje, bez primesa.')}
  const em=parseInt($('starost_text').dataset.m),gm=garMeseci();if(!isNaN(em)&&em>gm)out.push(`Od datuma prodaje do prijema u servis proteklo je ${em} meseci, čime je garantni rok od ${gm} meseci istekao.`);
  physicalDamageText(damage).forEach(x=>out.push(x));
  if(hasDamage)out.push('Utvrđena fizička oštećenja evidentirana su kao zatečeno stanje prilikom prijema akumulatora.');
  if(hasDamage)out.push('Na osnovu vizuelnog pregleda, akumulator poseduje fizičko oštećenje.');
  else if(a.clean)out.push(`Tokom ispitivanja nije uočena pojava kratkog spoja, prekida u međućelijskim spojevima, niti drugih nepravilnosti koje bi ukazivale na postojanje proizvođačke greške. Na osnovu izmerenog početnog napona, kao i rezultata sprovedenog ${tests.join(' i ')}, zaključuje se da je akumulator potpuno elektro-ispravan i funkcionalan.`);
  else if(a.kratak)out.push(`Na osnovu navedenog, akumulator poseduje kratak spoj ćelije br. ${a.minCell}, što ukazuje na proizvođačku grešku.`);
  else if(a.hasTest||a.soft){
    if(a.hasTest&&!a.hard)out.push('Rezultati ispitivanja ne ukazuju na kratak spoj niti prekid u međućelijskim spojevima, te je akumulator elektro-ispravan.');
    out.push(a.mass==='loss'?'Na osnovu navedenog, akumulator je trajno i bespovratno oštećen spoljnim uticajem (prepunjavanjem) i nema proizvođačku grešku.'
      :a.brown.length||a.tfail||a.cfail?'Na osnovu navedenog, akumulator nema proizvođačku grešku, ali je trajno smanjenog kapaciteta i startne sposobnosti usled uslova eksploatacije.'
      :'Na osnovu navedenog, akumulator nema proizvođačku grešku, ali je trajno smanjenog kapaciteta i startne sposobnosti usled dubokog pražnjenja i neadekvatnog održavanja.')}
  return{text:out.join(' '),fail:hasDamage||!a.clean,key:a.key,kratak:!!a.kratak,damage}}
$('bAuto').onclick=async()=>{const r=autoText();if(r.err)return toast(r.err);const a=$('m_misljenje');
  if(a.value.trim()){
    const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
    const ok=ux&&typeof ux.confirmAsync==='function'
      ? await ux.confirmAsync({title:'Zameniti tekst mišljenja?',message:'Polje „Mišljenje servisa“ već sadrži tekst. Zameniti ga automatskim tekstom?',confirmLabel:'Zameni tekst',cancelLabel:'Otkaži',danger:false},$('bAuto'))
      : confirm('Zameniti postojeći tekst mišljenja automatskim?');
    if(!ok)return;
  }
  a.value=r.text;delete a.dataset.pos;autosize(a);const t=TPL[r.key];
  if(r.damage?.case||r.damage?.terminal){const parts=[r.damage.case?'kućište akumulatora':'',r.damage.terminal?'klema/polni izvod':''].filter(Boolean);$('m_zakljucak').value=('AKUMULATOR POSEDUJE FIZIČKO OŠTEĆENJE ('+parts.join(' i ')+'). NEOSNOVANA REKLAMACIJA.').toUpperCase();$('m_zakljucak').classList.remove('err');}
  else if(t){$('m_zakljucak').value=t.z.toUpperCase();$('m_zakljucak').classList.remove('err')}
  a.focus();refresh();toast(r.damage?.case||r.damage?.terminal?'Fizičko oštećenje je dodato u mišljenje i zaključak.':r.kratak?'Utvrđen kratak spoj ćelije — razmotrite opravdanu reklamaciju. Zaključak nije upisan.':r.fail?'Nalaz odstupa od ispravnog stanja — proverite tekst i zaključak.':t?'Automatski tekst i zaključak su napravljeni.':'Automatski tekst je napravljen.')};
$('bSave').onclick=async()=>{const m=$('m_misljenje').value.trim(),z=$('m_zakljucak').value.trim();if(!m||!z)return toast('Popunite mišljenje i zaključak.');
  const n=prompt('Naziv šablona:');if(!n)return;const l=LS.get('custom_templates',[]);l.push({naziv:n.toUpperCase(),misljenje:m,zakljucak:z.toUpperCase()});
  try{await LS.set('custom_templates',l);}catch(e){if(typeof reportStorageError==='function')reportStorageError(e,'Šablon nije sačuvan:');return;}
  renderTpls();toast('Šablon sačuvan.')};
function legacyFix(f){const clr=ids=>ids.forEach(i=>{$(i).value=''});
  if(f['dopuna-toggle']===false){clr(['t_u_posle_dopune']);Q('#grid_dopuna input').forEach(i=>i.value='')}
  if(f['masa-toggle']===false)clr(['f_m_kat','f_m_izm']);
  calcMass()}
function updateElSum(A){const el=$('elSum');if(!el)return;const g=id=>Q('#grid_'+id+' input').map(i=>i.value.trim()).filter(Boolean),
    c=a=>a.every(x=>x===a[0])?a[0]+(a.length>1?' (sve)':''):a.join(' / '),p=g('prijem'),d=g('dopuna'),b=g('boja'),
    t=[p.length&&'prijem '+c(p),d.length&&'dopuna '+c(d),b.length&&c(b)].filter(Boolean).join(' · ');
  el.textContent=(A&&A.kratak?'⚠ razlika gustina'+(t?' · ':''):'')+t;el.classList.toggle('warn',!!(A&&A.kratak))}
function updStatus(){const sb=$('sbDraft');if(!sb)return;const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;if(ux&&ux.updateDraftStatus){ux.updateDraftStatus();return}const cnt=$('sbCount');if(cnt){const c=typeof archiveEntityCounts==='function'?archiveEntityCounts():{orders:Hist.peek().length,documents:Hist.peek().length};cnt.textContent='Arhiva: '+c.orders+' naloga · '+c.documents+' dok.';}sb.textContent='Nacrt sacuvan u '+new Date().toLocaleTimeString('sr-RS',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}
const saveDraft=deb(()=>{if(DOC==='NALOG')return;const snap={...Hist.snap(),base:BASE};const p=LS.set('draft_v3',snap);if(!p||typeof p.then!=='function')return;return p.then(()=>{updStatus()}).catch(e=>{if(typeof reportStorageError==='function')reportStorageError(e,'Nacrt nije sačuvan:');updStatus();})},500);
function updateMasa(){const t=$('sec-test'),has=!!(fv('f_m_kat')||fv('f_m_izm'));if(has)t.dataset.masa='1';const on=t.dataset.masa==='1';$('bMasa').textContent=on?'− Težina':'＋ Težina'}
function updateRevers(){[['r_zam','r_zam_box'],['r_auto','r_auto_box']].forEach(([c,b])=>{$(b).style.display=$(c).checked?'':'none'})}
function refresh(){document.body.dataset.agm=isAGM()?'1':'';updateRevers();updateMasa();updateProd();calcMass();autoLosa();updatePick();const A=analyze();status(A);reco(A);updateElSum(A);saveDraft()}
function newDoc(copyBasics=false,source=null){const prior=source||Hist.snap();Hist.save();const dp=LS.set('draft_v3',null);if(dp&&typeof dp.catch==='function')dp.catch(e=>{if(typeof reportStorageError==='function')reportStorageError(e,'Nacrt nije obrisan:');});Q('#form input,#form textarea').forEach(e=>{if(e.type==='checkbox')e.checked=false;else if(e.type!=='radio'&&e.type!=='hidden')e.value='';else if(e.type==='radio')e.checked=false;delete e.dataset.edited;delete e.dataset.manual});
  delete $('f_garancija').dataset.manual;setWarrantyFromModel(null);delete $('show-age').dataset.manual;delete $('sec-test').dataset.masa;
  delete $('m_misljenje').dataset.pos;PHOTOS=[];PHOTO_KEY='';renderPhotos();$('o_losa').value='';$('show-age').checked=true;$('sec-el').open=false;$('m_misljenje').style.height='';$('f_id_br').value=nextBr();$('f_d_prijem').value=today();$('t_struja_testa').dataset.edited='';
  setMode('OPTERECENJE',1);syncCells(true);
  if(copyBasics&&prior?.f){const f=prior.f;['f_korisnik','f_mesto_korisnika'].forEach(id=>{if(f[id]!==undefined&&f[id]!==null)$(id).value=f[id]});toast('Kopirani su samo korisnik i mesto; ostalo je prazno.');}
  calcAge();refresh();const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;if(ux&&ux.clearFormErrors)ux.clearFormErrors();$('f_id_br').focus()}


/* form field normalisation on focusout and select-all on focusin */
document.addEventListener('focusout',e=>{const x=e.target;if(!x.closest||!x.closest('#form'))return;
  if(x.classList.contains('n'))x.value=x.value.replace(/[^0-9.,-]/g,'').replace('.',',');
  if(x.classList.contains('u'))x.value=x.value.toUpperCase();
  if(x.classList.contains('d')){x.value=fd(x.value);x.classList.toggle('err',!!x.value&&!pd(x.value));calcAge();refresh()}
  if(x.id==='f_id_br'){x.value=fbr(x.value);if(PHOTOS.length&&photoKey()!==PHOTO_KEY)persistPhotos()}
  if(x.dataset.cell&&x.dataset.cell!=='boja')x.value=fdens(x.value)});
document.addEventListener('focusin',e=>{if(e.target.select&&e.target.closest&&e.target.closest('#form')&&e.target.tagName==='INPUT'){const t=e.target;setTimeout(()=>{if(document.activeElement===t)t.select()},0)}});
EK.ui = EK.ui || {};
EK.ui.form = { DOC: () => DOC, setDoc, setMode, inferMode, analyze, status, autoText, calcAge, calcMass, calcC20, refresh, newDoc, applyTpl, updateContextLabels, renderTpls };
