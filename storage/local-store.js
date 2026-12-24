'use strict';
/* Storage: local key-value adapter over EkspertizaDB plus pickup records. */
const LS={get(k,d){try{return EkspertizaDB.getLocal(k,d)}catch(e){return d}},
  set(k,v){try{return EkspertizaDB.setLocal(k,v)}catch(e){console.error(e);if(typeof toast==='function')toast('Greška pri čuvanju u lokalnu bazu.');return false}},
  setOwned(k,v){try{return EkspertizaDB.setLocalOwned(k,v)}catch(e){console.error(e);return false}},
  setMany(entries){try{return EkspertizaDB.setLocals(entries,{owned:false})}catch(e){console.error(e);return Promise.reject(e)}},
  setManyOwned(entries){try{return EkspertizaDB.setLocals(entries,{owned:true})}catch(e){console.error(e);return Promise.reject(e)}}};
// preuzimanje akumulatora: po broju naloga {dat,nap}; nalog sa reversom bez ovog zapisa „čeka preuzimanje“
const PREZ={
  peek(k){if(!k)return null;const m=EkspertizaDB.peekLocal('preuzimanje',{});return m&&m[k]?m[k]:null},
  get(k){const v=this.peek(k);return v?JSON.parse(JSON.stringify(v)):null},
  set(k,v){if(!k)return;const m=LS.get('preuzimanje',{});if(v)m[k]=v;else delete m[k];LS.set('preuzimanje',m)}};
EK.storage = EK.storage || {}; EK.storage.local = { LS, PREZ };
