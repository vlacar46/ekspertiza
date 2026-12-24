'use strict';
/* Settings: logo loading/preview helpers. */
/* ---------- logo za PDF: podrazumevano js/logo.png, ili slika koju korisnik izabere u podešavanjima ---------- */
const LOGO_DEFAULT='js/logo.png';let logoPending,logoDefaultData='';
function blobToData(b){return new Promise((res,rej)=>{const f=new FileReader();f.onload=()=>res(f.result);f.onerror=rej;f.readAsDataURL(b)})}
async function defaultLogoData(){if(logoDefaultData)return logoDefaultData;if(typeof LOGO_DATA==='string'&&LOGO_DATA)return logoDefaultData=LOGO_DATA;const r=await fetch(LOGO_DEFAULT);if(!r.ok)throw new Error('HTTP '+r.status);return logoDefaultData=await blobToData(await r.blob())}
function logoPreview(data){const im=$('s_logo_prev');if(data){im.src=data;return}defaultLogoData().then(x=>{if((logoPending===undefined?(LS.get('ekspertiza_podesavanja_servisa',{}).logoData||''):logoPending)==='')im.src=x}).catch(()=>{im.src=LOGO_DEFAULT})}
function fitLogo(f){return new Promise((res,rej)=>{blobToData(f).then(src=>{const im=new Image();im.onerror=rej;im.onload=()=>{const k=Math.min(1,512/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);c.getContext('2d').drawImage(im,0,0,c.width,c.height);res(c.toDataURL('image/png'))};im.src=src},rej)})}
async function pdfLogo(){const s={...DEF,...LS.get('ekspertiza_podesavanja_servisa',{})};if(s.logoPdf===false)return'';if(s.logoData)return s.logoData;
  try{return await defaultLogoData()}catch(e){console.warn('Logo nije učitan:',e);toast('Logo (js/logo.png) nije učitan — PDF je napravljen bez njega.');return''}}
EK.settings.logo = { LOGO_DEFAULT, defaultLogoData, logoPreview, fitLogo, pdfLogo };
