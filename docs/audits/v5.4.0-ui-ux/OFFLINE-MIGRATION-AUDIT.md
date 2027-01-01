# Offline i migracija audit — Ekspertiza v5.4.0

Dokazi: `EVIDENCE/offline-probe.json` (+ `.mjs`), `EVIDENCE/migration-page-1366x768.png`, `sw.js`, `index.html`, `ui/migration.html`, `ui/migration.js`, `launcher/MigrationService.cs`, `launcher/LauncherApp.cs:1203-1225`, testovi `tests/phase3/launcher.test.mjs` (ciljani testovi prošli), `tests/characterization/05-backup-storage.test.mjs`, `tests/phase2/migrations.test.mjs`.

## 1. Offline rad

### 1.1 Metod i rezultat

Pokrenut je audit-only probe (`offline-probe.mjs`) na izolovanom profilu i lokalnom serveru:
- Sačekan je service worker `ready` i popunjen keš.
- Očitana su `performance.getEntriesByType('resource')` imena, `caches.keys()`, sadržaj keša za vendor fajlove i prisustvo globala `docx`, `XLSX`, `saveAs`.

**Rezultati (`offline-probe.json`):**
- `external: []` — **0 eksternih (CDN) zahteva** pri učitavanju aplikacije.
- `resourceCount: 74` — svi resursi sa lokalnog origin-a `http://127.0.0.1:<port>`.
- `swScope: http://127.0.0.1:<port>/`.
- `cacheNames: ["ekspertiza-v68-20270101-v5.4.0-dpi-offline"]`.
- U kešu su prisutni: `/js/vendor_docx.js`, `/js/vendor_FileSaver.min.js`, `/js/vendor_xlsx.full.min.js`.
- Globali: `docx: "object"`, `xlsx: "object"`, `saveAs: "function"` — biblioteke su učitane lokalno.

Dodatno je provereno da **svih 82 unosa** u `ASSETS` iz `sw.js` postoji na disku (`assets 82, missing []`), uključujući `js/jspdf.umd.min.js`, `js/pdf_vector.js`, `js/pdf_fonts.js`, sve `data/`, `documents/`, `storage/`, `ui/` fajlove i vendore. `index.html:6-8` učitava vendore lokalno (`js/vendor_*.js`), više nema unpkg/cdnjs `<script>` tagova.

### 1.2 Strategija keširanja
- `sw.js` je „network-first, cache fallback“ za GET zahteve sa istog origin-a, izuzimajući `/api/` rute (namerno, jer su to lokalni launcher/bridge pozivi koji ne smeju da se keširaju).
- `install` kešira `ASSETS`; `activate` briše stare keševe; navigacioni zahtevi u offline režimu padaju na keširani `index.html`.
- Keš ime sadrži datum/verziju (`v68-20270101-v5.4.0-dpi-offline`) — pri svakoj izmeni treba ga bump-ovati; trenutno je usklađeno sa v5.4.0 worktree izmenama.
- `install` koristi `c.add(u).catch(()=>0)` — tiho ignoriše neuspešan pojedinačni asset. U ovom trenutku nema missing asseta, ali u budućnosti bi build trebalo da validira listu pre release-a (predlog).

### 1.3 Ograničenja / šta nije testirano
- Probe je proverio prisustvo i sadržaj keša i učitane biblioteke, ali **nije** izvršio potpuni „server ugašen / airplane mode → reload strane → izvoz DOCX/PDF/XLSX“ scenario u WebView2 ni u browseru. Fizički offline reload nakon gašenja servera **NIJE TESTIRANO**; postoji `tests/docs/MANUAL-CHECKS.md` §5 kao ručna procedura.
- Offline PDF batch i DOCX/XLSX izvoz u potpunosti bez mreže **NIJE TESTIRANO** u ovom auditu (biblioteke su lokalne i u kešu, pa je očekivano da radi, ali nije izvršeno).
- Launcher offline start sa ugašenim update izvorom je pokriven ciljanim testom „startup update offline: does not block, starts installed app with WebView2“ (prošao); to se odnosi na update, ne na učitavanje same aplikacije.
- `/api/` pozivi (backup agent, camera bridge, migration) su namerno van SW keša; u offline/x.bat režimu backup API nije dostupan i UI prikazuje status (testirano kroz launcher testove; fizički WebView2 offline **NIJE TESTIRANO**).

### 1.4 Zaključak za offline
Trenutna radna kopija je **potpuno samodovoljna po pitanju statičkih resursa**: vendor biblioteke su lokalne i keširane, nema eksternih zahteva, keš je kompletan (82/82). Nema potvrđenih offline defekata; preostaje fizička potvrda offline reload-a i izvoza (navedeno u test gapovima).

## 2. Migracija podataka iz starog browser profila

### 2.1 Kako radi (pregled koda)
- **Detekcija:** `MigrationService.HasLegacyBrowserData()` (`MigrationService.cs:87-124`) pretražuje `%LOCALAPPDATA%` profile:
  - `Microsoft\Edge\User Data`
  - `Google\Chrome\User Data`
  - `Chromium\User Data`
  - `BraveSoftware\Brave-Browser\User Data`
  za profile `Default` i `Profile *`, u `IndexedDB` folderu traži origin direktorijum koji sadrži `127.0.0.1_<port>` ili `localhost_<port>` (port iz launcher config-a, default 8080).
- **Odluka:** `LauncherApp.BuildAppUrl` (`LauncherApp.cs:1203-1225`): ako migracija nije završena i (`explicitMigration` preko `--migration-token` ili `HasLegacyBrowserData()`), URL je `ui/migration.html#target=<token>[&camera=...][&backup=...]`. Inače, ako nema legacy podataka, poziva `MarkCompletedAutomatically("no-legacy-browser-data")` i upisuje `completed.json`.
- **Migraciona stranica (`ui/migration.js`):**
  - bez sesije prikazuje poruku „Otvorite je iz Ekspertize“ (`migration-page-1366x768.png`);
  - source režim (`#source=<token>`): otvara postojeću `ekspertiza-v5` bazu **read-only** u starom pregledaču, čita `podaci`/`fotografije`/`rezervne_kopije`, računa SHA-256 kanonski sortiranog zapisa, prikazuje sažetak (broj zapisa, naloga, dokumenata, fotografija, bajtova, backup-a), pa tek na klik šalje payload na lokalni `/api/migration/upload` sa `X-Migration-Token`; proverava da se SHA-256 odgovora poklapa;
  - target režim (`#target=<token>`): proverava da je WebView2 profil prazan (`stats().keys/photoRecords/backups === 0`), preuzima pending payload sa `/api/migration/download`, proverava SHA-256 bajtova i formata (`format: ekspertiza-webview2-migration, version:1`), `validateSnapshot`, uvozi kroz `EkspertizaDB.importMigrationStores`, ponovo čita i upoređuje SHA-256 i sve brojače; na mismatch vraća prethodno stanje; na kraju šalje `/api/migration/complete` sa `sourceSha256` i sažetkom;
  - `verifyExistingPending`: ako je prethodni uvoz prekinut, proverava da su podaci u target profilu identični izvoru pre nego što označi završeno;
  - `skipMigration`: `/api/migration/complete` sa `{skipped:true}`.
- **Serverska strana (`MigrationService.cs`):** token 32 bajta hex (RNG), provera `Host` (mora `127.0.0.1:<port>`) i `Origin` (mora `baseUrl`), token u `X-Migration-Token` poredi se u konstantnom vremenu; rute `/api/migration/status|upload|download|complete|open-source`; limit upload-a 512 MB; pending fajl se čuva u `stateDir/migration`; completion upisuje `completed.json` (atomically) i briše pending.
- **Bezbednost:** token se ne loguje (redakcija u loggeru; postojeći H1 testovi u suite-u), `Host`/`Origin`/token provere sprečavaju CSRF sa drugih origin-a; izvor se čita read-only i ne menja se; originalni podaci u starom pregledaču ostaju netaknuti (eksplicitno u UI poruci).

### 2.2 Šta je provereno u ovom auditu
- Ciljani launcher test „fresh start auto-skips migration when no legacy browser data exists“ — **prošao** (izolovan `stateDir`, bez legacy podataka → `completed.json` se upisuje, aplikacija se otvara normalno bez migration stranice).
- Statička revizija celog `MigrationService` i `ui/migration.js` toka; provera da `migration-page-1366x768.png` bez sesije prikazuje ispravnu poruku i da je stranica vizuelno u redu.
- Postojeći H1 testovi za zaštitu tokena u logu (nisu ponovo pokrenuti u ovom prolazu, ali postoje u `tests/phase4/launcher-hotfix.test.mjs`).
- **Nije diran** stvarni Brave profil sa `127.0.0.1:8080` IndexedDB-om; audit nije otvarao, menjao ni brisao taj profil.

### 2.3 Potvrđeno ograničenje — L-07 (LOW)

**Lokacija:** `MigrationService.cs:87-124, 126-140`; `LauncherApp.cs:1207-1212`.

- Detekcija radi samo za **konfigurisani port** (`cfg.Port`, default 8080) i origin `127.0.0.1` ili `localhost`. Ako je stari `x.bat` bio na drugom portu (ili je port promenjen u `launcher.config.json`), automatska detekcija neće naći stari origin.
- Detekcija pokriva Edge, Chrome, Chromium i Brave profile `Default`/`Profile *`; ne pokriva Opera/Vivaldi/druge Chromium derivate niti Firefox (Firefox i ne koristi isti IndexedDB format).
- Ako prvog dana nema legacy podataka, `MarkCompletedAutomatically("no-legacy-browser-data")` **trajno** upisuje `completed.json`; kasnije pojavljivanje legacy podataka (npr. korisnik tek tada pokrene stari `x.bat` ili priključi stari profil) više neće automatski pokrenuti migraciju. Ručno pokretanje je moguće samo test/advanced preko `--migration-token` (nije izloženo u UI-ju/launcheru).

**Uticaj:** Za tipičnu instalaciju (default port 8080, Edge/Chrome/Brave/Chromium, prvi start sa već postojećim starim profilom) migracija se ispravno ponudi. U rubnim slučajevima korisnik može ostati bez automatskog prenosa; podaci nisu izgubljeni u starom profilu, ali ih aplikacija ne vidi i korisnik može pomisliti da su nestali.

**Predlog:**
1. U launcheru dodati dugme/opciju „Prenesi podatke iz starog pregledača“ koja se može pokrenuti i posle auto-skip-a (npr. ako korisnik to zatraži), ili ne upisivati `completed.json` automatski dok korisnik ne potvrdi.
2. Za detekciju uzeti u obzir i port iz `x.bat`/podrazumevani 8080 ako se konfigurisani port razlikuje; dokumentovati da su podržani Chromium browseri.
3. Testirati rubne slučajeve (drugi port, profile van Default/Profile*, ponovno pokretanje posle auto-skip-a).

**Rizik popravke:** Nizak/srednji — menjanje auto-skip ponašanja može dovesti do ponovnog prikaza migration stranice korisnicima koji su je preskočili; zato je bolja opcija ručno pokretanje iz launcher-a uz jasnu poruku.

### 2.4 Šta nije testirano
- **End-to-end prenos iz stvarnog starog browser profila u WebView2 (source → upload → target import → SHA-256 → app) NIJE TESTIRANO** u ovom auditu, jer bi zahtevalo otvaranje stvarnog profila/korisničkih podataka (zabranjeno pravilima). Preporuka: testirati na kopiji profila ili sintetičkom Chromium profilu sa `ekspertiza-v5` IndexedDB bazom u izolovanom VM-u.
- Pravi `open-source` tok (otvaranje default browsera sa source URL-om), ponašanje ako je stari browser već otvoren/zaključan (`onblocked`), prekid upload-a na 512 MB granici, i oporavak `verifyExistingPending` kroz UI — **NIJE TESTIRANO** fizički (kod izgleda ispravno; deo logike je pokriven jediničnim/logičkim testovima u suite-u gde postoje).
- Windows integracija migracije u WebView2 (token u URL hash-u, `location.replace`, očuvanje camera/backup tokena) — statički provereno, fizički **NIJE TESTIRANO**.

## 3. Zaključak

Offline priprema je u odličnom stanju: svi assesti su lokalni i keširani, nema CDN zavisnosti. Migracija je pažljivo dizajnirana (read-only izvor, token, SHA-256, rollback, empty-target guard) i svež start bez legacy podataka je automatizovano proveren. Glavni preostali rizici su fizička verifikacija pravog prenosa iz starog profila i ograničenja automatske detekcije (L-07). Stvarni legacy profil na ovoj mašini nije diran.
