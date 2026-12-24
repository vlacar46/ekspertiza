'use strict';
/* UI: dashboard/orders screens, order chooser and order form actions. */
function focusFree(card){const all=[...card.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([readonly]),textarea,select')].filter(e=>!e.disabled&&e.offsetParent!==null);
  const el=all.find(e=>e.tagName!=='SELECT'&&!String(e.value).trim())||all.find(e=>e.tagName!=='SELECT')||all[0];if(el)el.focus({preventScroll:true})}
function navInit(){const nav=$('nav'),lay=$('layer'),items=()=>Q('#nav [data-go]');
  nav.addEventListener('click',e=>{const b=e.target.closest('[data-go]');if(!b)return;const s=$(b.dataset.go);if(!s)return;if(s.tagName==='DETAILS')s.open=true;s.scrollIntoView({behavior:'smooth',block:'start'});focusFree(s)});
  let tk=0;const spy=()=>{tk=0;let cur=null,last=null;const top=lay.getBoundingClientRect().top+90;
    items().forEach(b=>{const s=$(b.dataset.go),vis=!!(s&&s.offsetParent);b.hidden=!vis;if(!vis)return;last=b;if(s.getBoundingClientRect().top<=top)cur=b});
    if(lay.scrollTop+lay.clientHeight>=lay.scrollHeight-4&&lay.scrollTop>0)cur=last;if(!cur)cur=items().find(b=>!b.hidden);
    items().forEach(b=>b.classList.toggle('on',b===cur))};
  lay.addEventListener('scroll',()=>{if(!tk)tk=requestAnimationFrame(spy)},{passive:true});
  try{new ResizeObserver(()=>{if(!tk)tk=requestAnimationFrame(spy)}).observe($('form'))}catch(e){}
  document.body.addEventListener('click',()=>{if(!tk)tk=requestAnimationFrame(spy)});spy()}
function updDocBtn(){const b=$('bDocType');if(!b||!DOCS[DOC])return;$('dtCur').textContent=DOCS[DOC];$('dtIc').firstElementChild.setAttribute('href','#'+(DOC_ICN[DOC]||'i-d-ekspertiza'));b.title='Tip dokumenta: '+DOCS[DOC]}
function docMenu(open){const m=$('docs'),b=$('bDocType');if(open){const r=b.getBoundingClientRect();m.style.top=(r.bottom+4)+'px';m.style.left=Math.max(4,Math.min(r.left,innerWidth-m.offsetWidth-4))+'px'}m.hidden=!open;b.setAttribute('aria-expanded',open?'true':'false');if(open){m.style.left=Math.max(4,Math.min(b.getBoundingClientRect().left,innerWidth-m.offsetWidth-4))+'px'}}
/* ---------- početni ekran: radni nalozi ---------- */
// Radni nalog = svi sačuvani dokumenti istog broja (revers, ekspertiza, izveštaj, opravdana). Rok za odluku: T().revers.rokDana dana od datuma prijema.
let VIEW='dash';const DASH={f:'all',n:200,map:new Map(),open:null,rows:[]};
const DSORT={broj:o=>brojKey(o.broj),korisnik:o=>o.korisnik.toUpperCase(),v:o=>dnum(o.v),ah:o=>dnum(o.ah),serijski:o=>o.serijski.toUpperCase()||null,prodaja:o=>o.prodaja?+o.prodaja:null,prijem:o=>+o.prijem,zavrsetak:o=>o.zavrsetak?+o.zavrsetak:null};
// preuzimanje akumulatora: po broju naloga {dat,nap}; nalog sa reversom bez ovog zapisa „čeka preuzimanje“
const rokDana=()=>T().revers?.rokDana||8,closedMap=()=>LS.get('nalozi_zatvoreni',{});
const dayWord=n=>n===1?'dan':'dana';
// jedan nalog ne može biti i opravdan i neopravdan: odluka opravdane i zaključak ekspertize moraju da se slažu, a kad se razilaze, važi novija, starija se poništava
function buildOrders(){const N=Nal.ensureView(),m=new Map(),cl=EkspertizaDB.peekLocal('nalozi_zatvoreni',{}),t0=new Date();t0.setHours(0,0,0,0);
  Object.values(N).forEach(n=>m.set(n.broj,{key:n.broj,broj:n.broj,docs:{},snaps:[],nal:n}));
  Hist.peek().forEach(x=>{const k=x.broj||('#'+x.id);let o=m.get(k);if(!o){o={key:k,broj:x.broj||'',docs:{},snaps:[],nal:null};m.set(k,o)}
    const p=o.docs[x.doc];if(!p||String(x.vreme)>String(p.vreme))o.docs[x.doc]=x;o.snaps.push(x)});
  return[...m.values()].map(o=>{const by=(a,b)=>String(b.vreme).localeCompare(String(a.vreme)),sn=o.snaps.sort(by),nf=o.nal?.f||{};o.latest=sn[0]||null;o.vreme=o.latest?.vreme||o.nal?.vreme||'';
    const pick=(k,fn)=>nf[k]||sn.map(fn).find(Boolean)||'';
    o.korisnik=pick('f_korisnik',s=>s.korisnik);o.mesto=pick('f_mesto_korisnika',s=>s.f?.f_mesto_korisnika);o.tel=pick('f_telefon',s=>s.f?.f_telefon);o.model=pick('f_model',s=>s.model);o.serijski=pick('f_serijski',s=>s.f?.f_serijski);o.prodavac=pick('f_prodavac',s=>s.f?.f_prodavac);o.v=pick('f_v',s=>s.f?.f_v);o.ah=pick('f_ah',s=>s.f?.f_ah);o.komentar=o.nal?(nf.f_komentar||''):pick('f_komentar',s=>s.f?.f_komentar); // komentar je podatak naloga: kad se obriše u nalogu, ne vraća se iz starih snimaka dokumenata
   
    o.prodaja=pd(fd(nf.f_d_prodaja))||sn.map(s=>pd(fd(s.f?.f_d_prodaja))).find(Boolean)||null;
    {const rv=o.docs.REVERS,p=PREZ.peek(o.broj||o.key)||(rv?.f?.r_prez?{dat:rv.f.r_prez_datum||'',nap:rv.f.r_prez_nap||''}:null);o.prez=p?{ok:true,dat:p.dat||'',nap:p.nap||''}:rv?{ok:false,dat:'',nap:''}:null}
    o.prijem=pd(fd(nf.f_d_prijem))||[...sn].reverse().map(s=>pd(fd(s.f?.f_d_prijem))).find(Boolean)||(()=>{const d=new Date(o.vreme||Date.now());d.setHours(0,0,0,0);return d})();
    let fin=FINISH_DOCS.filter(d=>o.docs[d]&&docDone(o.docs[d]));
    {const vd=fin.filter(d=>verdict(o.docs[d])!==null);if(new Set(vd.map(d=>verdict(o.docs[d]))).size>1){const last=vd.reduce((a,b)=>String(o.docs[b].vreme)>String(o.docs[a].vreme)?b:a),v=verdict(o.docs[last]);fin=fin.filter(d=>verdict(o.docs[d])===null||verdict(o.docs[d])===v)}}
    o.fin=fin;o.closed=!!cl[o.key];o.done=fin.length>0||o.closed;o.cekaPrez=!!(o.prez&&!o.prez.ok&&o.done);
    o.opr=fin.some(d=>verdict(o.docs[d])===true);
    {const zs=fin.map(d=>o.docs[d].zav||o.docs[d].vreme);if(typeof cl[o.key]==='string')zs.push(cl[o.key]);const z=zs.filter(Boolean).sort().pop();o.zavrsetak=o.done&&z?(()=>{const d=new Date(z);d.setHours(0,0,0,0);return d})():null}
    o.left=rokDana()-Math.round((t0-o.prijem)/864e5);o.lvl=o.done?(o.opr?'opr':'done'):o.left<0?'late':o.left<=1?'hot':o.left<=3?'warn':'ok';return o})}
const orderBy=k=>buildOrders().find(o=>o.key===k);
const lvColor=o=>`hsl(${Math.round(120*Math.max(0,Math.min(1,o.left/rokDana())))} 72% 36%)`;
function orderBadge(o){
  if(o.done)return o.opr?'<b class="star" title="Opravdana reklamacija">★</b>':'';
  return`<span class="bdg b-act" title="${o.left<0?'Rok istekao pre '+(-o.left)+' '+dayWord(-o.left):'Do isteka roka: '+o.left+' '+dayWord(o.left)}">${o.left}d</span>`}
const BRENDOVI=[['varta','Varta',/VARTA/],['rombat','Rombat',/ROMBAT/],['long','Long',/\bLONG\b/],['powermax','Power-Max',/POWER[\s-]?MAX/],['exide','Exide',/EXIDE/],['rocket','Rocket',/ROCKET/],['redtek','Red Tek',/RED[\s-]?TEK/],['optima','Optima',/OPTIMA/],['nba','NBA',/\bNBA\b/],['landport','Landport',/LANDPORT/]];
const brandIcon=m=>{const u=String(m||'').toUpperCase(),b=BRENDOVI.find(x=>x[2].test(u));return b?`<img class="bi" src="img/${b[0]}.png" alt="${b[1]}" title="${b[1]}">`:'<i class="bi"></i>'};
const prezIco=o=>o.prez&&(o.prez.ok||o.cekaPrez)?` <span class="prezico ${o.prez.ok?'prez-ok':'prez-wait'}" title="${esc(o.prez.ok?'Akumulator preuzet'+(o.prez.dat?' '+o.prez.dat:''):'Čeka preuzimanje akumulatora')}"><svg class="ic"><use href="#${o.prez.ok?'i-check':'i-wait'}"/></svg></span>`:'';
const prezBadge=o=>o.prez&&(o.prez.ok||o.cekaPrez)?` <span class="bdg ${o.prez.ok?'prez-ok':'prez-wait'}" title="${esc(o.prez.ok?'Akumulator preuzet'+(o.prez.dat?' '+o.prez.dat:''):'Akumulator čeka preuzimanje')}"><svg class="ic"><use href="#${o.prez.ok?'i-check':'i-wait'}"/></svg>${o.prez.ok?'PREUZETO'+(o.prez.dat?' '+esc(o.prez.dat.replace(/\.$/,'')):''):'ČEKA PREUZIMANJE'}</span>`:'';
function orderRow(o){const rk=new Date(o.prijem);rk.setDate(rk.getDate()+rokDana());const kor=[o.mesto,o.tel].filter(Boolean).join(' · '),va=[o.v&&o.v+'V',o.ah&&o.ah+'Ah'].filter(Boolean).join(' ')||'—';
  return`<div class="ord lvl-${o.lvl}${o.done?'':' act'}" style="--lc:${lvColor(o)}" data-k="${esc(o.key)}" tabindex="0" role="button" title="${esc((o.done?(o.fin.length?'Završeno':'Zatvoreno ručno'):'rok '+dfmt(rk))+(o.komentar?' · '+o.komentar:''))}"><span class="o-st">${orderBadge(o)}</span>
    <span class="o-b">${esc(o.broj||'—')}</span>
    <span class="o-n">${esc(o.korisnik||'bez korisnika')}${kor?`<i>${esc(kor)}</i>`:''}${prezIco(o)}</span>
    <span class="o-v">${esc(va)}</span>
    <span class="o-s">${esc(o.serijski||'—')}</span>
    <span class="o-m">${brandIcon(o.model)}${esc(o.model||'—')}</span>
    <span class="o-p" title="datum prodaje" data-l="prodaja">${dfmt(o.prodaja)}</span>
    <span class="o-d" title="datum prijema" data-l="prijem">${dfmt(o.prijem)}</span>
    <span class="o-z" title="završetak servisa" data-l="završetak servisa">${o.done?dfmt(o.zavrsetak):''}</span></div>`}
// mali „Bento“ pregled na početnom ekranu (vidljiv samo u izgledu Linear): otvoreni nalozi po roku, preuzimanja, završeno ovog meseca, najhitniji nalog
const MESECI=['januar','februar','mart','april','maj','jun','jul','avgust','septembar','oktobar','novembar','decembar'];
function renderBento(all){const el=$('dBento');if(!el)return;
  const open=all.filter(o=>!o.done),cnt=l=>open.filter(o=>o.lvl===l).length,
    seg=[['late','kasni','var(--r)'],['hot','hitno','#e8590c'],['warn','uskoro','var(--amber)'],['ok','u roku','var(--g)']].map(([k,l,c])=>[l,cnt(k),c]).filter(x=>x[1]),
    prez=all.filter(o=>o.cekaPrez).length,now=new Date(),
    dm=all.filter(o=>o.done&&o.zavrsetak&&o.zavrsetak.getFullYear()===now.getFullYear()&&o.zavrsetak.getMonth()===now.getMonth()),
    next=open.slice().sort((a,b)=>a.left-b.left)[0],on=()=>'';
  const nx=next?(next.left<0?`kasni ${-next.left} ${dayWord(-next.left)}`:next.left===0?'rok ističe danas':`još ${next.left} ${dayWord(next.left)}`):'';
  const h=
   `<button type="button" class="bt bt-open${on('open')}" data-bf="open" title="Prikaži otvorene naloge"><span class="bl"><svg class="ic"><use href="#i-battery"/></svg>Otvoreni nalozi</span>
      <span class="bn">${open.length}</span>
      ${open.length?`<span class="bbar">${seg.map(([l,n,c])=>`<i style="flex:${n};background:${c}" title="${l}: ${n}"></i>`).join('')}</span>
      <span class="bleg">${seg.map(([l,n,c])=>`<span style="--dc:${c}">${n} ${l}</span>`).join('')}</span>`:'<span class="bs">Sve je završeno</span>'}</button>
    <button type="button" class="bt bt-prez${on('prez')}" data-bf="prez" title="Prikaži naloge koji čekaju preuzimanje"><span class="bl"><svg class="ic"><use href="#i-wait"/></svg>Čeka preuzimanje</span>
      <span class="bn">${prez}</span><span class="bs">${prez?'akumulatora u servisu':'ništa ne čeka'}</span></button>
    <button type="button" class="bt bt-done${on('done')}" data-bf="done" title="Prikaži završene naloge"><span class="bl"><svg class="ic"><use href="#i-check"/></svg>Završeno</span>
      <span class="bn">${dm.length}</span><span class="bs">${MESECI[now.getMonth()]} · ${dm.filter(o=>o.opr).length} opravdanih</span></button>
    ${next?`<button type="button" class="bt bt-next" data-bo="${esc(next.key)}" title="Otvori najhitniji nalog"><span class="bl"><svg class="ic"><use href="#i-chart"/></svg>Najhitniji nalog</span>
      <span class="bn">${esc(next.broj||'—')}<i>${esc(next.korisnik||'bez korisnika')}</i></span><span class="pill" style="--lc:${lvColor(next)}">${nx}</span></button>`
     :`<div class="bt bt-next none"><span class="bl"><svg class="ic"><use href="#i-chart"/></svg>Najhitniji nalog</span><span class="bn">Nema otvorenih naloga</span></div>`}`;
  if(el._h!==h){el.innerHTML=h;el._h=h}
  el.querySelectorAll('[data-bf]').forEach(b=>b.classList.toggle('on',DASH.f===b.dataset.bf))}
function renderDash(){const all=buildOrders(),ym=new Date().toISOString().slice(0,7);DASH.map=new Map(all.map(o=>[o.key,o]));
  const open=all.filter(o=>!o.done),flt={all:()=>true,open:o=>!o.done,prez:o=>o.cekaPrez,done:o=>o.done,opr:o=>o.done&&o.opr,nopr:o=>o.fin.length>0&&!o.opr},
    cnt=k=>all.filter(flt[k]).length,q=$('dq').value.toUpperCase().trim();
  {const fl=[['all','Svi'],['open','Otvoreni'],['prez','Čeka preuzimanje'],['done','Završeni'],['opr','Opravdane'],['nopr','Neopravdane']],fe=$('dFilters');
    if(fe.children.length===fl.length)fl.forEach(([k,l],i)=>{const b=fe.children[i];b.classList.toggle('on',DASH.f===k);const sm=b.querySelector('small');if(sm)sm.textContent=cnt(k)});
    else fe.innerHTML=fl.map(([k,l])=>`<button type="button" data-k="${k}" class="${DASH.f===k?'on':''}">${l} <small>${cnt(k)}</small></button>`).join('')}
  const adv=dashAdv(all),lv={late:0,hot:1,warn:2,ok:3},sk=$('dSort').value,dir=+$('dDir').value||1,key=DSORT[sk],
    cmp=(a,b)=>{const x=key(a),y=key(b);if(x==null||y==null)return(x==null)-(y==null);return(typeof x==='string'?x.localeCompare(y,'sr',{numeric:true}):x-y)*dir},
    rows=all.filter(flt[DASH.f]).filter(adv).filter(o=>!q||[o.broj,o.korisnik,o.prodavac,o.mesto,o.tel,o.model,o.serijski,o.v&&o.v+'V',o.ah&&o.ah+'Ah',o.komentar].join(' ').toUpperCase().includes(q))
    .sort((a,b)=>(a.done-b.done)||(key?cmp(a,b):a.done?(b.prijem-a.prijem||String(b.vreme).localeCompare(String(a.vreme))):(a.left-b.left||lv[a.lvl]-lv[b.lvl])));
  DASH.rows=rows;const nOp=rows.filter(o=>!o.done).length,nDn=rows.length-nOp,div=(t,n)=>`<div class="ddiv"><span>${t}</span><b>${n}</b></div>`;let prevDone=null;
  $('dList').innerHTML=rows.slice(0,DASH.n).map(o=>{let h='';if(DASH.f==='all'&&nOp&&nDn&&(prevDone===null||o.done!==prevDone))h=o.done?div('Završeni',nDn):div('Otvoreni',nOp);prevDone=o.done;return h+orderRow(o)}).join('')||`<p class="mute dempty">${all.length?'Nema naloga za izabrani filter.':'Još nema radnih naloga. Počnite sa „Novi nalog".'}</p>`;
  {const l=$('dList');if(DASH.animate){DASH.animate=false;[...l.children].forEach((e,i)=>e.style.setProperty('--i',Math.min(i,14)));l.classList.remove('anim');void l.offsetWidth;l.classList.add('anim')}else l.classList.remove('anim')}
  renderBento(all);updStatus();$('dMore').hidden=rows.length<=DASH.n}
// dodatni filteri (napon, kapacitet, datumi); opcije za napon i kapacitet se grade iz postojećih naloga
function dashAdv(all){const opt=(id,k,u)=>{const el=$(id),cur=el.value,vals=[...new Set(all.map(o=>o[k]).filter(x=>dnum(x)!=null))].sort((a,b)=>dnum(a)-dnum(b));el.innerHTML='<option value="">Svi</option>'+vals.map(x=>`<option value="${esc(x)}">${esc(x)}${u}</option>`).join('');el.value=vals.includes(cur)?cur:''};
  opt('dV','v','V');opt('dAh','ah','Ah');
  const dt=(id,end)=>{const v=$(id).value;if(!v)return null;const[y,m,d]=v.split('-').map(Number);return new Date(y,m-1,d+(end?1:0))},
    pf=dt('dPf'),pt=dt('dPt',1),sf=dt('dSf'),st=dt('dSt',1),v=$('dV').value,ah=$('dAh').value;
  const na=[v,ah,pf,pt,sf,st].filter(Boolean).length+(($('dSort').value!=='broj'||$('dDir').value!=='-1')?1:0);$('dAdvBtn').dataset.n=na||'';$('dAdvBtn').classList.toggle('on',$('dAdv').open||na>0);
  return o=>(!v||String(o.v)===v)&&(!ah||String(o.ah)===ah)&&(!pf||o.prijem>=pf)&&(!pt||o.prijem<pt)&&(!sf||(o.prodaja&&o.prodaja>=sf))&&(!st||(o.prodaja&&o.prodaja<st))}
function showView(v){VIEW=v;document.body.dataset.view=v;$('bHome').classList.toggle('on',v==='dash');if(v==='dash'){DASH.animate=true;renderDash()}}
function goDash(){if(VIEW==='form'){if(DOC==='NALOG'){if(Hist.hasContent(Hist.snap())&&confirm('Nalog nije sačuvan. Sačuvati ga pre izlaska?')){saveNalog();return}}else if($('f_id_br').value.trim())Hist.save()}showView('dash')}
function openChooser(key){const o=DASH.map.get(key)||orderBy(key);if(!o)return;DASH.open=key;
  $('ordT').textContent=`Nalog ${o.broj||'—'} · ${o.korisnik||'bez korisnika'}`;
  $('ordS').innerHTML=[o.model,o.serijski,o.done?(o.fin.length?(o.opr?'Završeno · opravdana':'Završeno · neopravdana'):'Zatvoreno ručno'):(o.left<0?`Kasni ${-o.left} ${dayWord(-o.left)}`:`Rok: još ${o.left} ${dayWord(o.left)}`)].filter(Boolean).map(esc).join(' · ')+prezBadge(o);
  {const k=o.komentar||'';$('ordK').textContent=k;$('ordK').hidden=!k}
  const ICN={REVERS:'i-d-revers',EKSPERTIZA:'i-d-ekspertiza','SERVISNI IZVEŠTAJ':'i-d-izvestaj',OPRAVDANA:'i-d-opravdana'},TTL={REVERS:'PRIJEM (REVERS)',EKSPERTIZA:'EKSPERTIZA','SERVISNI IZVEŠTAJ':'SERVISNI IZVEŠTAJ',OPRAVDANA:'OPRAVDANA'};
  $('ordBtns').innerHTML=DOC_CHIPS.map(([k])=>{const s=o.docs[k],dn=s&&FINISH_DOCS.includes(k)&&docDone(s),st=s?new Date(s.vreme).toLocaleString('sr-RS',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
    const bl=blockedBy(o.docs,k);return`<button type="button" data-doc="${k}" class="${s?'has':''}${dn?' dn':''}${s&&FINISH_DOCS.includes(k)&&!dn?' wip':''}" title="${esc(bl?`Nalog već ima „${DOCS[bl]}“ — pri otvaranju dobijate upozorenje`:DOCS[k]+(s?' · '+(dn?'odrađeno · ':'sačuvano · ')+st:' · novo iz podataka naloga'))}"><svg class="ic"><use href="#${ICN[k]}"/></svg><b>${TTL[k]}</b>${s?`<small>${s.ponisteno?'odluka poništena':(dn?'✓ ':'')+st}</small>`:bl?`<small>već postoji: ${esc(DOCS[bl])}</small>`:''}</button>`}).join('');
  {const p=o.prez,on=!!(p&&p.ok);$('ordPrez').hidden=!o.docs.REVERS;$('op_ok').checked=on;$('op_dat').value=on?p.dat:'';$('op_nap').value=on?p.nap:'';$('op_box').style.display=on?'':'none'}
  {const t=o.closed?'Ponovo otvori nalog (zatvoren je bez dokumenta)':'Zatvori nalog bez dokumenta';$('ordClose').innerHTML=`<svg class="ic"><use href="#${o.closed?'i-unlock':'i-lock'}"/></svg>`;$('ordClose').title=t;$('ordClose').setAttribute('aria-label',t)}$('ordEdit').hidden=$('ordSame').hidden=$('ordDel').hidden=!o.nal;$('dOrder').showModal()}
// dokument se uvek otvara iz naloga: osnovni podaci naloga su izvor istine, ostalo (merenja) se prenosi iz poslednjeg dokumenta tog naloga
function openOrder(key,doc){const ord=orderBy(key);if(!ord)return;$('dOrder').close();Hist.save();
  {const b=blockedBy(ord.docs,doc);if(b&&!confirm(`Nalog ${ord.broj} već ima dokument „${DOCS[b]}“${docDone(ord.docs[b])?'':' (nije završen)'}. Napraviti i „${DOCS[doc]}“?`)){mark($('docs'),DOC);return}}
  const nf=ord.nal?.f||{};let s=ord.docs[doc];
  if(s)s={...s,f:{...s.f,...nf}};
  else{const b=ord.latest;if(!b)newDoc(false);s=b?{...b,doc,id:undefined,zakljucak:'',broj:ord.broj,f:{...stripVerdict(b.f),...nf}}:{doc,broj:ord.broj,f:{...nf},c:{}}}
  Hist.apply(s)}
// novi dokument preuzima samo podatke i merenja; zaključak, mišljenje i odluka iz drugog dokumenta se NE prenose (inače bi prazan dokument izgledao kao odrađen)
function stripVerdict(f){const o={...(f||{})};['m_misljenje','m_zakljucak','od','o_man'].forEach(k=>{if(k in o)o[k]=''});return o}
function switchDoc(d){const br=$('f_id_br').value.trim();if(!br||DOC==='NALOG')return;Hist.save();openOrder(br,d)}
function newNalog(src){if(VIEW==='form')Hist.save();newDoc(false);setDoc('NALOG',1);NAL_EDIT='';
  if(src)['f_korisnik','f_adresa','f_mesto_korisnika','f_email','f_telefon'].forEach(i=>{if(src[i])$(i).value=src[i]});
  $('f_id_br').value=nextBr();$('f_d_prijem').value=today();refresh();showView('form');$('f_id_br').focus();$('f_id_br').select()}
function editNalog(key){const n=Nal.get(key);if(!n)return;$('dOrder').close();Hist.save();newDoc(false);setDoc('NALOG',1);NAL_EDIT=key;
  Object.entries(n.f).forEach(([k,v])=>{const e=$(k);if(e)e.value=v});if(n.f.f_garancija)$('f_garancija').dataset.manual='1';
  syncCells(true);calcAge();refresh();showView('form')}
async function saveNalog(){Q('.err').forEach(x=>x.classList.remove('err'));
  const f={};NAL_IDS.forEach(i=>f[i]=$(i).value.trim());const nb=f.f_id_br,bad=['f_id_br','f_korisnik','f_model','f_d_prijem'].filter(i=>!f[i]);
  Q('#form .d').forEach(x=>{if(x.value&&!pd(x.value)&&!bad.includes(x.id))bad.push(x.id)});
  let msg='Dopunite označena polja ('+bad.length+').';if(nb&&nb!==NAL_EDIT&&Nal.get(nb)){bad.push('f_id_br');msg='Nalog sa brojem '+nb+' već postoji.'}
  if(bad.length){bad.forEach(i=>$(i).classList.add('err'));const el=$(bad[0]);el.scrollIntoView({block:'center'});el.focus();toast(msg);return}
  const isNew=!NAL_EDIT,prevEdit=NAL_EDIT;
  const pending=[];
  if(prevEdit&&prevEdit!==nb)pending.push(Nal.rename(prevEdit,nb));
  pending.push(Nal.put(nb,f));
  NAL_EDIT='';
  showView('dash');
  toast('Nalog '+nb+' se čuva…');
  if(isNew)openChooser(nb);
  try{
    await Promise.all(pending);
    await EkspertizaDB.flush();
    toast('Nalog '+nb+' je sačuvan.');
  }catch(e){
    try{$('dOrder').close()}catch(_){}
    toast('Nalog '+nb+' nije sačuvan: '+e.message);
    try{showView('form')}catch(_){}
  }
}
function initDash(){
  $('bHome').onclick=goDash;$('dNew').onclick=()=>newNalog();
  $('dq').oninput=deb(()=>{DASH.n=200;renderDash()},150);
  $('dFilters').onclick=e=>{const b=e.target.closest('[data-k]');if(b){DASH.f=b.dataset.k;DASH.n=200;DASH.animate=true;renderDash()}};
  $('dAdvBtn').onclick=()=>{$('dAdv').open=!$('dAdv').open;renderDash()};$('dAdv').addEventListener('input',()=>{DASH.n=200;renderDash()});$('dReset').onclick=()=>{['dV','dAh','dPf','dPt','dSf','dSt'].forEach(i=>$(i).value='');$('dSort').value='broj';$('dDir').value='-1';DASH.n=200;renderDash()};
  $('dMore').onclick=()=>{DASH.n+=200;renderDash()};
  $('dBento').onclick=e=>{const b=e.target.closest('[data-bf],[data-bo]');if(!b)return;if(b.dataset.bo){openChooser(b.dataset.bo);return}const f=b.dataset.bf;DASH.f=DASH.f===f?'all':f;DASH.n=200;DASH.animate=true;renderDash()};
  $('dList').onclick=e=>{const r=e.target.closest('.ord');if(r)openChooser(r.dataset.k)};
  $('dList').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){const r=e.target.closest('.ord');if(r){e.preventDefault();openChooser(r.dataset.k)}}};
  $('ordBtns').onclick=e=>{const b=e.target.closest('[data-doc]');if(b)openOrder(DASH.open,b.dataset.doc)};
  $('ordEdit').onclick=()=>editNalog(DASH.open);
  const prezSave=()=>{const o=DASH.map.get(DASH.open);if(!o)return;const k=o.broj||o.key,on=$('op_ok').checked;
    if(on&&!$('op_dat').value.trim())$('op_dat').value=today();
    PREZ.set(k,on?{dat:$('op_dat').value.trim(),nap:$('op_nap').value.trim()}:null);$('op_box').style.display=on?'':'none';
    if(!on){$('op_dat').value='';$('op_nap').value=''}
    renderDash();const n=DASH.map.get(DASH.open);if(n)$('ordS').innerHTML=$('ordS').innerHTML.replace(/ ?<span class="bdg[\s\S]*$/,'')+prezBadge(n)};
  $('op_ok').onchange=()=>{prezSave();toast($('op_ok').checked?'Preuzimanje akumulatora je evidentirano.':'Preuzimanje je poništeno.')};$('op_dat').onchange=$('op_nap').onchange=prezSave;
  $('ordSame').onclick=()=>{const n=Nal.get(DASH.open);if(!n)return;$('dOrder').close();newNalog(n.f)};
  $('ordDel').onclick=()=>{const o=DASH.map.get(DASH.open);if(!o||!confirm(`Obrisati nalog ${o.broj} i sva njegova dokumenta (${o.snaps.length})? Ovo se ne može poništiti.`))return;const p=Nal.remove(o.key);$('dOrder').close();renderDash();toast('Nalog se briše…');p.then(()=>{toast('Nalog je obrisan.')}).catch(e=>{toast('Nalog nije obrisan: '+e.message);renderDash()})};
  $('ordClose').onclick=()=>{const o=DASH.map.get(DASH.open);if(!o)return;const c=closedMap();if(o.closed)delete c[o.key];else c[o.key]=new Date().toISOString();LS.set('nalozi_zatvoreni',c);$('dOrder').close();renderDash()}}
EK.ui.dashboard = { DASH, renderDash, buildOrders, showView, openOrder, saveNalog, newNalog, initDash };

