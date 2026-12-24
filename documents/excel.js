'use strict';
/* Documents: dashboard Excel/CSV row preparation and export. */
// Excel sa početnog ekrana: jedan red po radnom nalogu, tačno one koje trenutno prikazuju pretraga i filteri
function excelRows(){const n=x=>{const v=num(x);return isNaN(v)?'':v},ds=d=>d?dfmt(d).replace(/\.$/,''):'',
  H=['Broj naloga','Status','Preostalo dana do roka','Datum prijema','Rok za odluku','Završetak servisa','Prodavac','Korisnik','Adresa','Mesto','E-mail','Telefon','Model','Tip','Napon (V)','Kapacitet (Ah)','CCA (A)','Serijski broj','Datum proizvodnje','Datum prodaje','Eksploatacija (mes)','Garancija (mes)','U garanciji','Dokumenti','Preuzimanje akumulatora','Datum preuzimanja','Napomena pri preuzimanju','Komentar naloga','U pri prijemu (V)','Struja testa (A)','U nakon 15 s (V)','C20 (Ah)','Zdravlje (%)','Gustine pri prijemu','Boje elektrolita','Ishod','Odluka (opravdana)','Zaključak','Serviser'];
  const rows=(DASH.rows||[]).map(o=>{const nf=o.nal?.f||{},d=o.docs.EKSPERTIZA||o.docs['SERVISNI IZVEŠTAJ']||o.docs.OPRAVDANA||o.latest,f={...(d?.f||{}),...nf},c=d?.c||{},a=pd(f.f_d_prodaja),b=pd(f.f_d_prijem),bm=bazaAkumulatora[(o.model||'').toUpperCase()]||{},g=num(f.f_garancija)>0?num(f.f_garancija):(num(bm.garancija)>0?num(bm.garancija):G.garancija);
    let em='';if(a&&b)em=monthsBetween(a,b);const rk=new Date(o.prijem);rk.setDate(rk.getDate()+rokDana());
    const ex=o.docs.EKSPERTIZA,ishodTxt=o.opr?'Opravdana reklamacija':o.fin.includes('EKSPERTIZA')?ishod(ex):o.fin.length?'Neopravdana':'',
      dokumenti=DOC_CHIPS.filter(([k])=>o.docs[k]).map(([k,l])=>l+(FINISH_DOCS.includes(k)&&docDone(o.docs[k])?' ✓':'')).join(', ');
    return[o.broj,o.fin.length?'Završen':o.closed?'Zatvoren ručno':'Otvoren',o.done?'':o.left,ds(o.prijem),ds(rk),o.done?ds(o.zavrsetak):'',f.f_prodavac||'',o.korisnik,f.f_adresa||'',o.mesto,f.f_email||'',o.tel,o.model,(bm.tip||'').toUpperCase(),n(o.v),n(o.ah),n(f.f_cca),o.serijski,f.f_d_proizvodnja||'',f.f_d_prodaja||'',
      em,g,em===''?'':em<=g?'DA':'NE',dokumenti,o.prez?(o.prez.ok?'PREUZETO':o.cekaPrez?'ČEKA PREUZIMANJE':''):'',o.prez?.dat||'',o.prez?.nap||'',f.f_komentar||'',n(f.t_u_prijem),n(f.t_struja_testa),n(f.t_u_opterecenje),n(f.t_preracunato_c20),n(f.t_izmereno_procenat),(c.prijem||[]).filter(Boolean).join(' / '),(c.boja||[]).filter(Boolean).join(' / '),ishodTxt,f.od||'',d?.zakljucak||'',f.serv||'']});
  return{H,rows}}
function exportExcel(){const{H,rows}=excelRows();if(!rows.length)return toast('Nema naloga za izvoz.');
  if(typeof XLSX!=='undefined'){const ws=XLSX.utils.aoa_to_sheet([H,...rows]),w=[11,14,10,12,12,14,20,24,24,16,24,14,28,8,9,9,8,16,12,12,10,10,9,24,18,13,24,32,10,10,10,9,9,24,24,22,14,42,18];ws['!cols']=H.map((h,i)=>({wch:w[i]||12}));ws['!freeze']={xSplit:0,ySplit:1};ws['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:H.length-1}})};
    const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Nalozi');XLSX.writeFile(wb,`Nalozi-${stamp()}.xlsx`);toast(`Izvezeno: ${rows.length} naloga.`)}
  else{const csv='\uFEFF'+[H,...rows].map(r=>r.map(v=>typeof v==='number'?String(v).replace('.',','):`"${String(v).replace(/"/g,'""')}"`).join(';')).join('\r\n');
    download(`Nalozi-${stamp()}.csv`,new Blob([csv],{type:'text/csv;charset=utf-8'}));toast('Excel biblioteka nije učitana — izvezeno kao CSV (otvara se u Excelu).')}}
EK.documents = EK.documents || {}; EK.documents.excel = { excelRows, exportExcel };

