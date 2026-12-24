'use strict';
/* UI: minimal DOM lookup/toast/splash helpers. */
const $ = i => document.getElementById(i), Q = s => [...document.querySelectorAll(s)];
function toast(m,ms){const t=$('toast');t.textContent=m;t.className='show';clearTimeout(toast.t);toast.t=setTimeout(()=>t.className='',ms||2600)}
function hideSplash(){const s=$('splash');if(!s||s.classList.contains('hide'))return;s.classList.add('hide');setTimeout(()=>s.remove(),1100)}
EK.ui = EK.ui || {}; EK.ui.dom = { $, Q, toast, hideSplash };
