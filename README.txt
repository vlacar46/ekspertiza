EKSPERTIZA v14
Pokretanje: otvorite index.html (za offline rad / instalaciju kao aplikaciju služiti preko http, npr. "python -m http.server").
data/dokument_tekstovi.js  svi tekstovi dokumenata, granice, redosled sekcija
data/baza_tekstova.js      šabloni mišljenja
data/baza_akumulatora.js   modeli akumulatora
js/app.js                  forma, proračuni, pretraga, istorija, izvoz
js/generator_*.js, opravdana.js  Word/PDF generatori


Prethodne funkcije v4
- Garantni rok se bira u formi (12, 24, 25, 30, 33, 36 ili 40 meseci). Baza modela predlaže vrednost, ali se može ručno promeniti.
- Fotografije se čuvaju lokalno u IndexedDB po broju naloga i dostupne su bez interneta na istom uređaju/pregledaču.
- IndexedDB i Service Worker zahtevaju pokretanje preko localhost-a ili HTTPS-a.
- Za potpuno offline korišćenje prvo otvorite aplikaciju jednom dok postoji internet, kako bi Service Worker preuzeo biblioteke za Word/PDF/Excel; nakon toga aplikacija radi iz keša.


VERZIJA 5 — IndexedDB i rezervne kopije
---------------------------------------
- Kompletna aplikativna memorija prelazi u IndexedDB (podaci, istorija, nacrti, podešavanja, šabloni i potpisi).
- Postojeći localStorage podaci automatski se migriraju pri prvom pokretanju; postojeći podaci u IndexedDB imaju prednost. Stare fotografije iz v4 baze `ekspertiza-local-v1` takođe se prenose u v5.
- Fotografije se čuvaju u posebnoj IndexedDB tabeli i vezuju za broj naloga.
- Automatski backup se proverava pri pokretanju i svakog sata: ako je baza menjana, nova kopija se pravi najviše jednom na sat; ako nije menjana, dovoljna je dnevna kopija. Čuva se poslednjih 12 automatskih kopija.
- U Podešavanjima su dostupni ručni backup, izvoz kompletnog JSON backup-a i vraćanje backup-a.
- Dugme „Novi + kopiraj osnovne“ prenosi podatke o kupcu i akumulatoru, ali ne prenosi merenja, nalaz, odluku ni fotografije. Isto postoji i u istoriji uz svaki sačuvani izveštaj.
- Nova očišćena baza akumulatora učitana je iz priloženog baza_akumulatora.js.

VAŽNO ZA OFFLINE RAD
--------------------
Prvi put otvorite aplikaciju dok je internet dostupan da Service Worker preuzme biblioteke za Word/PDF/Excel. Zatim je pokrećite preko localhost-a ili HTTPS adrese. IndexedDB je lokalna i radi bez interneta.
Pre prvog korišćenja napravite i preuzmite kompletan backup iz Podešavanja. Interni automatski backup je na istom uređaju; preuzeti JSON čuvajte odvojeno jer brisanje podataka pregledača može obrisati i IndexedDB.


VERZIJA 6 — tri nove teme izgleda
--------------------------------
- Dodate su tri nove teme korisničkog interfejsa: Grafit (tamna), Šuma (zelena) i Bakar (topla).
- Postojeći plavi izgled ostaje dostupan kao Klasična tema i podrazumevana je za postojeće instalacije.
- Tema se bira u Podešavanjima servisa → Izgled aplikacije. Promena se primenjuje odmah i čuva u podešavanjima (IndexedDB).
- Verzija Service Worker keša je promenjena da bi se nove CSS/JS izmene preuzele.


VERZIJA 7 — fizička oštećenja kućišta i kleme
--------------------------------------------
- U delu „Nalaz“ dodate su zasebne opcije za fizičko oštećenje kućišta/kutije i kleme/polnog izvoda.
- Moguće je izabrati jednu ili obe stavke.
- Dugme za automatski tekst dodaje odgovarajuće rečenice u mišljenje i formira zaključak koji navodi označena oštećenja.
- Izbor se čuva u nacrtu i istoriji zajedno sa ostalim poljima.
- Tekst opisuje zatečeno stanje pri vizuelnom pregledu i ne pretpostavlja uzrok oštećenja.


VERZIJA 9 — Kompaktniji PDF i Word izveštaji
-------------------------------------------
- Podaci o korisniku su u jednom redu: ime, mesto i telefon.
- Podaci o akumulatoru su raspoređeni u tri kolone sa manjim unutrašnjim razmacima.
- PDF i Word koriste isti redosled i grupisanje osnovnih podataka.
- Merenja, mišljenje, zaključak, fotografije i ostale funkcije nisu menjani.


VERZIJA 14 — provera koda, ispravke i optimizacija
--------------------------------------------------
Kompatibilnost: format podataka (IndexedDB, istorija, nacrti, backup JSON, izvoz podešavanja) NIJE menjan; stari backup-i i zapisi se učitavaju kao ranije.
Ispravke:
- Fotografije: promena broja naloga posle dodavanja fotografija više ne gubi fotografije (prenose se na novi broj); brisanje zapisa iz istorije briše i njegove fotografije.
- Numeracija naloga: poslednji broj se pamti po godini (u novoj godini počinje od 1); jedno mesto upisa umesto dva različita formata.
- Prazan nalog (samo automatski broj i datum) više se ne upisuje u istoriju niti vraća kao nacrt.
- Novi nalog: kvačica „Prikaži na dokumentu“ i garancija vraćaju se na automatiku; nepodržana podrazumevana garancija više ne ostavlja prazan izbor.
- Procenat struje testa iz podešavanja (npr. 60 % EN) sada se prenosi i u tekst Word/PDF dokumenta i opravdane reklamacije (ranije je pisalo uvek „50% EN“).
- Razlika gustina: isto pravilo (uz toleranciju za decimalne greške) u proverama, automatskom tekstu i izboru ćelije.
- Opravdana reklamacija: granica napona usklađena sa ostatkom (U ≤ granica = nije prošao).
- Obaveštenje kupcu: nema više praznih vrednosti kada model nema CCA.
- Prečice: Ctrl+Shift+E više ne pokreće PDF (Ctrl+Shift+P = PDF, Ctrl+E = Word).
- IndexedDB: greška pri upisu fotografija više ne blokira sve naredne upise; backup se ne pokreće istovremeno više puta; migracija iz localStorage dira samo ključeve ove aplikacije.
- Tekst o učestalosti automatskog backup-a u Podešavanjima usklađen sa stvarnim ponašanjem.
- Baza mesta: uklonjeno 5 duplikata (autocomplete je nudio iste stavke dvaput).
Optimizacija i čišćenje:
- Jedna analiza nalaza po osvežavanju forme umesto tri.
- Zajednički kod za polja korisnika i akumulatora u Word i PDF generatoru.
- Uklonjen mrtav kod (stara kartica „Opravdana reklamacija“ u opravdana.js, nekorišćeni CSS i promenljive).
- baza_mesta.js manji za oko 40 %; biblioteke za Word/PDF/Excel se učitavaju sa „defer“ (start aplikacije ne čeka mrežu).
- Usklađene oznake verzije (naslov, manifest, Service Worker keš).


VERZIJA 15 — podešavanja po grupama, korisnija statistika, obaveštenje u novom redu
-----------------------------------------------------------------------------------
Format podataka nije menjan.
- Podešavanja su podeljena u tabove: Servis (podaci, serviseri, potpisi), Dokumenti (oprema, vansudsko obaveštenje), Granice (grupisane po temi), Izgled, Podaci (backup).
- Statistika: umesto liste doslovnih zaključaka prikazuju se ishodi razvrstani u fiksne kategorije (ispravan, eksploatacija/održavanje, fizičko oštećenje, nije predmet reklamacije, proizvođačka greška, opravdana).
  Dodato: udeo opravdanih, modeli sa brojem opravdanih i "Ponavljanja po modelu" — isti serijski broj, ista serija (mesec proizvodnje; za Exide i iz serijskog broja) i zajednički početak serijskog broja. Prikazuje se samo ono što se ponavlja (2 i više).
- PDF i Word: obaveštenje o vansudskom rešavanju sporova počinje u novom redu, ispod naslova.

Dopune v15 (kopiranje i velika arhiva)
- „Novi + isti korisnik“ (i „Isti korisnik“ u istoriji) prenosi ISKLJUČIVO ime korisnika i mesto. Akumulator, serijski broj, datumi, garancija i telefon ostaju prazni (jedna radnja donosi više različitih akumulatora).
- Istorija naloga više nije ograničena na 300 zapisa; limit je 50.000. Pretraga u istoriji (i filter za Excel izvoz) radi i po serijskom broju, mestu i telefonu; prikazuje se do 100 rezultata uz ukupan broj pogodaka.
- Čitanje istorije ne pravi kopiju cele liste (brže pretraživanje i autocomplete kod velike arhive).
- Automatske rezervne kopije više ne sadrže fotografije (inače bi se one umnožile 12 puta). Ručni backup: „bez fotografija“ (mali, za arhivu naloga) ili „sa fotografijama“. Vraćanje backup-a bez fotografija ne briše postojeće fotografije.
- Pri pokretanju se traži trajno skladište pregledača (zaštita od automatskog brisanja podataka).

Dopune v15 (preuređen obrazac)
- 2 · Testiranje: kompaktan raspored u kućicama (Napon, Test opterećenja, Test kapaciteta, Masa) sa uskim poljima; sve je uvek vidljivo. Nema više izbora „Opterećenje / Kapacitet / Oba / Bez" ni prekidača „Izvršena dopuna" i „Merenje mase": u izveštaj ulazi samo ono što je popunjeno (test opterećenja ako je upisan napon nakon 15 s, test kapaciteta ako postoji izmereni Ah/C20/%, dopuna ako postoji napon ili gustina nakon dopune, masa ako su upisane obe mase). Napon pri prijemu je prebačen u ovu sekciju.
- 3 · Elektrolit: sklopiv (strelica u zaglavlju); u zaglavlju je sažetak unetih gustina/boje i upozorenje ako je razlika gustina velika. Kod opravdane reklamacije je otvoren.
- 4 · Nalaz: uklonjeno „Ubaci u tekst"; „★ Automatski tekst" i „☰ Šabloni" su uz polje „Mišljenje servisa"; fizičko oštećenje je prikazano kao dva izborna dugmeta.
- Stari zapisi iz istorije i nacrti učitavaju se kao ranije: vrednosti koje su tada bile isključene (prekidač/režim testa) ostaju isključene.
- Ispravka rasporeda: „Napon pri prijemu" se vratio u osnovne podatke (sekcija 1); polja Ah (C20) i A (EN) su uža. Sekcija 2 je podeljena na 4 dela: gore levo napon nakon dopune, gore desno masa, dole levo test opterećenja, dole desno test kapaciteta.
- Testiranje (kompaktno): svaki test je jedan red-kućica sa naslovom levo od polja (Dopuna, Opterećenje, Kapacitet C20), pa sekcija zauzima samo dva niska reda. Masa se otvara dugmetom „＋ Masa" u zaglavlju sekcije; automatski se prikaže kada je masa upisana (npr. pri učitavanju naloga iz istorije), a novi nalog je ponovo sakriva.
- Ponovo postoji izbor testova u sekciji 2 (Opterećenje / Kapacitet / Oba testa / Bez testiranja); prikazuju se samo polja izabranog testa, a „Bez testiranja" sakriva i elektrolit i ne štampa ga. Prekidači „Izvršena dopuna" i „Merenje mase" ostaju uklonjeni (dopuna po popunjenom naponu/gustini, masa dugmetom „＋ Masa"). Zapisi bez sačuvanog režima dobijaju ga iz popunjenih polja.
- Napon pri prijemu i Garantni rok zamenili su mesta u osnovnim podacima.
- Ekran učitavanja: pri pokretanju stranicu pokriva ekran sa logotipom i kružnim indikatorom, a kada se primeni sačuvana tema, postepeno nestaje (1 s). Poslednja izabrana tema se pamti i u pregledaču (ključ „tema_hint") i primenjuje se čim se stranica počne iscrtavati, pa više nema kratkog prikaza tamne teme sistema pre izabrane.
- Teme: ukupno 6 — svetle: Klasična (plava), Šuma (zelena), Bakar (topla); tamne: Grafit (siva), Ponoć (plava), Smaragd (zelena). Izbor je u Podešavanja → Izgled, kao pločice sa pregledom boja; promena se odmah vidi, a trajno se pamti tek na „Sačuvaj". Postojeći izbori tema ostaju isti (Grafit je dobio tamnije zaglavlje i tamniji akcent radi boljeg kontrasta).
- Naslovi kartica (1 · Predmet, 4 · Nalaz, 5 · Fotografije, Provere…) sada stoje na gornjoj ivici kartice umesto u posebnom redu, pa je obrazac niži. Polja u sekciji 2 · Testiranje su centrirana.
- Opravdana reklamacija: dodat izbor Opterećenje / Kapacitet. Kod „Kapacitet" dokument (Word i PDF) umesto ispitivanja startne sposobnosti ima „ISPITIVANJE KAPACITETA (C20)": naponi, struja i vreme pražnjenja, izmereni Ah, C20, procenat nominalnog i „Kapacitet niži od {granica} %" (DA/NE; granica = „zdravlje" iz Podešavanja → Granice). Tekstovi su u data/dokument_tekstovi.js (opravdana.kapacitet).

VERZIJA 15 — izgled Windows 11 (Fluent Design)
-----------------------------------------------
Izmenjen je samo izgled i raspored; svi podaci, dokumenti (PDF/Word) i funkcije su isti.
- Naslovna traka (Mica): ikona i naziv, kartice dokumenata (Ekspertiza / Servisni izveštaj / Opravdana reklamacija) i izbor servisera. Kada se aplikacija instalira (Edge/Chrome → Instaliraj aplikaciju) koristi se prava naslovna traka prozora (window-controls-overlay); u običnom tabu radi kao obična traka.
- Navigacioni panel levo (NavigationView): odeljci Predmet, Testiranje, Elektrolit, Nalaz, Fotografije (klik skače na odeljak, trenutni odeljak se ističe) i, na dnu, Istorija, Statistika, Podešavanja. Na širokom ekranu zamenjuje naslove kartica (obrazac je niži); ispod 1240 px prelazi u kompaktne ikone, ispod 900 px u horizontalnu traku.
- Komandna traka: Novi, Isti korisnik, Sačuvaj, Obaveštenje kupcu · Word, Izvezi PDF (akcenat). Dugmad iz bočne kartice su prebačena ovde.
- Status traka na dnu: vreme poslednjeg automatskog čuvanja nacrta, broj naloga u arhivi i prečice.
- Kontrole kao u Windows 11: polja sa akcentnim donjim rubom pri fokusu, dugmad 32 px, segmentirani izbori sa akcentnom linijom, kartice sa zaobljenim ivicama i blagom senkom, ContentDialog dijalozi sa osenčenim podnožjem i animacijom, Pivot tabovi, InfoBar obaveštenja, kursor-strelica na dugmadima, tanke trake za skrolovanje, ikone u Fluent stilu.
- Teme (3 svetle + 3 tamne) su preuređene u Windows 11 palete (pozadina, sloj, kartica, akcent); izbor je isti kao ranije u Podešavanja → Izgled.


VERZIJA 16 — Prijem (revers) i početni ekran sa radnim nalozima
---------------------------------------------------------------
- Novi dokument „Prijem (revers)" (prvi tab): osnovni podaci, napon i test opterećenja pri prijemu, stanje elektrolita pri prijemu, komentar,
  zamenski akumulator (vrednost na pozajmicu, kapacitet, vrsta, napon), provera auta DA/NE (anlaser A, regler V, pražnjenje mA),
  saglasnost za servisne radnje i napomena o rokovima (8 / 30 dana). Izvozi se samo kao PDF (prozor za štampu), na jednu A4 stranu.
  Tekstovi su u data/dokument_tekstovi.js → DOKUMENT_TEKSTOVI.revers (tu je i rok upozorenja: rokDana = 8).
- Početni ekran „Radni nalozi": svi nalozi iz istorije grupisani po broju (revers + ekspertiza + izveštaj + opravdana).
  · Nalog je ZAVRŠEN kad ima ekspertizu/izveštaj sa zaključkom ili opravdanu reklamaciju sa izabranom odlukom; oznaka OPRAVDANA / NEOPRAVDANA.
  · Otvoren nalog dobija rok od 8 dana od datuma prijema: ≥4 dana ostalo = plavo, ≤3 dana = narandžasto upozorenje, ≤1 dan = jače narandžasto, istekao = crveno „Kasni N dana".
  · Klik na nalog otvara izbor dokumenta (revers, ekspertiza, izveštaj, opravdana). Ako dokument još ne postoji, prenose se svi uneti podaci naloga.
  · „Zatvori nalog bez dokumenta" ručno zatvara nalog (npr. stari nalozi); može se ponovo otvoriti.
  · Dugme „Radni nalozi" u levom meniju vraća na početni ekran; aplikacija se pokreće na njemu.
- Statistika ne računa reverse (nisu reklamacioni ishodi).

VERZIJA 17 — male širine ekrana i kompaktan početni ekran
---------------------------------------------------------
- Ispravljeno širenje aplikacije van ekrana na telefonu/tabletu (mreža aplikacije, polja obrasca, naslovna traka i tabovi dokumenata se sada skupljaju/pomeraju).
- Meni na manjim ekranima prikazuje samo ikone; tabovi dokumenata se pomeraju bočno.
- Početni ekran: jedan red po nalogu (oko 3× više naloga na ekranu), skraćene oznake dokumenata (Rev, Eks, Izv, Opr), na telefonu dva reda po nalogu.

VERZIJA 18
- NALOG je obavezan prvi korak: na početnom ekranu "Novi nalog" (samo osnovni podaci: broj, korisnik, mesto, telefon, model, V/Ah/A, serijski, garancija, datumi). Nijedan dokument se ne pravi bez naloga.
- Klik na nalog otvara izbor dokumenta (revers, ekspertiza, izveštaj, opravdana), plus: Izmeni podatke naloga (može i promena broja), Novi nalog za istog korisnika, Zatvori, Obriši nalog.
- Osnovni podaci naloga su izvor istine: dokumenti ih preuzimaju, a izmena u dokumentu se vraća u nalog. Broj naloga je u dokumentu zaključan.
- Dokument koji je samo otvoren, bez ijedne izmene, ne ulazi u istoriju (ne izgleda kao urađen).
- Stari zapisi: nalozi se automatski prave od postojeće istorije (po broju).
- Tekstovi reversa (saglasnost, napomena, naslovi, potpisi) i rok za odluku su u Podešavanja → Dokumenti.
- Boje: opravdana je ljubičasta, rok ide sivo → žuto → narandžasto → crveno, neopravdana je zelena.
- Mali ekrani: dijalozi, dugmad u dijalozima, komandna traka i polja prilagođeni telefonu.

VERZIJA 19
- Dashboard "Svi": razdvojeni Otvoreni i Završeni. Završeni nemaju tekst ni boju opravdana/neopravdana, samo zvezdicu (★) kod opravdanih.
- Aktivni nalozi su obojeni od zelene (ceo rok ispred) do crvene (rok istekao).
- Nalog sadrži i napon pri prijemu.
- Ispravljeno: iz naloga u izveštaj/ekspertizu snaga opterećenja se računa automatski (½ EN).
- Podešavanja → Dokumenti: tekstovi podeljeni po dokumentima (opšte, ekspertiza i izveštaj, odluka ekspertize, odluka izveštaja, opravdana, revers). Prazno polje vraća original, svaka grupa ima dugme za vraćanje.

VERZIJA 20
- Dashboard: u svakom nalogu se vide broj, korisnik, napon, kapacitet, serijski broj, datum prodaje i datum prijema.
- "Sortiranje i filteri": sortiranje po hitnosti, broju, korisniku, naponu, kapacitetu, serijskom, datumu prodaje i prijema (rastuće/opadajuće); filteri po naponu, kapacitetu i opsegu datuma prijema i prodaje; dodat filter "Neopravdane"; pretraga obuhvata i napon i kapacitet.
- Uklonjeni suvišni komentari iz koda.

VERZIJA 21
- Tabela naloga: bez oznaka Rev/Eks/Izv/Opr, bez oznake "Završeno" (završeni su odvojeni od aktivnih; opravdana ima ★), rok se prikazuje samo kao broj dana (7d, -1d), nalog i korisnik u zasebnim kolonama.
- Uklonjen način izvoza PDF-a kao slike (i html2pdf biblioteka). PDF se izvozi isključivo kroz prozor za štampu (štampač ili "Sačuvaj kao PDF") sa pravim tekstom.

VERZIJA 22
- Početni ekran: uklonjeni brojači (otvoreno, ističe, kasni, završeno mes.) i red "N od N naloga"; sortiranje i filteri su ikonica pored pretrage (sa brojem aktivnih izbora); smanjeni vertikalni razmaci.

VERZIJA 23
- Provera na 800x600, 1024x768, 1366x768 i 1920x1080: nema horizontalnog skrolovanja ni na jednom ekranu.
- 700-900 px: kartice/tabovi dokumenata u istom redu kao naslov (više prostora za formu), polja tri-četiri po redu.
- 900-1200 px: uža bočna kolona i kompaktna uska polja (A (EN), V, Ah).
- Uklonjena poruka koja je zaklanjala polja pri otvaranju dokumenta iz naloga.

VERZIJA 24
- Dashboard: ako naziv modela sadrži Varta, Rombat, Long, Power-Max (i Power Max / PowerMax) ili Exide, ispred modela se prikazuje mala ikona brenda (img/*.png). Nalozi drugih brendova ostaju poravnati bez ikone.

VERZIJA 25
- Dodate ikone brendova: Rocket, Red Tek (i RedTek), Optima, NBA, Landport.

VERZIJA 26
- Revers (PDF): linije za potpis donosioca i servisa su u istoj ravni (oba potpisa imaju iste visine svih delova; zajednička funkcija GeneratorPDF.potpisi).
- Opravdana reklamacija (PDF): izgled usklađen sa ostalim dokumentima (naslov, grupisani osnovni podaci, numerisane sekcije, kutija sa odlukom, potpisi). Word je ostao isti.
- Osnovni podaci naloga: dodata polja Adresa (pre Mesta) i E-mail (posle Mesta, pre Telefona); prenose se u dokumente, a „Novi nalog · isti korisnik“ ih kopira.
- Izbor dokumenta iz naloga: umesto velikih dugmadi ikone sa naslovom (PRIJEM (REVERS), EKSPERTIZA, SERVISNI IZVEŠTAJ, OPRAVDANA) i ikona NAZAD NA GLAVNI EKRAN umesto „Otkaži“; Izmeni podatke, Novi nalog (isti korisnik), Zatvori nalog i Obriši nalog su ikone sa kratkom napomenom.

VERZIJA 27
- Opravdana reklamacija: uklonjene kvačice „Oštećena kutija“ i „Oštećena klema“.
- Podrazumevani logo je ugrađen u js/logo_data.js, pa se štampa i kada se program otvara direktno kao .html (file://).
- Podešavanja → Servis: „Serviseri i potpisi“ je jedna lista sa ikonama (dodaj, izmeni ime, izbriši, učitaj/ukloni potpis). Podaci se čuvaju na isti način kao ranije (imena razdvojena zarezom, potpisi po imenu). Isto i u čarobnjaku za prvo podešavanje.
- Izbor dokumenta iz naloga: nove ikone dokumenata (revers, ekspertiza, servisni izveštaj, opravdana).

VERZIJA 28
- Istorija dokumenata: uklonjeno „Isti korisnik“; dugmad su PDF (pravi PDF originalnog sačuvanog dokumenta, bez izmene istorije), Uvezi i Obriši, sa ikonama. Izvoz u Excel je uklonjen iz istorije.
- Početni ekran: dugme „Excel“ pored „Novi nalog“ izvozi radne naloge (jedan red po nalogu) onako kako su trenutno filtrirani i pretraženi.

VERZIJA 29
- Jedan nalog ne može biti i opravdan i neopravdan: odluka u Opravdanoj i zaključak Ekspertize moraju da se slažu. Pri čuvanju/izvozu dokumenta sa suprotnom odlukom program pita za potvrdu; novija odluka važi, a starija se poništava (dokument se čuva, ali se ne računa kao odrađen; u izboru dokumenta piše „odluka poništena“). Već postojeći nalozi sa takvim neslaganjem računaju se po novijoj odluci.
- Osnovni podaci: novo polje „Prodavac“ ispred Korisnika (u nalogu, PDF-ovima, Wordu, pretrazi i Excelu).
- Početni ekran: nova kolona „Završetak servisa“ (datum kad je nalog završen; za ručno zatvoren nalog datum zatvaranja), i opcija sortiranja; kolona je i u Excelu.

VERZIJA 30
- Prijem (revers): nova sekcija „Preuzimanje akumulatora“. Kvačica „Akumulator je preuzet“ automatski upisuje današnji datum (može ručno da se promeni) i čuva se zajedno sa napomenom u samom reversu tog naloga; skidanje kvačice poništava preuzimanje.
- Pregled naloga (početni ekran i izbor dokumenta) prikazuje status ČEKA PREUZIMANJE / PREUZETO (sa datumom); status, datum i napomena su i u Excelu.
- PDF reversa ima okvir „Preuzimanje akumulatora“ sa datumom i prostorom za potpis korisnika pri preuzimanju.

VERZIJA 31
- „Preuzimanje akumulatora“ je prebačeno iz forme reversa u prozor naloga (izbor dokumenta): kvačica „Akumulator preuzet“, datum (automatski današnji, može ručno) i napomena. Podaci se čuvaju po broju naloga (ključ „preuzimanje“, uključen u backup) i koriste ih PDF reversa, dashboard i Excel.
- Dashboard: nalozi sa reversom koji nije preuzet imaju značku sa peščanikom „ČEKA PREUZIMANJE“; preuzeti imaju „✓ PREUZETO datum“.
- Filter „Rok ističe“ zamenjen filterom „Čeka preuzimanje“.

VERZIJA 32
- PDF reversa: „…preuzeo/la akumulator iz servisa“.
- Opcija preuzimanja u prozoru naloga vidljiva je samo ako nalog ima sačuvan revers.

VERZIJA 33
- PDF reversa: uklonjena oznaka statusa (ČEKA PREUZIMANJE / PREUZETO); tekst je „…preuzeo/la akumulator sa servisa“.

VERZIJA 34
- Ispravka: pri otvaranju starijeg dokumenta polja koja taj dokument nema (npr. adresa, prodavac, e-mail) više ne zadržavaju vrednosti iz prethodno otvorenog naloga.
- Enter u formi prelazi na sledeće tekstualno polje (liste kao garantni rok, kvačice i radio dugmad se preskaču); u višelinijskom polju Enter pravi novi red, Ctrl+Enter prelazi dalje.
- Početni ekran: podrazumevano sortiranje po broju naloga opadajuće (najsvežiji na vrhu).
- „Čeka preuzimanje“ važi samo za završene naloge (isti uslov za filter) i na listi je samo ikonica peščanika; preuzeti nalog ima ikonicu sa kvačicom.

VERZIJA 35
- Novi nalog: fokus je na prvom polju (Broj).
- Bočni meni: „Istorija“ preimenovano u „Dokumenti“ (i naslov prozora), nova ikonica dokumenata.
- Sve ikonice u programu zamenjene su ikonicama iz Lucide paketa (https://github.com/lucide-icons/lucide, v1.94.0, ISC licenca); nalaze se u SVG „sprite“ bloku na početku index.html.

VERZIJA 36
- Dokumenti (bivša Istorija): prozor je tabela kao na početnom ekranu. Dokumenti istog naloga grupisani su pod njegovim brojem (zaglavlje naloga: broj, korisnik, mesto · telefon, model, serijski broj, datum prijema; ispod svaki dokument sa datumom čuvanja, statusom i dugmadima PDF / Uvezi / Obriši). Nalozi idu po broju opadajuće; na telefonu se redovi slažu jedan ispod drugog.

VERZIJA 37
- Dokumenti: dokument „u izradi“ nema dugme PDF.

VERZIJA 38
- Esc u nalogu ili dokumentu vraća na glavni ekran (isto kao dugme „Radni nalozi“: dokument se čuva u Dokumentima, a za nesačuvan nalog program pita da li da ga sačuva). Ako je otvoren prozor, padajuća lista ili meni šablona, Esc njih zatvara, a tek sledeći Esc vraća na glavni ekran.

VERZIJA 39
- Gornja traka: logotip ostaje skroz levo, uske kartice dokumenata (ikonica + naziv: Revers, Ekspertiza, Izveštaj, Opravdana) su centrirane, a izbor servisera je desno. Aktivna kartica je istaknuta. Na uskim ekranima kartice se centriraju u zasebnom redu.

VERZIJA 40
- Ispravka: izvezen dokument (PDF/Word) se uvek upisuje u Dokumente, i kada posle otvaranja iz naloga nije ručno menjan (ranije Revers i Opravdana nisu ulazili u arhivu, pa nalog nije dobijao status „ČEKA PREUZIMANJE“).
- Word (Ekspertiza, Servisni izveštaj, Opravdana reklamacija) je prepravljen da izgleda isto kao PDF: zaglavlje sa logom, naslov u okviru, grupe podataka (Korisnik / Akumulator / Identifikacija / Podaci o reklamaciji), numerisane sekcije, tabele elektrolita, zaključak i odluka u okvirima, potpis na dnu poslednje strane i „Strana X / Y“ u podnožju. Font u Wordu je podešen u data/dokument_tekstovi.js (izgled.fontWord, podrazumevano Segoe UI).
- Fotografije se i dalje dodaju samo u PDF.
- Pravilo naloga: jedan nalog ima Revers i najviše jedan završni dokument (Ekspertiza, Servisni izveštaj ili Opravdana reklamacija). Drugi završni dokument može da se napravi tek kad se postojeći obriše u Dokumentima; u izboru dokumenta takvo dugme je isključeno sa napomenom.
- Ekspertiza i Servisni izveštaj se uvek računaju kao neopravdana reklamacija; opravdana je samo dokument „Opravdana reklamacija“.


IZGLED „LINEAR“ (zamenio raniji „Classic“)
------------------------------------------
- Podešavanja → Izgled: „Moderan“ (podrazumevan) ili „Linear“ (inspirisan Linear / Raycast aplikacijama).
- look-linear.css: tanke linije, mirne površine, fokus-prsten u boji teme, staklasti meniji i dijalozi. Radi sa svim temama.
- Na početnom ekranu u izgledu Linear nalazi se mali Bento pregled: otvoreni nalozi (sa podelom po roku), čeka preuzimanje, završeno ovog meseca i najhitniji nalog. Klik na kocku filtrira listu (ponovni klik poništava filter); „Najhitniji nalog“ otvara taj nalog.
- Ko je ranije imao izabran „Classic“, automatski dobija „Linear“.


TEMA: SVETLA / TAMNA + GLAVNA BOJA
----------------------------------
- Podešavanja → Izgled: umesto šest gotovih tema biraju se režim (Svetla / Tamna) i glavna boja (8 ponuđenih + prilagođena).
- Iz izabrane boje se automatski izvodi gradijent (druga boja je pomerena po tonu) i koristi se kroz ceo UI: dugmad, izabrane stavke, kartice, pozadina, dijalozi, Bento brojevi.
- Stare teme (classic, forest, copper, graphite, midnight, emerald) automatski se prevode u odgovarajući režim + boju.


ANIMACIJE
---------
- Prozori (podešavanja, dokumenti, izbor dokumenta…) blago ulaze i izlaze; pozadina se stapa.
- Promena filtera (Svi / Otvoreni / Čeka preuzimanje…) i povratak na početni ekran: redovi liste ulaze jedan za drugim; aktivni filter se mekano prebacuje.
- Bento kocke ulaze redom, a traka roka se „razvlači“; kartice obrasca, tabovi u podešavanjima, padajući meniji, fotografije i provere imaju kratke prelaze.
- Dugmad se blago utiskuju pri kliku.
- Ako je u sistemu uključeno „smanji pokret“ (prefers-reduced-motion), animacije se praktično gase.

VERZIJA 51
----------
- Podešavanja → Prodavci: lista prodavaca za predloge u polju „Prodavac“. Može se dodavati (jedan ili više, svaki u novom redu), uklanjati (i iz osnovne liste, uz „Vrati uklonjene“), uvoziti iz .txt i izvesti. Izmene se čuvaju odmah i uključene su u backup podešavanja.
- Podešavanja → Podaci → Izvoz svih PDF-ova: svi sačuvani (završeni) dokumenti se odmah snimaju kao vektorski PDF (pravi tekst) u izabrani folder, bez prozora za štampu. Ako pregledač ne podržava izbor foldera, dobija se jedan ZIP. Filteri: tip dokumenta, period, poništeni.
  Tehnički: js/pdf_vector.js raspoređuje isti HTML dokumenta u skrivenom okviru sa ugrađenim fontom (js/pdf_fonts.js, Roboto podskup sa srpskim slovima) i crta ga pomoću jsPDF (js/jspdf.umd.min.js). Obični izvoz „Izvezi PDF“ i dalje koristi štampu pregledača.

VERZIJA 54
----------
- Štedljivi režim je podrazumevan: bez animacija, prelaza, zamućenja pozadine, sjaja i većine senki (glatkije na slabijim računarima). Podešavanja → Izgled → „Uključi animacije i vizuelne efekte“ vraća sve.

VERZIJA 55
----------
- Novi nalog: novo polje „Komentar“ (višelinijski tekst) za napomenu o nalogu. Čuva se u nalogu, prikazuje se u prozoru naloga, pretražuje se na početnom ekranu, prenosi se pri izmeni naloga i izvozi u Excel. Ne štampa se u dokumentima.

VERZIJA 56
----------
- Opravdana reklamacija (PDF/Word): tabela elektrolita se ne štampa ako nema unetih gustina/boja, osim kada je izabran kratak spoj ćelija (tada se štampa radi prikaza ćelije u kratkom spoju).
- Opravdana reklamacija: kod kratkog spoja izabrana ćelija se prikazuje rimskim brojem (npr. „KRATAK SPOJ ĆELIJE III“).
- Opravdana reklamacija: prazan komentar se ne štampa (ni naslov ni sadržaj).
- Revers (PDF): raspored je kompaktniji i automatski se skalira tako da ceo dokument uvek stane na jednu A4 stranu, i sa najdužim mogućim unosima.

VERZIJA 57
----------
- Revers: vraćene stare margine i veličine fontova (uklonjen kompaktni režim štampe).
- Revers: umesto lista, kapacitet/vrsta/napon zamenskog akumulatora i mere provere automobila se prikazuju u jednom redu (npr. „50 Ah / TEST / 12,9 V“ i „200 A / 14,2 V / 25 mA“).
- Revers: odeljak „Preuzimanje akumulatora“ je u jednoj ravni (opis, datum i potpis jedan pored drugog).
- Revers i dalje automatski skalira dokument ako je potrebno, tako da stane na jednu A4 stranu.


VERZIJA 5.4 - Dugorocno cuvanje i godisnja arhiva (.ekpz)
-----------------------------------------
- Uz Ekspertiza Launcher v5.4 (launcher.config.json: "ArchiveV54": true) prave se komprimovani .ekpz backup-i: dnevni (bez fotografija, 30), nedeljni/mesecni (sa fotografijama, 4/12), godisnji (5 godina), rucni i safety (bez automatske rotacije).
- ARHIVA: godisnje arhiviranje zatvorenih naloga starijih godina u <backupDir>/Archives/<YYYY>/Ekspertiza-archive-YYYY[-pNN].ekpz; prvi rollover trazi potvrdu, kasniji su automatski; arhiva je immutable.
- Vracanje: legacy v5 JSON i .ekpz (ceo backup, jedan nalog, MERGE svih delova) uz safety backup; konflikti se podrazumevano preskacu uz eksplicitnu potvrdu za zamenu; metadata-only backup ostavlja fotografije netaknute.
- Istorija bez tvrdog limita (upozorenja 45.000/50.000); EXPIRED arhive se nikad ne brisu automatski (izvoz i eksplicitno brisanje uz potvrdu/audit).
- x.bat/offline: .ekpz i ARHIVA nisu dostupni; legacy in-page v5 JSON izvoz/uvoz radi kao ranije.
