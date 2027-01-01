'use strict';
/* Documents/UI: document photos (memory + IndexedDB via EkspertizaDB), keyboard gallery and safe removal. */
/* ---------- fotografije (čuvaju se u IndexedDB; u PDF idu na kraju dokumenta) ---------- */
let PHOTOS=[],PHOTO_KEY='';
const MANUAL_PHOTO_MAX_BYTES=25*1024*1024;
const fmtPhotoMb=n=>((n/1048576).toFixed(1).replace('.',',')+' MB');
let photoViewIndex=-1,photoZoom=1;
const photoKey=()=>{const n=$('f_id_br')?.value.trim();return n?'nalog:'+n:'nacrt'};
const fmtBytes=n=>{if(!(n>=0))return'';if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(n<10240?1:0).replace('.',',')+' KB';return (n/1048576).toFixed(1).replace('.',',')+' MB'};
const photoSourceLabel=p=>{if(!p)return'Nepoznat izvor';if(p.source==='camera'||(typeof p.sourceId==='string'&&/^device/.test(p.sourceId)))return'Kamera / telefon';if(p.source==='manual')return'Ručno dodato';return'Nepoznat izvor'};
function photoInfoText(p,i,total){if(!p)return'';const dims=p.w&&p.h?`${p.w} × ${p.h} px`:'dimenzije nisu zapisane';
  const src=photoSourceLabel(p);let t=(i+1)+' / '+total+' · '+dims+' · Izvor: '+src;
  if(p.addedAt){const d=new Date(p.addedAt);if(!isNaN(d))t+=' · '+d.toLocaleString('sr-RS',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});}
  if(p.d){const b64=String(p.d).split(',')[1]||'';t+=' · '+fmtBytes(Math.round(b64.length*0.75));}
  if(p.sha256)t+=' · SHA-256: '+String(p.sha256).slice(0,16)+'…';
  if(photoZoom&&Math.abs(photoZoom-1)>.001)t+=' · Uvećanje: '+Math.round(photoZoom*100)+'%';
  return t}
/** Apply a committed fotografije/<key> record returned by appendCameraPhoto/updatePhotos, but only if that order is still open. */
function applyPhotosRecord(key,photos){
  const k=String(key||'');
  if(!k||photoKey()!==k)return false;
  PHOTOS=Array.isArray(photos)?photos.slice():[];
  PHOTO_KEY=k;
  renderPhotos();
  return true;
}
async function persistPhotos(){
  try{
    const k=photoKey();
    const res=await EkspertizaDB.updatePhotos(k,()=>PHOTOS.slice());
    if(photoKey()===k){PHOTOS=res.photos.slice();PHOTO_KEY=k;renderPhotos()}
  }catch(e){console.warn('Fotografije nisu sačuvane u IndexedDB:',e);toast('Fotografije nisu trajno sačuvane. Proverite prostor pregledača.')}
}
async function loadPhotosForCurrent(){
  const k=photoKey();
  try{const photos=await EkspertizaDB.getPhotos(k);if(photoKey()!==k)return;PHOTOS=Array.isArray(photos)?photos:[];PHOTO_KEY=k;renderPhotos()}
  catch(e){if(photoKey()===k){PHOTOS=[];PHOTO_KEY=k;renderPhotos();toast('Fotografije naloga nisu učitane iz lokalne baze.',4500);}console.warn('Fotografije nisu učitane iz IndexedDB:',e)}
}
/* Manual upload keeps the original file bytes and resolution (no canvas downscale/recompression). */
function loadPhoto(f){return new Promise((res,rej)=>{if(!/^image\//.test(f.type))return rej(new Error('Nije slika'));const r=new FileReader();r.onerror=rej;r.onload=()=>{const d=String(r.result||'');const im=new Image();im.onerror=()=>rej(new Error('Slika nije dekodirana'));im.onload=()=>res({d,w:im.naturalWidth||im.width||0,h:im.naturalHeight||im.height||0,source:'manual',addedAt:new Date().toISOString(),original:true});im.src=d};r.readAsDataURL(f)})}
async function addPhotos(files){
  const key=photoKey(),added=[],rejected=[];
  for(const f of files){
    if(!/^image\//.test(f.type)){rejected.push((f.name||'fajl')+' (nije slika)');continue;}
    if(f.size>MANUAL_PHOTO_MAX_BYTES){rejected.push((f.name||'slika')+' ('+fmtPhotoMb(f.size)+'; maks. '+fmtPhotoMb(MANUAL_PHOTO_MAX_BYTES)+')');continue;}
    try{added.push(await loadPhoto(f))}catch(e){rejected.push((f.name||'slika')+' (ne može da se učita)')}
  }
  if(rejected.length)toast('Nisu dodate fotografije: '+rejected.slice(0,3).join('; ')+(rejected.length>3?' i još '+(rejected.length-3):''),5500);
  if(!added.length){renderPhotos();return}
  try{
    const res=await EkspertizaDB.updatePhotos(key,list=>list.concat(added));
    if(photoKey()===key){PHOTOS=res.photos.slice();PHOTO_KEY=key;renderPhotos()}
  }catch(e){console.warn('Fotografije nisu sačuvane u IndexedDB:',e);toast('Fotografije nisu trajno sačuvane: '+(typeof describeStorageError==='function'?describeStorageError(e):((e&&e.message)||e)),5500)}
}
/** Low-level immediate removal (kept synchronous/API-compatible for callers and tests). Returns the removed photo, or null. */
function removePhotoAt(index){
  const key=PHOTO_KEY||photoKey();
  if(!key||!Number.isInteger(index)||index<0)return Promise.resolve(null);
  let removed=null;
  return EkspertizaDB.updatePhotos(key,list=>{if(index>=list.length)return list;const next=list.slice();removed=next.splice(index,1)[0];return next})
    .then(res=>{if(photoKey()===key){PHOTOS=res.photos.slice();PHOTO_KEY=key;renderPhotos();const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;if(ux&&ux.renderCameraStatusUI)ux.renderCameraStatusUI(false);return removed}return null})
    .catch(e=>{console.warn('Fotografija nije obrisana iz IndexedDB:',e);toast('Fotografija nije obrisana. Proverite prostor pregledača.');return null});
}
function restorePhotoAt(index,photo){
  if(!photo)return Promise.resolve(false);
  const key=PHOTO_KEY||photoKey();
  return EkspertizaDB.updatePhotos(key,list=>{const next=list.slice();const at=Math.max(0,Math.min(Number.isInteger(index)?index:next.length,next.length));next.splice(at,0,photo);return next})
    .then(res=>{if(photoKey()===key){PHOTOS=res.photos.slice();PHOTO_KEY=key;renderPhotos();const at=Math.min(Math.max(0,index||0),PHOTOS.length-1);const b=document.querySelector('#thumbs [data-view="'+at+'"]');if(b)b.focus();toast('Fotografija je vraćena u nalog.')}return true})
    .catch(e=>{toast('Fotografija nije vraćena: '+((e&&e.message)||e));return false});
}
function focusAfterPhotoDelete(index){
  if(!PHOTOS.length){const add=document.querySelector('#photoDrop [data-ph-add]');if(add)add.focus();return}
  const i=Math.min(Math.max(0,index),PHOTOS.length-1);
  const b=document.querySelector('#thumbs [data-view="'+i+'"]');if(b)b.focus();
}
/** User-facing delete: explicit confirmation with scope, then undo toast. */
function requestRemovePhoto(index,fromViewer,openerOverride){
  const p=PHOTOS[index];if(!p)return;
  const n=PHOTOS.length,src=photoSourceLabel(p),isLast=n===1;
  const opener=openerOverride||(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#thumbs [data-rm], #photoDelete'))||document.activeElement;
  const doRemove=()=>{
    const wasViewer=!!(fromViewer||(typeof dlgOpen==='function'&&dlgOpen()));
    removePhotoAt(index).then(removed=>{
      if(!removed)return;
      if(wasViewer&&$('dPhotoView')&&$('dPhotoView').open){photoViewIndex=Math.max(0,Math.min(index,PHOTOS.length-1));closePhotoView()}
      focusAfterPhotoDelete(index);
      const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
      if(ux&&ux.toastAction)ux.toastAction('Fotografija je uklonjena iz naloga.','Poništi',()=>restorePhotoAt(index,removed),9000);
      else toast('Fotografija je uklonjena iz naloga.');
    });
  };
  const msg='Ukloniti fotografiju '+(index+1)+' od '+n+' ('+src+') iz naloga?'+(isLast?' Ovo je poslednja fotografija naloga.':'')+' Fotografija se briše iz PDF-a i sačuvanih fotografija naloga.';
  const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
  if(ux&&ux.confirmThen)ux.confirmThen({title:'Ukloniti fotografiju?',message:msg,confirmLabel:'Ukloni fotografiju',cancelLabel:'Otkaži'},doRemove,opener);
  else if(confirm(msg))doRemove();
}
function renderPhotos(){
  const box=$('thumbs');
  if(box)box.innerHTML=PHOTOS.map((p,i)=>{const src=photoSourceLabel(p),short=src==='Kamera / telefon'?'Kamera':src==='Ručno dodato'?'Ručno':'';
    const meta=[src,p.w&&p.h?p.w+'×'+p.h+' px':'',p.addedAt?new Date(p.addedAt).toLocaleString('sr-RS'):''].filter(Boolean).join(' · ');
    return`<div class="th"><button type="button" class="th-open" data-view="${i}" title="Otvori fotografiju ${i+1}${meta?' · '+esc(meta):''}" aria-label="Otvori fotografiju ${i+1} od ${PHOTOS.length}${src?' ('+esc(src)+')':''}"><img src="${p.d}" alt="Fotografija ${i+1}" loading="lazy"></button><button type="button" class="th-rm" data-rm="${i}" title="Ukloni fotografiju ${i+1}" aria-label="Ukloni fotografiju ${i+1}">×</button>${short?`<span class="th-src" aria-hidden="true">${esc(short)}</span>`:''}</div>`}).join('');
  const cnt=$('phCount');if(cnt)cnt.textContent=PHOTOS.length?String(PHOTOS.length):'';
  if($('dPhotoView')&&$('dPhotoView').open)updatePhotoView();
  const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;if(ux&&ux.renderCameraStatusUI)ux.renderCameraStatusUI(false);
}
function dlgPhotoOpen(){const d=$('dPhotoView');return !!(d&&d.open)}
function updatePhotoView(){
  const dlg=$('dPhotoView');if(!dlg)return;
  if(!PHOTOS.length){if(dlg.open)closePhotoView();return}
  photoViewIndex=Math.max(0,Math.min(photoViewIndex<0?0:photoViewIndex,PHOTOS.length-1));
  const p=PHOTOS[photoViewIndex],img=$('photoViewImg'),info=$('photoViewInfo'),title=$('photoViewTitle');
  if(title)title.textContent='Fotografija '+(photoViewIndex+1)+' / '+PHOTOS.length;
  if(img){img.src=p.d;img.alt='Fotografija '+(photoViewIndex+1)+' od '+PHOTOS.length+(p.w&&p.h?' ('+p.w+'×'+p.h+')':'');img.style.transform=Math.abs(photoZoom-1)>.001?'scale('+photoZoom+')':'';}
  if(info)info.textContent=photoInfoText(p,photoViewIndex,PHOTOS.length);
  const single=PHOTOS.length<2,prev=$('photoPrev'),next=$('photoNext');if(prev)prev.disabled=single;if(next)next.disabled=single;
  const zr=$('photoZoomReset');if(zr)zr.textContent=Math.round(photoZoom*100)+'%';
  const zo=$('photoZoomOut'),zi=$('photoZoomIn');if(zo)zo.title='Umanji (−)';if(zi)zi.title='Uvećaj (+)';
}
function openPhotoView(index){
  if(!PHOTOS[index])return;
  const dlg=$('dPhotoView');if(!dlg)return;
  photoViewIndex=index;photoZoom=1;
  updatePhotoView();
  const thumb=document.querySelector('#thumbs [data-view="'+index+'"]');
  const ae=document.activeElement,opener=(ae&&ae.closest&&ae.closest('#thumbs [data-view]'))||thumb||ae;
  const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;
  if(ux&&ux.showModalSafe)ux.showModalSafe(dlg,'#photoClose',opener);
  else{if(!dlg.open)dlg.showModal();const c=$('photoClose');if(c)c.focus()}
}
function closePhotoView(){
  const dlg=$('dPhotoView');if(!dlg)return;
  if(dlg.open&&photoViewIndex>=0){const b=document.querySelector('#thumbs [data-view="'+photoViewIndex+'"]');if(b)dlg._returnFocus=b}
  photoZoom=1;photoViewIndex=-1;
  if(dlg.open){try{dlg.close()}catch(e){}}
}
function stepPhoto(delta){
  if(PHOTOS.length<2)return;
  photoViewIndex=(photoViewIndex+delta+PHOTOS.length)%PHOTOS.length;
  photoZoom=1;updatePhotoView();
}
function setPhotoZoom(z){
  photoZoom=Math.max(0.5,Math.min(3,Math.round(z*100)/100));
  updatePhotoView();
}
function initPhotos(){
  const inp=document.querySelector('[data-ph]'),dz=$('photoDrop'),add=document.querySelector('#photoDrop [data-ph-add]');
  if(add&&inp)add.addEventListener('click',()=>inp.click());
  inp.onchange=async()=>{const files=[...inp.files];inp.value='';if(files.length){await addPhotos(files);if(add)add.focus()}};
  ['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('over')}));
  ['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('over')}));
  dz.addEventListener('drop',e=>addPhotos([...e.dataTransfer.files]));
  $('thumbs').onclick=e=>{
    const rm=e.target.closest('[data-rm]');if(rm){e.preventDefault();requestRemovePhoto(+rm.dataset.rm,false,rm);return}
    const op=e.target.closest('[data-view]');if(op)openPhotoView(+op.dataset.view);
  };
  const prev=$('photoPrev'),next=$('photoNext');if(prev)prev.onclick=()=>stepPhoto(-1);if(next)next.onclick=()=>stepPhoto(1);
  const zo=$('photoZoomOut'),zr=$('photoZoomReset'),zi=$('photoZoomIn');if(zo)zo.onclick=()=>setPhotoZoom(photoZoom-0.25);if(zr)zr.onclick=()=>setPhotoZoom(1);if(zi)zi.onclick=()=>setPhotoZoom(photoZoom+0.25);
  const del=$('photoDelete');if(del)del.onclick=()=>{if(photoViewIndex>=0)requestRemovePhoto(photoViewIndex,true,del)};
  const dlg=$('dPhotoView');if(dlg){dlg.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.key==='ArrowLeft'){e.preventDefault();stepPhoto(-1);return}
    if(e.key==='ArrowRight'){e.preventDefault();stepPhoto(1);return}
    if(e.key==='Home'){if(PHOTOS.length){e.preventDefault();photoViewIndex=0;photoZoom=1;updatePhotoView()}return}
    if(e.key==='End'){if(PHOTOS.length){e.preventDefault();photoViewIndex=PHOTOS.length-1;photoZoom=1;updatePhotoView()}return}
    if(e.key==='+'||e.key==='='){e.preventDefault();setPhotoZoom(photoZoom+0.25);return}
    if(e.key==='-'||e.key==='_'){e.preventDefault();setPhotoZoom(photoZoom-0.25);return}
    if(e.key==='0'){e.preventDefault();setPhotoZoom(1);return}
    if(e.key==='Delete'){e.preventDefault();if(photoViewIndex>=0)requestRemovePhoto(photoViewIndex,true,$('photoDelete'));return}
  });}
}
EK.documents = EK.documents || {};
EK.documents.photos = { PHOTOS: () => PHOTOS, MAX_MANUAL_BYTES: MANUAL_PHOTO_MAX_BYTES, persistPhotos, loadPhotosForCurrent, addPhotos, renderPhotos, applyPhotosRecord, removePhotoAt, restorePhotoAt,
  openPhotoView, closePhotoView, stepPhoto, setPhotoZoom, requestRemovePhoto, photoSourceLabel, photoInfoText, getViewIndex: () => photoViewIndex, getZoom: () => photoZoom };
window.openPhotoView = openPhotoView;window.closePhotoView = closePhotoView;
