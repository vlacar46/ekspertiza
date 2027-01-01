/* Ekspertiza v5 — kompletno lokalno skladište. IndexedDB je primarni storage.
   Radi offline; localStorage se koristi samo kao izvor za jednokratnu migraciju.

   Phase 2 hardening (backward-compatible data format, schema and public API):
   - all mutating operations are serialized through one operation queue;
   - kv writes can be applied as one atomic multi-key transaction with optimistic cache + rollback on failure;
   - writes are tracked and can be awaited (`flush()`); failed writes are never silently reported as saved;
   - restore validates the snapshot and runs in one transaction; imported backups are stored atomically with restore;
   - backup metadata is cached (validated against store count) to avoid re-reading large backup snapshots;
   - stats uses store counts instead of loading all records/snapshots;
   - snapshots are read inside one readonly transaction. */
window.EkspertizaDB = (() => {
  const DB_NAME = 'ekspertiza-v5', VERSION = 1;
  const STORES = { kv: 'podaci', photos: 'fotografije', backups: 'rezervne_kopije' };
  const BACKUP_META_KEY = 'ekp_backup_meta_v1';
  const MAX_AUTO_BACKUPS = 12;
  let opening = null, dirty = true, changeSeq = 0; const cache = new Map();

  const clone = v => v == null ? v : JSON.parse(JSON.stringify(v));
  const errMsg = e => String((e && e.message) || e || 'nepoznata greška');

  /* ---------- single serial mutation queue ---------- */
  let opQueue = Promise.resolve(), pendingOps = 0;
  const failures = [];
  function enqueue(label, fn) {
    pendingOps++;
    const run = opQueue.then(fn);
    const tracked = run.then(
      v => { pendingOps--; return v; },
      e => { pendingOps--; failures.push({ label, message: errMsg(e), at: new Date().toISOString() }); throw e; },
    );
    opQueue = tracked.catch(() => {});
    tracked.catch(() => {}); // fire-and-forget callers (legacy sync APIs) must not create unhandled rejections
    return tracked;
  }
  async function drainOps() {
    while (pendingOps > 0) {
      const q = opQueue;
      await q.catch(() => {});
      if (q === opQueue && pendingOps === 0) break;
    }
  }
  /** Wait for all queued writes and reject if any write failed since the last flush. */
  async function flush() {
    await drainOps();
    if (failures.length) {
      const list = failures.splice(0);
      const e = new Error('IndexedDB upis nije uspeo: ' + list.map(x => `${x.label}: ${x.message}`).join('; '));
      e.name = 'StorageWriteError';
      e.failures = list;
      throw e;
    }
    return true;
  }
  function lastWriteFailure() { return failures.length ? { ...failures[failures.length - 1] } : null; }

  /* ---------- open / schema ---------- */
  // ključevi koje je aplikacija ranije držala u localStorage-u (v4 i starije); ostalo na istom origin-u se ne dira
  const LEGACY_KEYS = new Set(['doc','ekspertiza_podesavanja_servisa','aktivni_serviser','potpisi','setup_done','custom_templates','tpl_use','draft_v3','istorija_ekspertiza','zadnji_br']);
  const isLegacyKey = k => LEGACY_KEYS.has(k) || /^ekspertiza/i.test(k);
  function missingStores(d) {
    return [STORES.kv, STORES.photos, STORES.backups].filter(name => !d.objectStoreNames.contains(name));
  }
  function open() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('Pregledač ne podržava IndexedDB.'));
      let settled = false;
      const fail = e => { if (!settled) { settled = true; reject(e); } };
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => { const d=req.result;
        if(!d.objectStoreNames.contains(STORES.kv))d.createObjectStore(STORES.kv,{keyPath:'key'});
        if(!d.objectStoreNames.contains(STORES.photos))d.createObjectStore(STORES.photos,{keyPath:'key'});
        if(!d.objectStoreNames.contains(STORES.backups))d.createObjectStore(STORES.backups,{keyPath:'id'});
      };
      req.onsuccess=()=>{const d=req.result;
        d.onversionchange=()=>{d.close();opening=null};
        const miss=missingStores(d);
        if(miss.length){d.close();opening=null;return fail(new Error('IndexedDB šema nije kompletna (nedostaju: '+miss.join(', ')+').'));}
        if(!settled){settled=true;resolve(d);}
      };
      req.onerror=()=>{opening=null;fail(req.error||new Error('Ne mogu da otvorim IndexedDB.'));};
      req.onblocked=()=>{fail(new Error('IndexedDB je blokiran drugim otvorenim prozorom.'));};
    });
    opening.catch(()=>{opening=null});
    return opening;
  }
  const txDone=(tx, getFallback)=>new Promise((resolve,reject)=>{
    let done=false;
    const fail=(txErr, fallbackName)=>{
      if(done)return; done=true;
      const reqErr=typeof getFallback==='function'?getFallback():null;
      const chosen=(txErr && txErr.name && txErr.name!=='AbortError') ? txErr : (reqErr || txErr);
      let err=chosen;
      if(!err || (typeof err!=='object')) err=new Error(String(err||'Greska pri upisu.'));
      if(err instanceof Error || (typeof DOMException!=='undefined' && err instanceof DOMException)){
        if((!err.name || err.name==='Error') && fallbackName){ try{err.name=fallbackName}catch(_){} }
        if(/quota/i.test(String(err.message||''))){ try{err.name='QuotaExceededError'}catch(_){} }
      }else{
        const e=new Error(String(err&&err.message||err)); try{e.name=/quota/i.test(e.message)?'QuotaExceededError':(fallbackName||'Error')}catch(_){}; err=e;
      }
      reject(err);
    };
    tx.oncomplete=()=>{if(!done){done=true;resolve(true)}};
    tx.onerror=()=>fail(tx.error||(typeof getFallback==='function'?getFallback():null),'Error');
    tx.onabort=()=>fail((typeof getFallback==='function'&&getFallback())||tx.error,'AbortError');
  });
  const trackReq=(req, store)=>{ if(req&&req.addEventListener) req.addEventListener('error',()=>{ store.err=req.error||store.err; }); return req; };
  async function all(name){
    const d=await open(),tx=d.transaction(name,'readonly');
    return new Promise((resolve,reject)=>{
      let rows=null;const r=tx.objectStore(name).getAll();
      r.onsuccess=()=>{rows=r.result||[]};
      r.onerror=()=>reject(r.error||new Error('Greška pri čitanju.'));
      tx.oncomplete=()=>resolve(rows||[]);
      tx.onerror=()=>reject(tx.error||new Error('Greška pri čitanju.'));
      tx.onabort=()=>reject(tx.error||new Error('Čitanje prekinuto.'));
    });
  }
  async function allKeys(name){
    const d=await open(),tx=d.transaction(name,'readonly');
    return new Promise((resolve,reject)=>{
      let keys=null;const r=tx.objectStore(name).getAllKeys();
      r.onsuccess=()=>{keys=r.result||[]};
      r.onerror=()=>reject(r.error||new Error('Greška pri čitanju ključeva.'));
      tx.oncomplete=()=>resolve(keys||[]);
      tx.onerror=()=>reject(tx.error||new Error('Greška pri čitanju ključeva.'));
      tx.onabort=()=>reject(tx.error||new Error('Čitanje ključeva prekinuto.'));
    });
  }
  async function countStore(name){
    const d=await open(),tx=d.transaction(name,'readonly');
    return new Promise((resolve,reject)=>{
      let n=0;const r=tx.objectStore(name).count();
      r.onsuccess=()=>{n=r.result||0};
      r.onerror=()=>reject(r.error||new Error('Greška pri brojanju.'));
      tx.oncomplete=()=>resolve(n);
      tx.onerror=()=>reject(tx.error||new Error('Greška pri brojanju.'));
      tx.onabort=()=>reject(tx.error||new Error('Brojanje prekinuto.'));
    });
  }
  async function put(name,value){const d=await open(),tx=d.transaction(name,'readwrite');tx.objectStore(name).put(value);await txDone(tx);return true}
  async function del(name,key){const d=await open(),tx=d.transaction(name,'readwrite');tx.objectStore(name).delete(key);await txDone(tx);return true}

  /* ---------- legacy migrations (idempotent, transactional) ---------- */
  async function migrateLegacyPhotos(){
    const oldName='ekspertiza-local-v1';let exists=false;
    try{if(indexedDB.databases){const names=await indexedDB.databases();exists=names.some(x=>x.name===oldName)}else exists=true}catch{}
    if(!exists)return 0;
    let legacyDb,created=false;
    try{legacyDb=await new Promise((resolve,reject)=>{const r=indexedDB.open(oldName);r.onupgradeneeded=()=>{created=true};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error('Stara baza nije dostupna.'))});
      if(created||!legacyDb.objectStoreNames.contains('fotografije')){legacyDb.close();if(created)indexedDB.deleteDatabase(oldName);return 0}
      const records=await new Promise((resolve,reject)=>{const tx=legacyDb.transaction('fotografije','readonly'),r=tx.objectStore('fotografije').getAll();
        let rows=null;r.onsuccess=()=>{rows=r.result||[]};r.onerror=()=>reject(r.error);tx.oncomplete=()=>resolve(rows||[]);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Čitanje stare baze prekinuto.'))});
      legacyDb.close();if(!records.length)return 0;
      // Only keys are needed to avoid loading existing (possibly large) photo data.
      const keys=new Set((await allKeys(STORES.photos)).map(String)),d=await open(),tx=d.transaction(STORES.photos,'readwrite'),store=tx.objectStore(STORES.photos);let copied=0;
      records.forEach(x=>{if(x&&typeof x.key==='string'&&!keys.has(x.key)){store.put(x);copied++}});await txDone(tx);return copied;
    }catch(e){try{legacyDb?.close()}catch{}console.warn('Migracija starih fotografija nije uspela:',e);return 0}
  }
  async function init(){
    await open();
    // IDB getAll() already returns fresh structured clones; cache can own them directly (cache values are treated as immutable).
    const rows=await all(STORES.kv);rows.forEach(x=>cache.set(x.key,x.value));
    // Migracija svih starih localStorage ključeva; IndexedDB vrednost ima prednost.
    const legacy=[],own=[];try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k||!isLegacyKey(k))continue;own.push(k);if(cache.has(k))continue;let v;try{v=JSON.parse(localStorage.getItem(k))}catch{v=localStorage.getItem(k)}legacy.push({key:k,value:v})}}catch(e){console.warn('Stara memorija nije dostupna:',e)}
    if(legacy.length){const d=await open(),tx=d.transaction(STORES.kv,'readwrite'),s=tx.objectStore(STORES.kv);legacy.forEach(x=>{s.put(x)});await txDone(tx);legacy.forEach(x=>cache.set(x.key,clone(x.value)))}
    // Nakon potvrđene migracije uklanjamo stare kopije da ne postoje dva izvora istine.
    try{own.forEach(k=>localStorage.removeItem(k))}catch(e){console.warn('Stara lokalna memorija nije očišćena:',e)}
    const migratedPhotos=await migrateLegacyPhotos();dirty=true;
    return{migrated:legacy.length,migratedPhotos,keys:cache.size};
  }

  /* ---------- kv cache + optimistic atomic writes ---------- */
  let applySeq = 0;
  const recentOptimistic = [];
  function optimisticApply(updates) {
    const seq = ++applySeq;
    const prev = [], applied = [];
    for (const e of updates) {
      prev.push({ key: e.key, had: cache.has(e.key), value: cache.get(e.key) });
      cache.set(e.key, e.value);
      applied.push({ key: e.key, value: e.value });
    }
    dirty = true; changeSeq++;
    recentOptimistic.push({ seq, updates: applied.map(x => ({ key: x.key, value: x.value })) });
    if (recentOptimistic.length > 500) recentOptimistic.splice(0, recentOptimistic.length - 500);
    return { seq, prev, applied };
  }
  function rollbackOptimistic(prev, applied) {
    for (let i = applied.length - 1; i >= 0; i--) {
      const a = applied[i];
      if (cache.get(a.key) === a.value) {
        const p = prev[i];
        if (p.had) cache.set(p.key, p.value); else cache.delete(p.key);
      }
    }
  }
  function prepareEntries(entries, owned) {
    const list = Array.isArray(entries) ? entries : Object.entries(entries || {}).map(([key, value]) => ({ key, value }));
    return list.map(e => ({ key: String(e.key), value: owned ? e.value : clone(e.value) }));
  }
  /** Atomically write multiple kv keys, updating cache immediately and rolling back on failure. Returns a promise. */
  function setLocals(entries, opts = {}) {
    let prepared;
    try { prepared = prepareEntries(entries, !!opts.owned); }
    catch (e) { return Promise.reject(e); }
    if (!prepared.length) return Promise.resolve(true);
    const label = opts.label || 'setLocals(' + prepared.map(e => e.key).join(',') + ')';
    const { prev, applied } = optimisticApply(prepared);
    const p = enqueue(label, async () => {
      const d = await open();
      let tx;
      try {
        tx = d.transaction(STORES.kv, 'readwrite');
        const store = tx.objectStore(STORES.kv);
        const reqState = { err: null };
        for (const e of applied) trackReq(store.put({ key: e.key, value: e.value }), reqState);
        await txDone(tx, () => reqState.err);
        return true;
      } catch (e) { try { tx?.abort(); } catch (_) {} throw e; }
    }).catch(e => { rollbackOptimistic(prev, applied); console.error('IndexedDB upis nije uspeo:', label, e); throw e; });
    p.catch(() => {});
    return p;
  }
  function getLocal(k,fallback){return cache.has(k)?clone(cache.get(k)):fallback}
  // samo za čitanje (bez kopiranja) — bitno za veliku istoriju; vraćeni objekat se ne sme menjati
  function peekLocal(k,fallback){return cache.has(k)?cache.get(k):fallback}
  function setLocal(k,v){
    let prepared;
    try { prepared = [{ key: String(k), value: clone(v) }]; }
    catch (e) { console.error('Neispravna vrednost za upis:', k, e); return Promise.reject(e); }
    return setLocals(prepared, { owned: true, label: 'setLocal ' + k });
  }
  /** Internal: value is already a private copy owned by the writer (no extra JSON clone). */
  function setLocalOwned(k,v){
    return setLocals([{ key: String(k), value: v }], { owned: true, label: 'setLocalOwned ' + k });
  }

  /* ---------- photos ---------- */
  async function getPhotos(key){
    const d=await open(),tx=d.transaction(STORES.photos,'readonly');
    return new Promise((resolve,reject)=>{
      let rec=null;const r=tx.objectStore(STORES.photos).get(String(key));
      r.onsuccess=()=>{rec=r.result||null};
      r.onerror=()=>reject(r.error||new Error('Greška pri čitanju fotografija.'));
      tx.oncomplete=()=>resolve(rec?.photos||[]);
      tx.onerror=()=>reject(tx.error||new Error('Greška pri čitanju fotografija.'));
      tx.onabort=()=>reject(tx.error||new Error('Čitanje fotografija prekinuto.'));
    });
  }
  function savePhotos(key,photos){
    const snap=clone(Array.isArray(photos)?photos:[]), k=String(key);
    return enqueue('savePhotos '+k, async()=>{
      const d=await open(),tx=d.transaction(STORES.photos,'readwrite');
      const reqState={err:null};
      trackReq(tx.objectStore(STORES.photos).put({key:k,photos:snap,updated:Date.now()}),reqState);
      await txDone(tx,()=>reqState.err);
      dirty=true;changeSeq++;
      return true;
    });
  }
  function deletePhotos(key){
    const k=String(key);
    return enqueue('deletePhotos '+k, async()=>{
      const d=await open(),tx=d.transaction(STORES.photos,'readwrite');
      const reqState={err:null};
      trackReq(tx.objectStore(STORES.photos).delete(k),reqState);
      await txDone(tx,()=>reqState.err);
      dirty=true;changeSeq++;
      return true;
    });
  }

  /* ---------- backup metadata cache (validated by store count; falls back to full scan) ---------- */
  let backupMetaCache = null;
  const byId = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  function metaCopy(list){return list.map(x=>({id:x.id,createdAt:x.createdAt,kind:x.kind}))}
  function readMetaStorage(){
    try{
      const raw=localStorage.getItem(BACKUP_META_KEY);if(!raw)return null;
      const arr=JSON.parse(raw);
      if(!Array.isArray(arr)||arr.some(x=>!x||typeof x.id!=='string'||typeof x.createdAt!=='string'||typeof x.kind!=='string'))return null;
      return arr.slice().sort(byId);
    }catch(e){return null}
  }
  function writeMetaStorage(list){try{localStorage.setItem(BACKUP_META_KEY,JSON.stringify(metaCopy(list)))}catch(e){}}
  async function ensureBackupMeta(){
    if(backupMetaCache)return backupMetaCache;
    const stored=readMetaStorage();
    if(stored){
      try{const n=await countStore(STORES.backups);if(n===stored.length){backupMetaCache=stored;return stored}}catch(e){}
    }
    const rows=await all(STORES.backups);
    backupMetaCache=rows.map(x=>({id:x.id,createdAt:x.createdAt,kind:x.kind})).sort(byId);
    writeMetaStorage(backupMetaCache);
    return backupMetaCache;
  }
  function nextMetaList(base,newEntry,removeIds=[]){
    const rm=new Set(removeIds), m=base.filter(x=>!rm.has(x.id)&&x.id!==newEntry.id).concat([newEntry]).sort(byId);
    return m;
  }
  async function listBackups(){
    const meta=await ensureBackupMeta();
    return meta.slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).map(x=>({id:x.id,createdAt:x.createdAt,kind:x.kind}));
  }
  async function getBackup(id){
    const d=await open();
    return new Promise((resolve,reject)=>{
      let rec=null;const tx=d.transaction(STORES.backups,'readonly'),r=tx.objectStore(STORES.backups).get(id);
      r.onsuccess=()=>{rec=r.result||null};r.onerror=()=>reject(r.error);
      tx.oncomplete=()=>resolve(rec);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Čitanje backup-a prekinuto.'));
    });
  }

  /* ---------- snapshots / backups ---------- */
  async function makeSnapshot(withPhotos=true){
    await flush();
    const d=await open();
    return new Promise((resolve,reject)=>{
      let done=false;const bad=e=>{if(!done){done=true;reject(e)}};
      const tx=d.transaction(withPhotos?[STORES.kv,STORES.photos]:[STORES.kv],'readonly');
      let kvRows=null,photoRows=[];
      const kr=tx.objectStore(STORES.kv).getAll();kr.onsuccess=()=>{kvRows=kr.result||[]};kr.onerror=()=>bad(kr.error);
      if(withPhotos){const pr=tx.objectStore(STORES.photos).getAll();pr.onsuccess=()=>{photoRows=pr.result||[]};pr.onerror=()=>bad(pr.error);}
      tx.oncomplete=()=>{if(done)return;done=true;resolve({format:'ekspertiza-backup',version:5,createdAt:new Date().toISOString(),photosIncluded:withPhotos,kv:(kvRows||[]).map(x=>({key:x.key,value:x.value})),photos:withPhotos?photoRows:[]})};
      tx.onerror=()=>bad(tx.error||new Error('Snimak nije napravljen.'));
      tx.onabort=()=>bad(tx.error||new Error('Snimak je prekinut.'));
    });
  }
  let backupRun=null;
  const autoBackup=(force=false)=>backupRun||(backupRun=runAutoBackup(force).finally(()=>{backupRun=null}));
  async function runAutoBackup(force){
    if(window.EkspertizaBackupAgent&&typeof window.EkspertizaBackupAgent.launcherActive==='function'&&window.EkspertizaBackupAgent.launcherActive())
      return{skipped:true,reason:'launcher'};
    const last=Number(getLocal('v5_last_auto_backup',0))||0;
    const minAge=dirty?60*60*1000:24*60*60*1000;
    if(!force&&Date.now()-last<minAge)return{skipped:true,last};
    const snap=await makeSnapshot(false),seq=changeSeq,now=Date.now(),createdAt=snap.createdAt;
    const baseMeta=await ensureBackupMeta();
    const existingIds=new Set(baseMeta.map(x=>x.id));
    let id='auto-'+now,sfx=1;
    while(existingIds.has(id))id='auto-'+now+'-'+(sfx++);
    const nextMeta=nextMetaList(baseMeta,{id,createdAt,kind:'auto'});
    const autos=nextMeta.filter(x=>x.kind==='auto').sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const keep=new Set(autos.slice(0,MAX_AUTO_BACKUPS).map(x=>x.id));
    const deleteIds=nextMeta.filter(x=>x.kind==='auto'&&!keep.has(x.id)).map(x=>x.id);
    const keptMeta=nextMeta.filter(x=>x.kind!=='auto'||keep.has(x.id));
    await enqueue('autoBackup '+id, async()=>{
      const d=await open(),tx=d.transaction([STORES.backups,STORES.kv],'readwrite');
      const reqState={err:null};
      trackReq(tx.objectStore(STORES.backups).put({id,createdAt,kind:'auto',snapshot:snap}),reqState);
      for(const delId of deleteIds)trackReq(tx.objectStore(STORES.backups).delete(delId),reqState);
      trackReq(tx.objectStore(STORES.kv).put({key:'v5_last_auto_backup',value:now}),reqState);
      await txDone(tx,()=>reqState.err);
      return true;
    });
    backupMetaCache=keptMeta;writeMetaStorage(keptMeta);
    cache.set('v5_last_auto_backup',now);
    dirty=changeSeq!==seq;
    return{created:true,createdAt:snap.createdAt};
  }
  function snapshotShapeError(s){
    if(!s||typeof s!=='object'||Array.isArray(s)||s.format!=='ekspertiza-backup'||!Array.isArray(s.kv)||!Array.isArray(s.photos))return 'Backup nije validan ili nije podržan.';
    return '';
  }
  /** Detailed, non-destructive backup validation for UI pre-restore checks. */
  function validateSnapshot(s){
    const errors=[],warnings=[];let kvEntries=0,validKv=0,invalidKv=0,photoRecords=0,validPhotoRecords=0,photosIncluded=null;
    if(!s||typeof s!=='object'||Array.isArray(s)){errors.push('Fajl ne sadrži backup objekat.');return{ok:false,errors,warnings,kvEntries,validKv,invalidKv,photoRecords,validPhotoRecords,photosIncluded};}
    if(s.format!=='ekspertiza-backup')errors.push('Nepoznat format backup-a (očekivano „ekspertiza-backup“).');
    if(s.version!==undefined&&s.version!==5)warnings.push('Verzija backup-a je '+s.version+' (aplikacija je pravljena za verziju 5); biće pokušano kompatibilno vraćanje.');
    if(s.photosIncluded!==undefined&&typeof s.photosIncluded!=='boolean')warnings.push('Polje photosIncluded nije logička vrednost.');
    if(s.photosIncluded!==undefined)photosIncluded=s.photosIncluded;
    if(!Array.isArray(s.kv))errors.push('Nedostaje niz kv zapisa.');
    else{
      kvEntries=s.kv.length;const seen=new Set();let dup=0;
      s.kv.forEach(x=>{if(x&&typeof x.key==='string'&&x.key){validKv++;if(seen.has(x.key))dup++;seen.add(x.key)}else invalidKv++});
      if(invalidKv)warnings.push('Preskočeno je '+invalidKv+' kv zapisa bez ispravnog ključa.');
      if(dup)warnings.push('Duplicirani kv ključevi ('+dup+'); poslednja vrednost pobeđuje.');
    }
    if(!Array.isArray(s.photos))errors.push('Nedostaje niz fotografija.');
    else{
      photoRecords=s.photos.length;
      s.photos.forEach(x=>{if(x&&typeof x.key==='string'&&x.key&&Array.isArray(x.photos))validPhotoRecords++;});
      if(validPhotoRecords!==photoRecords)warnings.push('Preskočeno je '+(photoRecords-validPhotoRecords)+' zapisa fotografija bez ispravnog ključa/niza.');
    }
    return{ok:errors.length===0,errors,warnings,kvEntries,validKv,invalidKv,photoRecords,validPhotoRecords,photosIncluded};
  }
  async function doRestoreTx(s,backupRec,metaAfter,seqAtStart){
    const d=await open();
    const names=[STORES.kv,STORES.photos];if(backupRec)names.push(STORES.backups);
    let tx;
    try{
      tx=d.transaction(names,'readwrite');
      const kv=tx.objectStore(STORES.kv),ph=tx.objectStore(STORES.photos);
      const reqState={err:null};
      trackReq(kv.clear(),reqState);if(s.photosIncluded!==false)trackReq(ph.clear(),reqState);
      s.kv.forEach(x=>{if(x&&typeof x.key==='string')trackReq(kv.put({key:x.key,value:x.value}),reqState)});
      s.photos.forEach(x=>{if(x&&typeof x.key==='string')trackReq(ph.put(x),reqState)});
      if(backupRec)trackReq(tx.objectStore(STORES.backups).put(backupRec),reqState);
      await txDone(tx,()=>reqState.err);
    }catch(e){try{tx?.abort()}catch(_){}throw e}
    // Rebuild cache from the committed snapshot, then re-apply optimistic kv writes that arrived after restore was queued.
    const later=recentOptimistic.filter(o=>o.seq>seqAtStart);
    cache.clear();
    s.kv.forEach(x=>{if(x&&typeof x.key==='string')cache.set(x.key,clone(x.value))});
    for(const o of later)for(const u of o.updates)cache.set(u.key,u.value);
    if(metaAfter){backupMetaCache=metaAfter;writeMetaStorage(metaAfter);}
    dirty=true;changeSeq++;
    return true;
  }
  async function restoreSnapshot(s){
    const bad=snapshotShapeError(s);if(bad)throw new Error(bad);
    const seqAtStart=applySeq;
    return enqueue('restoreSnapshot', async()=>{
      await doRestoreTx(s,null,null,seqAtStart);
      const keep=recentOptimistic.filter(o=>o.seq>seqAtStart);
      recentOptimistic.splice(0,recentOptimistic.length,...keep);
      return true;
    });
  }
  async function saveImportedBackup(s){
    const bad=snapshotShapeError(s);if(bad)throw new Error(bad);
    // validate atomic import metadata before the transaction; snapshot stored verbatim for compatibility
    const backupRec={id:'import-'+Date.now(),createdAt:new Date().toISOString(),kind:'import',snapshot:s};
    const baseMeta=await ensureBackupMeta();
    const nextMeta=nextMetaList(baseMeta,{id:backupRec.id,createdAt:backupRec.createdAt,kind:'import'});
    const seqAtStart=applySeq;
    return enqueue('saveImportedBackup '+backupRec.id, async()=>{
      await doRestoreTx(s,backupRec,nextMeta,seqAtStart);
      const keep=recentOptimistic.filter(o=>o.seq>seqAtStart);
      recentOptimistic.splice(0,recentOptimistic.length,...keep);
      return true;
    });
  }
  async function stats(){
    const d=await open(),tx=d.transaction([STORES.kv,STORES.photos,STORES.backups],'readonly');
    return new Promise((resolve,reject)=>{
      let keys=0,backups=0,photoRows=null;
      const kr=tx.objectStore(STORES.kv).count();kr.onsuccess=()=>{keys=kr.result||0};kr.onerror=()=>reject(kr.error);
      const br=tx.objectStore(STORES.backups).count();br.onsuccess=()=>{backups=br.result||0};br.onerror=()=>reject(br.error);
      const pr=tx.objectStore(STORES.photos).getAll();pr.onsuccess=()=>{photoRows=pr.result||[]};pr.onerror=()=>reject(pr.error);
      tx.oncomplete=()=>{const rows=photoRows||[];resolve({keys,photoRecords:rows.length,photoCount:rows.reduce((n,x)=>n+(x.photos?.length||0),0),backups});};
      tx.onerror=()=>reject(tx.error||new Error('Statistika baze nije dostupna.'));
      tx.onabort=()=>reject(tx.error||new Error('Statistika baze je prekinuta.'));
    });
  }
  async function storageStatus(){
    let estimate=null,persisted=null;
    try{const q=await navigator.storage?.estimate?.();if(q)estimate={usage:q.usage,quota:q.quota};}catch(e){}
    try{if(navigator.storage?.persisted)persisted=await navigator.storage.persisted();}catch(e){}
    return{estimate,persisted};
  }

  /* ---------- one-time browser -> WebView2 profile migration (atomic; replaces all local stores) ---------- */
  async function importMigrationStores(stores){
    if(!stores||typeof stores!=='object'||!Array.isArray(stores.kv)||!Array.isArray(stores.photos)||!Array.isArray(stores.backups))
      throw new Error('Migration paket nema kompletne store-ove (kv, photos, backups).');
    const snapshot={format:'ekspertiza-backup',version:5,kv:stores.kv,photos:stores.photos};
    const shape=snapshotShapeError(snapshot); if(shape) throw new Error(shape);
    const backups=stores.backups;
    for(let i=0;i<stores.kv.length;i++){const x=stores.kv[i];if(!x||typeof x.key!=='string'||!x.key)throw new Error('Neispravan kv zapis u migraciji.');}
    for(let i=0;i<stores.photos.length;i++){const x=stores.photos[i];if(!x||typeof x.key!=='string'||!x.key||!Array.isArray(x.photos))throw new Error('Neispravan zapis fotografija u migraciji.');}
    for(let i=0;i<backups.length;i++){
      const b=backups[i];
      if(!b||typeof b.id!=='string'||!b.id||typeof b.createdAt!=='string'||typeof b.kind!=='string'||!b.snapshot||typeof b.snapshot!=='object')
        throw new Error('Neispravan zapis rezervne kopije u migraciji.');
      const bs=snapshotShapeError(b.snapshot); if(bs) throw new Error('Neispravna rezervna kopija u migraciji: '+bs);
    }
    return enqueue('importMigrationStores', async()=>{
      const d=await open(),tx=d.transaction([STORES.kv,STORES.photos,STORES.backups],'readwrite');
      try{
        const kv=tx.objectStore(STORES.kv),ph=tx.objectStore(STORES.photos),bk=tx.objectStore(STORES.backups);
        const reqState={err:null};
        trackReq(kv.clear(),reqState);trackReq(ph.clear(),reqState);trackReq(bk.clear(),reqState);
        stores.kv.forEach(x=>trackReq(kv.put({key:x.key,value:x.value}),reqState));
        stores.photos.forEach(x=>trackReq(ph.put(x),reqState));
        backups.forEach(x=>trackReq(bk.put(x),reqState));
        await txDone(tx,()=>reqState.err);
      }catch(e){try{tx.abort()}catch(_){}throw e}
      cache.clear();stores.kv.forEach(x=>cache.set(x.key,clone(x.value)));
      backupMetaCache=backups.map(x=>({id:x.id,createdAt:x.createdAt,kind:x.kind})).sort(byId);
      writeMetaStorage(backupMetaCache);
      dirty=true;changeSeq++;
      return true;
    });
  }
  /* ---------- camera integration: serialized atomic photo append/update (same schema) ---------- */
  function updatePhotos(key, mutator) {
    const k = String(key);
    return enqueue('updatePhotos ' + k, async () => {
      const d = await open();
      const tx = d.transaction(STORES.photos, 'readwrite');
      const store = tx.objectStore(STORES.photos);
      let out = null;
      await new Promise((resolve, reject) => {
        let settled = false;
        const ok = () => { if (!settled) { settled = true; resolve(true); } };
        const bad = e => { if (!settled) { settled = true; reject(e); } };
        tx.oncomplete = ok;
        tx.onerror = () => bad(tx.error || new Error('Greška pri upisu fotografija.'));
        tx.onabort = () => bad(tx.error || new Error('Upis fotografija je prekinut.'));
        const r = store.get(k);
        r.onerror = () => { try { tx.abort(); } catch (_) {} bad(r.error || new Error('Greška pri čitanju fotografija.')); };
        r.onsuccess = () => {
          try {
            const rec = r.result || null;
            const list = Array.isArray(rec && rec.photos) ? rec.photos.slice() : [];
            const next = typeof mutator === 'function' ? mutator(list) : list;
            if (!Array.isArray(next)) throw new Error('Neispravan rezultat izmene fotografija.');
            const now = Date.now();
            store.put({ key: k, photos: next, updated: now });
            out = { ok: true, photos: next, updated: now };
          } catch (e) { try { tx.abort(); } catch (_) {} bad(e); }
        };
      });
      dirty = true; changeSeq++;
      return out;
    });
  }

  function appendCameraPhoto(key, photo, guard, meta) {
    const k = String(key);
    const copy = clone(photo);
    const info = meta && typeof meta === 'object' ? meta : {};
    const sourceId = String(info.sourceId || copy.sourceId || '');
    const sha = String(info.sha256 || copy.sha256 || '').toLowerCase();
    return enqueue('appendCameraPhoto ' + k, async () => {
      const d = await open();
      if (typeof guard === 'function') {
        let allowed;
        try { allowed = guard(); } catch (e) { allowed = false; }
        let denied = '';
        if (allowed === false) denied = 'target_changed';
        else if (typeof allowed === 'string' && allowed) denied = allowed;
        else if (allowed && typeof allowed === 'object' && allowed.ok === false) denied = allowed.code || 'target_changed';
        if (denied) return { ok: false, code: denied };
      }
      const tx = d.transaction(STORES.photos, 'readwrite');
      const store = tx.objectStore(STORES.photos);
      let out = null;
      await new Promise((resolve, reject) => {
        let settled = false;
        const ok = () => { if (!settled) { settled = true; resolve(true); } };
        const bad = e => { if (!settled) { settled = true; reject(e); } };
        tx.oncomplete = ok;
        tx.onerror = () => bad(tx.error || new Error('Greška pri upisu fotografija.'));
        tx.onabort = () => bad(tx.error || new Error('Upis fotografija je prekinut.'));
        const r = store.get(k);
        r.onerror = () => { try { tx.abort(); } catch (_) {} bad(r.error || new Error('Greška pri čitanju fotografija.')); };
        r.onsuccess = () => {
          try {
            const rec = r.result || null;
            const list = Array.isArray(rec && rec.photos) ? rec.photos.slice() : [];
            const dup = list.findIndex(p => p && ((sourceId && p.sourceId === sourceId) || (sha && String(p.sha256 || '').toLowerCase() === sha)));
            if (dup >= 0) {
              out = { ok: true, alreadyPresent: true, photos: list, updated: rec && rec.updated != null ? rec.updated : null, existingIndex: dup };
              return;
            }
            const now = Date.now();
            const next = list.concat([copy]);
            store.put({ key: k, photos: next, updated: now });
            out = { ok: true, alreadyPresent: false, photos: next, updated: now, existingIndex: -1 };
          } catch (e) { try { tx.abort(); } catch (_) {} bad(e); }
        };
      });
      if (out && out.ok && !out.alreadyPresent) { dirty = true; changeSeq++; }
      return out;
    });
  }

  /* ---------- v5.4 streaming readers (one record/chunk at a time; never materialize the whole DB) ---------- */
  async function kvKeys(){ return await allKeys(STORES.kv); }
  async function readKvValue(key){
    const d=await open(),tx=d.transaction(STORES.kv,'readonly');
    return new Promise((resolve,reject)=>{
      const r=tx.objectStore(STORES.kv).get(String(key));
      let found=false,val=undefined;
      r.onsuccess=()=>{if(r.result){found=true;val=r.result.value;}};
      r.onerror=()=>reject(r.error||new Error('Greška pri čitanju kv zapisa.'));
      tx.oncomplete=()=>resolve(found?val:undefined);
      tx.onerror=()=>reject(tx.error||new Error('Greška pri čitanju kv zapisa.'));
      tx.onabort=()=>reject(tx.error||new Error('Čitanje kv zapisa je prekinuto.'));
    });
  }
  async function readPhotoRecord(key){
    const d=await open(),tx=d.transaction(STORES.photos,'readonly');
    return new Promise((resolve,reject)=>{
      const r=tx.objectStore(STORES.photos).get(String(key));
      let rec=null;
      r.onsuccess=()=>{rec=r.result||null;};
      r.onerror=()=>reject(r.error||new Error('Greška pri čitanju fotografija.'));
      tx.oncomplete=()=>resolve(rec);
      tx.onerror=()=>reject(tx.error||new Error('Greška pri čitanju fotografija.'));
      tx.onabort=()=>reject(tx.error||new Error('Čitanje fotografija je prekinuto.'));
    });
  }
  async function reloadKvCache(){
    const rows=await all(STORES.kv);
    cache.clear();
    rows.forEach(x=>cache.set(x.key,x.value));
    dirty=true;changeSeq++;
    return cache.size;
  }
  async function deleteLocals(keys){
    const list=(Array.isArray(keys)?keys:[keys]).map(k=>String(k));
    if(!list.length)return true;
    return enqueue('deleteLocals '+list.join(','), async()=>{
      const d=await open(),tx=d.transaction(STORES.kv,'readwrite'),st=tx.objectStore(STORES.kv);
      const reqState={err:null};
      for(const k of list)trackReq(st.delete(k),reqState);
      await txDone(tx,()=>reqState.err);
      for(const k of list){cache.delete(k);}
      dirty=true;changeSeq++;
      return true;
    });
  }
  async function deleteLocal(key){ return await deleteLocals([key]); }
  async function *streamKvRecords(){
    const keys=await kvKeys();
    for(const k of keys){
      const v=await readKvValue(k);
      if(v===undefined)continue;
      yield {key:String(k),value:v};
    }
  }
  async function *streamPhotoRecords(){
    const keys=await allKeys(STORES.photos);
    for(const k of keys){
      const rec=await readPhotoRecord(k);
      if(rec)yield rec;
    }
  }

  return{init,getLocal,peekLocal,setLocal,setLocalOwned,setLocals,deleteLocal,deleteLocals,reloadKvCache,flush,lastWriteFailure,getPhotos,savePhotos,deletePhotos,updatePhotos,appendCameraPhoto,exportSnapshot:makeSnapshot,autoBackup,listBackups,getBackup,restoreSnapshot,saveImportedBackup,importMigrationStores,validateSnapshot,stats,storageStatus,streamKvRecords,streamPhotoRecords,kvKeys,readKvValue,readPhotoRecord};
})();
