'use strict';
/* Storage: IndexedDB backup status/create/download/restore UI operations. */
/* ---------- rezervne kopije IndexedDB ---------- */
async function updateBackupInfo(){const el=$('bkInfo');if(!el)return;try{const [st,list]=await Promise.all([EkspertizaDB.stats(),EkspertizaDB.listBackups()]);const last=list[0]?.createdAt;let sz='';try{const e=await navigator.storage.estimate();sz=` · zauzeto ${(e.usage/1048576).toFixed(0)} MB`}catch{}el.textContent=`Arhiva: ${Hist.peek().length} naloga · ${st.photoCount} fotografija · ${st.backups} automatskih kopija (bez fotografija)${sz}${last?' · poslednji backup: '+new Date(last).toLocaleString('sr-RS'):''}`;}catch(e){el.textContent='Status baze nije dostupan: '+e.message}}
async function exportFullBackup(withPhotos=true){try{const snap=await EkspertizaDB.exportSnapshot(withPhotos);saveBlob('Ekspertiza-v5-backup'+(withPhotos?'':'-bez-fotografija')+'-'+new Date().toISOString().slice(0,10)+'.json',new Blob([JSON.stringify(snap)],{type:'application/json'}));toast('Kompletan backup je izvezen.')}catch(e){toast('Backup nije izvezen: '+e.message)}}
async function restoreFullBackup(file){let snap;try{snap=JSON.parse(await file.text())}catch(e){return toast('Neispravan backup: '+e.message)}
  const check=EkspertizaDB.validateSnapshot(snap);
  if(!check.ok)return toast('Neispravan backup: '+check.errors.join(' '));
  if(!confirm('Vraćanje backup-a zamenjuje sve trenutne podatke i fotografije. Nastaviti?'))return;
  if(window.EkspertizaCamera)window.EkspertizaCamera.suspend('restore');
  try{await EkspertizaDB.saveImportedBackup(snap);try{if(window.EkspertizaBackupAgent&&typeof window.EkspertizaBackupAgent.notifyRestored==='function')await window.EkspertizaBackupAgent.notifyRestored()}catch(ignore){}toast('Backup je vraćen. Aplikacija će se ponovo učitati.');setTimeout(()=>location.reload(),700)}catch(e){if(window.EkspertizaCamera)window.EkspertizaCamera.resume();toast('Backup nije vraćen: '+e.message)}}
async function createManualBackup(){try{await EkspertizaDB.autoBackup(true);await updateBackupInfo();toast('Rezervna kopija je sačuvana u IndexedDB.')}catch(e){toast('Backup nije napravljen: '+e.message)}}
EK.storage.backups = { updateBackupInfo, exportFullBackup, restoreFullBackup, createManualBackup };
