# UX/UI AUDIT — EKSPERTIZA v5.2.0

- **Datum audita:** 2026-12-25
- **Predmet:** postojeća aplikacija Ekspertiza 5.2.0 + Ekspertiza Camera integracija (Bridge 1.1.0, Android Camera 1.0.0)
- **Tip zadatka:** read-only UX/UI audit i analiza upotrebljivosti; bez izmena aplikacije, baze, Git-a, releasa ili instalirane aplikacije
- **Revizija izvora:** `75fc578b3a44dc55b103194c0843d56d3d9b4406` (`Release: Ekspertiza v5.2.0`)

> Ovaj dokument je analiza, ne specifikacija za hitnu implementaciju. Predlozi su rangirani prema odnosu koristi za svakodnevni rad, rizika greške i složenosti. Sve tvrdnje o ponašanju su proverene u kodu i, gde je navedeno, u bezbednom test okruženju sa sintetičkim podacima (`tests/fixtures/data/dataset-small.json`). Produkcijski korisnički podaci nisu korišćeni.

---

## Metodologija i granice audita

**Urađeno:**

- Pregledan je kompletan izvorni kod interfejsa i prateće logike: `index.html`, `style.css`, `look-linear.css`, `look-classic.css`, `ui/*.js`, `js/app.js`, `js/storage.js`, `orders/*`, `documents/*`, `customers/*`, `history/*`, `settings/*`, `statistics/*`, `testing/*`, `pdf/*`.
- Aplikacija je pokrenuta u izolovanom headless Edge/Chromium profilu preko lokalnog statičkog servera iz `tests/support/server.mjs`, sa sintetičkim fixture-om i bez pristupa instaliranoj aplikaciji ili produkcijskim podacima.
- Provereni su stvarni ekrani i DOM na veličinama prozora: **1920×1080, 1366×900, 1024×768, 800×600, DPR 1**. Izmereni su dimenzije, vidljivost sekcija, broj kontrola, ponašanje dijaloga i scroll-containera.
- Snimci ekrana su napravljeni privremeno za potrebe audita (van repozitorijuma, u `%TEMP%\opencode\ux-audit-shots\`) i korišćeni za vizuelnu procenu; aplikacija nije menjana.
- Provere ponašanja su rađene kroz stvarne DOM događaje i javne UI funkcije (`init`, `openOrder`, `newNalog`, `saveNalog`, `setDoc`, `openChooser`, `goDash`, `openOrderDoc`) i kroz čitanje koda.

**Nije provereno u ovoj sesiji (označeno kao nepotvrđeno):**

- Živo povezivanje fizičkog telefona, Bridge-a i WebView2 prozora u ovoj sesiji (postojeći Phase 4 testovi i prethodni E2E dokazi pokrivaju backend tok, ali vizuelni Camera status u aplikaciji nije postojao za testiranje).
- Windows skaliranje 125%/150%/200%, Windows 10 22H2, touch ekrani i stvarni WebView2 chrome.
- Stvarni rad sa produkcijskom bazom i realnim korisničkim fotografijama.
- Brzina na stvarnom sporijem računaru (broj DOM elemenata je izmeren, ali performanse nisu benchmarkovane).

**Legenda prioriteta:**

- **P0 — Kritično:** može izazvati ozbiljan gubitak podataka ili sprečiti osnovni zadatak.
- **P1 — Visok:** značajno usporava svakodnevni rad ili često zbunjuje korisnika.
- **P2 — Srednji:** poboljšava preglednost, jednostavnost ili brzinu rada.
- **P3 — Nizak:** estetsko/pogodnosno poboljšanje koje nije neophodno.

**Složenost:** mala (S) — sati do 1 dan; srednja (M) — 1–5 dana; velika (L) — više dana / zahteva promenu toka.

---

## 1. Opšta ocena upotrebljivosti

### Kratka ocena

| Kriterijum | Ocena (subjektivna procena) | Obrazloženje |
|---|---:|---|
| Efikasnost za iskusnog servisera | **7.5/10** | Gust raspored, jedan ekran za dokument, automatski proračuni, auto-tekst, prečice i live provere značajno ubrzavaju rad. |
| Razumljivost prvom korisniku bez obuke | **5/10** | Osnovni tok je moguć, ali nedostaju oznake obaveznih polja, objašnjenje formata datuma, vidljivi naslovi sekcija na širokom ekranu i bilo kakav vidljiv Camera status. |
| Zaštita od grešaka i gubitka podataka | **4.5/10** | Postoje potvrde za brisanje naloga i restore, ali postoje realne rupe: lažni „nacrt sačuvan“ kod novog naloga, brisanje fotografije jednim klikom bez potvrde/undo, prekrivanje teksta šablonom bez potvrde. |
| Vizuelna doslednost | **7/10** | Windows 11 / Fluent inspiracija je dosledna, ikone su ujednačene, boje statusa jasne; sitan tekst i nizak kontrast na sekundarnim oznakama su slabi. |
| Organizacija navigacije | **7/10** | Kontekstualna leva navigacija i centralni izbor dokumenta su dobri; na malim širinama nestaju labelе i deo orijentacije. |
| Camera integracija kao deo Ekspertize | **3.5/10** | Backend je tehnički solidan, ali u UI-u Ekspertize Camera je praktično nevidljiva: nema statusa Bridge-a, telefona, aktivnog naloga, prenosa ni grešaka. |
| Prilagođenost malim ekranima | **4/10** | Nema horizontalnog overflow-a, ali na 800 px tabela naloga i dijalog Dokumenata trpe vidljivo odsecanje i preklapanje kolona. |

### Glavni zaključak

Aplikacija je **iznad proseka za iskusnog korisnika koji je već savladao tok** — posebno su dobro rešeni: jedan unos osnovnih podataka naloga koji se automatski prenosi u sve dokumente, automatski proračuni C20/Peukert i gubitka mase, automatski tekst mišljenja i zaključka, live panel „Provere“, prečice i automatsko čuvanje istorije pri izvozu. To nije „prazan“ interfejs i ne treba ga rušiti redizajnom.

Međutim, za **prvi susret bez obuke** aplikacija nije dovoljno samovodeća. Najveće prepreke nisu estetske već informacione:

1. korisnik ne vidi šta je obavezno i zašto je polje odbijeno;
2. na širokom ekranu su sakriveni naslovi ključnih sekcija (`Revers`, `Nalaz`, `Fotografije`);
3. statusna traka tvrdi da je nacrt sačuvan i za novi nalog koji se ne autosave-uje;
4. Camera sistem nema nikakav vidljiv status, grešku ni vezu sa aktivnim nalogom;
5. izbor između sličnih dokumenata (`Ekspertiza`, `Servisni izveštaj`, `Opravdana`) i njihova pravila nisu dovoljno objašnjeni u momentu odluke.

---

## 2. Analiza navigacije i organizacije aplikacije

### 2.1 Trenutna mapa ekrana

| Ekran / oblast | Gde se nalazi | Šta je dobro | Šta smeta |
|---|---|---|---|
| **Početni ekran — Radni nalozi** | Home (`#bHome` / leva nav) | Pretraga, filteri sa brojačima, sortiranje, boje hitnosti, Excel, Novo nalog; jedan pogled pokriva ključne podatke | Na 800 px kolone se odsecaju; ne vidi se koji dokumenti postoje po nalogu; filter/sort ikona je bez teksta |
| **Novi nalog** | Primarna akcija „+ Novi nalog“ na dashboardu | Jedan ekran sa 18 polja; broj i datum prijema unapređeni; model/mesto/prodavac imaju predloge; čuva se u dva klika | Nema oznaka obaveznih polja; nema grupisanja Kupac/Akumulator/Prijem; poruka o nacrtu je lažna; nema „Sačuvaj i otvori revers“ |
| **Izbor dokumenta naloga** | Klik na red naloga na dashboardu (`#dOrder`) | Odlična centralna tačka: 4 tipa dokumenta, status/timestamp, preuzimanje akumulatora, izmena/novi za istog kupca | 4 ikone gore bez tekstualnih labela; „već postoji: Ekspertiza“ zvuči kao blokada a kartica je i dalje klikabilna; „Zatvori nalog bez dokumenta“ nije jasan pojam |
| **Revers** | Dokument `REVERS` u istoj formi | Osnovni podaci se preuzimaju; tekst saglasnosti je vidljiv; zamenski akumulator i provera auta su grupisani | Na ≥901 px sakriven naslov „Revers“; Elektrolit se automatski otvara i gura revers naniže; „Komentar“ izgleda kao da pripada prethodnoj sekciji |
| **Ekspertiza / Servisni izveštaj** | Dokumenti `EKSPERTIZA` i `SERVISNI IZVEŠTAJ` | Ista forma, testiranje + elektrolit + nalaz + fotografije; desni panel „Provere“ daje trenutnu povratnu informaciju; automatski tekst i šabloni | Forma je duga i na širokom ekranu bez naslova kartica; razlika između Ekspertize i Servisnog izveštaja nije objašnjena u UI-u; desni panel na malim ekranima pada ispod cele forme |
| **Opravdana reklamacija** | Dokument `OPRAVDANA` | Isti osnovni podaci i merenja; odluka je radio izbor; izbor ćelije sa kratkim spojem automatski popunjava odluku | Leva navigacija i dalje kaže „Nalaz“ iako je u pitanju odluka; obavezna odluka se otkriva tek pri izvozu; test/elektrolit sekcije ostaju vidljive iako mogu odvratiti pažnju |
| **Fotografije** | Sekcija u formi + nav `Fotografije` | Drag & drop, više slika, thumbnail grid, store po nalogu; Camera automatski upisuje | Nema uvećanja pregleda, izvora (telefon/ručno), metapodataka; dugme × briše bez potvrde; opis „idu samo u PDF, na jednu stranu“ ne pominje da se čuvaju uz nalog |
| **Dokumenti (istorija)** | Donja leva nav `Dokumenti` (`#dHist`) | Grupisanje po nalogu, pretraga, PDF/Uvezi/Obriši po zapisu, status odrađeno/izrada | Na 800 px tabela se raspada; akcije su sitne ikone; brisanje zapisa ima generičku potvrdu, a brisanje poslednjeg zapisa tiho briše i fotografije naloga |
| **Statistika** | Donja leva nav `Statistika` (`#dStat`) | Korisni KPI-jevi, ishodi, ponavljanja po modelu/serijskom broju, serviseri | Nema vremenskog filtera; sve je „all-time“; na malim ekranima unutrašnji scroll je ograničen |
| **Podešavanja** | Donja leva nav `Podešavanja` (`#dSet`) | 6 jasno nazvanih tabova, logo, serviseri sa potpisima, teme, granice, backup | Tab „Dokumenti“ ima ~119 tekstualnih polja u 6 sklopivih grupa; previše administrativnog sadržaja za svakodnevni rad; mešovito čuvanje (Prodavci odmah, ostalo na Sačuvaj) |
| **Prvo pokretanje** | Wizard `#dSetup` 2 koraka | Ne dozvoljava slučajni Escape; traži naziv servisa i bar jednog servisera; može da se preskoči | „Preskoči“ nije objašnjeno — nastavlja sa ugrađenim podrazumevanim podacima; korisnik može kasnije štampati dokumente sa pogrešnim zaglavljem ako ne primeti |
| **Obaveštenje kupcu** | Top bar `Obaveštenje kupcu` (`#dMail`) | Automatski bira ishod na osnovu zaključka; pregled HTML-a; kopiraj/otvori mejl | Dijalog je dobro sakriven u secondary akciji; nema istorije poslatih obaveštenja (što je verovatno u redu za sada) |
| **Camera / Bridge** | Nema posebnog ekrana u Ekspertizi | Backend radi automatski u pozadini | Korisnik ne vidi status, povezanost, aktivan nalog, red čekanja, greške ni koje su fotografije sa telefona |

### 2.2 Ocena po kriterijumima iz zadatka

| Kriterijum | Ocena | Nalaz |
|---|---|---|
| Logično mesto ekrana | Uglavnom da | Dashboard je početak; dokumenti se otvaraju iz naloga; podešavanja/statistika/istorija su u dnu. Camera nema mesto u UI-u. |
| Jasna svrha | Delimično | Nazivi „Radni nalozi“, „Dokumenti“, „Podešavanja“ su jasni. „Zatvori nalog bez dokumenta“, „Nalaz“ u Opravdanoj, „Servisni izveštaj“ vs „Ekspertiza“ nisu dovoljno objašnjeni. |
| Lako pronalaženje | Uglavnom da za iskusne | Pretraga, filteri i prečice postoje; ikone bez labela (filter, akcije naloga) i sakriveni naslovi kartica otežavaju pronalaženje početniku. |
| Previše elemenata | Ponegde | Dashboard je gust ali koristan. Forma Ekspertize i tab Dokumenti u Podešavanjima su pretrpani. Dijalog izbora dokumenta je dobro ograničen. |
| Istaknutost najvažnije akcije | Delimično | „Novi nalog“ i „Izvezi PDF“ su jasni i primarni. Na formi NALOG glavna akcija „Sačuvaj nalog“ je gore desno, daleko od polja; na široj formi „Izvezi PDF“ je dobro istaknut. |
| Sekundarne akcije | Uglavnom dobro | Word, obaveštenje kupcu, Excel su sekundarni; opasne ikone (obriši nalog, ukloni fotografiju) su previše diskretne za posledicu. |
| Nazivi dugmadi/ikona | Mešovito | Većina je jasna; „Sačuvaj“ vs „Sačuvaj nalog“ vs „Snimi u istoriju“ nije objašnjeno; ikone bez labela u dijalogu naloga i na malim ekranima. |
| Ponavljanje funkcija | Nema mnogo | Isti podaci se ne unose više puta — to je velika prednost. Postoji delimično preklapanje između „Sačuvaj“ i automatskog čuvanja pri izvozu. |
| Broj ekrana za jednostavan zadatak | Prihvatljiv | Nema nepotrebnih ekrana; modalni izbor dokumenta je jedan korak i ima smisla. Problem je pre svega jasnoća, ne broj ekrana. |
| Bolja organizacija | Ima mesta | Vidi predlog u sekciji 11; najvažnije je sačuvati trenutni model „nalog → dokumenti“, a dodati kontekst i vidljivost statusa. |

---

## 3. Analiza svakodnevnih radnih procesa

> **Merenje klikova:** Brojevi ispod su **minimalni klikovi mišem u idealnom toku**, bez unosa teksta, bez OS file pickera i bez grešaka. Izmereni su iz stvarnih UI putanja u kodu i potvrđeni kroz DOM tok u testnom okruženju. Tastaturni korisnik može deo klikova zameniti prečicama (`Ctrl+S`, `Ctrl+E`, `Ctrl+Shift+P`, `Ctrl+Alt+N`, `/`).

### Scenario A — Prijem akumulatora

**Trenutni tok:**

1. Klik **`+ Novi nalog`** (`#dNew`) → `newNalog()` otvara formu `NALOG` sa 18 vidljivih polja; `f_id_br` je unapređen (`nextBr`), `f_d_prijem` je današnji datum.
2. Unos podataka: minimalno 2 ručno obavezna polja (`Korisnik`, **Brend i model**), plus realno još adresa, mesto, telefon, serijski broj, datumi, napon, prodavac. Ako se izabere model iz baze, `applyBatteryModel` automatski popunjava `V`, `Ah (C20)`, `A (EN)`, garantni rok; za Exide serijski broj može da predloži datum proizvodnje.
3. Klik **`Sačuvaj nalog`** (`#bNalSave`, gore desno) → `saveNalog()` validira, čuva nalog, vraća se na dashboard i automatski otvara modal izbora dokumenta.
4. Klik **`PRIJEM (REVERS)`** u modalu → otvara Revers formu sa preuzetim osnovnim podacima.
5. Popuniti eventualni komentar/zamenski akumulator/proveru auta; klik **`Izvezi PDF`** (ili `Ctrl+Shift+P`) → `validate` → PDF download i automatsko čuvanje u istoriji.

**Minimalno:** **4 klika** (Novi nalog → Sačuvaj nalog → Prijem (revers) → Izvezi PDF), 3 promene konteksta (dashboard → nova forma → dashboard + modal → forma → download). Unos podataka nije uračunat.

**Gde se korisnik zbuni:**

- Nema zvezdica ni legende za obavezna polja. Validacija se pojavljuje tek na klik Save: polja dobiju samo crveni okvir, a toast kaže „Dopunite označena polja (2)“. Nema tekstualne poruke uz polje niti liste šta fali.
- Datumi se unose kao `ddmmgg` (`index.html:118-120`), što je nelagodno za povremenog korisnika; `fd()` normalizuje više formata (`core/dates.js:4-21`), ali placeholder ne objašnjava da se mogu uneti tačke/crtica ni da se dvoslovna godina tumači kao 20xx.
- Nakon klika `Sačuvaj nalog` korisnik se prebaci na dashboard i dobije modal, umesto da ostane na nalogu ili dobije izričito „Nalog sačuvan — izaberite dokument“. To je ipak razumljivo i dobro je što se modal sam otvori.
- Ako korisnik odustane od novog naloga, dijalog je dvosmislen: „Nalog nije sačuvan. Sačuvati ga pre izlaska?“ → `OK` čuva, `Cancel` izlazi i **briše unos**. Nema treće opcije „Ostani na formi“.
- Novi nalog **nije autosave-ovan** (vidi P0-01), a statusna traka ipak prikazuje „Nacrt sačuvan u HH:MM:SS“.
- Kod Reversa se na širokom ekranu ne vidi naslov „Revers“ (`style.css:125`), a Elektrolit je automatski otvoren (`ui/form.js:17`), pa je forma duža nego što treba za prijem.

**Gde može da napravi grešku:**

- Pogrešan format datuma ili unos datuma u pogrešnom polju; validacija to javlja samo nakon Save/Export-a.
- Slučajan izlazak ili osvežavanje stranice pre `Sačuvaj nalog` — gubi se ceo unos.
- Ako se model ne izabere iz predloga, `V/Ah/CCA` ostaju prazni; korisnik ne dobija upozorenje da specifikacija nije popunjena (osim što su polja prazna).
- Ako se klikne `Sačuvaj nalog` sa praznim `Adresa/Mesto`, to je dozvoljeno; kasnije dokument/obaveštenje može izgledati nepotpuno bez upozorenja.

**Šta se ponavlja:** Ništa značajno; osnovni podaci se unose jednom i prenose u dokumente. To je jaka strana dizajna.

**Šta može da se automatizuje:** Još bolje popunjavanje iz modela (već postoji), predlog kupca po telefonu/ime sa adresom i e-poštom (sada se posle izbora predlaže samo mesto i telefon), automatsko popunjavanje prodavca iz istorije kupca, čuvanje nacrta naloga.

### Scenario B — Ekspertiza

**Trenutni tok:**

1. Na dashboardu kliknuti red naloga (ili prvo pretraga `/` / `Ctrl+Alt+F`, pa klik reda).
2. U modalu izabrati **`EKSPERTIZA`**.
3. Forma se otvara sa popunjenim osnovnim podacima i preuzetim merenjima iz poslednjeg dokumenta (`stripVerdict` briše tuđe mišljenje/zaključak/odluku). Uneti/ispraviti:
   - `Napon pri prijemu` (često već iz naloga),
   - po potrebi `Napon posle dopune`,
   - `Struja (A)` se automatski predlaže kao `A (EN) × 0,5` (ili druga vrednost iz granica) — u runtime primeru `640 A → 320 A`,
   - `U 15 s`, po potrebi `+ Težina` i masu,
   - za kapacitet prebaciti segment na `Kapacitet` i uneti struju + vreme (`h:m:s`) ili izmereno `Ah`/`%` (C20 i % se računaju automatski),
   - po potrebi otvoriti `Elektrolit` i uneti gustine/boje (čipovi popunjavaju sve ćelije, paste deli vrednosti),
   - u `Nalaz` kliknuti `Automatski tekst` (ili izabrati `Šabloni`), po potrebi dopisati `Mišljenje servisa`, `Konačan zaključak`, štiklirati fizičko oštećenje.
4. Po potrebi dodati fotografije: klik `Dodaj fotografije` + izbor fajlova/drag&drop (ili Camera automatska dostava ako je nalog otvoren i telefon povezan).
5. Klik `Word` ili `Izvezi PDF` (ili `Ctrl+E` / `Ctrl+Shift+P`) → validacija → fajl i automatsko čuvanje u istoriju.

**Minimalno:** **3 klika** (red → Ekspertiza → Word/PDF) + 1 klik za dodavanje fotografija ako se ne koristi Camera. Automatski tekst je dodatni klik, ali zamenjuje višeminutno kucanje.

**Gde se korisnik zbuni:**

- Na prvom otvaranju nema jasnog naslova „Ekspertiza“ u samoj kartici (na ≥901 px naslov sekcije je sakriven); orijentacija je u levom meniju i u top dropdownu „Tip dokumenta“.
- Desni panel `Provere` je odličan, ali na ≤900 px pada ispod cele forme (`style.css:270-276`), pa korisnik koji radi u manjem prozoru ne vidi pravovremeno crveno/zeleno upozorenje.
- „Automatski tekst“ menja postojeći tekst uz potvrdu (dobro), ali izbor šablona (`Šabloni`) menja i mišljenje i zaključak **bez potvrde** (`ui/form.js:98-99`).
- Ako je `m_zakljucak` prazan, `validate()` skroluje na polje i toast kaže koliko polja fali, ali ne piše koje polje/šta je problem.
- `Word` i `Izvezi PDF` izgledaju kao ravnopravne primarne akcije; u praksi je PDF češći i vizuelno je istaknut plavom bojom — dobro.
- Fotografije: ako se dodaju ručno (`Dodaj fotografije`), `ui/photos.js:27-29` ih skalira na max 1600 px i rekompresuje u JPEG 0.85; Camera put čuva originalne bajtove (`ui/camera.js:399-412`). Korisnik ne vidi razliku ni izvor fotografije.

**Gde može da napravi grešku:**

- Izvoz Ekspertize zahteva samo `f_id_br`, `f_korisnik`, `f_model`, `f_d_prijem`, `m_zakljucak` (`orders/order-rules.js:30-33`); može se izvesti dokument bez ijednog testa, elektrolita ili mišljenja, što je rizik od nepotpunog dokumenta.
- Ako se izabere `Šabloni` posle ručnog teksta, stari tekst se gubi.
- Ako se promeni osnovni podatak u formi dokumenta, on se čuva u nalogu tek pri `Hist.save` (izvoz, `Ctrl+S`, prelazak na drugi dokument); korisnik ne dobija eksplicitnu potvrdu da je time promenjen i master nalog.
- Camera: ako se nalog ne otvori ili se pređe na dashboard, target se oslobađa; korisnik to ne vidi.

**Šta se ponavlja:** Ništa u osnovnim podacima; merenja se prenose iz prethodnog dokumenta (`openOrder`), što je vrlo korisno. Elektrolit/merenja se ne moraju ponovo kucati.

**Šta može da se automatizuje:** Automatski tekst već postoji; može i „Popuni sve iz poslednjeg testa“, predlog struje testa (već), automatsko upozorenje ako su ključna merenja prazna pre izvoza.

### Scenario C — Opravdana reklamacija

**Trenutni tok:**

1. Dashboard → klik red naloga.
2. Klik `OPRAVDANA` u modalu.
3. Forma prikazuje osnovne podatke, testiranje (režimi `Opterećenje`/`Kapacitet`), `Ćelija sa kratkim spojem` (6 velikih dugmadi), Elektrolit (otvoren), desni `Provere`.
4. Popuniti/ispraviti obavezne podatke (`Serijski br.`, `Datum prodaje`, `Datum prijema`), kliknuti odluku (`Kratak spoj ćelije`, `Prekid`, `Nedovoljan kapacitet`) ili ćeliju sa kratkim spojem (automatski štiklira odluku).
5. Klik `Word` ili `Izvezi PDF`.

**Minimalno:** **3 klika** za otvaranje i izvoz + 1 klik za odluku (radio ili ćelija) + po potrebi 1 klik za prebacivanje režima `Kapacitet`.

**Gde se korisnik zbuni:**

- Leva navigacija za ovaj dokument i dalje kaže **„Nalaz“**, a ne „Odluka“; u formi nema naslova kartice „Odluka“ na širokom ekranu, a radio dugmad su naniže, često ispod preklopa.
- Obaveznost odluke se otkriva tek pri kliku na izvoz: toast „Izaberite odluku o reklamaciji.“ (`pdf/pdf-export.js:26`, `documents/word-export.js:6`).
- Ako nalog nema `Serijski br.` ili `Datum prodaje`, validacija će ih tražiti tek pri izvozu; nisu označeni kao obavezni.
- `Ćelija sa kratkim spojem` je velika i vizuelno privlačna; korisnik može kliknuti ćeliju i time promeniti odluku, a da ne shvati da je time odluka već postavljena i ostale radio opcije onemogućene.

**Gde može da napravi grešku:**

- Zaboravi odluku ili izabere pogrešnu; nema potvrde pri izboru.
- Pomeša `Opravdana` sa `Ekspertiza`/`Servisni izveštaj`; kartice u modalu su slične, a pravilo „već postoji: Ekspertiza“ nije dovoljno objašnjeno.
- Unese datum prodaje u pogrešnom formatu; opet samo crveni okvir bez teksta greške.

**Šta se ponavlja:** Osnovni podaci i merenja se prenose; to je dobro. Komentar i odluka su specifični za dokument.

**Šta može da se automatizuje:** Ako je izabrana ćelija sa kratkim spojem, već se automatski postavlja odluka; može i automatski fokus na odluku i jasnije isticanje „Odluka je obavezna“.

### Scenario D — Servisni izveštaj

**Trenutni tok:**

1. Dashboard → red naloga.
2. Klik `SERVISNI IZVEŠTAJ` u modalu.
3. Ista forma kao Ekspertiza (`Predmet`, `Testiranje`, `Elektrolit`, `Nalaz`, `Fotografije`); ako nalog već ima Ekspertizu, `blockedBy` prikazuje upozorenje „već postoji: Ekspertiza“ i `openOrder` traži potvrdu.
4. Popuniti/ispraviti podatke; `Automatski tekst`/`Šabloni`/mišljenje/zaključak; klik `Word` ili `Izvezi PDF`.

**Minimalno:** **3 klika** + eventualna potvrda konflikta.

**Gde se korisnik zbuni:**

- **Ekspertiza i Servisni izveštaj izgledaju identično** u formi; razlika je samo u izabranom tipu dokumenta i tekstualnim šablonima. Nema opisa „Ekspertiza = odluka o reklamaciji / Servisni izveštaj = ...“ u meniju ili modalima.
- Ako nalog već ima Ekspertizu, kartica u modalu izgleda blokirano (amber dashed „već postoji: Ekspertiza“), ali je i dalje klikabilna i traži potvrdu. To stvara nesigurnost: da li smem ili ne smem?
- Validacija je ista kao kod Ekspertize (samo osnovni podaci + zaključak).

**Šta može da se automatizuje:** Isto kao Ekspertiza; automatski tekst već koristi isti analizator.

### Scenario E — Naknadna izmena

**Trenutni tok:**

- **Samo dokument:** dashboard pretraga (ili `/`) → klik reda → klik dokumenta u modalu → izmena polja → po potrebi `Dodaj fotografije` → klik `Word`/`Izvezi PDF`. Minimalno **3 klika** (bez dodavanja fotografije) + unos.
- **Osnovni podaci naloga:** dashboard pretraga → klik reda → klik ikone olovke (`#ordEdit`) u modalu → forma `NALOG` sa popunjenim podacima → izmena → `Sačuvaj nalog` → dashboard + modal → izbor dokumenta → izvoz. Minimalno **6 klikova** + unos.

**Gde se korisnik zbuni:**

- Ikona olovke je 32 px, samo sa tooltip-om „Izmeni podatke naloga“; nije očigledno da se time menja master nalog, a ne samo dokument.
- Ako se menja broj naloga, `Nal.rename` premešta i fotografije u IndexedDB asinhrono; korisnik ne dobija nikakvu povratnu informaciju o tome (osim što fotografije ostanu ili ne ostanu).
- Ako je korisnik u novom nes sačuvanom nalogu i otvori `Dokumenti` → `Uvezi`, `openOrder` poziva `Hist.save()` (koji za `NALOG` vraća `false`) i zatim učitava dokument preko forme bez upozorenja — unos novog naloga može biti izgubljen.
- Nema pregleda „šta je izmenjeno“; svaki izvoz automatski čuva snapshot u istoriji, ali korisnik ne vidi razliku između izmene dokumenta i izmene naloga.

**Šta se ponavlja:** Ništa ako se koristi `Izmeni podatke naloga`; podaci se propagiraju u dokumente tek pri sledećem otvaranju/izvozu; korisnik mora da razume da dokumenti čuvaju svoj snapshot.

**Šta može da se automatizuje:** Jasnije razdvajanje „Podaci naloga“ i „Dokument“; automatsko ažuriranje svih dokumenata nije preporučljivo bez pravila, ali bi vizuelni indikator „Nalog izmenjen“ pomogao.

### Zbirna tabela scenarija

| Scenario | Minimalno klikova (bez unosa) | Ekranskih prelaza | Najveći rizik | Najveća prilika |
|---|---:|---:|---|---|
| A — Prijem | 4 | 4 | Gubitak novog naloga zbog lažnog autosave-a / dvosmislenog izlaska | „Sačuvaj i otvori revers“ + pravi autosave nacrta |
| B — Ekspertiza | 3 (+1 foto) | 3 | Camera nevidljiva; šablon pregazi tekst; nepotpun izvoz | Vidljiv Camera status + jača validacija + bolji izbor šablona |
| C — Opravdana | 3 + odluka | 3 | Zaboravljena odluka / pogrešan tip dokumenta | Odluka gore, jasan tip dokumenta, obavezna polja |
| D — Servisni izveštaj | 3 (+ potvrda) | 3 | Zabuna sa Ekspertizom; konflikt „već postoji“ | Kratak opis razlike i jasno pravilo |
| E — Naknadna izmena | 3–6 | 3–4 | Slučajna izmena master naloga; gubitak novog naloga preko Uvezi | Bolja vidljivost „Izmeni nalog“ i zaštita nes sačuvanog unosa |

---

## 4. Analiza vizuelnog dizajna

### Šta je dobro i treba zadržati

- **Fluent/Windows 11 jezik** je dosledan: neutralna svetla pozadina, kartice sa blagim senkama, plavi akcenat, segmentirani prekidači, zaobljeni dijalogi. Ne treba prelaziti na neki drugi stil.
- **Tipografija i gustina** su primereni poslovnoj desktop aplikaciji; 13–14 px u poljima i tabelama omogućava prikaz velikog broja podataka bez preteranog skrolovanja. Gust raspored je prednost za iskusnog servisera.
- **Boje statusa** na dashboardu su vrlo korisne: Crvena za kasne, narandžasta za hitne, žuta za uskoro, neutralna za završene; leva obojena ivica reda daje trenutni vizuelni sken. Isto važi za zelene/crvene InfoBar kartice u `Provere`.
- **Ikonice** (Lucide set) su ujednačene debljine i značenja; `i-d-ekspertiza`, `i-d-opravdana`, `i-d-izvestaj`, `i-photo`, `i-save` su prepoznatljive.
- **Hijerarhija na dashboardu** je jasna: naslov → pretraga/filteri → sekcije Otvoreni/Završeni → redovi. Primarne akcije `Novi nalog` i `Izvezi PDF` su vizuelno najjače.
- **Desktop dijalog `Podešavanja` i `Statistika`** imaju uredan raspored i sticky footer sa akcijama; dobro je što se tabovi i sekcije vide bez horizontalnog skrolovanja na 1366 px.

### Vizuelni problemi

| Problem | Dokaz | Posledica |
|---|---|---|
| Sakriveni naslovi kartica na ≥901 px | `style.css:124-125`: `form .card:not(.ttl)>h3 { display:none }` | `Predmet`, `Revers`, `Nalaz`, `Fotografije` nemaju naslov u formi; korisnik mora da čita levu navigaciju ili prepoznaje polja. Na Reversu „Komentar“ izgleda kao produžetak Elektrolita. |
| Sitan i bled sekundarni tekst | `style.css:7` (`--m2:#8a909e`), `style.css:420` (10 px header), `style.css:317` (11 px badge), `style.css:457` (10.5 px u karticama) | Teško čitanje na laptopu/lošem monitoru i za starije korisnike; kontrast `#8a909e` na beloj je ispod WCAG AA za mali tekst (orijentaciono ~3:1). |
| Predugačke forme bez vizuelnih pregrada | Screenshot 04/05/15; Ekspertiza ima 5 card sekcija + 2 side kartice; Revers otvara Elektrolit | Korisnik gubi osećaj gde je početak/kraj sekcije; skrolovanje je neophodno i na 1366×900. |
| Desni panel `Provere` skoči ispod forme na ≤900 px | `style.css:270-276` | Na laptopu u užem prozoru korisnik ne vidi trenutnu validaciju dok kuca; mora da skroluje do dna. |
| Na 800 px dashboard zadržava 9 kolona | `style.css:330-335` prelama redove tek na ≤700 px; screenshot 10-dashboard-800 pokazuje skraćene kolone („FIRMA DEMO D…“, „ROCKE…“) | Gubi se razlikovanje modela i podataka na 800 px, iako je 800 px realan prozor na manjem laptopu/tabletu. |
| Dijalog Dokumenti na 800 px se raspada | screenshot 20-history-800; `ui/history.js:8-11` fiksni red header + akcije; nema media prilagođavanja za `#hl` red | Kolone se preklapaju i tekst se lomi; teško je kliknuti PDF/Uvezi/Obriši bez greške. |
| Toast prekriva donje akcije/status | screenshot 14/15 (toast „Nalog … je sačuvan“ preko forme), screenshot 08 (toast preko dijaloga) | Kratkotrajno zaklanja status/akcije; na malim ekranima može da prekrije važnu poruku. |
| Tri izgleda (Modern/Linear/Classic) sa različitim gustinama i skrivenim funkcionalnostima | `style.css`, `look-linear.css:11`, `look-classic.css`; `Podešavanja → Izgled` | `#dBento` je vidljiv samo u Linear izgledu; korisnik ne zna zašto se pregled menja; Classic dodaje starinski izgled i troši prostor u podešavanjima. Nije kritično, ali je kognitivno opterećenje. |

### Preporuka vizuelnog pravca

Ne menjati osnovni izgled i gustinu. Uraditi **hirurške izmene**:

1. vratiti kompaktne naslove sekcija (14–16 px, bez dodatnog prostora) ili barem za `Revers`, `Nalaz`, `Fotografije`;
2. povećati kontrast sekundarnog teksta (min. `#5b6170` za 10–12 px) i podići header tabela sa 10 na 11 px;
3. na ≤1000 px preći na kompaktni prikaz redova naloga pre nego što počne agresivno skraćivanje;
4. `Provere` na malim ekranima pretvoriti u sklopivi panel pri vrhu ili sticky sažetak (npr. „2 upozorenja“) umesto da pada na dno forme.

---

## 5. Analiza formi i unosa podataka

### 5.1 Inventar i grupisanje

| Forma | Vidljiva polja / kontrole (izmereno) | Grupisanje | Ocena |
|---|---|---|---|
| **Novi nalog (`NALOG`)** | 18 polja: Broj, Prodavac, Korisnik, Adresa, Mesto, E-mail, Telefon, Brend i model, V, Ah (C20), A (EN), Serijski br., Garantni rok, Proizvodnja, Datum prodaje, Datum prijema, Napon pri prijemu, Komentar | Jedna kartica `Predmet`, 12-kolonski grid; redosled je uglavnom logičan (kupac → akumulator → datumi → napon → komentar) | Solidno za iskusne, ali **nema vizuelnih podgrupa** (Kupac / Akumulator / Prijem) niti oznaka obaveznosti. |
| **Predmet u dokumentu** | Ista polja kao NALOG, `f_id_br` readonly | Ista kartica | Isto; prednost je što se podaci ne unose ponovo. |
| **Testiranje** | Segment `Opterećenje / Kapacitet / Opterećenje + Kapacitet / Bez testa`; polja zavisna od režima; `+ Težina` otkriva masu; vreme `h:m:s` | Kartice `.tg` po testu (Dopuna, Opterećenje, Masa, Kapacitet C20) | Vrlo dobro za iskusne; automatika je jaka. `+ Težina` je sakrivena dok se ne klikne — dobro za smanjenje šuma. |
| **Elektrolit** | `<details>` sa čipovima za gustinu/boju i mrežom 3 ili 6 ćelija | Sklopljeno po defaultu (osim Revers/Opravdana) | Dobro rešenje za paste i čipove; otvaranje na Reversu je nepotrebno. |
| **Nalaz** | `Mišljenje servisa` textarea, `Konačan zaključak` input, `Automatski tekst`, `Šabloni`, `Sačuvaj kao šablon`, fizičko oštećenje checkboxes; za Opravdanu radio odluka + komentar | Jedna kartica | Bogato ali pregledno; nedostaju oznake obaveznosti i zaštita od prekrivanja teksta šablonom. |
| **Revers** | Komentar, `Izdat zamenski akumulator` + 4 polja, `Provera auta` + 3 polja; tekst saglasnosti | Isti obrazac | Logično; na širokom ekranu naslov sakriven, a Elektrolit otvoren iznad. |
| **Fotografije** | Drop zona, `Dodaj fotografije`, grid thumbnail-a sa × | Kartica | Jednostavno; nema izvora, uvećanja ni zaštite od brisanja. |
| **Podešavanja** | 6 tabova; `Servis` 17 kontrola, `Dokumenti` 129 kontrola, `Prodavci` 157 u testu, `Granice` 15, `Izgled` 17, `Podaci` 14 | Tabovi + sekcije/accordion | `Dokumenti` je preobiman za svakodnevni rad; mešovito čuvanje zbunjuje. |

### 5.2 Validacija i greške

- **Šta postoji:** `validate()` (`documents/exporter.js:4-7`) i `saveNalog()` (`ui/dashboard.js:131-135`) proveravaju obavezna polja i format datuma; dodaju `.err` klasu (crveni okvir) i skroluju na prvo polje; toast prikazuje broj problema. Duplikat broja naloga se proverava. `focusout` normalizuje brojeve (`12.3` → `12,3`), velika slova i datume.
- **Šta fali:**
  - nema `*` ni legende „obavezna polja“ ni `aria-required`;
  - nema poruke uz polje (npr. „Unesite datum u formatu ddmmgg“ ili „Izaberite odluku“);
  - crveni okvir je jedini pokazatelj posle klika; na tamnoj temi je vidljiviji, na svetloj je tanak;
  - `validate()` za Ekspertizu ne zahteva mernu vrednost niti mišljenje, samo zaključak; za Opravdanu ne zahteva odluku u istoj funkciji već tek u renderu;
  - broj telefona/email se ne validiraju formatno (email ima `type=email`, ali nema poruke; telefon je slobodan tekst);
  - `f_d_proizvodnja`, `f_d_prodaja`, `f_d_prijem` su `type=text` sa placeholderom `ddmmgg`; datum se normalizuje tek na `focusout`, pa korisnik ne vidi format dok ne izađe iz polja.

### 5.3 Automatika i predlozi (šta je jako i šta proširiti)

**Jako i treba zadržati:**

- `f_model` autocomplete iz `bazaAkumulatora` popunjava `V`, `Ah`, `A (EN)`, garanciju; `f_serijski` za Exide predlaže datum proizvodnje (`ui/autocomplete.js:11-18`, `js/app.js:32-36`).
- `f_mesto_korisnika` autocomplete iz baze mesta; `f_prodavac` iz liste prodavaca; `f_korisnik` predlozi tek nakon 3 naloga i tada predlaže mesto i telefon (`ui/autocomplete.js:22-29`, `customers/customer-suggestions.js:25-48`).
- `Struja testa` = `A (EN) × faktor` (default 0,5) i automatski proračun C20/Ah iz vremena/struje ili procenta; `calcC20` (`ui/form.js:38-45`).
- `f_masa` računa gubitak mase; `calcAge` računa eksploataciju u mesecima i prikazuje je na dokumentu po granici (`ui/form.js:30-34`); `Provere` odmah boji rezultate.
- `Enter` u tekstualnim poljima prelazi na sledeće polje (osim textarea bez Ctrl), a fokus automatski selektuje sadržaj (`js/app.js:11-16`; `ui/form.js:188`).
- Automatski tekst (`autoText`) koristi analizator i formuliše stručni nalaz; čuva se kao custom šablon; `Sačuvaj kao šablon` je koristan.

**Gde automatika može više:**

- **Kupac iz istorije:** `suggestCustomers` zahteva bar 3 različita naloga (`korMin=3`), pa se redovan kupac sa 1–2 reklamacije ne predlaže. Predlog: predlozi već od 1–2 naloga, ali grupisani po skorašnjosti; pri izboru popuniti adresu, mesto, email i telefon ako su prazni.
- **Telefon kao ključ:** ako korisnik unese telefon ili ga zalepi, predložiti kupca/adresu/mesto iz istorije.
- **Podaci o prodavcu:** ako je izabran kupac iz istorije, automatski popuniti prodavca ako je isti u prethodnim nalozima.
- **Rok/status:** automatski prikazati „u garanciji / van garancije“ u samom pregledu nalaza (sada `Provere` to pokazuje u `#checks`, ali samo u formi; na dashboardu nema).
- **Testiranje:** kada je izabran režim `Opterećenje`, polje `U 15 s` bi moglo biti fokusirano odmah posle struje; kada je `Kapacitet`, fokus na struju pražnjenja. Ovo je malo ubrzanje za iskusne.

### 5.4 Tastatura i prečice

- Postoje: `Ctrl+S` (sačuvaj), `Ctrl+Shift+P` (PDF), `Ctrl+E` (Word), `Escape` (nazad/close), `Enter` sledeće polje, `/` fokus pretrage na dashboardu, `Ctrl+Alt+1..6` sekcije, `Ctrl+Alt+N` novi nalog, `Ctrl+Alt+F` pretraga, `Ctrl+Alt+H` dokumenti, `Ctrl+Alt+D` dashboard, `Ctrl+Alt+O` podešavanja (`ui/shortcuts.js:66-106`).
- **Problem:** prečice su sakrivene u `title` atributima i delu footera; nema pregleda prečica na jednom mestu (npr. `?`). Na malim ekranima deo footer teksta se sakrije (`style.css:282`). Preporuka: mali „Prečice“ dijalog ili help overlay, i dosledno prikazati `Ctrl+Alt+...` u tooltip-ovima.

---

## 6. Analiza Camera integracije

### 6.1 Šta tehnički postoji (provereno u kodu)

- `ui/camera.js` se startuje iz `js/app.js:63` ako postoji `window.EkspertizaCamera`; token se čita iz URL fragmenta `#camera=...` i briše iz URL-a (`ui/camera.js:39-50`).
- Page komunicira samo sa launcher loopback API-jem `/api/camera/*` (`ui/camera.js:61-87`); launcher dalje komunicira sa Bridge adapter API-jem preko DPAPI tokena (`launcher/CameraIntegrationService.cs:104-138`, `307-345`).
- Automatski target se vezuje za **aktivni sačuvani nalog** kada je `VIEW==='form'`, `DOC !== 'NALOG'` ili `NALOG` u režimu izmene sa postojećim `Nal.peek(orderNo)` (`ui/camera.js:93-107`); nov, nesačuvan `NALOG` se ne objavljuje (`ui/camera.js:100-102`).
- Kada se promeni nalog/dokument, stari target se oslobađa i dobija se novi lease (15 s heartbeat); `pagehide` šalje `target closed` (`ui/camera.js:130-228`, `552-563`).
- Automatska dostava proverava SHA-256, veličinu, JPEG dimenzije, ponovo proverava target/order pre upisa, atomski upisuje u IndexedDB `nalog:<orderNo>` i tek onda šalje ACK (`ui/camera.js:333-475` + `js/storage.js` `appendCameraPhoto`). Ovo je tehnički dobro i treba ga sačuvati.
- U slučaju greške, `state.lastError` / `state.lastNack` / `state.bridgeConnected=false` se postavljaju u memoriji; **nema poziva ka UI toastu, DOM elementu ni dijalogu**.

### 6.2 Šta korisnik vidi danas

**Ništa od Camera sistema osim sekcije „Fotografije“ u formi.** Pretraga DOM-a i `index.html` pokazuje:

- nema indikatora „Bridge povezan / nije povezan“;
- nema indikatora „Telefon povezan / nije povezan“;
- nema prikaza aktivnog targeta / naloga kojem će sledeća fotografija pripasti;
- nema brojača „čeka prenos“ / „primljeno“ / „greška“;
- nema liste dostavljenih fotografija sa izvorom (telefon/ručno) i vremenom;
- nema poruke kada `/api/camera/pending` padne, kada Bridge nije dostupan ili kada je target istekao;
- `ui/camera.js` izlaže `getState()` (`ui/camera.js:565-593`), ali ga nijedan deo aplikacije ne poziva.

### 6.3 UX problemi Camera sistema

1. **Nevidljiv status:** korisnik ne zna da li je Bridge pokrenut, da li je telefon uparen, da li je aktivan nalog i da li fotografije stižu. U praksi to znači da može da fotografiše akumulator, a da u Ekspertizi nema fotografija — bez ikakvog upozorenja u aplikaciji.
2. **Nevidljiv target:** pošto se target implicitno vezuje za otvoreni dokument, korisnik mora da zna da mora da ostavi otvoren nalog. Ako pređe na dashboard ili otvori drugi nalog, target se menja; u aplikaciji nema pokazatelja „Fotografije će ići u nalog 13-26“.
3. **Nema povratne informacije o greškama:** `lastError`, `lastNack`, `bridgeConnected` se ne prikazuju. Korisnik nema način da vidi da je SHA-256 pao, da je storagefull ili da je ACK izgubljen; to ostaje u konzoli/state objektu.
4. **Novi nalog nije target:** dok je otvoren nes sačuvan `NALOG`, target ne postoji; pošto prijem često ide „fotografiši odmah pa unesi“, korisnik može da izgubi vreme ako ne razume da fotografije treba raditi tek nakon otvaranja sačuvanog naloga/dokumenta.
5. **Fotografije su „samo PDF“ u opisu:** u sekciji piše „idu samo u PDF, na jednu stranu“ (`index.html:187`), ali one se čuvaju u IndexedDB po nalogu, učestvuju u backup-u i mogu doći sa telefona. Opis ne objašnjava izvor, trajnost ni vezu sa nalogom.
6. **Ručne vs Camera fotografije:** ručni upload se skalira na max 1600 px i rekompresuje (`ui/photos.js:27-29`), Camera čuva original (`ui/camera.js:399-412`). Korisnik ne zna da li je fotografija „original“ i nema metapodatak o izvoru; za pravnu/tehničku evidenciju to je važno.
7. **Brisanje bez zaštite:** jedna ikonica × odmah briše fotografiju iz IndexedDB (`ui/photos.js:39-45`); nema potvrde, undo-a ni razlike između „ukloni iz dokumenta“ i „obriši zauvek“.
8. **Ručna dodela je u drugom prozoru:** kada nema aktivnog targeta, fotografija ostaje u Bridge-u „Čeka Ekspertizu“ i tamo se ručno pridružuje; u Ekspertizi nema linka/obaveštenja „2 fotografije čekaju dodelu“. To pojačava osećaj da je Camera zasebna aplikacija.

### 6.4 Kako Camera može da deluje kao prirodan deo Ekspertize

Predlog (bez menjanja backend arhitekture):

1. **Status u top baru forme i dashboarda:** mali pill pored tipa dokumenta: `Kamera: povezana` / `Bridge nije pokrenut` / `Telefon nije povezan` / `2 foto čekaju`. Klik otvara mali popover sa detaljima (Bridge id/verzija, aktivni nalog, lease, poslednja greška, dugme „Prikaži čekajuće“).
2. **Aktivni target u sekciji Fotografije:** naslov `Fotografije (3) · nalog 13-26` sa tekstom „Sledeće fotografije sa telefona idu u ovaj nalog“; ako nema targeta, žuto upozorenje „Otvorite sačuvan nalog da bi fotografije sa telefona bile automatski povezane“.
3. **Vidljive greške:** `camera.js` treba da emituje događaj/poziva `toast` na `bridge_unavailable`, `camera_forbidden`, `nack` i `storage_error` (bez prikazivanja internih tehničkih kodova bez objašnjenja).
4. **Dolazne fotografije:** kada se upiše fotografija sa telefona, kratki toast „Fotografija je stigla u nalog 13-26 (SHA-256 proveren)“; u sekciji Fotografije dodati izvor (`Telefon`/`Ručno`), vreme i dimenzije; omogućiti klik za veći pregled.
5. **Sigurno brisanje:** klik na × → potvrda ili undo toast „Fotografija uklonjena — Poništi“ (najbolje oba: kanta sa potvrdom i kratak undo); razlikovati „ukloni iz PDF-a“ od trajnog brisanja ako je potrebno.
6. **Ručna dodela bez napuštanja Ekspertize:** ako Bridge ima fotografije bez targeta, u panelu Camera prikazati listu „Čeka dodelu“ sa mogućnošću izbora naloga (i dalje kroz launcher API, bez direktnog poziva Bridge-u). Time korisnik ne mora da prelazi u Bridge GUI.
7. **Onboarding u prvom pokretanju:** ako je Camera dostupna, mali korak/obaveštenje u wizardu: „Otvorite nalog pre fotografisanja; status kamere je u zaglavlju.“

---

## 7. Spisak postojećih problema

### P0 — Kritično

#### P0-01 — Lažni status autosave-a i nesačuvan novi nalog (`NALOG`)

- **Ekran/funkcija:** Statusna traka + forma novog naloga (`ui/form.js:168-169`, `js/app.js:61`, `index.html:195`, `ui/dashboard.js:125-130`).
- **Trenutno stanje:** `saveDraft()` se odmah vraća ako je `DOC==='NALOG'`, ali `updStatus()` se poziva pri inicijalizaciji i pri svakoj promeni statusa i ispisuje „Nacrt sačuvan u HH:MM:SS“. Novi nalog se ne čuva nigde do eksplicitnog `Sačuvaj nalog`. Ako korisnik osveži stranicu, zatvori prozor ili izađe preko `goDash()` i potvrdi `Cancel` na „Sačuvati ga pre izlaska?“, uneti podaci se gube.
- **UX problem:** Korisniku se lažno obećava da je nacrt sačuvan; to je najgori mogući oblik iznenađenja u poslovnoj aplikaciji.
- **Predloženo rešenje:** (a) implementirati draft za `NALOG` u IndexedDB ili barem u session/local storage (sa restore-om na `init`), ili (b) ako draft nije podržan, prikazivati tačan status „Nije sačuvano — kliknite Sačuvaj nalog“ i na `beforeunload`/`goDash` koristiti tri opcije `Sačuvaj / Odbaci / Otkaži`. U svakom slučaju ukloniti lažni „Nacrt sačuvan“ za NALOG.
- **Očekivana korist:** Sprečava gubitak celokupnog unosa prijema; povećava poverenje u aplikaciju.
- **Prioritet:** P0
- **Složenost:** mala/srednja (S/M)

#### P0-02 — Brisanje fotografije jednim klikom bez potvrde ili undo-a

- **Ekran/funkcija:** Sekcija Fotografije (`ui/photos.js:39-46`, `index.html:186-188`, `ui/form.js:172-178`).
- **Trenutno stanje:** Svaki thumbnail ima mali `×` u uglu; `removePhotoAt` odmah pokreće `EkspertizaDB.updatePhotos` i briše zapis iz IndexedDB. Nema potvrde, nema undo-a, nema razlike između brisanja iz PDF-a i trajnog brisanja.
- **UX problem:** Slučajan klik na thumbnaile ili dodir na malom ekranu trajno uklanja dokaznu fotografiju iz naloga; automatski backup (`autoBackup`) je bez fotografija, pa nema garancije oporavka iz lokalne kopije (osim Bridge originala za Camera fotografije).
- **Predloženo rešenje:** Zahtevati potvrdu ili ponuditi undo toast nakon brisanja (npr. 5–8 s), sa jasnim tekstom „Ukloniti fotografiju iz naloga? Ovo se ne može poništiti.“; dugme postaviti van slike ili ga prikazati na hover; po potrebi omogućiti „Ukloni iz dokumenta (zadrži u nalogu)“.
- **Očekivana korist:** Sprečava gubitak dokaznog materijala; smanjuje strah od korišćenja fotografija.
- **Prioritet:** P0
- **Složenost:** mala (S)

### P1 — Visok prioritet

#### P1-01 — Camera integracija je u Ekspertizi potpuno nevidljiva

- **Ekran/funkcija:** Cela forma / `ui/camera.js:565-593`; `index.html` nema Camera status elemente; `ui/camera.js` ne prikazuje greške.
- **Trenutno stanje:** Postoji funkcionalan background sync, ali nema UI indikatora za Bridge, telefon, target, pending, ACK/NACK ni greške. `getState()` nije korišćen u UI-u.
- **UX problem:** Korisnik ne zna da li sistem radi; može da fotografiše ceo akumulator, a da u nalogu nema slika ili da slike odu u pogrešan/privremeni target; ne vidi greške.
- **Predloženo rešenje:** Status pill u zaglavlju + sekcija/panel Camera u formi (vidi 6.4); toast/upozorenja na greške i NACK; prikaz aktivnog naloga i reda čekanja.
- **Očekivana korist:** Camera postaje predvidiv deo radnog toka; smanjuje izgubljene fotografije i ponovni rad.
- **Prioritet:** P1
- **Složenost:** srednja/velika (M/L; backend je već tu, najviše UI i eventi)

#### P1-02 — Nema oznaka obaveznih polja ni jasne validacije

- **Ekran/funkcija:** Novi nalog, Predmet, Nalaz, sve forme (`index.html:104-184`, `ui/dashboard.js:131-135`, `documents/exporter.js:4-7`).
- **Trenutno stanje:** Obavezna polja nisu označena; greške se pojavljuju samo na Save/Export kao crveni okvir + toast sa brojem; nema poruke uz polje; datum je `ddmmgg` bez objašnjenja; odluka u Opravdanoj se proverava tek u renderu.
- **UX problem:** Korisnik otkriva pravila kroz pokušaje i pogreške; povišena kognitivna opterećenost i vreme za ispravke.
- **Predloženo rešenje:** `*` ili „obavezno“ oznake i `aria-required`; placeholder/helper `ddmmgg` i prikaz formatiranog datuma; inline poruka ispod polja; zbirni checklist „Nedostaje: Korisnik, Brend i model“ u toastu/dijalogu; blokada izvoza sa jasnim fokusom na prvo polje; validacija emaila/telefona po želji sa blagim upozorenjem.
- **Očekivana korist:** Manje grešaka, brži prvi unos, jasnija povratna informacija.
- **Prioritet:** P1
- **Složenost:** srednja (M)

#### P1-03 — Ambivalentno napuštanje novog naloga i gubitak pri „Uvezi“

- **Ekran/funkcija:** `goDash()` (`ui/dashboard.js:105`), prečica `Ctrl+Alt+N` (`ui/shortcuts.js:32-38`), `Dokumenti → Uvezi` (`ui/history.js:18`, `ui/dashboard.js:116-121`).
- **Trenutno stanje:** Dvosmislen `confirm('Nalog nije sačuvan. Sačuvati ga pre izlaska?')`; `OK` čuva, `Cancel` napušta i odbacuje unos bez druge potvrde. Ako je otvoren nes sačuvan `NALOG` i iz levog menija se otvore `Dokumenti` pa `Uvezi`, `openOrder` prvo pozove `Hist.save()` (za NALOG vraća `false`) i zatim učita dokument preko forme bez upozorenja.
- **UX problem:** Gubitak unosa bez jasne namere; dvosmislen tekst `Cancel`.
- **Predloženo rešenje:** Prilagođeni modal sa tri dugmeta `Sačuvaj i izađi` / `Odbaci` / `Otkaži`; isti modal za `Uvezi` i otvaranje drugog dokumenta ako je `NALOG` prljav; uz to autosave draft (P0-01).
- **Očekivana korist:** Zaštita podataka, manje izgubljenih prijema.
- **Prioritet:** P1
- **Složenost:** mala/srednja (S/M)

#### P1-04 — Sakriveni naslovi sekcija na desktopu i nepotrebno otvaranje Elektrolita

- **Ekran/funkcija:** Forma na ≥901 px (`style.css:124-125`), `setDoc` (`ui/form.js:16-17`), navigacija `Nalaz` u Opravdanoj (`index.html:69`, `ui/dashboard.js` spy).
- **Trenutno stanje:** `form .card:not(.ttl)>h3 { display:none }` skriva naslove `Predmet`, `Revers`, `Nalaz`, `Fotografije`; naslov `Revers` i `Nalaz` se ne vide; u Opravdanoj leva stavka ostaje „Nalaz“ iako je u pitanju odluka. `setDoc` za `REVERS` i `OPRAVDANA` otvara `<details id="sec-el">` (`ui/form.js:17`), pa Revers prikazuje elektrolit pre svoje sekcije.
- **UX problem:** Gubitak orijentacije u dugoj formi, posebno kod prvog korišćenja i kod Reversa/Opravdane; više skrolovanja.
- **Predloženo rešenje:** Vratiti kompaktne naslove kartica (mogu biti 12–13 px, tanki) barem za Revers/Nalaz/Fotografije; za Opravdanu preimenovati nav stavku u „Odluka“; Elektrolit držati sklopljen po defaultu i za Revers/Opravdanu (otvoriti na klik).
- **Očekivana korist:** Brža orijentacija, manje skrolovanja, jasnija struktura.
- **Prioritet:** P1
- **Složenost:** mala (S)

#### P1-05 — Nejasna razlika između tipova dokumenata i „već postoji“ pravila

- **Ekran/funkcija:** Modal izbora dokumenta (`ui/dashboard.js:110-114`), `openOrder` (`ui/dashboard.js:115-123`), `orders/order-rules.js:10`, top dropdown `Tip dokumenta`.
- **Trenutno stanje:** `SERVISNI IZVEŠTAJ` i `EKSPERTIZA` imaju identičnu formu i skoro identičan tok; u modalu se za zauzet tip prikazuje „već postoji: Ekspertiza“ na žutoj isprekidanoj kartici, ali je kartica i dalje klikabilna i traži potvrdu; `OPRAVDANA` ima sličnu karticu. Nema opisa čemu koji dokument služi.
- **UX problem:** Korisnik može da napravi pogrešan dokument ili da se plaši da klikne karticu; potvrde postaju rutinske i gube vrednost.
- **Predloženo rešenje:** U modalu dodati kratke opise (npr. „Ekspertiza — nalaz o reklamaciji“, „Servisni izveštaj — servisna dokumentacija“, „Opravdana — dokument o uvaženoj reklamaciji“), jasno stanje `Nema / U izradi / Završeno` i pravilo: ako je tip zauzet, onemogućiti pravljenje drugog osim eksplicitnog „Napravi još jedan“; ili objasniti zašto su dozvoljeni i dalje.
- **Očekivana korist:** Manje pogrešnih dokumenata i manje konfuzije.
- **Prioritet:** P1
- **Složenost:** mala/srednja (S/M)

#### P1-06 — Ikonice akcija naloga bez labela; „Zatvori nalog bez dokumenta“ nije jasan pojam

- **Ekran/funkcija:** Modal `#dOrder` (`index.html:279-283`, `ui/dashboard.js:113-114`, `ui/dashboard.js:164-173`).
- **Trenutno stanje:** Četiri sitne ikone (olovka, osoba+, lokot, kanta) bez tekstualnih labela; oslanjaju se na `title` tooltip; „Zatvori nalog bez dokumenta“ menja status u `nalozi_zatvoreni`; nema potvrde za zatvaranje, ali ima za brisanje.
- **UX problem:** Prvi korisnik ne zna šta koja ikona radi; zatvaranje naloga je apstraktna akcija; brisanje je opasno i preblizu ostalih akcija.
- **Predloženo rešenje:** Dati tekstualne labele na hover/fokus (ili uvek za glavne akcije); „Obriši nalog“ staviti u zaseban overflow meni sa crvenim tekstom i potvrdom koja navodi broj dokumenata/fotografija; preimenovati „Zatvori bez dokumenta“ u „Označi kao zatvoreno (bez dokumenta)“ ili ukloniti ako nije često.
- **Očekivana korist:** Bolja otkrivenost i manje slučajnih destruktivnih akcija.
- **Prioritet:** P1
- **Složenost:** mala (S)

#### P1-07 — Problemi na malim/usporednim prozorima (800–1000 px)

- **Ekran/funkcija:** Dashboard redovi (`style.css:330-335`), dijalog Dokumenti (`ui/history.js:8-11`), top bar (`style.css:269`), desni panel (`style.css:270-276`), nav (`style.css:265-284`).
- **Trenutno stanje (izmereno/snimljeno):** Na 800×600 dashboard i dalje koristi 9-kolonski grid i vidljivo skraćuje kolone; u dijalogu Dokumenti header kolone se preklapaju i lome; `.lbl-x` se sakriva ispod 1000 px pa `Tip dokumenta` postaje ikona + strelica bez teksta; desni `Provere` prelazi ispod cele forme; navigacija na ≤900 px prikazuje samo ikone bez labela.
- **UX problem:** Gubitak informacija i orijentacije na manjem laptopu, tablet režimu ili prozoru pored kalkulatora/drugog dokumenta.
- **Predloženo rešenje:** Pomeriti prelazak dashboard redova na kompaktni layout na ~1000 px (ili omogućiti horizontalni scroll sa sticky prvom kolonom); prilagoditi `#hl` u Dokumentima u kartice po nalogu na ≤900 px; zadržati tekstualni naziv tipa dokumenta bar u skraćenom obliku (npr. „Ekspertiza ▾“); `Provere` na ≤900 px pretvoriti u sticky summary iznad forme; nav na malim širinama zadržati bar ključne labelе ili tooltip fokus.
- **Očekivana korist:** Upotrebljivost u realnim prozorima; manje grešaka pri očitavanju podataka.
- **Prioritet:** P1
- **Složenost:** srednja (M)

#### P1-08 — Upravljanje fotografijama: bez pregleda, izvora i zaštite; ručni upload gubi rezoluciju

- **Ekran/funkcija:** Fotografije (`ui/photos.js:27-46`, `ui/camera.js:399-412`, `index.html:186-188`).
- **Trenutno stanje:** Thumbnaili su mali i bez klik-pregleda; nema prikaza izvora (`telefon`/`ručno`), vremena ni dimenzija; ručni upload ih skalira na max 1600 px i rekompresuje JPEG 0.85, dok Camera čuva original; brisanje je trenutno (P0-02); automatski backup ne uključuje fotografije (samo ručni download sa fotografijama).
- **UX problem:** Korisnik ne zna kvalitet/izvor dokaza, ne može da proveri detalj fotografije pre izvoza, a lako ju je izgubiti.
- **Predloženo rešenje:** Klik na thumbnail otvara lightbox sa zoom/prev/next i podacima (dimenzije, veličina, SHA-256, izvor, vreme); za ručni upload prikazati upozorenje/opciju „Zadrži original“ ako je moguće; označiti fotografije sa telefona; backup sa fotografijama učiniti dostupnijim i jasno napomenuti da automatski backup ne čuva slike.
- **Očekivana korist:** Veća pouzdanost dokaza i bolja kontrola nad fotografijama.
- **Prioritet:** P1
- **Složenost:** srednja (M)

#### P1-09 — Primena šablona prekriva postojeći tekst bez potvrde

- **Ekran/funkcija:** `Nalaz` → `Šabloni` (`ui/form.js:98-105`).
- **Trenutno stanje:** `applyTpl(k)` direktno postavlja `m_misljenje` i `m_zakljucak`; nema provere da li su polja već popunjena (za razliku od `bAuto` koji ima `confirm`).
- **UX problem:** Jedan klik može da pregazi ručno napisan ili preuzet tekst mišljenja.
- **Predloženo rešenje:** Ako su polja neprazna, tražiti potvrdu „Zameniti postojeći tekst šablonom?“; ponuditi undo toast; po mogućstvu „Sačuvaj trenutni tekst kao šablon“ pre zamene.
- **Očekivana korist:** Sprečava gubitak teksta i greške pri radu sa šablonima.
- **Prioritet:** P1
- **Složenost:** mala (S)

### P2 — Srednji prioritet

#### P2-01 — Podešavanja su preobimna i imaju mešovito čuvanje

- **Ekran/funkcija:** `#dSet` tabovi, posebno `Dokumenti` i `Prodavci` (`index.html:198-258`, `ui/app.js:54-55`, `settings/settings-model.js:8-38`).
- **Trenutno stanje:** Tab `Dokumenti` ima ~119 tekstualnih polja u 6 sklopivih grupa + opšta polja; `Prodavci` se čuvaju odmah, ostali tabovi tek na `Sačuvaj`; Escape/klik van dijaloga zatvara bez upozorenja o nesačuvanim izmenama; `Pun naziv servisa` se ne validira pri čuvanju.
- **UX problem:** Administrativni deo deluje kao drugi program; korisnik može da izgubi izmene ili da ne zna da li su sačuvane.
- **Predloženo rešenje:** Razdvojiti „Podešavanja servisa“ (svakodnevno) od „Napredna podešavanja dokumenata“ (retko); ujednačiti model čuvanja (sve na `Sačuvaj` ili sve automatski uz jasnu oznaku „Sačuvano“); tražiti potvrdu pri zatvaranju ako ima izmena; uvesti pretragu polja u `Dokumenti`; validirati naziv servisa.
- **Očekivana korist:** Manje grešaka i brže podešavanje.
- **Prioritet:** P2
- **Složenost:** srednja (M)

#### P2-02 — Dashboard ne prikazuje stanje dokumenata po nalogu

- **Ekran/funkcija:** `orderRow` (`ui/dashboard.js:50-59`).
- **Trenutno stanje:** Red prikazuje rok, broj, korisnika/mesto/telefon, napon/kapacitet, serijski, model, datume; ne prikazuje koji dokumenti postoje (Revers/Ekspertiza/Izveštaj/Opravdana) niti da li su dokumenti u izradi. To se vidi tek u modalu.
- **UX problem:** Korisnik mora da otvori svaki nalog da bi znao šta mu još fali; pregled „na prvi pogled“ nije potpun.
- **Predloženo rešenje:** U red dodati kompaktne chipove/indikatore (npr. R, E, I, O sa ✓/•/–) ili mali progress/status; zadržati gustinu.
- **Očekivana korist:** Brži trijaž i manje otvaranja modala.
- **Prioritet:** P2
- **Složenost:** mala (S)

#### P2-03 — Filter/sort kontrola je skrivena i default sort nije najkorisniji

- **Ekran/funkcija:** Dashboard `.dtools`, `#dAdvBtn`, `#dSort` (`index.html:91-97`, `ui/dashboard.js:86-103`, `ui/dashboard.js:156-159`).
- **Trenutno stanje:** Ikona filtera je samo slika bez labela, sa tooltip-om; napredni panel je sklopljen i ne prikazuje aktivne filtere osim malog broja na ikoni; default sort je `Broj naloga` opadajuće iako je opcija `Hitnost (rok)` prva u selectu.
- **UX problem:** Korisnik koji prvi put otvori dashboard ne zna kako da filtrira po datumu/naponu/kapacitetu; hitni nalozi mogu biti izmešani sa brojevima.
- **Predloženo rešenje:** Vidljivo dugme „Filteri“ / „Sortiraj“ sa tekstom na širim ekranima; prikaz aktivnih filtera kao chipove sa ×; razmotriti default „Hitnost (rok)“ za otvorene naloge (ili pamti poslednji izbor).
- **Očekivana korist:** Brže pronalaženje hitnih naloga i bolja upotreba postojećih filtera.
- **Prioritet:** P2
- **Složenost:** mala (S)

#### P2-04 — „Novi nalog za istog kupca“ i istorija kupca su teško dostupni

- **Ekran/funkcija:** `ordSame` ikona u modalu (`ui/dashboard.js:171`), `suggestCustomers` (`customers/customer-suggestions.js:25-48`), `ui/autocomplete.js:27-29`.
- **Trenutno stanje:** Za istog kupca postoji samo ikona osoba+ u modalu; kopiraju se samo korisnik i mesto (`ui/form.js:177`), ne i adresa/telefon/email/model; autocomplete kupca se aktivira tek od 3 različita naloga; nema panela sa prethodnim nalozima kupca.
- **UX problem:** Redovni kupac sa 1–2 reklamacije se ne predlaže; ponovni unos podataka traje; korisnik ne vidi prethodne reklamacije/model.
- **Predloženo rešenje:** Vidljiva opcija „Novi nalog za ovog kupca“ u modalu/rednom meniju; kopirati adresu, mesto, email, telefon, prodavca (po želji); spustiti prag predloga na 1–2 naloga; na klik kupca prikazati mini istoriju (broj naloga, model, datum, ishod).
- **Očekivana korist:** Brži prijem i bolji uvid u ponavljanje reklamacija.
- **Prioritet:** P2
- **Složenost:** srednja (M)

#### P2-05 — Dijalog Dokumenti: gustina, filteri i nejasno brisanje

- **Ekran/funkcija:** `#dHist` (`ui/history.js:3-24`, `index.html:276-277`, `style.css:208`).
- **Trenutno stanje:** Grupisano po nalogu, prikazuje se najviše 60 grupa, akcije `PDF/Uvezi/Obriši` su sitne ikone sa tekstom; pretraga je samo tekstualna; brisanje ima generičku potvrdu „Obrisati zapis?“, a ako se obriše poslednji zapis naloga, poziva se `deletePhotos('nalog:'+broj)` bez posebne poruke; na 800 px kolone se lome.
- **UX problem:** Korisnik ne zna da li briše dokument, nalog ili fotografije; na manjem ekranu teško pogađa pravu akciju; nema filtera po tipu/datumu.
- **Predloženo rešenje:** Potvrda koja tačno navodi šta se briše („Obrisati Ekspertizu naloga 11-26? Fotografije ostaju sačuvane.“); zabraniti brisanje poslednjeg dokumenta ako nalog mora ostati; dodati filter po tipu/periodu; na malim ekranima prikazati kartice; povećati akcije na 36–40 px.
- **Očekivana korist:** Sigurnije upravljanje arhivom i bolja upotrebljivost na malim ekranima.
- **Prioritet:** P2
- **Složenost:** srednja (M)

#### P2-06 — Prvo pokretanje: „Preskoči“ ostavlja podrazumevana podešavanja bez objašnjenja

- **Ekran/funkcija:** `#dSetup` (`ui/settings.js:40-49`, `settings/settings-model.js:51`, `index.html:263-272`).
- **Trenutno stanje:** Ako se klikne `Preskoči`, postavlja se `setup_done=true`; `loadSettings` tada koristi `DEF` vrednosti iz koda (podrazumevani naziv servisa, adresa, telefon, email, podrazumevani serviser). Nema upozorenja da će ti podaci biti u dokumentima.
- **UX problem:** Korisnik može da preskoči podešavanje i kasnije pošalje/odštampa dokumente sa tuđim/podrazumevanim zaglavljem.
- **Predloženo rešenje:** Promeniti tekst u „Preskoči (koristiće se podrazumevani podaci — promenite u Podešavanja)“ uz potvrdu; ili prikazati pregled podrazumevanih podataka pre potvrde; uvek omogućiti brz link „Podesi servis“.
- **Očekivana korist:** Izbegavanje pogrešnih zaglavlja dokumenata.
- **Prioritet:** P2
- **Složenost:** mala (S)

#### P2-07 — Slaba validacija kompletnosti pre izvoza

- **Ekran/funkcija:** `validate()` i `validate()` po dokumentu (`documents/exporter.js:4-7`, `orders/order-rules.js:30-33`, `documents/word-export.js:4-8`, `pdf/pdf-export.js:24-28`).
- **Trenutno stanje:** Za Ekspertizu/Servisni izveštaj obavezno je samo `f_id_br`, `f_korisnik`, `f_model`, `f_d_prijem`, `m_zakljucak`; ne zahteva se ni `Mišljenje servisa`, ni `t_u_prijem`, ni test opterećenja/capaciteta, ni elektrolit. Za Opravdanu se odluka proverava tek u renderu.
- **UX problem:** Moguće je izvesti „prazan“ dokument koji izgleda završeno, a nema ključnih merenja ili mišljenja; nema pregleda pre izvoza.
- **Predloženo rešenje:** Uvesti mekani checklist pre izvoza („Dokument nema unos testa opterećenja — ipak izvesti?“) i „obavezna polja“ proširiti bar na mišljenje i osnovno merenje; za Opravdanu fokusirati odluku pre izdavanja.
- **Očekivana korist:** Manje nepotpunih dokumenata i reklamacija na kvalitet dokumentacije.
- **Prioritet:** P2
- **Složenost:** srednja (M)

#### P2-08 — Sitne i niske kontrastne oznake u tabelama

- **Ekran/funkcija:** Tabele dashboarda, istorije, badge statusa, satnice (`style.css:7`, `style.css:317`, `style.css:420`, `style.css:457`).
- **Trenutno stanje:** Header kolona je 10 px uppercase sa `--m2:#8a909e` na svetloj podlozi; badge statusa 11 px; neki opisi 10.5 px; `--m2` ima nizak kontrast na beloj.
- **UX problem:** Otežano čitanje duže vreme, posebno na starijim monitorima i pri lošem osvetljenju.
- **Predloženo rešenje:** Minimalno 11–12 px za header/badge, tamniji sekundarni tekst (`--m` umesto `--m2` za čitljive podatke), zadržati hijerarhiju; omogućiti povećanje fonta u Podešavanjima po želji.
- **Očekivana korist:** Čitljivost i manje naprezanja očiju.
- **Prioritet:** P2
- **Složenost:** mala (S)

#### P2-09 — Prečice nisu otkrivene

- **Ekran/funkcija:** Footer (`index.html:195`), tooltip-ovi, `ui/shortcuts.js:66-106`.
- **Trenutno stanje:** Detaljne prečice (`Ctrl+Alt+1..6`, `N`, `F`, `H`, `D`, `O`, `/`) nisu nigde objedinjene; footer prikazuje samo tri (`Ctrl+S`, `Ctrl+Shift+P`, `Ctrl+E`), a na malim ekranima se deo sakrije. Tooltip-ovi nisu vidljivi na tastaturi/dodiru.
- **UX problem:** Prednost brzog rada ostaje neiskorišćena; korisnici ne otkrivaju skraćenice.
- **Predloženo rešenje:** Dodati `Pomoć / Prečice` u donju navigaciju ili kratki `?` dijalog sa svim prečicama i opisom; prikazati ih u prvoj upotrebi.
- **Očekivana korist:** Brži rad i manja obuka novih korisnika.
- **Prioritet:** P2
- **Složenost:** mala (S)

#### P2-10 — Backup je skriven u Podešavanjima i bez redovnog podsećanja

- **Ekran/funkcija:** `Podešavanja → Podaci` (`index.html:250-255`, `storage/backups.js:4-11`, `js/app.js:64-65`).
- **Trenutno stanje:** Automatski backup (bez fotografija) se pravi periodično u IndexedDB; ručni download backup-a i restore su u tabu `Podaci`; status poslednjeg backup-a je samo tamo; nema vidljivog upozorenja na dashboardu ako backup-fajl nije preuzet na spoljni medij.
- **UX problem:** Korisnik može misliti da je „backup“ siguran na disku iako je i on u istom browser profilu; nema podsećanja da se kopija preuzme spolja, posebno pre reinstalacije.
- **Predloženo rešenje:** Na dashboardu mali status „Poslednji spoljni backup: nikad / datum“ ili podsećanje nakon 7 dana; u Podešavanjima jasno razdvojiti „lokalni automatski backup“ od „preuzmi na USB/disk“; dodati dugme „Preuzmi backup“ u glavni meni.
- **Očekivana korist:** Manji rizik gubitka cele baze; jasnija svest o backup-u.
- **Prioritet:** P2
- **Složenost:** mala (S)

#### P2-11 — Tehnički žargon u interfejsu

- **Ekran/funkcija:** `Podešavanja → Servis/ Izgled`, `index.html:210`, `index.html:240`, `settings/settings-model.js`, `settings/theme-model.js`.
- **Trenutno stanje:** „Vrati podrazumevani (js/logo.png)“, „potpis: slika 512 × 256“, „DPAPI“, „IndexedDB“, „SHA-256“ u backup/iPad opisima i sl. mešaju se sa svakodnevnim jezikom.
- **UX problem:** Nije blokada, ali odvlači pažnju netehničkom korisniku i stvara osećaj komplikovanosti.
- **Predloženo rešenje:** Tehničke detalje zadržati u napomenama/tooltip-ovima; glavni tekst pojednostaviti (npr. „Vrati podrazumevani logo“, „Automatski backup (bez fotografija) — čuva se lokalno u pregledaču“).
- **Očekivana korist:** Pristupačnost i manje osećaja „softvera za programere“.
- **Prioritet:** P2
- **Složenost:** mala (S)

### P3 — Nizak prioritet

#### P3-01 — Tri izgleda stvaraju nekonzistentne mogućnosti

- **Ekran/funkcija:** `Podešavanja → Izgled`, `look-linear.css:11`, `look-classic.css`.
- **Trenutno stanje:** Modern/Linear/Classic menjaju ne samo boje/oblike već i gustinu; `#dBento` postoji samo u Linear, a klasični izgled menja header dijaloga itd.
- **UX problem:** Korisnik ne razume zašto se funkcionalnost/izgled menja; održavanje tri stila otežava konzistentnost.
- **Predloženo rešenje:** Zadržati Modern kao primarni; Linear i Classic tretirati kao „naprednu temu“ uz kratko objašnjenje šta se menja; dugoročno konsolidovati u dve varijante ili ujednačiti mogućnosti.
- **Očekivana korist:** Konzistentno iskustvo, manje iznenađenja.
- **Prioritet:** P3
- **Složenost:** mala/srednja (S/M)

#### P3-02 — Toast poruke prekrivaju donji deo ekrana

- **Ekran/funkcija:** `#toast` (`style.css:250-252`), primećeno u screenshotovima 08/14/15.
- **Trenutno stanje:** Toast je fiksiran na `bottom:44px` centralno i prekriva deo forme/statusne trake; kod dužih poruka ili na malim ekranima može sakriti akcione redove.
- **UX problem:** Kratkotrajno ometanje i prekrivanje najvažnijih akcija/sadržaja.
- **Predloženo rešenje:** Pomeriti iznad statusne trake desno ili u gornji desni ugao, sa `aria-live` i queue-om; ne prekrivati sticky footer dijaloga.
- **Očekivana korist:** Manje vizuelnog ometanja.
- **Prioritet:** P3
- **Složenost:** mala (S)

#### P3-03 — Autocomplete panel prekriva susedna polja

- **Ekran/funkcija:** `.ac` (`style.css:73`, `ui/autocomplete.js:3-10`).
- **Trenutno stanje:** Kod unosa mesta/modela/korisnika lista se otvara preko polja ispod; u screenshotovima 15/16 prekriva značajan deo forme dok je otvorena. To je normalno za dropdown, ali lista zna da bude dugačka (do 8-10 stavki) i bez skraćivanja.
- **UX problem:** Korisnik ne vidi polja ispod dok bira; na malom ekranu može da zakloni dugme.
- **Predloženo rešenje:** Na manjim visinama ograničiti listu na 5–6 stavki sa skrolom; na fokus pokazivati samo relevantne kolone; zatvaranje na `Esc` već postoji.
- **Očekivana korist:** Manje prekrivanja, lakše skeniranje forme.
- **Prioritet:** P3
- **Složenost:** mala (S)

#### P3-04 — Statistika nema vremenski filter

- **Ekran/funkcija:** `ui/statistics.js:3-15`, `#dStat`.
- **Trenutno stanje:** Sve agregacije su za celu arhivu; prikazuje se „ovaj mesec“ samo kao jedan KPI, ali nema filtera „ovaj mesec / ova godina / period“.
- **UX problem:** Kod dugogodišnje arhive statistika je manje korisna za tekuće poslovanje.
- **Predloženo rešenje:** Dodati brzi filter perioda (mesec/kvartal/godina/sve) koji utiče na sve sekcije.
- **Očekivana korist:** Relevantniji uvidi za upravljanje servisom.
- **Prioritet:** P3
- **Složenost:** mala/srednja (S/M)

---

## 8. Spisak funkcija koje nedostaju (sa kritičkom procenom)

| Funkcija | Vrednost | Učestalost | Ušteda / efekat | Rešava problem? | Preporuka | Složenost |
|---|---|---|---|---|---|---|
| **Vidljiv Camera status + red čekanja u Ekspertizi** | Visoka | Svaki rad sa telefonom | Sprečava izgubljene/nedodeljene fotografije, uklanja prelazak u Bridge GUI | Da (P1-01) | **Uraditi prvo** | M/L |
| **Autosave nacrta novog naloga / pravi status** | Visoka | Svaki prijem | Sprečava gubitak unosa | Da (P0-01) | **Uraditi odmah** | S/M |
| **Potvrda/undo brisanja fotografija** | Visoka | Povremeno | Sprečava trajni gubitak dokaza | Da (P0-02) | **Uraditi odmah** | S |
| **Oznake obaveznih polja + inline greške** | Visoka | Svaki unos | Manje pokušaja i grešaka | Da (P1-02) | **Uraditi odmah** | S/M |
| **Status dokumenata po nalogu na dashboardu** | Visoka | Veći deo dana | Uklanja otvaranje modala za proveru šta fali | Da (P2-02) | Uraditi u fazi 2 | S |
| **Nedavno otvoreni / zakačeni nalozi** | Srednja | Više puta dnevno | Brži povratak na tekuće poslove | Da (P2-03/04) | Uraditi u fazi 2 | S |
| **Brzi filteri: kasni, u garanciji, moji, čeka preuzimanje** (neki već postoje) | Srednja/visoka | Svaki dan | Brži trijaž | Delimično (postoje 6 filtera, nedostaju garancija/moji) | Proširiti postojeće | S |
| **Istorija kupca (prethodni nalozi, modeli, ishodi)** | Visoka | Pri ponovnoj reklamaciji | Brži unos, bolja dijagnostika ponavljanja | Da (P2-04) | Uraditi u fazi 2 | M |
| **Novi nalog za istog kupca sa više kopiranih polja** | Srednja | Često | Manje kucanja | Delimično (postoji ikona, kopira 2 polja) | Poboljšati postojeće | S |
| **Upozorenje na nepotpune podatke pre izvoza** | Visoka | Svaki izvoz | Manje nepotpunih dokumenata | Da (P2-07) | Uraditi u fazi 1/2 | S/M |
| **Pregled PDF/Word pre preuzimanja/štampe** | Srednja | Povremeno | Smanjuje greške u dokumentu | Delimično | Razmotriti u fazi 3 | M/L |
| **Galerija fotografija sa zoom-om i metapodacima** | Srednja/visoka | Uz svaki nalog sa slikama | Brža kontrola kvaliteta i izvora | Da (P1-08) | Uraditi u fazi 2 | M |
| **Status naloga (Novo/U radu/Čeka delove/Završeno/Otkazano)** | Srednja | Svaki dan | Bolji pregled toka, ali uvodi dodatnu disciplinu | Delimično (sada done/closed) | Pažljivo u fazi 3; ne pretrpati | M |
| **Evidencija izmena (ko, kada, šta)** | Srednja | Retko/za reviziju | Poverenje i odgovornost | Ne za svakodnevni rad | Odložiti; uvesti samo ako poslovno potrebno | M/L |
| **Dupliranje naloga (kopija svih podataka)** | Srednja | Povremeno | Brži unos sličnih reklamacija | Delimično (postoji kopiranje kupca) | Uvesti kao „Dupliraj nalog“ sa izborom šta se kopira | M |
| **Pregled svih dokumenata/fotografija jednog naloga na jednom ekranu** | Srednja | Često | Manje otvaranja pojedinačnih dokumenata | Delimično (modal postoji) | Doraditi modal, ne praviti novi ekran | S/M |
| **Prečice — pregled i pomoć** | Srednja | Za iskusne | Brži rad | Da (P2-09) | Uraditi u fazi 1 | S |
| **Podsećanje na spoljni backup** | Srednja/visoka | Periodično | Sprečava gubitak cele arhive | Da (P2-10) | Uraditi u fazi 2 | S |
| **Automatsko popunjavanje kupca po telefonu/emailu** | Srednja | Često | Manje kucanja | Delimično | Poboljšati postojeći autocomplete | S |
| **Grupne operacije nad nalozima** | Niska/srednja | Retko | Ušteda pri masovnom izvozu | Delimično (batch PDF već postoji) | Ne razvijati šire bez potrebe | M |
| **Dashboard statistika/KPI iznad liste** | Niska/srednja | Svaki dan | Bolji pregled, ali već postoji `Statistika` i Linear bento | Ne rešava bolan problem | Ne dodavati u Modern; zadržati Linear bento opciju | S |

**Kritički stav:** Ne dodavati CRM, finansije, magacin ni opšte „poslovne“ module. Ekspertiza treba da ostane alat za brz rad sa reklamacijama; najveća vrednost je u zaštiti postojećeg toka, vidljivosti Camera sistema i smanjenju ponovnog unosa.

---

## 9. Predlozi za pojednostavljenje

1. **Smanjiti administraciju iz svakodnevnog toka:** tab `Dokumenti` u Podešavanjima premestiti u „Napredno“ i sakriti iza eksplicitnog otvaranja; na glavnom `Podešavanja` zadržati Servis, Izgled, Prodavci, Granice, Podaci.
2. **Ujednačiti čuvanje:** ili sve u Podešavanjima automatski (sa indikatorom „Sačuvano“) ili sve na `Sačuvaj`; trenutno „Prodavci se čuvaju odmah, ostalo ne“ je izuzetak koji se lako zaboravi.
3. **Ukloniti lažnu informaciju:** statusna traka mora govoriti istinu (P0-01); takođe ukloniti ili preformulisati tehničke detalje tipa „Vrati podrazumevani (js/logo.png)“.
4. **Smajiti šum u formi:** vratiti naslove sekcija u kompaktnom obliku; Revers i Opravdana ne treba da otvaraju Elektrolit automatski; `Provere` na malim ekranima sažeti u jedan red.
5. **Pojednostaviti izbor dokumenta:** u modalu prikazati 4 kartice sa jasnim opisom i stanjem („nema / u izradi / završeno“), a ne „već postoji“ poruku na kartici koja je i dalje klikabilna; „već postoji“ pretvoriti u „Pogledaj postojeći“ + „Napravi novi“.
6. **Smanjiti broj ikona bez značenja:** u modalu naloga zadržati 4 akcije ali sa tekstualnim labelama u širem modalu ili u overflow meniju; opasne akcije odvojiti.
7. **Modernizovati izbor izgleda:** umesto tri potpuno različita stila koji skrivaju funkcionalnosti, zadržati Modern + Linear (ili Modern + kompaktni), a „Classic“ ukloniti ili sakriti kao nasleđe.

---

## 10. Prioritetizovana lista poboljšanja

| Rang | Promena | Povezani problem | Uticaj | Složenost |
|---:|---|---|---|---|
| 1 | **Pravi autosave novog naloga + tačan status nacrta** | P0-01 | Visok — sprečava gubitak celog prijema | S/M |
| 2 | **Potvrda/undo za brisanje fotografije + jasno poreklo brisanja** | P0-02 | Visok — čuva dokazni materijal | S |
| 3 | **Vidljiv Camera status i upozorenja u zaglavlju/sekciji Fotografije** | P1-01 | Visok — Camera postaje predvidiva | M/L |
| 4 | **Obavezna polja, format datuma i inline poruke grešaka** | P1-02, P2-07 | Visok — manje grešaka u unosu i izvozu | M |
| 5 | **Siguran izlazak iz nes sačuvanog naloga (3 opcije) + zaštita od Uvezi preko Dokumenti** | P0-01, P1-03 | Visok — sprečava slučajan gubitak unosa | S/M |
| 6 | **Vratiti kompaktne naslove sekcija, preimenovati „Nalaz“ u „Odluka“ za Opravdanu, ne otvarati Elektrolit na Reversu automatski** | P1-04, P1-05 | Visok — bolja orijentacija i kraća forma | S |
| 7 | **Jasniji modal naloga: opisi tipova dokumenata, status umesto „već postoji“, tekstualne akcije** | P1-05, P1-06 | Visok — manje pogrešnih dokumenata i straha od akcija | S/M |
| 8 | **Prilagođavanje 800–1000 px: redovi naloga, Dokumenti, tip dokumenta, Provere** | P1-07 | Visok — realni prozori i manji ekrani | M |
| 9 | **Galerija fotografija sa izvorom, zoom-om i upozorenjem za ručni upload** | P1-08 | Srednji/visok — pouzdanost dokaza | M |
| 10 | **Poboljšati diagram pregleda: status dokumenata po nalogu, filteri sa labelom, pretraga kupca od 1–2 naloga** | P2-02, P2-03, P2-04 | Srednji — brži pregled i manje kucanja | S/M |

Sledeći talas (posle prvih 10): Podešavanja restructure (P2-01), prvo pokretanje „Preskoči“ (P2-06), kontrast (P2-08), prečice/help (P2-09), backup vidljivost (P2-10), zaštita šablona (P1-09), historija filteri (P2-05), ostalo iz P3.

---

## 11. Predlog novog rasporeda navigacije

**Ne treba menjadi osnovnu arhitekturu** (Dashboard → Nalog → Dokumenti) jer je ona logična i odgovara poslovnom toku. Predlog je **dopuna i čišćenje**, ne novi meni.

### Predložena mapa

```text
GLAVNA NAVIGACIJA (levo)
├─ 🏠 Radni nalozi (dashboard)
│   ├─ pretraga + jasno dugme Filteri/Sortiraj (sa aktivnim filterima)
│   ├─ brzi filteri (Svi / Otvoreni / Čeka preuzimanje / Završeni / Opravdani / Neopravdani + U garanciji / Moji)
│   └─ red naloga + status dokumenata (R E I O)
│
├─ (kontekstualno, samo u formi — zadržati)
│   ├─ Predmet
│   ├─ Testiranje
│   ├─ Elektrolit
│   ├─ Revers / Nalaz (ili Odluka za Opravdanu)
│   └─ Fotografije
│
└─ donji blok
    ├─ Dokumenti (arhiva; bolji filteri, bezbedno brisanje)
    ├─ Statistika (filter perioda)
    ├─ Podešavanja (servis / izgled / prodavci / granice / podaci; Dokumenti → Napredno)
    └─ Pomoć i prečice (?)
```

### Top bar forme (novi kontekstualni sloj)

```text
[Tip dokumenta: Ekspertiza ▾]   Nalog 13-26 · TEST KUPAC · Otvoren   [● Kamera: povezana · 2 foto čekaju]   [Sačuvaj] [Word] [Izvezi PDF]
```

- Uvek vidljiv **tekstualni** naziv tipa dokumenta (i na 800 px).
- Uvek vidljiv **broj naloga + kupac + status** (sada je broj u polju, a status/alerti su razbacani).
- **Kamera pill** (klik → popover sa statusom Bridge-a, telefona, aktivnog targeta, reda čekanja i greškama).
- **Tačan indikator čuvanja:** „Sačuvano“ / „Nesačuvano — sačuvajte nacrt“ (ne lažno vreme).

### Promene u odnosu na sada

| Sada | Predlog | Zašto |
|---|---|---|
| `Tip dokumenta` se skraćuje na ikonu na <1000 px | Uvek tekstualni naziv (može skraćeno) | Korisnik mora da zna šta popunjava |
| Leva nav u formi ima `Nalaz` i za Opravdanu | Za `OPRAVDANA` labela `Odluka` | Terminologija odgovara sadržaju |
| Nema Camera statusa | Pill u top baru + detalji u popoveru | Camera postaje deo aplikacije |
| `Provere` desno, na malim ekranima ispod forme | Sticky sažetak „Provere (2)“ na ≤900 px, klik otvara panel | Validacija vidljiva tokom rada |
| `Dokumenti` kao široka tabela | Kartice na ≤900 px + filteri tip/datum | Čitljivost i manje grešaka |
| Podešavanja jedan veliki dijalog | Tabovi ostaju, ali `Dokumenti` u „Napredno“ i pretraga polja | Manje preopterećenja |

---

## 12. Predlog optimalnog korisničkog toka za najčešće zadatke

### A — Prijem akumulatora (cilj: 3 klika, bez gubitka unosa)

1. `Novi nalog` → forma sa istaknutim obaveznim poljima (`Korisnik`, `Model`) i jasnim formatom datuma; unos kupca sa predlozima iz istorije (već od 1–2 naloga), model iz baze automatski popunjava specifikaciju.
2. Umesto samo `Sačuvaj nalog`, primarno dugme **`Sačuvaj i otvori revers`** (i sekundarno `Sačuvaj` / `Sačuvaj i ostani`) → čuva nalog i odmah otvara Revers (bez dashboard međukoraka i modala).
3. Revers forma bez otvorenog Elektrolita, sa vidljivim naslovom „Revers“; eventualno popuniti komentar/zamenu/auta; klik `Izvezi PDF` (ili `Ctrl+Shift+P`).
- **Rezultat:** 3 klika do PDF-a, autosave nacrta ako prekinete, nema gubitka unosa.

### B — Ekspertiza (cilj: 3 klika + automatski tekst)

1. Dashboard: pretraga (ili `/`) → klik reda.
2. Modal: jasno opisana kartica `Ekspertiza` („Nalaz o reklamaciji“) → klik.
3. Unos merenja; fokus automatski na prvo prazno polje; desni `Provere` odmah pokazuje crveno/zeleno; klik `Automatski tekst` (po potrebi `Šabloni` sa potvrdom pre zamene) → `Izvezi PDF` (ili `Word`).
4. Ako Camera radi: u top baru pill pokazuje „Kamera: povezana · nalog 13-26“; dolazne fotografije se pojavljuju u sekciji sa oznakom `Telefon`; nikakav prelazak u drugu aplikaciju nije potreban.
- **Rezultat:** 3 klika + automatski tekst; korisnik uvek zna da li je telefon povezan i da li dokument ima merenja.

### C — Opravdana reklamacija (cilj: odluka je prva, ne skrivena)

1. Dashboard → red naloga.
2. Modal → `Opravdana reklamacija` (opis „Dokument o uvaženoj reklamaciji“).
3. Forma: **odluka na vrhu** (radio + izbor ćelije) i obavezna polja jasno označena; ako je izabrana ćelija, odluka se popunjava automatski; `Izvezi PDF`/`Word`.
- **Rezultat:** 3 klika + odluka; nema skrivenog zahteva za odluku.

### D — Servisni izveštaj (cilj: jasna razlika od Ekspertize)

1. Dashboard → red naloga → modal sa opisom: „Servisni izveštaj — servisna dokumentacija; Ekspertiza — nalaz o reklamaciji“.
2. Ako već postoji Ekspertiza, kartica prikazuje `Postoji: Ekspertiza` + dve jasne akcije `Pogledaj` / `Napravi novi izveštaj` (umesto „već postoji“ na klikabilnoj kartici).
3. Ista forma i automatika; `Izvezi PDF`/`Word`; ako je izabran nepotpun set, prikazati checklist pre izvoza.

### E — Naknadna izmena (cilj: jasno šta se menja)

1. Dashboard pretraga → red naloga.
2. U modalu **dve jasne akcije sa tekstom:** `Izmeni podatke naloga` (ikona + labela) i `Novi nalog za istog kupca`.
3. Ako se menja nalog: forma `NALOG` sa istim obaveznim oznakama; posle `Sačuvaj` direktno nazad u izbor dokumenta; ako je broj promenjen, kratka poruka „Broj naloga promenjen; fotografije su premeštene“.
4. Za dokument: otvoriti dokument, izmeniti, `Izvezi PDF`/`Word`; pre izvoza checklist ako su ključna polja prazna; Camera status u top baru i oznaka izvora na fotografijama.
- **Rezultat:** 3 klika za dokument, 4–5 za osnovne podatke; nema slučajnog gubitka podataka.

---

## 13. Predlog faza budućeg UX unapređenja

### Faza 1 — Zaštita podataka i osnovna jasnoća (1–3 dana, mali rizik)

- P0-01: autosave nacrta novog naloga ili tačan status + `beforeunload`/3-opcije izlazak.
- P0-02: potvrda/undo za brisanje fotografije; jasniji tekst opisa fotografija.
- P1-02: obavezna polja, `*`/`aria-required`, inline greške, format datuma.
- P1-03: siguran izlazak iz NALOG i zaštita `Uvezi` preko Dokumenata.
- P1-09: potvrda kod primene šablona.
- P1-04: vidljivi naslovi sekcija na desktopu, „Odluka“ za Opravdanu, ne otvarati Elektrolit automatski.
- P2-06: jasniji „Preskoči“ u wizardu.
- P2-09: `?` pregled prečica.

**Izlazni kriterijum:** nijedan unos se ne gubi slučajnim izlaskom; korisnik vidi koja su polja obavezna pre klika; nijedna fotografija se ne briše bez potvrde/undo-a; forma ima jasne naslove.

### Faza 2 — Vidljivost Camera sistema i efikasnost dnevnog rada (1–2 nedelje)

- P1-01: Camera status pill/top bar, popover, toast za greške/NACK, aktivan target/nalog, red čekanja u Ekspertizi.
- P1-05/P1-06: jasniji modal naloga (opisi, status, tekstualne akcije, bezbedno brisanje).
- P2-02: status dokumenata po nalogu na dashboardu.
- P2-03/P2-04: vidljivi filteri/sort, default hitnost ili pamćenje, bolji predlozi kupca i „Novi nalog za istog kupca“.
- P2-10: vidljiv status spoljnog backup-a/podsećanje.
- P1-07: responsive 800–1000 px (dashboard, Dokumenti, top bar, Provere).
- P1-08: galerija/zoom/izvor fotografija.

**Izlazni kriterijum:** korisnik na svakom ekranu zna da li je Camera povezana i u koji nalog idu fotografije; dashboard pokazuje šta je urađeno po nalogu; rad na 800–1000 px je čitljiv bez gubljenja kolona.

### Faza 3 — Dublja ergonomija i poverenje (2–4 nedelje)

- P2-01: restruktuiranje Podešavanja, pretraga polja dokumenata, ujednačeno čuvanje, potvrda izlaska.
- P2-05: filteri i sigurnije brisanje u Dokumentima, kartice na malim ekranima.
- P2-07: checklist pre izvoza (nepotpuni podaci, bez blokiranja gde nije opravdano).
- P2-08: kontrast i veličina sitnog teksta; opcija povećanja fonta.
- P2-11: čišćenje tehničkog žargona.
- P3-01 do P3-04: konzistentnost izgleda, toast pozicija, autocomplete visina, filter perioda u statistici.
- Opciono: pregled dokumenta pre preuzimanja, istorija izmena, statusi naloga — samo ako se pokaže stvarna poslovna potreba.

**Izlazni kriterijum:** administracija ne ometa svakodnevni rad; svi tekstovi su čitljivi; izvoz ne prolazi sa očigledno nepotpunim dokumentom bez upozorenja; postojeći brzi tok je sačuvan.

---

## 14. Prvi korisnik — da li bi mogao intuitivno?

**Odgovor: delimično, ali ne bez pomoći.** Korisnik bi verovatno uspeo da završi osnovni tok, ali bi se zaustavljao na sledećim tačkama:

1. **Novi nalog:** video bi prazna polja ali ne i koja su obavezna; uneo bi podatke i možda pogrešio format datuma (`ddmmgg`); statusna traka bi mu rekla da je nacrt sačuvan iako nije — ako zatvori prozor, gubi unos.
2. **Nakon čuvanja naloga:** modal sa 4 velike kartice je jasan, ali ako je nalog već imao Ekspertizu, video bi „već postoji: Ekspertiza“ i ne bi znao sme li da klikne; ne bi znao razliku između Ekspertize i Servisnog izveštaja.
3. **Revers:** na širokom ekranu ne bi video naslov „Revers“, video bi otvoren Elektrolit sa 12 polja i pomislio da mora i to da popuni; „Komentar“ bi mu delovao kao deo Elektrolita.
4. **Ekspertiza:** video bi mnogo polja ali bi mu desni `Provere` pomogao; ne bi znao da je `Automatski tekst` najbrži put; ako je u manjem prozoru, `Provere` bi bio ispod forme.
5. **Opravdana:** ne bi znao da je odluka obavezna dok ne klikne izvoz; leva stavka „Nalaz“ bi ga zbunila.
6. **Camera:** ne bi znao da li je telefon povezan, da li fotografija stiže, u koji nalog ide, niti šta da radi ako ne stigne — u Ekspertizi nema ni jedne poruke o tome.
7. **Fotografije:** slučajno bi kliknuo × na thumbnailu i trajno izgubio sliku; ne bi znao da ručna fotografija bude smanjena na 1600 px, dok Camera čuva original.

**Kako to popraviti:** Faza 1 rešava tačke 1, 3, 4, 5 i deo 7; Faza 2 rešava 2, 6 i 7 do kraja. Bez Faze 1 korisnik može da izgubi podatke, bez Faze 2 Camera ostaje „nevidljiva“ i najveći deo prednosti integracije se ne oseća u svakodnevnom radu.

---

## 15. Šta je dobro rešeno i ne treba dirati

- **Model „nalog → dokumenti“** sa jednim unosom osnovnih podataka i automatskim prenosom u Revers/Ekspertizu/Izveštaj/Opravdanu — ovo je najbolja odluka u aplikaciji i treba je sačuvati.
- **Automatski proračuni** (C20/Peukert, gubitak mase, eksploatacija, struja testa iz A EN) i **automatski tekst** — direktna ušteda vremena i manje računskih grešaka.
- **Live `Provere`** — brza povratna informacija; treba je samo približiti i na malim ekranima.
- **Pretraga dashboarda i filteri sa brojačima** — dobri za brz trijaž; treba samo vidljivija kontrola filtera.
- **Boje i hijerarhija statusa na dashboardu** — odmah pokazuju šta je hitno; zadržati.
- **Prečice i `Enter` navigacija** — dobra osnova za iskusne; treba ih samo učiniti otkrivenim.
- **Backup/restore sa potvrdama i batch PDF** — solidna zaštita i udobnost; zadržati i učiniti vidljivijim.
- **Dijalog izbora dokumenta** kao centralno mesto za dokumente naloga — dobra ideja; treba samo jasniji status i tekstualne akcije.

---

## 16. 10 najvažnijih promena koje bi najviše unapredile svakodnevno korišćenje

1. **Uvesti pravi autosave nacrta novog naloga (ili ukloniti lažni „Nacrt sačuvan“) i zaštititi izlazak sa tri opcije.** (P0-01, P1-03)
2. **Zaštititi brisanje fotografija potvrdom/undo-om i jasno označiti šta se briše.** (P0-02)
3. **Prikazati Camera status u samoj Ekspertizi** — Bridge/telefon/target/pending/greške kao pill u zaglavlju i panel u sekciji Fotografije. (P1-01)
4. **Označiti obavezna polja, objasniti format datuma i prikazati konkretne greške uz polje.** (P1-02)
5. **Vratiti kompaktne naslove sekcija u formi na desktopu; preimenovati „Nalaz“ u „Odluka“ za Opravdanu; ne otvarati Elektrolit automatski na Reversu.** (P1-04)
6. **Jasnije objasniti tipove dokumenata i zameniti „već postoji“ konfuziju jasnim statusom i akcijama u modalu naloga.** (P1-05)
7. **Dati tekstualne akcije/veće mete u modalu naloga i odvojiti opasno brisanje od svakodnevnih ikona.** (P1-06)
8. **Popraviti prikaz na 800–1000 px:** dashboard redove, Dokumente, tip dokumenta i `Provere` (sticky sažetak). (P1-07)
9. **Poboljšati fotografije:** veći pregled/zoom, izvor i vreme, upozorenje za ručni upload i lakši pristup backup-u sa fotografijama. (P1-08)
10. **Dodati status dokumenata po nalogu na dashboard i bolje filtere/predloge kupca** — da se na prvi pogled vidi šta fali i da se redovan kupac prepozna bez ponovnog kucanja. (P2-02, P2-03, P2-04)

---

## Appendix — konkretne reference i dokazi

### Ključni fajlovi i linije

| Nalaz | Reference |
|---|---|
| Dashboard, red naloga, izbor dokumenta | `index.html:88-100`, `ui/dashboard.js:43-59`, `ui/dashboard.js:106-123`, `ui/dashboard.js:154-173` |
| Forma, polja, sekcije | `index.html:104-193`, `ui/form.js:16-17`, `ui/form.js:152-178` |
| Sakriveni naslovi / responsive / boje | `style.css:7`, `style.css:115-125`, `style.css:250-284`, `style.css:303-334`, `style.css:368-400`, `style.css:420` |
| Autosave / status | `ui/form.js:168-169`, `js/app.js:61`, `index.html:195` |
| Validacija / izvoz | `documents/exporter.js:4-7`, `documents/exporter.js:23-25`, `orders/order-rules.js:30-33`, `pdf/pdf-export.js:24-28`, `documents/word-export.js:4-8` |
| Fotografije | `ui/photos.js:27-46`, `index.html:186-188` |
| Camera sync / state | `ui/camera.js:61-107`, `ui/camera.js:130-228`, `ui/camera.js:333-475`, `ui/camera.js:521-593`, `js/app.js:63` |
| Istorija / Dokumenti | `ui/history.js:3-24`, `index.html:276-277`, `style.css:208` |
| Podešavanja / wizard | `index.html:198-272`, `ui/settings.js:40-50`, `settings/settings-model.js:8-59`, `ui/app.js:54-55` |
| Prečice i tastatura | `js/app.js:4-16`, `ui/shortcuts.js:66-111`, `ui/form.js:188` |
| Analizator / automatski tekst | `ui/form.js:112-157`, `testing/analyzer.js:4-45` |
| Backup / restore | `storage/backups.js:4-11`, `js/app.js:64-65`, `index.html:250-255` |
| Dokumenti i batch PDF | `documents/batch-export.js:13-46`, `documents/excel.js:3-18` |
| Default podešavanja / tema | `settings/settings-model.js:41-57`, `settings/theme-model.js:3-18`, `look-linear.css:11`, `look-classic.css` |

### Izmereni runtime podaci (sintetički fixture)

- Viewport-i: 1920×1080, 1366×900, 1024×768, 800×600, DPR 1.
- Dashboard na 1366×900: 12 naloga, 6 filter chipova sa brojačima; bez horizontalnog overflow-a (`document/body scrollWidth = clientWidth`).
- Novi nalog: 18 vidljivih polja; obavezna po `saveNalog`: `f_id_br`, `f_korisnik`, `f_model`, `f_d_prijem`; `f_id_br` i `f_d_prijem` unapređeni.
- Forma Ekspertize: 5 vidljivih sekcija u DOM-u (`sec-1`, `sec-test`, `sec-el`, `sec-nalaz`, `sec-photo`), visina `#form` ≈ 978 px na 1366×900.
- Podešavanja: 6 tabova; u testu `Dokumenti` 129 kontrola (uključujući ~119 tekstualnih polja u 6 grupa), `Servis` 17, `Granice` 15, `Izgled` 17, `Podaci` 14.
- Dijalog Dokumenti na 800×600: `766×552`; uočeno preklapanje kolona u screenshotu `20-history-800`.
- Na 800×600 dashboard: redovi zadržavaju 9 kolona i skraćuju vrednosti (screenshot `10-dashboard-800`).
- Na 800×600 forma: `Tip dokumenta` je bez teksta (samo ikona + strelica), `Provere` nije uz formu (CSS prelazak na jednu kolonu na ≤900 px).
- Runtimom potvrđeni tokovi: `Novi nalog` → `Sačuvaj nalog` → modal sa 4 dokumenta; `Podešavanja` tabovi; `Dokumenti` grupisanje; `štikliraj ćeliju` automatski postavlja `Kratak spoj ćelije`; `/` fokusira pretragu; `Ctrl+Alt+N` otvara `NALOG`.

### Napomena o dokazima

Snimci ekrana korišćeni tokom audita su privremeni i nisu deo Git repozitorijuma (nalaze se u `%TEMP%\opencode\ux-audit-shots`). Audit dokument je jedini novi fajl u radnom prostoru i nije commit-ovan.
