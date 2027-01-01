'use strict';
/* App bootstrap: initialization order. Global keyboard shortcuts live in ui/ux.js and ui/shortcuts.js. */
/* ---------- događaji / init ---------- */
async function init(){try{navigator.storage?.persist?.()}catch{}try{const mig=await EkspertizaDB.init();console.info('IndexedDB spreman:',mig)}catch(e){hideSplash();alert('Greška pri otvaranju lokalne baze: '+e.message);throw e}
  const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
  const limL=Object.fromEntries(LIM);
  $('s_lim').innerHTML=LIM_GRUPE.map(([t,ks])=>`<h4 class="sigh">${t}</h4><div class="grid">${ks.map(k=>`<label class="f c6">${limL[k]}<input id="g_${k}" inputmode="decimal"></label>`).join('')}</div>`).join('');
  $('setTabs').onclick=e=>{const b=e.target.closest('[data-tab]');if(b){setTab(b.dataset.tab);if(b.dataset.tab==='prodavci')PV.render();if(b.dataset.tab==='podaci')PA.info()}};PV.wire();PA.init();$('s_fx').onchange=()=>applyFx($('s_fx').checked);
  $('s_tx').innerHTML=TXG.map(g=>{const fs=TXF.filter(f=>f.g===g[0]);return`<details class="txg"><summary>${g[1]} <small class="mute">${fs.length} tekstova</small></summary>${g[2]?`<p class="mute">${esc(g[2])}</p>`:''}<div class="grid">${fs.map(f=>f.t?`<label class="f c12">${esc(f.l)}<textarea id="${f.id}" rows="3"></textarea></label>`:`<label class="f c12">${esc(f.l)}<input id="${f.id}"></label>`).join('')}</div>${g[0]==='revers'?'<div class="grid"><label class="f c6">Rok za odluku (dana od prijema)<input id="s_rv_rok" class="n" inputmode="numeric"></label></div><p class="mute">Rok određuje upozorenja na početnom ekranu.</p>':''}<button type="button" class="lnk" data-txreset="${g[0]}">Vrati originalne tekstove ove grupe</button></details>`}).join('');
  $('s_tx').onclick=e=>{const b=e.target.closest('[data-txreset]');if(!b)return;TXF.filter(f=>f.g===b.dataset.txreset).forEach(f=>$(f.id).value=f.o);if(b.dataset.txreset==='revers')$('s_rv_rok').value=ORIG.revers.rokDana;toast('Vraćeno. Kliknite Sačuvaj.')};
  buildThemes();buildLooks();loadSettings();buildAccents();seg($('docs'),DOCS,d=>{docMenu(false);if(d!==DOC)switchDoc(d)});[...$('docs').children].forEach(b=>{const k=b.dataset.k,c=DOC_CHIPS.find(x=>x[0]===k);b.title=DOCS[k];b.innerHTML=`<svg class="ic"><use href="#${DOC_ICN[k]||'i-d-ekspertiza'}"/></svg><span>${c?c[1]:DOCS[k]}</span>`});seg($('modes'),MODES,m=>setMode(m));buildEl();setupSearch();
  $('form').addEventListener('input',e=>{const x=e.target;
    if(x.classList.contains('n'))x.value=x.value.replace(/[^0-9.,-]/g,'');
    if(x.id==='f_model'&&bazaAkumulatora[x.value.trim().toUpperCase()])setWarrantyFromModel(bazaAkumulatora[x.value.trim().toUpperCase()]);if(x.id==='f_cca')onEN();if(x.id==='f_garancija')x.dataset.manual='1';if(x.id==='t_struja_testa')x.dataset.edited=x.value?'1':'';
    if(['f_ah','t_struja_praznjenja','t_h','t_m','t_s'].includes(x.id))calcC20();
    if(x.id==='t_izmereno_ah'){delete x.dataset.auto;calcC20('ah')}if(x.id==='t_izmereno_procenat')calcC20('pct');
    if(x.id==='f_v')syncCells();
    if(x.id==='m_misljenje')autosize(x);if(x.classList)x.classList.remove('err');refresh()});
  $('form').addEventListener('change',e=>{if(e.target.id==='damage_case'||e.target.id==='damage_terminal')refresh()});
  $('f_model').addEventListener('change',()=>{const k=$('f_model').value.trim().toUpperCase();if(bazaAkumulatora[k])applyBatteryModel(k,false)});
  $('f_serijski').addEventListener('change',()=>{const dt=/EXIDE/i.test($('f_model').value)?exideDatum($('f_serijski').value):'';if(dt&&!$('f_d_proizvodnja').value.trim()){$('f_d_proizvodnja').value=dt;refresh()}});
  $('show-age').addEventListener('change',e=>e.target.dataset.manual='1');
  $('m_serviser').onchange=setServiser;
  $('prodHint').onclick=()=>{$('f_d_proizvodnja').value=$('prodHint').dataset.d;refresh()};
  $('pick').onclick=e=>{const b=e.target.closest('button');if(!b)return;const l=$('o_losa'),i=b.dataset.i;
    if(l.value===i){l.value='';Q('[name=o_odluka]').forEach(r=>r.checked=false)}
    else if(l.value!=='')return toast('Prvo ponovo kliknite izabranu ćeliju ('+(+l.value+1)+') da je poništite.');else l.value=i;
    l.dataset.manual='1';refresh()};
  $('bMasa').onclick=()=>{const t=$('sec-test');if(t.dataset.masa==='1'&&(fv('f_m_kat')||fv('f_m_izm')))return toast('Masa je upisana — obrišite vrednosti da biste sakrili polja.');t.dataset.masa=t.dataset.masa==='1'?'':'1';updateMasa()};
  $('bDocType').onclick=()=>docMenu($('docs').hidden);$('bNalSave').onclick=()=>saveNalog();
  $('bHist').onclick=()=>{histRender();const d=$('dHist');if(ux&&ux.showModalSafe)ux.showModalSafe(d,'#hq',$('bHist'));else d.showModal()};
  $('bResetLim').onclick=()=>{LIM.forEach(([k])=>$('g_'+k).value=fmt(GDEF[k]));toast('Vraćeno. Kliknite Sačuvaj.')};
  $('dXls').onclick=exportExcel;$('bkOut').onclick=exportSettings;$('bkIn').onclick=()=>$('bk_in').click();$('bk_in').onchange=async e=>{if(e.target.files[0])await importSettings(e.target.files[0]);e.target.value=''};
  $('bResetTxt').onclick=()=>{$('s_oprema').value=ORIG.oprema;$('s_vansud').value=ORIG.vansud;toast('Vraćeno. Kliknite Sačuvaj.')};
  $('bStat').onclick=()=>{statRender();const d=$('dStat');if(ux&&ux.showModalSafe)ux.showModalSafe(d,'#dStat [data-close]',$('bStat'));else d.showModal()};
  $('bSet').onclick=()=>{loadSettings();setTab('servis');$('s_sig').dataset.edit='';sigList($('s_serviseri_list'),$('s_sig'));if(ux&&ux.resetSettingsDirty)ux.resetSettingsDirty();const d=$('dSet');if(ux&&ux.showModalSafe)ux.showModalSafe(d,'#setTabs .on',$('bSet'));else d.showModal();try{Promise.resolve(updateBackupInfo()).catch(e=>console.warn('Status backup-a nije ucitan:',e))}catch(e){}};
  initSetup();initPhotos();initDash();
  $('s_naziv').addEventListener('input',e=>{if(e.target.classList.contains('err')&&e.target.value.trim()){e.target.classList.remove('err');e.target.removeAttribute('aria-invalid')}});
  $('bkNow').onclick=createManualBackup;$('bkCancel').onclick=()=>cancelLauncherBackup();$('bkDownload').onclick=()=>exportFullBackup(false);$('bkDownloadPh').onclick=()=>exportFullBackup(true);$('bkRestore').onclick=()=>$('bkRestoreFile').click();$('bkRestoreFile').onchange=async e=>{if(e.target.files[0])await restoreFullBackup(e.target.files[0]);e.target.value=''};
  $('dSet').addEventListener('close',()=>{const saved=LS.get('ekspertiza_podesavanja_servisa',{});applyThemeSettings(saved);applyLook(saved.izgled||'modern');applyFx(saved.efekti===true);if(ux&&ux.resetSettingsDirty)ux.resetSettingsDirty()});
  $('bLogoPick').onclick=()=>$('s_logo_file').click();
  $('s_logo_file').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;try{logoPending=await fitLogo(f);logoPreview(logoPending);toast('Logo izabran. Kliknite Sačuvaj.')}catch(x){toast('Slika nije učitana.')}};
  $('bLogoReset').onclick=()=>{logoPending='';logoPreview('');toast('Vraćen podrazumevani logo. Kliknite Sačuvaj.')};
  $('bSetSave').onclick=async()=>{const btn=$('bSetSave');if(btn.disabled)return;const nm=$('s_naziv');if(!nm.value.trim()){nm.classList.add('err');nm.setAttribute('aria-invalid','true');nm.focus();return toast('Unesite pun naziv servisa.')}nm.classList.remove('err');nm.removeAttribute('aria-invalid');
    const s={tema:$('s_tema').value,akcent:$('s_akcent').value,izgled:$('s_izgled').value,efekti:$('s_fx').checked,naziv:nm.value.toUpperCase(),adresa:$('s_adresa').value.toUpperCase(),mesto:$('s_mesto').value.toUpperCase(),tel:$('s_tel').value,email:$('s_email').value.trim(),serviseri:$('s_serviseri_list').value,logoPdf:$('s_logo_on').checked,logoData:logoPending===undefined?(LS.get('ekspertiza_podesavanja_servisa',{}).logoData||''):logoPending,tx:Object.fromEntries(TXF.filter(f=>$(f.id).value.trim()&&$(f.id).value!==f.o).map(f=>[f.p,$(f.id).value])),reversRok:$('s_rv_rok').value.trim(),oprema:$('s_oprema').value.trim(),vansud:$('s_vansud').value.trim(),granice:readLimits()};
    btn.disabled=true;
    try{
      await LS.set('ekspertiza_podesavanja_servisa',s);
      if(ux&&ux.resetSettingsDirty)ux.resetSettingsDirty();loadSettings();$('dSet').close();toast('Podešavanja sačuvana.');
    }catch(e){
      EkspertizaDB.flush().catch(()=>{});
      if(typeof reportStorageError==='function')reportStorageError(e,'Podešavanja nisu sačuvana:');else toast('Podešavanja nisu sačuvana: '+((e&&e.message)||e));
    }finally{btn.disabled=false}};
  Q('[data-close]').forEach(b=>b.onclick=()=>{const dlg=b.closest('dialog');if(!dlg)return;if(dlg.id==='dPhotoView'&&typeof closePhotoView==='function'){closePhotoView();return}if(ux&&ux.tryCloseDialog)ux.tryCloseDialog(dlg);else dlg.close()});
  $('bDocx').onclick=()=>exportDoc('docx');$('bPdf').onclick=()=>exportDoc('pdf');$('bMail').onclick=mailOpen;
  $('bSnap').onclick=async()=>{const btn=$('bSnap');if(btn.disabled)return;if(typeof confirmConflictAsync==='function'){if(!(await confirmConflictAsync()))return;}else if(!confirmConflict())return;const saved=Hist.save();if(!saved){toast('Forma je prazna.');return;}btn.disabled=true;toast('Čuvanje u istoriji…');try{await Hist.lastSavePromise;await EkspertizaDB.flush();toast('Sačuvano u istoriji.')}catch(e){EkspertizaDB.flush().catch(()=>{});if(typeof reportStorageError==='function')reportStorageError(e,'Nije sačuvano u istoriji:');else toast('Nije sačuvano: '+((e&&e.message)||e));}finally{btn.disabled=false}};
  const dr=LS.get('draft_v3',null);
  if(dr&&dr.doc!=='NALOG'&&Hist.hasContent(dr)){Hist.apply(dr);BASE=dr.base||''}else{setDoc(LS.get('doc','EKSPERTIZA'),1);setMode('OPTERECENJE',1);$('f_id_br').value=nextBr();$('f_d_prijem').value=today();refresh()}
  mark($('docs'),DOC);updDocBtn();if(ux&&ux.markRequiredFields)ux.markRequiredFields();setupMaybe();hideSplash();navInit();updStatus();
  if($('f_id_br').value.trim()&&Hist.hasContent(Hist.snap())){if(Hist.save())Hist.lastSavePromise.catch(e=>console.warn('Pocetni dokument nije sacuvan u istoriji:',e));}showView('dash');
  if(window.EkspertizaCamera){try{window.EkspertizaCamera.start()}catch(e){console.warn('Camera integracija nije pokrenuta:',e)}}
  try{await EkspertizaDB.autoBackup();await updateBackupInfo()}catch(e){console.warn('Automatski backup nije napravljen:',e)}
  setInterval(()=>EkspertizaDB.autoBackup().then(updateBackupInfo).catch(console.warn),60*60*1000);
  setInterval(()=>{try{if(window.EkspertizaBackupAgent&&EkspertizaBackupAgent.launcherActive())updateBackupInfo()}catch(e){}},1500);
  window.addEventListener('pagehide',()=>{EkspertizaDB.autoBackup().catch(()=>{})});
  window.EkspertizaAppReady=true;
  try{window.dispatchEvent(new Event('ekspertiza-ready'))}catch(e){}
}
init().catch(e=>{try{hideSplash()}catch(_){}console.error('Ekspertiza init failed:',e);try{alert('Greska pri pokretanju aplikacije: '+(e&&e.message||e))}catch(_){}});
