'use strict';
/* Settings: pure theme/accent color model (no DOM). */
const THEMES=[['light','Svetla','svetla pozadina'],['dark','Tamna','tamna pozadina']];
const THEME_META={light:'#f3f4f7',dark:'#0e1013'};
const ACCENTS=[['plava','Plava','#2563eb'],['indigo','Indigo','#6366f1'],['ljubicasta','Ljubičasta','#9333ea'],['roze','Roze','#ec4899'],['crvena','Crvena','#ef4444'],['narandzasta','Narandžasta','#f97316'],['zelena','Zelena','#16a34a'],['tirkizna','Tirkizna','#0891b2']];
const OLD_THEMES={classic:['light','plava'],forest:['light','zelena'],copper:['light','narandzasta'],graphite:['dark','tirkizna'],midnight:['dark','plava'],emerald:['dark','zelena']};
function hex2hsl(h){const n=parseInt(h.slice(1),16),r=(n>>16&255)/255,g=(n>>8&255)/255,b=(n&255)/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2,d=mx-mn;let H=0,S=0;
  if(d){S=d/(1-Math.abs(2*l-1));H=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4;H=(H*60+360)%360}return[H,S,l]}
function hsl2hex(h,s,l){h=((h%360)+360)%360;const c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs((h/60)%2-1)),m=l-c/2,[r,g,b]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];
  return'#'+[r,g,b].map(v=>Math.round((v+m)*255).toString(16).padStart(2,'0')).join('')}
function hexLum(h){h=String(h||'').toLowerCase();if(h.length===4)h='#'+h[1]+h[1]+h[2]+h[2]+h[3]+h[3];const n=parseInt(h.slice(1),16);return[n>>16&255,n>>8&255,n&255].map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)}
// iz izabrane boje i režima (svetlo/tamno) izvodi par boja za gradijent, hover i boju teksta na akcentu
function accentSet(hex,dark){const[h,s0,l0]=hex2hsl(hex),s=Math.min(.92,Math.max(.5,s0)),l=dark?Math.min(.72,Math.max(.62,l0+.08)):Math.min(.5,l0);
  const a=hsl2hex(h,s,l),a2=hsl2hex(h+38,s,Math.min(.78,l+(dark?-.03:.07))),oa=(hexLum(a)+hexLum(a2))/2>.34?'#0b0d10':'#fff';
  const ratio=(x,y)=>{const l1=hexLum(x),l2=hexLum(y);return (Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)};
  const white=oa==='#fff';
  let lh=dark?l-.05:(white?Math.max(.16,l-.08):Math.min(.62,l+.07));
  let ah=hsl2hex(h,s,lh);
  for(let step=1;step<=12&&ratio(oa,ah)<4.5;step++){
    lh=white?Math.max(.10,lh-.03):Math.min(.78,lh+.03);
    ah=hsl2hex(h,s,lh);
  }
  return{a,a2,ah,oa}}
const accentHex=id=>(ACCENTS.find(x=>x[0]===id)||[])[2]||(/^#[0-9a-f]{6}$/i.test(id||'')?id.toLowerCase():ACCENTS[0][2]);
const accentKey=id=>ACCENTS.some(x=>x[0]===id)||/^#[0-9a-f]{6}$/i.test(id||'')?id:'plava';
EK.settings = EK.settings || {};
EK.settings.theme = { THEMES, THEME_META, ACCENTS, OLD_THEMES, hex2hsl, hsl2hex, hexLum, accentSet, accentHex, accentKey };
