# Phase 0 — ručne provere (gde automatizacija nije moguća ili nije pouzdana)

Ove provere dopunjuju automatizovane karakterizacione testove (`tests/characterization/`), zlatne izlaze
(`tests/golden/`) i benchmark (`tests/bench/`). Phase 0 ne menja proizvodnu logiku; cilj ručnih provera je da se
zabeleži postojeće ponašanje u realnom browseru (dijalozi, clipboard, mail klijent, fajl sistem, offline).

Pokretanje: `x.bat` (proizvodna aplikacija na `http://127.0.0.1:8080/`) ili `x.bat bench` (benchmark na
`http://localhost:8080/tests/bench/benchmark.html`, izolovan origin; ne dira podatke sa 127.0.0.1).
Za ručne provere koristiti isključivo sintetičke podatke iz `tests/fixtures/data/` (seed kroz benchmark stranicu ili
ručno kreirane izmišljene naloge). Nikada ne unositi stvarne podatke kupaca niti kopirati proizvodnu bazu.

## 1. Štampa / „Sačuvaj kao PDF“ (GeneratorPDF.print ruta)

Automatizacija ne može da potvrdi OS/browser dijalog štampe; golden čuva tačan print-ready HTML koji aplikacija
predaje skrivenom iframe-u (`tests/golden/outputs/small/pdf-print-*.print.html`).

1. Otvoriti nalog `1-24`, dokument `EKSPERTIZA` (benchmark fixture `small`), kliknuti **Izvezi PDF** (ili Ctrl+Shift+P).
2. U dijalogu štampe proveriti: zaglavlje sa logom i podacima servisa, naslov dokumenta, sadržaj ekspertize,
   podnožje sa `EKSPERTIZA 1-24 | Strana X / Y`, A4 margine, fontove, boje (print-color-adjust).
3. Izabrati „Sačuvaj kao PDF“ i sačuvati; otvoriti PDF i proveriti broj strana, prelome i da nema odsečenog teksta.
4. Ponoviti za `3-25` / `SERVISNI IZVEŠTAJ`, `4-25` / `OPRAVDANA` (naslov „Opravdana reklamacija“, odluka),
   `2-24` / `REVERS` (PDF-only) i ekspertizu sa fotografijama (`12-26`, ako fikstura ima 2 PNG fotografije) —
   proveriti da fotografije idu na posebnu stranu i da se štampaju.
5. Uporediti vizuelno sa odgovarajućim `pdf-print-*.print.html` iz golden izlaza (otvoriti fajl u browseru).
6. Zabeležiti: browser/verzija, OS štampač/PDF drajver, da li je izgled isti; stvarni PDF iz dijaloga zavisi od
   browsera i nije bajt-identičan golden-u (PDF generator za batch je druga ruta, vektorska).

Napomena: `exportDoc` pri `noSave=true` prikazuje toast „PDF je napravljen.“ i za DOCX (postojeće ponašanje, nije
ispravljano u Phase 0).

## 2. Batch izvoz u izabrani folder (`showDirectoryPicker`)

Automatizovani testovi i benchmark koriste ZIP fallback jer je izbor foldera interaktivan.

1. Otvoriti Podešavanja → Podaci (dijalog), ostaviti podrazumevani izbor (svi tipovi, bez datuma, bez poništenih).
2. U Chrome/Edge (podrška za File System Access API) kliknuti **Izvezi sve PDF-ove**.
3. Izabrati prazan folder. Proveriti da je zatražena dozvola za pisanje, da se fajlovi upisuju direktno u folder
   (bez ZIP-a), sa bezbednim imenima (`PA.safe` zamenjuje `\\ / : * ? " < > |` i kontrolne znakove donjom crtom) i
   sufiksom ` (2)`, ` (3)` kod sudara imena.
4. Uporediti listu fajlova sa `tests/golden/manifest.json` (`pdf-print-*` i `batch-vector-pdf-zip` struktura).
5. U browseru bez `showDirectoryPicker` (npr. Firefox ili ako je API onemogućen) proveriti da se pravi ZIP
   `PDF-izvoz-YYYY-MM-DD.zip` (kao u golden `batch-vector-pdf-zip`).
6. Proveriti dugme **Prekini** tokom izvoza: status treba da pokaže prekid, a `PA.close()` vraća prethodni prikaz.

## 3. Kopiranje obaveštenja kupcu i mailto

1. Otvoriti `1-24` / `EKSPERTIZA`, kliknuti **Obaveštenje kupcu**.
2. Proveriti podrazumevani ishod u `#mi` i HTML pregled (`#mprev`) — uporediti sa
   `tests/golden/outputs/small/mail-*.html`.
3. Promeniti ishod (`uvazena`, `ispravan`, `neadekvatno`, `ostecenje`) i broj naloga u `#mn`; proveriti da se
   pregled odmah menja.
4. Kliknuti **Kopiraj**: zalepiti u mejl/HTML editor (Ctrl+V) i proveriti da je sačuvano formatiranje (tabela/
   pasusi, boje). U konzoli proveriti da nema greške; ako Clipboard API nije dozvoljen, aplikacija koristi
   `execCommand('copy')` fallback.
5. Kliknuti **Otvori u mejlu** (mailto): proveriti da se otvara podrazumevani mail klijent sa subject-om
   `Obaveštenje o reklamaciji - Radni nalog <broj>`; telo mejla se ne popunjava automatski (postojeće ponašanje).
6. Bez mreže/bez mail klijenta zabeležiti šta browser prikaže.

## 4. Izbor fajlova, fotografije i logo

1. **Uvoz podešavanja** (`#bkIn` → skriveni `#bk_in`): izabrati `tests/golden/outputs/small/settings-default.json`;
   potvrditi dijalog; proveriti toast „Podešavanja su uvezena.“ i da su podešavanja primenjena. Zatim probati
   neispravan JSON i fajl sa `app: "drugo"` — očekivani toast-ovi su u karakterizacionim testovima.
2. **Vrati backup** (`#bkRestore` → `#bkRestoreFile`): izabrati npr.
   `tests/golden/outputs/small/Ekspertiza-v5-backup-2026-12-23.json` (sa fotografijama) i potvrditi. Proveriti
   toast „Backup je vraćen. Aplikacija će se ponovo učitati.“ i da se strana sama reload-uje (~700 ms).
3. **Dodavanje fotografija** u formi dokumenta: izabrati realnu JPEG/PNG sliku (mišem ili drag&drop). Proveriti
   smanjenje na max 1600 px, belu pozadinu, JPEG kvalitet 0.85, prikaz thumbnail-a i brojač; sačuvati dokument,
   reload-ovati stranu i proveriti da se fotografije učitavaju iz IndexedDB (`nalog:<broj>`). Proveriti uklanjanje
   fotografije (×) i brisanje naloga (fotografije se brišu).
4. **Logo u podešavanjima** (`#bLogoPick` → `#s_logo_file`): izabrati PNG/JPEG, proveriti preview (do 512 px) i da
   PDF/DOCX koristi novi logo tek nakon klika **Sačuvaj**; **Podrazumevani logo** vraća `js/logo.png` posle čuvanja.
5. Proveriti ogroman fajl / pogrešan tip fajla (npr. `.txt` za logo): očekivani toast „Slika nije učitana.“ ili
   ignorisanje ne-slika za fotografije (postojeće ponašanje).

## 5. Service worker i offline rad

`sw.js` je mreža-prvo (network-first), keš kao rezerva; instalacija kešira lokalne fajlove i CDN biblioteke.

1. Pokrenuti `x.bat`, pustiti aplikaciju da se učita (sačekati prvi load i registraciju SW).
2. U DevTools → Application → Service Workers proveriti da je SW aktiviran i da `Cache Storage` sadrži
   `ekspertiza-v61-20261224-webview2` (naziv se menja u budućim fazama; proveriti trenutni `sw.js`).
3. Zaustaviti server (Ctrl+C u prozoru `x.bat`) ili u DevTools isključiti mrežu (Offline), pa reload-ovati stranu.
   Očekivano: aplikacija se učitava iz SW keša; postojeći podaci iz IndexedDB su dostupni; dashboard/forma rade.
4. Proveriti da li batch vektorski PDF i DOCX/XLSX rade offline (CDN biblioteke su u SW kešu, ali proveriti
   stvarno ponašanje i zabeležiti eventualne greške — Phase 0 ne menja SW).
5. Ponovo uključiti mrežu i reload-ovati: SW i dalje pokušava mrežu prvo, pa keš.

## 6. Ručna vizuelna i realna provera dokumenata

1. **DOCX**: u realnom browseru kliknuti **Word** za `1-24`/`EKSPERTIZA`, `3-25`/`SERVISNI IZVEŠTAJ`,
   `4-25`/`OPRAVDANA`. Otvoriti u Microsoft Word / LibreOffice i proveriti zaglavlje, tabele, potpis, logo, broj
   strana i da nema „repaired content“ upozorenja. Bajtovi se razlikuju po run-u (random media nazivi/list ID-jevi);
   golden proverava kanonizovane delove (`tests/golden/manifest.json`).
2. **Excel**: kliknuti **Excel** na dashboardu sa podrazumevanim prikazom; otvoriti `.xlsx` u Excelu/LibreOffice,
   proveriti 39 kolona, freeze header, autofilter, format datuma i brojeva, sortiranje. Ponoviti sa uključenim
   pretragom/filterom (redovi prate trenutni prikaz). Ako CDN `xlsx` nije dostupan, aplikacija pravi CSV sa `;` i BOM
   (proveriti u Excelu).
3. **Podešavanja → izvoz**: `#bkOut` sa i bez `#bk_hist`; proveriti dva JSON fajla i ime fajla u browseru (zajednički
   predlog imena `Ekspertiza-podesavanja-YYYY-MM-DD.json`; browser može da doda ` (1)` ili prepiše fajl — zabeležiti).
4. **Backup preuzimanja** (`#bkDownload`, `#bkDownloadPh`): proveriti `Ekspertiza-v5-backup-YYYY-MM-DD.json` i
   `Ekspertiza-v5-backup-bez-fotografija-YYYY-MM-DD.json`; sa velikim fiksturom proveriti vreme i veličinu.
5. **Zatvaranje/reload**: napraviti izmenu u nacrtu dokumenta, reload-ovati stranu i proveriti da nacrt preživi
   (`draft_v3`); zatvoriti browser potpuno i ponovo otvoriti `x.bat` — podaci iz IndexedDB treba da budu tu.

## 7. Stariji podaci / migracija (van automatizacije)

Automatizovani test 05 pokriva migraciju `localStorage` i `ekspertiza-local-v1` fotografija. Ručno se može
proveriti na kopiji profila sa v4 podacima (nikada na originalu): otvoriti aplikaciju, proveriti da su podešavanja,
istorija i fotografije preneti, da su stari `localStorage` ključevi uklonjeni posle potvrđene migracije i da
nepovezani ključevi ostaju. Zabeležiti broj migriranih zapisa iz konzole (`IndexedDB spreman: {...}`).

## 8. Benchmark stranica (ručno)

1. `x.bat bench` otvara `http://localhost:8080/tests/bench/benchmark.html`; proveriti da je origin `localhost`
   (izolovan od `127.0.0.1`), da stranica sama učita `small` fikstur i da je iframe vidljiv.
2. Izabrati scenario / ponavljanja / zagrevanja i kliknuti **Pokreni warm benchmark**; proveriti tabelu rezultata i
   **Preuzmi JSON**.
3. Otvoriti istu stranu na `http://127.0.0.1:8080/tests/bench/benchmark.html` (proizvodni origin): mora da se
   pojavi crveno upozorenje i onemogućeno učitavanje/pokretanje (zaštita proizvodnih podataka).
4. Za zvanične hladne/toplo rezultate sa medijanom/p95 i memorijom koristiti `node tests/bench/run-benchmark.mjs`.

## 9. Launcher i ažuriranje (ručno / GUI)

1. Napraviti privremeni instalacioni folder `Ekspertiza\app` sa sadržajem release ZIP-a i pored kopirati `EkspertizaLauncher.exe` + `launcher.config.json` (vidi `PHASE3-LAUNCHER.md`).
2. Pokrenuti `EkspertizaLauncher.exe` bez argumenata: proveriti GUI (instalirana verzija, status, poslednja provera) i da se podiže server na `http://127.0.0.1:8080/` bez automatskog otvaranja browsera (nijedan prozor/tab se ne otvara). Proveriti da je na stvarnom Windows Desktop folderu (`DesktopDirectory`, uključujući OneDrive redirekciju) napravljena `Ekspertiza.lnk` ako nije postojala, sa targetom na pokrenuti `EkspertizaLauncher.exe`, radnim folderom = folder exe-a i ikonom `app\icon.ico`; ako je već postojala, mora ostati netaknuta. Kliknuti „Otvori aplikaciju“ (ili ručno otvoriti `http://127.0.0.1:8080/`) i proveriti da postojeći IndexedDB podaci na tom originu ostaju. Takođe proveriti da stariji config sa `AutoOpenBrowser: true` i dalje ne otvara browser automatski.
3. Sa lokalnim ažuriranjem (potpisan `latest.json` + `latest.json.sig` + ZIP na test serveru): proveriti prikaz dostupne verzije, automatsko preuzimanje u pozadini, notifikaciju „spremno“, dugme „Odloži“ (ne instalira), zatim „Preuzmi i instaliraj“ uz potvrdu i upozorenje o zatvaranju kartica.
4. Proveriti da nakon instalacije GUI prikazuje novu verziju, da se server ponovo pokreće bez automatskog otvaranja browsera i da se podaci u browseru (nalozi, podešavanja, potpisi, fotografije, backup) vide bez restore-a; kliknuti „Otvori aplikaciju“ ili osvežiti staru karticu (F5).
5. Isključiti internet/update izvor i pokrenuti launcher: stara/instalirana verzija se normalno pokreće.
6. Kliknuti „Vrati prethodnu verziju“ (ili `--rollback`): proveriti vraćanje prethodnih fajlova i očuvanje podataka.
7. Ručno prekinuti instalaciju (zatvoriti proces u toku zamene ili koristiti `--simulate-crash`) i ponovo pokrenuti launcher: proveriti automatski oporavak (vraćanje ili dovršetak) i poruku u statusu/logu.
8. Provera drugog računara: ponoviti proceduru iz `PHASE3-LAUNCHER.md` na čistoj Windows mašini; do tada se ne smatra obavljenom.
