'use strict';
/* Storage: local key-value adapter over EkspertizaDB plus pickup records. */
function storageErrorMessage(e) {
  const name = String((e && e.name) || '');
  const msg = String((e && e.message) || '');
  if (name === 'QuotaExceededError' || /quota/i.test(msg) || /prostor/i.test(msg)) return 'nema dovoljno lokalnog prostora (kvota).';
  if (name === 'AbortError' || /abort|prekinut/i.test(msg)) return 'upis je prekinut.';
  return msg || 'nepoznata greska.';
}
function describeStorageError(e) {
  const known = e && e.failures && e.failures.length ? e.failures[e.failures.length - 1] : null;
  const base = storageErrorMessage(e);
  if (known && known.message && base.indexOf(known.message) < 0) return known.message;
  return base;
}
function reportStorageError(e, prefix) {
  try { console.error('Lokalni upis nije uspeo:', e); } catch (_) {}
  if (typeof toast === 'function') {
    try { toast((prefix ? prefix + ' ' : 'Greska pri cuvanju: ') + describeStorageError(e), 4500); } catch (_) {}
  }
}
const LS={get(k,d){try{return EkspertizaDB.getLocal(k,d)}catch(e){return d}},
  set(k,v){try{return EkspertizaDB.setLocal(k,v)}catch(e){reportStorageError(e,'Greska pri cuvanju:');return Promise.reject(e)}},
  setOwned(k,v){try{return EkspertizaDB.setLocalOwned(k,v)}catch(e){reportStorageError(e,'Greska pri cuvanju:');return Promise.reject(e)}},
  setMany(entries){try{return EkspertizaDB.setLocals(entries,{owned:false})}catch(e){console.error(e);return Promise.reject(e)}},
  setManyOwned(entries){try{return EkspertizaDB.setLocals(entries,{owned:true})}catch(e){console.error(e);return Promise.reject(e)}}};
// preuzimanje akumulatora: po broju naloga {dat,nap}; nalog sa reversom bez ovog zapisa ,ceka preuzimanje"
const PREZ={
  peek(k){if(!k)return null;const m=EkspertizaDB.peekLocal('preuzimanje',{});return m&&m[k]?m[k]:null},
  get(k){const v=this.peek(k);return v?JSON.parse(JSON.stringify(v)):null},
  set(k,v){if(!k)return Promise.resolve(false);const m=LS.get('preuzimanje',{});if(v)m[k]=v;else delete m[k];return LS.set('preuzimanje',m)}};
let _archiveCountCache = { docs: null, nal: null, closed: null, prez: null, orders: 0, documents: 0 };
function archiveEntityCounts() {
  const docs = (typeof Hist !== 'undefined' && Hist && typeof Hist.peek === 'function') ? Hist.peek() : [];
  let nalObj = null;
  try { if (typeof Nal !== 'undefined' && Nal && typeof Nal.peekAll === 'function') nalObj = Nal.peekAll(); } catch (_) {}
  let closed = null, prez = null;
  try { closed = EkspertizaDB.peekLocal('nalozi_zatvoreni', {}); } catch (_) {}
  try { prez = EkspertizaDB.peekLocal('preuzimanje', {}); } catch (_) {}
  const c = _archiveCountCache;
  if (c.docs === docs && c.nal === nalObj && c.closed === closed && c.prez === prez) {
    return { orders: c.orders, documents: c.documents };
  }
  const orders = new Set();
  if (Array.isArray(docs)) docs.forEach(x => { if (x && x.broj) orders.add(String(x.broj)); });
  try { if (nalObj) Object.keys(nalObj).forEach(k => { if (k) orders.add(String(k)); }); } catch (_) {}
  try { if (closed) Object.keys(closed).forEach(k => { if (k) orders.add(String(k)); }); } catch (_) {}
  try { if (prez) Object.keys(prez).forEach(k => { if (k) orders.add(String(k)); }); } catch (_) {}
  _archiveCountCache = { docs, nal: nalObj, closed, prez, orders: orders.size, documents: Array.isArray(docs) ? docs.length : 0 };
  return { orders: _archiveCountCache.orders, documents: _archiveCountCache.documents };
}
EK.storage = EK.storage || {};
EK.storage.local = { LS, PREZ, archiveEntityCounts, storageErrorMessage, describeStorageError, reportStorageError };
