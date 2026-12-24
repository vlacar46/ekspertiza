'use strict';
/* UI: theme/accent/look/fx application and controls. */
const isDarkTheme=()=>document.body.dataset.theme==='dark';
function buildThemes(){
  $('themeGrid').innerHTML=`<div class="throw">${THEMES.map(([id,n,d])=>`<button type="button" class="thtile" data-theme="${id}" data-pick="${id}" aria-pressed="false"><span class="tp-h"></span><span class="tp-b"><i class="tp-c"></i><i class="tp-a"></i></span><b>${n}</b><small>${d}</small></button>`).join('')}</div>`;
  $('themeGrid').onclick=e=>{const b=e.target.closest('[data-pick]');if(b)applyTheme(b.dataset.pick)};
  $('accentGrid').onclick=e=>{const b=e.target.closest('[data-acc]');if(b)applyAccent(b.dataset.acc)};
  $('accentGrid').oninput=e=>{if(e.target.matches('input[type=color]'))applyAccent(e.target.value,true)}}
function buildAccents(){const cur=accentKey($('s_akcent').value),dark=isDarkTheme(),custom=!ACCENTS.some(x=>x[0]===cur);
  $('accentGrid').innerHTML=ACCENTS.map(([id,n,hex])=>{const c=accentSet(hex,dark);return`<button type="button" class="sw${id===cur?' on':''}" data-acc="${id}" title="${n}" aria-label="${n}" aria-pressed="${id===cur}" style="--sg:linear-gradient(135deg,${c.a},${c.a2});--so:${c.oa}"></button>`}).join('')
   +`<label class="swcustom${custom?' on':''}" title="Prilagođena boja"><input type="color" value="${accentHex(cur)}" aria-label="Prilagođena boja">Prilagođena</label>`}
function applyAccent(id,keep){id=accentKey(id);const c=accentSet(accentHex(id),isDarkTheme()),st=document.body.style;
  ['a','a2','ah','oa'].forEach(k=>st.setProperty('--'+k,c[k]));try{localStorage.setItem('akcent_hint',JSON.stringify(c))}catch(e){}
  if($('s_akcent'))$('s_akcent').value=id;
  if(keep){Q('#accentGrid .sw').forEach(b=>{b.classList.remove('on');b.setAttribute('aria-pressed',false)});$('accentGrid').querySelector('.swcustom')?.classList.add('on')}else if($('accentGrid')&&$('accentGrid').firstChild)buildAccents()}
function applyTheme(name){if(OLD_THEMES[name])name=OLD_THEMES[name][0];const theme=name==='dark'?'dark':'light';document.body.dataset.theme=theme;try{localStorage.setItem('tema_hint',theme)}catch(e){}
  const meta=document.querySelector('meta[name=theme-color]');if(meta)meta.content=THEME_META[theme];if($('s_tema'))$('s_tema').value=theme;
  Q('#themeGrid [data-pick]').forEach(b=>{const on=b.dataset.pick===theme;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});applyAccent($('s_akcent')?.value||'plava')}
// primeni sačuvanu temu + akcent (podržava i stare nazive tema: classic, forest, copper, graphite, midnight, emerald)
function applyThemeSettings(s){let t=s.tema,a=s.akcent;if(OLD_THEMES[t]){a=a||OLD_THEMES[t][1];t=OLD_THEMES[t][0]}if($('s_akcent'))$('s_akcent').value=accentKey(a||'plava');applyTheme(t==='dark'?'dark':'light')}
const LOOKS=[['modern','Moderan','podrazumevani, zaobljen, ravan'],['linear','Linear','Linear / Raycast: tanke linije, bento pregled']];
function buildLooks(){$('lookGrid').innerHTML=LOOKS.map(([id,n,d])=>`<button type="button" class="lktile" data-look-pick="${id}" aria-pressed="false"><span class="lk-prev lk-${id}"><i class="lk-bar"></i><i class="lk-body"><em></em><u></u></i></span><b>${n}</b><small>${d}</small></button>`).join('');
  $('lookGrid').onclick=e=>{const b=e.target.closest('[data-look-pick]');if(b)applyLook(b.dataset.lookPick)}}
function applyLook(name){if(name==='classic')name='linear'; /* stari „Classic“ izgled je zamenjen izgledom „Linear“ */const look=LOOKS.some(x=>x[0]===name)?name:'modern';document.body.dataset.look=look;try{localStorage.setItem('izgled_hint',look)}catch(e){}
  if($('s_izgled'))$('s_izgled').value=look;Q('#lookGrid [data-look-pick]').forEach(b=>{const on=b.dataset.lookPick===look;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)})}
function applyFx(on){on=!!on;document.body.dataset.fx=on?'on':'off';try{localStorage.setItem('efekti_hint',on?'on':'off')}catch(e){}if($('s_fx'))$('s_fx').checked=on}
EK.ui.theme = { isDarkTheme, buildThemes, buildAccents, applyAccent, applyTheme, applyThemeSettings, buildLooks, applyLook, applyFx };
