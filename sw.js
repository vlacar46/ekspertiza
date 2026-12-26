const CACHE='ekspertiza-v67-20261226-v5.4.0-retention-archives';
const ASSETS=['./','index.html','style.css','look-linear.css','ux.css','js/pdf_vector.js','js/jspdf.umd.min.js','js/pdf_fonts.js','manifest.json','version.json','js/app.js','js/storage.js','js/logo_data.js','js/generator_docx.js','js/generator_pdf.js','js/opravdana.js','js/revers.js','js/logo.png','img/varta.png','img/rombat.png','img/long.png','img/powermax.png','img/exide.png','img/rocket.png','img/redtek.png','img/optima.png','img/nba.png','img/landport.png',
 'data/dokument_tekstovi.js','data/baza_tekstova.js','data/baza_akumulatora.js','data/baza_mesta.js','data/baza_prodavaca.js',
 'core/utils.js','core/dates.js','documents/texts.js','batteries/battery-model.js','testing/calculations.js','testing/analyzer.js',
 'orders/order-rules.js','orders/order-numbering.js','orders/order-store.js','history/history-logic.js','statistics/statistics.js',
 'customers/customer-suggestions.js','customers/sellers.js','settings/settings-model.js','settings/theme-model.js','settings/logo.js','settings/settings-transfer.js',
 'documents/mail-template.js','documents/mail.js','documents/word-export.js','documents/exporter.js','documents/excel.js','documents/batch-export.js',
 'storage/local-store.js','storage/signatures.js','storage/backups.js','storage/archives.js','storage/annual.js','storage/restore.js','storage/expiry.js','pdf/pdf-export.js',
 'ui/dom.js','ui/shortcuts.js','ui/ux.js','ui/backup-agent.js','ui/archives.js','ui/camera.js','ui/theme.js','ui/settings.js','ui/downloads.js','ui/photos.js','ui/form.js','ui/autocomplete.js','ui/dashboard.js','ui/history.js','ui/statistics.js',
 'https://unpkg.com/docx@7.1.0/build/index.js','https://cdnjs.cloudflare.com/ajax/libs/FileSaver.js/2.0.5/FileSaver.min.js',
 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>Promise.all(ASSETS.map(u=>c.add(u).catch(()=>0)))));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))));self.clients.claim()});
// mreža prvo (izmene se odmah vide), keš kao rezerva kada nema interneta
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||!/^https?:/.test(e.request.url))return;
 let u;try{u=new URL(e.request.url)}catch(_){return}
 if(u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
 e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c))}return r})
 .catch(()=>caches.match(e.request).then(r=>r||(e.request.mode==='navigate'?caches.match('index.html'):Response.error()))))});
