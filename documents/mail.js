'use strict';
/* Documents: customer notification dialog handlers. */
/* ---------- obaveštenje kupcu ---------- */
function mailGen(){
  const nal=$('mn').value.trim(),m=$('f_model').value,b=bazaAkumulatora[m];
  const pm=b?`${m}${[b.ah&&b.ah+'Ah',b.cca&&b.cca+'A (EN)'].filter(Boolean).map((x,i,a)=>i?x:' ('+x).join(' ')+([b.ah,b.cca].some(Boolean)?')':'')}`:m;
  const ish=$('mi').value,adr=[$('s_adresa').value,$('s_mesto').value].filter(Boolean).join(', ');
  return buildMailHtml({nal,pm,ish,adr});
}
function mailOpen(){const z=$('m_zakljucak').value.toUpperCase();$('mn').value=$('f_id_br').value;
  $('mi').value=DOC==='OPRAVDANA'?'uvazena':z.includes('OŠTEĆ')?'ostecenje':/ODRŽAVANJ|EKSPLOATACIJ/.test(z)?'neadekvatno':'ispravan';mailShow();const d=$('dMail'),ux=window.Ekspertiza&&EK.ui&&EK.ui.ux,op=(document.activeElement&&document.activeElement!==document.body&&document.activeElement.id==='bMail')?document.activeElement:$('bMail');if(ux&&ux.showModalSafe)ux.showModalSafe(d,'#mn',op);else d.showModal()}
const mailShow=()=>$('mprev').innerHTML=mailGen();
$('mn').oninput=$('mi').onchange=mailShow;
$('bMailCopy').onclick=async()=>{const h=mailGen();try{await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([h],{type:'text/html'}),'text/plain':new Blob([$('mprev').innerText],{type:'text/plain'})})])}
  catch(e){const r=document.createRange();r.selectNode($('mprev'));getSelection().removeAllRanges();getSelection().addRange(r);document.execCommand('copy');getSelection().removeAllRanges()}toast('Kopirano — nalepite u mejl (Ctrl+V).')};
$('bMailMail').onclick=()=>location.href='mailto:?subject='+encodeURIComponent('Obaveštenje o reklamaciji - Radni nalog '+$('mn').value);
EK.documents = EK.documents || {}; EK.documents.mail = { mailGen, mailOpen, mailShow };

