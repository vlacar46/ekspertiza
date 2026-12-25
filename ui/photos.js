'use strict';
/* Documents/UI: document photos (memory + IndexedDB via EkspertizaDB). */
/* ---------- fotografije (samo PDF, čuvaju se u memoriji do izvoza) ---------- */
let PHOTOS=[],PHOTO_KEY='';
const photoKey=()=>{const n=$('f_id_br')?.value.trim();return n?'nalog:'+n:'nacrt'};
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
  catch(e){if(photoKey()===k){PHOTOS=[];PHOTO_KEY=k;renderPhotos()}console.warn('Fotografije nisu učitane iz IndexedDB:',e)}
}
function loadPhoto(f){return new Promise((res,rej)=>{const r=new FileReader();r.onerror=rej;r.onload=()=>{const im=new Image();im.onerror=rej;im.onload=()=>{
  const k=Math.min(1,1600/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);
  const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);res({d:c.toDataURL('image/jpeg',.85),w:c.width,h:c.height})};im.src=r.result};r.readAsDataURL(f)})}
async function addPhotos(files){
  const key=photoKey(),added=[];
  for(const f of files){if(!/^image\//.test(f.type))continue;try{added.push(await loadPhoto(f))}catch(e){toast('Fotografija nije učitana.')}}
  if(!added.length){renderPhotos();return}
  try{
    const res=await EkspertizaDB.updatePhotos(key,list=>list.concat(added));
    if(photoKey()===key){PHOTOS=res.photos.slice();PHOTO_KEY=key;renderPhotos()}
  }catch(e){console.warn('Fotografije nisu sačuvane u IndexedDB:',e);toast('Fotografije nisu trajno sačuvane. Proverite prostor pregledača.')}
}
function removePhotoAt(index){
  const key=PHOTO_KEY||photoKey();
  if(!key||!Number.isInteger(index)||index<0)return;
  EkspertizaDB.updatePhotos(key,list=>{if(index>=list.length)return list;const next=list.slice();next.splice(index,1);return next})
    .then(res=>{if(photoKey()===key){PHOTOS=res.photos.slice();PHOTO_KEY=key;renderPhotos()}})
    .catch(e=>{console.warn('Fotografija nije obrisana iz IndexedDB:',e);toast('Fotografija nije obrisana. Proverite prostor pregledača.')});
}
function renderPhotos(){$('thumbs').innerHTML=PHOTOS.map((p,i)=>`<div class="th"><img src="${p.d}" alt=""><button type="button" data-rm="${i}" title="Ukloni">×</button></div>`).join('');$('phCount').textContent=PHOTOS.length||''}
function initPhotos(){const inp=document.querySelector('[data-ph]'),dz=$('photoDrop');
  inp.onchange=async()=>{await addPhotos([...inp.files]);inp.value=''};
  ['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('over')}));
  ['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('over')}));
  dz.addEventListener('drop',e=>addPhotos([...e.dataTransfer.files]));
  $('thumbs').onclick=e=>{const b=e.target.closest('[data-rm]');if(b)removePhotoAt(+b.dataset.rm)}}
EK.documents = EK.documents || {}; EK.documents.photos = { PHOTOS: () => PHOTOS, persistPhotos, loadPhotosForCurrent, addPhotos, renderPhotos, applyPhotosRecord, removePhotoAt };
