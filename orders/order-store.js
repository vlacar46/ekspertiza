'use strict';
/* Orders: history and order repositories (IndexedDB-backed via LS/EkspertizaDB; UI snapshot/apply kept as adapters). */
/* ---------- istorija i nacrt ---------- */
/* D-11: no hard history cap; history is kept without silent trimming. UI warns at 45.000/50.000 records. */
// dokument koji je samo otvoren (bez izmena u odnosu na učitano stanje) ne ulazi u istoriju, da prazni dokumenti ne izgledaju kao rađeni
let BASE='';const sigOf=s=>JSON.stringify([s.f,s.c]);
const Hist={K:'istorija_ekspertiza',all(){return LS.get(this.K,[])},peek(){return EkspertizaDB.peekLocal(this.K,[])},
  match(x,q){return historyMatch(x,q)},
  snap(){const f={};Q('#form [id]').forEach(e=>{if(e.type==='radio')return;f[e.id]=e.type==='checkbox'?e.checked:e.value});
    const c={};Object.keys(GR).forEach(g=>c[g]=Q('#grid_'+g+' input').map(i=>i.value));f.od=document.querySelector('[name=o_odluka]:checked')?.value||'';f.serv=$('m_serviser').value;f.o_man=$('o_losa').dataset.manual||'';
    return{doc:DOC,broj:f.f_id_br||'',korisnik:f.f_korisnik||'',model:f.f_model||'',zakljucak:f.m_zakljucak||'',vreme:new Date().toISOString(),f,c}},
  hasContent:s=>!!(s.korisnik||s.model||s.f?.f_serijski),
  lastSavePromise:Promise.resolve(),
  save(force){
    if(DOC==='NALOG')return false;
    const s=this.snap();if(!this.hasContent(s))return false;
    const cur=this.peek(),l=cur.slice(),i=s.broj?l.findIndex(x=>x.broj===s.broj&&x.doc===s.doc):-1;
    if(!force&&i<0&&BASE&&sigOf(s)===BASE){if(s.broj)Nal.put(s.broj,s.f);return false}
    s.id=i>=0?l[i].id:Date.now()+Math.floor(Math.random()*999);
    s.zav=FINISH_DOCS.includes(s.doc)&&docDone(s)?(i>=0&&l[i].zav)||s.vreme:'';
    if(i>=0)l[i]=s;else l.push(s);
    const cf=conflicting(s,l);
    if(cf.length){
      cf.forEach(x=>{const ix=l.indexOf(x);if(ix>=0)l[ix]={...x,ponisteno:true,zav:''}});
      setTimeout(()=>toast(`Odluka u dokumentu „${DOCS[cf[0].doc]}“ je poništena jer je suprotna novoj odluci.`),0);
    }
    const updates=[{key:this.K,value:l}];
    if(s.broj)updates.push(...Nal.putUpdates(s.broj,s.f));
    let ok=true;
    try{
      const p=LS.setManyOwned(updates);
      this.lastSavePromise=p;
      p.catch(e=>{ if(typeof reportStorageError==='function') reportStorageError(e,'Dokument nije sačuvan u istoriji:'); });
    }catch(e){ok=false;this.lastSavePromise=Promise.reject(e);this.lastSavePromise.catch(()=>{});}
    return ok;
  },
  applyBasics(s){newDoc(true,s)},
  apply(s){setDoc(s.doc||'EKSPERTIZA',1);const f=s.f||{};$('f_v').value=f.f_v||'';syncCells(true);
    Q('#form input:not([type=checkbox]):not([type=radio]):not([type=hidden]),#form textarea').forEach(e=>{if(e.id&&!(e.id in f)&&!e.closest('[id^=grid_]'))e.value=''});
    Object.entries(f).forEach(([k,v])=>{const e=$(k);if(!e||!e.closest('#form'))return;if(e.type==='checkbox')e.checked=!!v;else e.value=v});
    Object.keys(GR).forEach(g=>Q('#grid_'+g+' input').forEach((x,i)=>{x.value=s.c?.[g]?.[i]||'';if(x.value)x.dataset.edited='1'}));
    if(f.f_garancija)$('f_garancija').dataset.manual='1';delete $('show-age').dataset.manual;
    Q('[name=o_odluka]').forEach(r=>r.checked=r.value===f.od);if(f.serv){$('m_serviser').value=f.serv;setServiser()}
    $('o_losa').dataset.manual=f.o_man||'';legacyFix(f);setMode(f['test-type-select']||inferMode(),1);
    if(DOC==='REVERS'||(DOC==='OPRAVDANA'&&(mode()==='OBA'||mode()==='BEZ')))setMode('OPTERECENJE',1);
    const st=$('t_struja_testa');st.dataset.edited=f.t_struja_testa?'1':'';if(!f.t_struja_testa)onEN();
    calcAge();autosize($('m_misljenje'));refresh();loadPhotosForCurrent();showView('form');BASE=sigOf(this.snap())}};
/* ---------- nalozi: osnovni podaci se unose jednom; svaki dokument se pravi iz naloga ---------- */
let NAL_EDIT='';
const Nal={K:'nalozi',
  all(){return LS.get(this.K,{})},
  peekAll(){return EkspertizaDB.peekLocal(this.K,{})},
  peek(b){if(!b)return null;const a=this.peekAll();return a[b]||null},
  get(b){const v=this.peek(b);return v?JSON.parse(JSON.stringify(v)):null},
  pick(f){const o={};NAL_IDS.forEach(i=>{if(f&&f[i]!==undefined&&f[i]!==null)o[i]=f[i]});return o},
  putUpdates(broj,f){
    const a={...this.peekAll()},p=a[broj];
    a[broj]={broj,vreme:p?.vreme||new Date().toISOString(),f:{...(p?.f||{}),...this.pick(f)}};
    return [{key:this.K,value:a},...rememberBrUpdates(broj)];
  },
  put(broj,f){return LS.setManyOwned(this.putUpdates(broj,f))},
  // stari zapisi (pre naloga): za svaki broj iz istorije pravi se nalog od najnovijeg dokumenta
  ensureView(){
    const hist=Hist.peek(),cur=this.peekAll();
    let missing=false;
    for(const x of hist){if(x.broj&&!cur[x.broj]){missing=true;break}}
    if(!missing)return cur;
    const a={...cur};
    hist.slice().sort((x,y)=>String(y.vreme).localeCompare(String(x.vreme))).forEach(x=>{if(x.broj&&!a[x.broj]){a[x.broj]={broj:x.broj,vreme:x.vreme,f:this.pick(x.f)}}});
    const p=LS.setManyOwned([{key:this.K,value:a}]);p.catch(e=>{ if(typeof reportStorageError==='function') reportStorageError(e,'Pomoćni nalozi nisu sačuvani:'); });
    return a;
  },
  ensure(){return JSON.parse(JSON.stringify(this.ensureView()))},
  rename(a,b){
    if(!a||a===b)return Promise.resolve(true);
    const base=this.peekAll(),n=base[a];if(!n)return Promise.resolve(true);
    const all={...base};delete all[a];all[b]={...n,broj:b,f:{...(n.f||{}),f_id_br:b}};
    const updates=[{key:this.K,value:all}];
    const m=LS.get('preuzimanje',{});if(m[a]){m[b]=m[a];delete m[a];updates.push({key:'preuzimanje',value:m});}
    const hcur=Hist.peek();let hch=false;
    const h=hcur.map(x=>{if(x.broj===a){hch=true;return{...x,broj:b,f:x.f?{...x.f,f_id_br:b}:x.f}}return x});
    if(hch)updates.push({key:Hist.K,value:h});
    const c=closedMap();if(c[a]){c[b]=c[a];delete c[a];updates.push({key:'nalozi_zatvoreni',value:c});}
    const kvP=LS.setManyOwned(updates);
    // Photo rename is intentionally after the kv commit: a failed rename must not touch photos;
    // new photos are saved before old ones are deleted (failure cannot lose photos).
    kvP.then(async()=>{const p=await EkspertizaDB.getPhotos('nalog:'+a);const l=Array.isArray(p)?p:p?.photos;if(l?.length){await EkspertizaDB.savePhotos('nalog:'+b,l);await EkspertizaDB.deletePhotos('nalog:'+a)}}).catch(e=>{ console.error('Fotografije nisu preimenovane uz nalog:',e); if(typeof reportStorageError==='function') reportStorageError(e,'Fotografije naloga nisu preimenovane:'); });
    return kvP;
  },
  remove(b){
    const base=this.peekAll(),updates=[];
    if(base[b]){const all={...base};delete all[b];updates.push({key:this.K,value:all});}
    const m=LS.get('preuzimanje',{});if(m[b]){delete m[b];updates.push({key:'preuzimanje',value:m});}
    const hcur=Hist.peek(),h=hcur.filter(x=>x.broj!==b);if(h.length!==hcur.length)updates.push({key:Hist.K,value:h});
    const c=closedMap();if(c[b]){delete c[b];updates.push({key:'nalozi_zatvoreni',value:c});}
    const kvP=updates.length?LS.setManyOwned(updates):Promise.resolve(true);
    // Delete photos only after the related kv transaction committed (failed delete leaves an orphan photo, not data loss).
    kvP.then(()=>EkspertizaDB.deletePhotos('nalog:'+b)).catch(e=>{ console.error('Fotografije obrisanog naloga nisu uklonjene:',e); if(typeof reportStorageError==='function') reportStorageError(e,'Nalog je obrisan, ali fotografije nisu uklonjene:'); });
    return kvP;
  }
};
EK.orders.store = { Hist, Nal, NAL_EDIT: () => NAL_EDIT, setNalEdit: v => { NAL_EDIT = v; }, BASE: () => BASE, sigOf };
