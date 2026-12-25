'use strict';
/* Documents: batch PDF export (ZIP fallback / folder picker) for selected documents. */
const ZipW={crcT:null,crc(u){if(!ZipW.crcT){ZipW.crcT=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;ZipW.crcT[n]=c>>>0}}let c=0xFFFFFFFF;for(let i=0;i<u.length;i++)c=ZipW.crcT[(c^u[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0},
  /* ZIP bez kompresije (PDF je već kompresovan); imena u UTF-8 */
  build(files){const enc=new TextEncoder(),parts=[],cd=[];let off=0;const now=new Date(),dt=((now.getFullYear()-1980)<<9|(now.getMonth()+1)<<5|now.getDate()),tm=(now.getHours()<<11|now.getMinutes()<<5|now.getSeconds()>>1);
    for(const f of files){const nm=enc.encode(f.name),crc=ZipW.crc(f.data),sz=f.data.length,lh=new DataView(new ArrayBuffer(30));
      lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);lh.setUint16(6,0x0800,true);lh.setUint16(8,0,true);lh.setUint16(10,tm,true);lh.setUint16(12,dt,true);lh.setUint32(14,crc,true);lh.setUint32(18,sz,true);lh.setUint32(22,sz,true);lh.setUint16(26,nm.length,true);lh.setUint16(28,0,true);
      parts.push(new Uint8Array(lh.buffer),nm,f.data);
      const ch=new DataView(new ArrayBuffer(46));ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);ch.setUint16(8,0x0800,true);ch.setUint16(10,0,true);ch.setUint16(12,tm,true);ch.setUint16(14,dt,true);ch.setUint32(16,crc,true);ch.setUint32(20,sz,true);ch.setUint32(24,sz,true);ch.setUint16(28,nm.length,true);ch.setUint32(42,off,true);
      cd.push(new Uint8Array(ch.buffer),nm);off+=30+nm.length+sz}
    const cdSize=cd.reduce((a,x)=>a+x.length,0),end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);end.setUint32(12,cdSize,true);end.setUint32(16,off,true);
    return new Blob([...parts,...cd,new Uint8Array(end.buffer)],{type:'application/zip'})}};
const PA={run:false,stop:false,finished:false,
  list(){const tip=$('pa_tip').value,od=$('pa_od').value,dd=$('pa_do').value,pon=$('pa_pon').checked,out=[];
    buildOrders().forEach(o=>Object.values(o.docs).forEach(x=>{if(tip&&x.doc!==tip)return;if(x.ponisteno&&!pon)return;
      if(FINISH_DOCS.includes(x.doc)&&!x.ponisteno&&!docDone(x))return;const d=String(x.vreme||'').slice(0,10);if(od&&d<od)return;if(dd&&d>dd)return;out.push({o,x})}));
    return out.sort((a,b)=>String(a.o.broj).localeCompare(String(b.o.broj),'sr',{numeric:true})||String(a.x.vreme).localeCompare(String(b.x.vreme)))},
  info(){const n=PA.list().length;$('pa_info').textContent=n?`Biće izvezeno: ${n} ${n===1?'dokument':'dokumenata'}.`:'Nema dokumenata za izvoz.';$('pa_start').disabled=!n||PA.run},
  init(){$('pa_tip').innerHTML='<option value="">Svi tipovi</option>'+Object.entries(DOCS).map(([k,v])=>`<option value="${esc(k)}">${esc(v)}</option>`).join('');
    ['pa_tip','pa_od','pa_do','pa_pon'].forEach(i=>$(i).onchange=PA.info);$('pa_start').onclick=PA.start;
    $('pa_stop').onclick=()=>{if(PA.run&&!PA.finished){PA.stop=true;$('pa_st').textContent='Prekidanje…';return}PA.close()}},
  close(){const f=PA.after;PA.after=null;$('dPdfAll').close();PA.run=false;PA.finished=false;if(f)f();PA.info()},
  safe:n=>String(n).replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/\s+/g,' ').trim(),
  async start(){if(PA.run)return;const L=PA.list();if(!L.length)return;
    if(VIEW==='form'&&DOC==='NALOG'&&Hist.hasContent(Hist.snap()))return toast('Prvo sačuvajte ili zatvorite nalog koji unosite.');
    /* folder se bira odmah (zahteva klik korisnika); bez podrške pregledača sve ide u jedan ZIP */
    let dir=null;if(window.showDirectoryPicker){try{dir=await window.showDirectoryPicker({id:'pdf-izvoz',mode:'readwrite',startIn:'documents'})}catch(e){if(e&&e.name==='AbortError')return;console.warn('Izbor foldera nije uspeo, koristi se ZIP.',e);dir=null}}
    try{await VectorPDF.ensure()}catch(e){{console.error(e);return toast('PDF modul nije učitan: '+e.message,8000)}}
    PA.run=true;PA.stop=false;PA.finished=false;window.__batchPdf=true;
    const prevView=VIEW,prevDoc=DOC,prev=Hist.snap();if(prevDoc!=='NALOG')Hist.save();
    PA.after=()=>{if(prevView==='form'&&prevDoc!=='NALOG'&&Hist.hasContent(prev))Hist.apply(prev);else if(prevView==='form'){newDoc(false);setDoc('NALOG',1);showView('form')}else showView(prevView)};
    $('dSet').close();const dl=$('dPdfAll');$('pa_log').innerHTML='';$('pa_bar').style.width='0';$('pa_cur').textContent='';$('pa_st').textContent=dir?'Snimanje u izabrani folder…':'Pravi se ZIP sa PDF-ovima…';$('pa_stop').textContent='Prekini';const ux=window.Ekspertiza&&EK.ui&&EK.ui.ux;if(ux&&ux.showModalSafe)ux.showModalSafe(dl,'#pa_stop');else dl.showModal();
    const used=new Set(),zip=[];let ok=0,fail=0,cur='';
    GeneratorPDF.sink=async({html,filename,footer,header,photos,G})=>{const bytes=await VectorPDF.build({html,header,footer,photos,G});
      let nm=PA.safe(filename.replace(/\.pdf$/i,'')),n=nm,k=2;while(used.has(n.toLowerCase()))n=`${nm} (${k++})`;used.add(n.toLowerCase());const fn=n+'.pdf';
      if(dir){const fh=await dir.getFileHandle(fn,{create:true}),w=await fh.createWritable();await w.write(bytes);await w.close()}else zip.push({name:fn,data:bytes});cur=fn};
    try{
      for(let i=0;i<L.length&&!PA.stop;i++){const{o,x}=L[i],nm=`${o.broj||'—'} · ${DOCS[x.doc]||x.doc}${o.korisnik?' · '+o.korisnik:''}`;
        $('pa_cur').textContent=`${i+1} / ${L.length}  ·  ${nm}`;$('pa_bar').style.width=(i/L.length*100)+'%';await new Promise(r=>setTimeout(r,0));
        let r=false,err='';try{Hist.apply(x);await loadPhotosForCurrent();r=await exportDoc('pdf',true)}catch(e){console.error(e);err=e.message}
        Q('.err').forEach(e=>e.classList.remove('err'));
        const li=document.createElement('li');li.className=r?'ok':'bad';li.textContent=(r?'✓ ':'✕ ')+nm+(r?'':` — preskočeno (${err||'nepotpuni podaci'})`);$('pa_log').prepend(li);r?ok++:fail++}
    }finally{GeneratorPDF.sink=null;window.__batchPdf=false}
    if(!dir&&zip.length){saveBlob(`PDF-izvoz-${new Date().toISOString().slice(0,10)}.zip`,ZipW.build(zip))}
    PA.finished=true;$('pa_bar').style.width='100%';$('pa_cur').textContent=PA.stop?'Izvoz je prekinut.':'Izvoz je završen.';
    $('pa_st').textContent=`Sačuvano PDF fajlova: ${ok}${fail?` · preskočeno: ${fail}`:''} od ${L.length}${dir?` u folder „${dir.name}“`:' (ZIP je preuzet)'}.`;$('pa_stop').textContent='Zatvori'}};
EK.documents = EK.documents || {}; EK.documents.batch = { ZipW, PA };
