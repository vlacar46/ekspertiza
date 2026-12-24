'use strict';
/* Settings: model constants, defaults, limits and document-text application.
   Writes only to DOCUMENT_TEXTS_ACTIVE (never to DOKUMENT_TEKSTOVI / DOCUMENT_TEXTS_BASE). */
const ORIG={oprema:'GAUS HIGH RATE DISCHARGE TESTER PR800A12V',vansud:T().pravnoObavestenje.tekst,uredjaj:T().testOpterecenja.uredjaj,
  opUredjaj:T().opravdana.test.uredjaj,opStruja:T().opravdana.test.struja};
ORIG.revers=JSON.parse(JSON.stringify(T().revers));
// Tekstovi dokumenata koji se menjaju u Podešavanja → Dokumenti: [grupa, naslov, napomena, [[putanja u T(), naziv polja, 't' = veće polje]...]]
const TXG=[
['opste','Zaglavlje, podnožje i nazivi grupa (svi dokumenti)','Zaglavlje: {adresa} {mesto} {tel} {email}. Podnožje: {datum} {mesto} {serviser}.',[
  ['zaglavlje.0','Zaglavlje, prva linija'],['zaglavlje.1','Zaglavlje, druga linija'],['podnozje.mesto','Podnožje: datum i mesto','t'],['podnozje.potpis','Podnožje: serviser'],
  ['grupe.korisnik','Grupa podataka: korisnik'],['grupe.akumulator','Grupa podataka: akumulator'],['grupe.identifikacija','Grupa podataka: identifikacija'],['grupe.reklamacija','Grupa podataka: podaci o reklamaciji']]],
['ekspertiza','Ekspertiza i servisni izveštaj','Obe vrste dokumenta koriste iste sekcije. **tekst** = podebljano; {oznake} se zamenjuju podacima iz forme.',[
  ['naslov','Naslov dokumenta ({tipDokumenta} : {brojEkspertize})'],
  ['oznake.korisnik','Oznaka: korisnik'],['oznake.model','Oznaka: model'],['oznake.specifikacija','Oznaka: specifikacija'],['oznake.garancija','Oznaka: garantni rok'],['oznake.serijski','Oznaka: serijski broj'],['oznake.proizvodnja','Oznaka: datum proizvodnje'],
  ['oznake.prodaja','Oznaka: datum prodaje'],['oznake.prijem','Oznaka: datum prijema'],['oznake.eksploatacija','Oznaka: vreme eksploatacije'],['oznake.masa','Oznaka: masa'],['oznake.gubitakMase','Oznaka: gubitak mase'],['oznake.prazno','Znak za nepopunjeno polje'],
  ['stanjePriPrijemu.naslov','Stanje pri prijemu: naslov'],['stanjePriPrijemu.naponPrijem','Stanje pri prijemu: napon'],['stanjePriPrijemu.dopunaObavestenje','Stanje pri prijemu: obaveštenje o dopuni'],['stanjePriPrijemu.naponDopuna','Stanje pri prijemu: napon nakon dopune'],
  ['testOpterecenja.naslov','Test opterećenja: naslov'],['testOpterecenja.stavke.0','Test opterećenja: početni napon'],['testOpterecenja.stavke.1','Test opterećenja: struja'],['testOpterecenja.stavke.2','Test opterećenja: napon nakon 15 s'],
  ['testKapaciteta.naslov','Test kapaciteta: naslov'],['testKapaciteta.uredjaj','Test kapaciteta: uređaj'],['testKapaciteta.nominalni','Test kapaciteta: nominalni kapacitet'],['testKapaciteta.izmereno','Test kapaciteta: izmereno'],['testKapaciteta.rezultat','Test kapaciteta: rezultat'],
  ['testKapaciteta.samoProcenat','Test kapaciteta: samo procenat'],['testKapaciteta.samoProcenatC20','Test kapaciteta: samo C20'],['testKapaciteta.napomenaPeukert','Test kapaciteta: napomena o preračunu (Peukert)','t'],
  ['elektrolit.naslov','Elektrolit: naslov'],['elektrolit.prijem','Elektrolit: tabela na prijemu'],['elektrolit.dopuna','Elektrolit: tabela nakon dopune'],['elektrolit.redCelija','Elektrolit: red ćelija'],['elektrolit.redGustina','Elektrolit: red gustine'],['elektrolit.redBoja','Elektrolit: red boje'],
  ['misljenje.naslov','Mišljenje: naslov'],['zakljucak.oznaka','Zaključak: oznaka'],['pravnoObavestenje.naslov','Pravno obaveštenje: naslov (tekst je u kartici Servis)']]],
['eks_odluka','Ekspertiza: odluka o reklamaciji','Velika linija je glavni naslov odluke, manja je oznaka ispod nje.',[
  ['odluka.EKSPERTIZA.naslov','Naslov odluke'],['odluka.EKSPERTIZA.linije.0.tekst','Glavna linija'],['odluka.EKSPERTIZA.linije.1.tekst','Sporedna linija']]],
['izv_odluka','Servisni izveštaj: odluka o reklamaciji','',[
  ['odluka.SERVISNI IZVEŠTAJ.naslov','Naslov odluke'],['odluka.SERVISNI IZVEŠTAJ.linije.0.tekst','Glavna linija'],['odluka.SERVISNI IZVEŠTAJ.linije.1.tekst','Sporedna linija']]],
['opravdana','Opravdana reklamacija','Opterećenje (uređaj i snaga) se zadaje preko granica i opreme. {granica} se zamenjuje vrednošću iz podešavanja.',[
  ['opravdana.naslov','Naslov dokumenta'],['opravdana.oznake.korisnik','Oznaka: korisnik'],['opravdana.oznake.brend','Oznaka: brend'],['opravdana.oznake.model','Oznaka: model'],['opravdana.oznake.napon','Oznaka: napon'],['opravdana.oznake.kapacitet','Oznaka: kapacitet'],
  ['opravdana.oznake.serijski','Oznaka: serijski broj'],['opravdana.oznake.garancija','Oznaka: garantni rok'],['opravdana.oznake.telefon','Oznaka: telefon'],['opravdana.oznake.specifikacija','Oznaka: specifikacija'],['opravdana.oznake.eksploatacija','Oznaka: vreme eksploatacije'],['opravdana.oznake.prodaja','Oznaka: datum prodaje'],['opravdana.oznake.prijem','Oznaka: datum prijema reklamacije'],
  ['opravdana.elektrolit.naslov','Elektrolit: naslov'],['opravdana.elektrolit.celija','Elektrolit: ćelija'],['opravdana.elektrolit.gustina','Elektrolit: gustina'],['opravdana.elektrolit.boja','Elektrolit: boja'],['opravdana.elektrolit.stanje','Elektrolit: stanje'],['opravdana.elektrolit.ok','Elektrolit: ispravna'],['opravdana.elektrolit.losa','Elektrolit: kratak spoj'],
  ['opravdana.test.naslov','Test: naslov'],['opravdana.test.uPrijem','Test: napon pri prijemu'],['opravdana.test.uPre','Test: napon pre opterećenja'],['opravdana.test.u15','Test: napon nakon 15 s'],['opravdana.test.ispod','Test: napon ispod granice'],['opravdana.test.da','Test: odgovor DA'],['opravdana.test.ne','Test: odgovor NE'],
  ['opravdana.kapacitet.naslov','Kapacitet: naslov'],['opravdana.kapacitet.uredjaj','Kapacitet: uređaj'],['opravdana.kapacitet.struja','Kapacitet: struja pražnjenja'],['opravdana.kapacitet.vreme','Kapacitet: vreme pražnjenja'],['opravdana.kapacitet.izmereno','Kapacitet: izmereni'],['opravdana.kapacitet.c20','Kapacitet: preračunat na C20'],['opravdana.kapacitet.procenat','Kapacitet: procenat'],['opravdana.kapacitet.ispod','Kapacitet: ispod granice'],
  ['opravdana.odlukaNaslov','Odluka: naslov'],['opravdana.odlukaGlavna','Odluka: glavna linija'],['opravdana.odluke.kratak','Odluka: kratak spoj ({celija} = rimska oznaka ćelije)'],['opravdana.odluke.prekid','Odluka: prekid'],['opravdana.odluke.kapacitet','Odluka: nedovoljan kapacitet'],
  ['opravdana.komentar','Komentar: oznaka'],['opravdana.mestoDatum','Mesto i datum'],['opravdana.potpisi.korisnik','Potpis korisnika'],['opravdana.potpisi.servis','Potpis servisa']]],
['revers','Prijem (revers)','Naslov: {brojEkspertize} je broj naloga. Napomena sadrži rokove od 8 i 30 dana kao običan tekst; ako menjate rok ispod, uskladite i tekst.',[
  ['revers.naslov','Naslov dokumenta'],['revers.podnaslov','Podnaslov ispod naslova'],['revers.stanjeNaslov','Naslov: stanje i test opterećenja'],['revers.komentarNaslov','Naslov: komentar'],
  ['revers.zamena.naslov','Zamenski akumulator: naslov'],['revers.zamena.izdat','Zamenski akumulator: izdat'],['revers.zamena.vrednost','Zamenski akumulator: vrednost'],['revers.zamena.kapacitet','Zamenski akumulator: kapacitet'],['revers.zamena.vrsta','Zamenski akumulator: vrsta'],['revers.zamena.napon','Zamenski akumulator: napon'],['revers.zamena.valuta','Zamenski akumulator: valuta'],
  ['revers.auto.naslov','Provera automobila: naslov'],['revers.auto.provera','Provera automobila: provera'],['revers.auto.anlaser','Provera automobila: anlaser'],['revers.auto.regler','Provera automobila: regler'],['revers.auto.praznjenje','Provera automobila: pražnjenje'],['revers.da','Odgovor DA'],['revers.ne','Odgovor NE'],
  ['revers.saglasnost','Saglasnost donosioca (okvir ispod tabela)','t'],['revers.napomenaNaslov','Naslov napomene'],['revers.napomena','Napomena (rokovi za odluku i zamenu)','t'],['revers.potpisi.donosilac','Potpis levo (donosilac)'],['revers.potpisi.servis','Potpis desno (serviser)']]]];
const TXF=TXG.flatMap(g=>g[3].map(f=>({p:f[0],l:f[1],t:f[2]==='t',g:g[0]}))).filter(f=>typeof rvGet(T(),f.p)==='string');
TXF.forEach((f,i)=>{f.id='tx_'+i;f.o=rvGet(T(),f.p)});
const GDEF={minNapon:9.5,napon15Dobar:10.1,duboko:10.5,ispraznjen:12.2,prepunjen:13.2,zdravlje:80,gubitakMase:5,spread:.05,strujaFaktor:.5,peukert:1.18,eksploatacijaOd:25,garancija:24,gustinaMin:1.18,posleDopuneMin:12.4};
const LIM=[['minNapon','Granica napona nakon 15 s testa (V)'],['napon15Dobar','Napon koji dokazuje ispravnost svih ćelija (V)'],['duboko','Duboko ispražnjen ispod (V)'],['ispraznjen','Ispražnjen do (V)'],
  ['prepunjen','Prepunjavan iznad (V)'],['zdravlje','Minimalni kapacitet (% nominalnog)'],['gubitakMase','Dozvoljen gubitak mase (%)'],['spread','Razlika gustina za sumnju na kratak spoj (g/cm³)'],
  ['strujaFaktor','Struja testa opterećenja (deo EN, 0,5 = ½)'],['peukert','Peukertov koeficijent'],['eksploatacijaOd','Prikaži eksploataciju od (meseci)'],['garancija','Podrazumevana garancija (meseci)'],['gustinaMin','Gustina elektrolita nakon dopune ispod koje je pražnjenje duboko (g/cm³)'],['posleDopuneMin','Minimalni napon nakon dopune za 12 V (V)']];
const LIM_GRUPE=[['Napon i test opterećenja',['minNapon','napon15Dobar','strujaFaktor']],['Stanje akumulatora pri prijemu',['duboko','ispraznjen','prepunjen','posleDopuneMin']],
  ['Elektrolit',['spread','gustinaMin']],['Kapacitet i masa',['zdravlje','peukert','gubitakMase']],['Garancija i eksploatacija',['garancija','eksploatacijaOd']]];
let G={...GDEF};
function applyLimits(){const p=P();p.minNaponTesta=G.minNapon;p.zdravljeUpozorenjePct=G.zdravlje;p.gubitakMaseUpozorenjePct=G.gubitakMase;p.peukertK=G.peukert;p.prikaziEksploatacijuOdMeseci=G.eksploatacijaOd;
  T().opravdana.granicaNapona=G.minNapon;T().opravdana.granicaKapaciteta=G.zdravlje;$('lblFaktor').textContent='= '+(G.strujaFaktor===.5?'½':Math.round(G.strujaFaktor*100)+' %')+' EN'}
function readLimits(){const g={};LIM.forEach(([k])=>{const v=num($('g_'+k).value);g[k]=isNaN(v)||v<=0?GDEF[k]:v});return g}
const DEF={oprema:ORIG.oprema,vansud:ORIG.vansud,naziv:'ANDREJA DOO - SERVIS',adresa:'AUTOPUT ZA NOVI SAD BR. 63',mesto:'ZEMUN',tel:'0607652712',email:'servis.zemun@andreja.co.rs',serviseri:'Vladimir Mihić',logoPdf:true,logoData:'',tx:{},reversRok:''};
function applyTexts(){const s={...DEF,...LS.get('ekspertiza_podesavanja_servisa',{})},pct=Math.round(G.strujaFaktor*100)+'% EN',op=(s.oprema||'').trim()||ORIG.oprema;
  // funkcije kao zamena: tekst opreme sa znakom $ ne sme da se tumači kao šablon zamene
  T().testOpterecenja.uredjaj=ORIG.uredjaj.replace(ORIG.oprema,()=>op).replace('50% EN',()=>pct);
  T().opravdana.test.uredjaj=ORIG.opUredjaj.replace('50% EN',()=>pct);T().opravdana.test.struja=ORIG.opStruja.replace('50% EN',()=>pct);
  T().pravnoObavestenje.tekst=(s.vansud||'').trim()||ORIG.vansud;
  TXF.forEach(f=>{const v=s.tx?.[f.p]??(f.p.startsWith('revers.')?s.revers?.[f.p.slice(7)]:undefined);rvSet(T(),f.p,typeof v==='string'&&v.trim()?v:f.o)});const rk=parseInt(s.reversRok);T().revers.rokDana=rk>0?rk:ORIG.revers.rokDana}
EK.settings = EK.settings || {};
EK.settings.model = { ORIG, TXG, TXF, GDEF, LIM, LIM_GRUPE, DEF, get G(){return G;}, applyLimits, readLimits, applyTexts };
