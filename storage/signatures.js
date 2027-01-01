'use strict';
/* Storage: serviceman signatures. */
const Sig={
  all(){return LS.get('potpisi',{})},
  peek(){return EkspertizaDB.peekLocal('potpisi',{})},
  get(n){const m=this.peek(),v=m[(n||'').trim().toUpperCase()];return v?JSON.parse(JSON.stringify(v)):''},
  set(n,u){const a=LS.get('potpisi',{});n=n.trim().toUpperCase();if(u)a[n]=u;else delete a[n];return LS.set('potpisi',a)}};
GeneratorDOCX.imgBytes=u=>Uint8Array.from(atob(u.split(',')[1]),c=>c.charCodeAt(0));
EK.storage.signatures = { Sig };
