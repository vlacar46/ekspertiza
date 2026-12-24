'use strict';
/* Customers: seller list (base + user-added/removed). */
/* ---------- lista prodavaca (osnovna baza + dodati/uklonjeni u Podešavanjima) ---------- */
const PV={_c:null,
  norm:t=>String(t||'').replace(/\s+/g,' ').trim().toUpperCase(),
  added(){return LS.get('prodavci_dodati',[])},removed(){return LS.get('prodavci_uklonjeni',[])},
  base(){return bazaProdavaca.map(PV.norm).filter(Boolean)},
  all(){if(PV._c)return PV._c;const rm=new Set(PV.removed()),set=new Set([...PV.base(),...PV.added()]);return PV._c=[...set].filter(x=>!rm.has(x))},
  bust(){PV._c=null},
  add(text){const rm=PV.removed().slice(),ad=PV.added().slice(),have=new Set([...PV.base().filter(x=>!rm.includes(x)),...ad]);let n=0,skip=0;
    String(text).split(/\r?\n/).map(PV.norm).filter(Boolean).forEach(x=>{if(have.has(x)){skip++;return}have.add(x);const i=rm.indexOf(x);if(i>=0)rm.splice(i,1);else ad.push(x);n++});
    LS.set('prodavci_dodati',ad);LS.set('prodavci_uklonjeni',rm);PV.bust();return{n,skip}},
  remove(name){const ad=PV.added().slice(),i=ad.indexOf(name);if(i>=0){ad.splice(i,1);LS.set('prodavci_dodati',ad)}else{const rm=PV.removed().slice();if(!rm.includes(name)){rm.push(name);LS.set('prodavci_uklonjeni',rm)}}PV.bust()},
  restore(){LS.set('prodavci_uklonjeni',[]);PV.bust()},
  render(){const q=PV.norm($('pv_q').value),ad=new Set(PV.added()),all=PV.all(),isNew=x=>ad.has(x),
      list=all.filter(x=>!q||x.includes(q)).sort((a,b)=>(isNew(b)-isNew(a))||a.localeCompare(b,'sr')),LIM=150;
    $('pv_list').innerHTML=list.slice(0,LIM).map(x=>`<div class="pvrow" role="listitem"><span>${esc(x)}</span>${isNew(x)?'<em>dodat</em>':''}<button type="button" class="pvdel" data-pv="${esc(x)}" title="Ukloni sa liste" aria-label="Ukloni ${esc(x)}"><svg class="ic"><use href="#i-trash"/></svg></button></div>`).join('')||'<p class="mute pvempty">Nema rezultata.</p>';
    $('pv_info').textContent=`${all.length} na listi · ${ad.size} dodatih${list.length>LIM?` · prikazano prvih ${LIM} (suzite pretragu)`:''}`;
    const b=new Set(PV.base()),rn=PV.removed().filter(x=>b.has(x)).length;$('pv_restore').hidden=!rn;$('pv_restore').textContent=`Vrati uklonjene (${rn})`},
  wire(){
    $('pv_add').onclick=()=>{const t=$('pv_new').value;if(!PV.norm(t.replace(/\n/g,' ')))return toast('Upišite naziv prodavca.');const r=PV.add(t);$('pv_new').value='';$('pv_q').value='';PV.render();
      toast(r.n?`Dodato: ${r.n}${r.skip?` · već na listi: ${r.skip}`:''}`:`Već postoji na listi (${r.skip}).`)};
    $('pv_new').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('pv_add').click()}};
    $('pv_q').oninput=()=>PV.render();
    $('pv_list').onclick=e=>{const b=e.target.closest('[data-pv]');if(!b)return;const n=b.dataset.pv;if(confirm(`Ukloniti „${n}“ sa liste prodavaca?`)){PV.remove(n);PV.render()}};
    $('pv_restore').onclick=()=>{PV.restore();PV.render();toast('Uklonjeni prodavci su vraćeni.')};
    $('pv_imp').onclick=()=>$('pv_file').click();
    $('pv_file').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;const r=PV.add(await f.text());PV.render();toast(`Uvezeno: ${r.n}${r.skip?` · već na listi: ${r.skip}`:''}`)};
    $('pv_exp').onclick=()=>saveBlob('Lista_prodavaca.txt',new Blob([PV.all().slice().sort((a,b)=>a.localeCompare(b,'sr')).join('\r\n')+'\r\n'],{type:'text/plain;charset=utf-8'}))}};

/* ---------- izvoz svih PDF-ova: vektorski PDF direktno u folder (ili ZIP) ---------- */
EK.customers.sellers = { PV };
