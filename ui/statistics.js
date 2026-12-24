'use strict';
/* UI: statistics dialog rendering (aggregations come from statistics/statistics.js). */
function statRender(){const all=Hist.peek().filter(x=>x.doc!=='REVERS'),ym=new Date().toISOString().slice(0,7),
    cnt=fn=>Object.entries(all.reduce((o,x)=>{const k=fn(x);if(k)o[k]=(o[k]||0)+1;return o},{})).sort((a,b)=>b[1]-a[1]),
    bars=(t,rows,tot=all.length)=>`<div class="sl"><h4>${t}</h4>${rows.map(([k,c])=>`<div class="bar"><i style="width:${Math.round(c/Math.max(tot,1)*100)}%"></i><span>${esc(k)}</span><b>${c}</b></div>`).join('')||'<div class="mute">—</div>'}</div>`,
    list=(t,fn,n=5,min=1)=>`<div class="sl"><h4>${t}</h4>${cnt(fn).filter(([k,c])=>c>=min).slice(0,n).map(([k,c])=>`<div><span>${esc(k)}</span><b>${c}</b></div>`).join('')||'<div class="mute">—</div>'}</div>`;
  const ish=cnt(ishod),opr=all.filter(x=>ishod(x)==='Opravdana reklamacija'||ishod(x)==='Proizvođačka greška').length;
  const mod={};all.forEach(x=>{const m=String(x.model||'').trim().toUpperCase();if(!m)return;const e=mod[m]||(mod[m]={n:0,o:0});e.n++;const u=ishod(x);if(u==='Opravdana reklamacija'||u==='Proizvođačka greška')e.o++});
  const modRows=Object.entries(mod).sort((a,b)=>b[1].o-a[1].o||b[1].n-a[1].n).slice(0,6);
  const pon=statPonavljanja(all);
  $('statBody').innerHTML=`<div class="kpi"><div><b>${all.length}</b>ukupno</div><div><b>${all.filter(x=>x.vreme.startsWith(ym)).length}</b>ovaj mesec</div><div><b>${all.length?Math.round(opr/all.length*100):0}%</b>opravdanih (${opr})</div></div>`
    +bars('Ishodi reklamacija',ish.slice(0,7))
    +`<div class="sl"><h4>Modeli <span class="mute">nalozi · opravdano</span></h4>${modRows.map(([k,e])=>`<div><span>${esc(k)}</span><b>${e.n}${e.o?` · <span class="warn">${e.o}</span>`:''}</b></div>`).join('')||'<div class="mute">—</div>'}</div>`
    +`<div class="sl"><h4>Ponavljanja po modelu <span class="mute">serijski brojevi i serije</span></h4>${pon.length?pon.slice(0,8).map(p=>`<div class="pm"><b>${esc(p.model)}</b><small>${p.total} nalog${p.total===1?'':'a'}</small>${p.found.slice(0,4).map(f=>`<div><span>${f.t}: <b>${esc(f.k)}</b></span><b class="${f.n>=3||f.opr>1?'warn':''}">${f.n}×${f.opr?` · ${f.opr} opr.`:''}</b></div>`).join('')}</div>`).join(''):'<div class="mute">Nema ponavljanja — serijski brojevi i serije su različiti.</div>'}</div>`
    +list('Po serviseru',x=>x.f?.serv,5)+list('Po vrsti dokumenta',x=>DOCS[x.doc]||'Ekspertiza',3)+list('Korisnici sa više naloga',x=>x.korisnik,5,2)}
EK.ui.statistics = { statRender };

