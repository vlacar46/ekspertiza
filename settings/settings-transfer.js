'use strict';
/* Settings: legacy settings export/import. */
const BK=['prodavci_dodati','prodavci_uklonjeni','ekspertiza_podesavanja_servisa','potpisi','custom_templates','tpl_use','aktivni_serviser','nalozi_zatvoreni','preuzimanje','nalozi'];
function exportSettings(){const data={};BK.concat($('bk_hist').checked?['istorija_ekspertiza']:[]).forEach(k=>{const v=LS.get(k,undefined);if(v!==undefined)data[k]=v});
  download(`Ekspertiza-podesavanja-${stamp()}.json`,new Blob([JSON.stringify({app:'ekspertiza',verzija:3,izvezeno:new Date().toISOString(),podaci:data},null,1)],{type:'application/json'}));toast('Podešavanja su izvezena.')}
async function importSettings(file){let j;try{j=JSON.parse(await file.text())}catch(e){return toast('Fajl nije ispravan.')}
  if(!j||j.app!=='ekspertiza'||!j.podaci)return toast('Ovo nije fajl sa podešavanjima aplikacije.');
  const keys=Object.keys(j.podaci).filter(k=>BK.includes(k)||k==='istorija_ekspertiza');if(!keys.length)return toast('Fajl ne sadrži podatke.');
  const msg=`Uvoz zamenjuje trenutna podešavanja${keys.includes('istorija_ekspertiza')?' i spaja istoriju naloga':''}. Nastaviti?`;
  const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
  let ok=false;
  if(ux&&typeof ux.confirmAsync==='function'){ok=await ux.confirmAsync({title:'Uvesti podešavanja?',message:msg,confirmLabel:'Uvezi',cancelLabel:'Otkaži'},document.activeElement);}
  else ok=confirm(msg);
  if(!ok)return;
  const updates=[];
  keys.forEach(k=>{
    if(k==='istorija_ekspertiza'){
      const cur=Hist.peek(),ids=new Set(cur.map(x=>x.id));
      updates.push({key:k,value:cur.concat((j.podaci[k]||[]).filter(x=>!ids.has(x.id)))});
    }else updates.push({key:k,value:j.podaci[k]});
  });
  updates.push({key:'setup_done',value:true});
  try{await EkspertizaDB.setLocals(updates,{label:'importSettings'});}
  catch(e){EkspertizaDB.flush().catch(()=>{});if(typeof reportStorageError==='function')reportStorageError(e,'Uvoz podešavanja nije uspeo:');else toast('Uvoz nije uspeo: '+((e&&e.message)||e));return;}
  loadSettings();renderTpls();sigList($('s_serviseri_list'),$('s_sig'));refresh();toast('Podešavanja su uvezena.')}
EK.settings.transfer = { BK, exportSettings, importSettings };
