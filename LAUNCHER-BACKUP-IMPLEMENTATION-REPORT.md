# LAUNCHER-BACKUP-IMPLEMENTATION-REPORT — Ekspertiza v5.2.0

Datum: 2026-12-25
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`
Status: implementacija i verifikacija završene u razvojnom radnom prostoru; **sve izmene su necommit-ovane**. Nije urađen commit, tag, push, instalacija, pakovanje ni objavljivanje. Instalirana aplikacija (`C:\Users\Mihic\Desktop\Ekspertiza-Install`), `-release` radni prostor, postojeći release `v5.2.0`, produkcijski Camera Bridge podaci/profil i korisnički podaci nisu dirani.

## 1. Cilj i šta je urađeno

Urađena su dva povezana unapređenja bez promene formata backup-a, Camera protokola, IndexedDB šeme ili instalirane aplikacije:

1. **Modernizovan Windows launcher UI** u stilu Ekspertize / Windows 11 (Fluent paleta, Segoe UI, zaobljene kartice, hover/fade animacije, svetla/tamna tema, responsivni raspored) uz zadržane sve postojeće launcher funkcije.
2. **Automatski dnevni lokalni backup** u launcher-u koji koristi **postojeći** `EkspertizaDB.exportSnapshot()` / `ekspertiza-backup` v5 format i postojeći app restore, uz bezbedno upisivanje, validaciju, rotaciju, status i podešavanja.

### 1.1 Launcher UI

- Nova `LauncherApp.cs` + `LauncherUi.cs` implementacija:
  - zaglavlje sa postojećim Ekspertiza logom/ikonama i nazivom, dugme za svetlu/tamnu temu (sistemski default + toggle u sesiji), Win11 DWM tamna naslovna traka i zaobljeni uglovi kada su dostupni;
  - tri statusna „pill“ prikaza: **Server**, **Kamera Bridge** (povezan / nije dostupan / proveravam / čeka server) i **Backup** (uključen / u toku / danas sačuvan / greška / isključen / čeka aplikaciju);
  - kartica **Aplikacija i ažuriranja**: instalirana verzija, dostupna verzija, server URL, folder aplikacije, status, poslednja provera, napomena izdanja; zadržana dugmad „Otvori aplikaciju“, „Proveri ažuriranja“, „Preuzmi i instaliraj“ / „Instaliraj x.y.z“, „Odloži“, „Vrati prethodnu verziju“ i ista logika `UpdateService` (startup update, stage/install, rollback, health check, recovery, test prekidači);
  - kartica **Automatski backup**: poslednji uspešan backup (vreme), veličina, broj kopija u folderu, skraćeni „sledeći backup“ + pun tekst očekivanja, poslednji pokušaj, poslednja greška, poruka o ručnom backup-u, folder; dugmad „Napravi backup sada“, „Otvori folder backup-a“, „Podesi backup…“, „Vrati iz backup-a…“;
  - dijalog **Podešavanja backup-a**: uključen/isključen automatski backup, folder + folder browser, broj kopija 1–1000 (default 30), uključivanje fotografija/priloga, automatska rotacija, validacija upisivosti foldera i poruka o grešci bez zatvaranja dijaloga;
  - **Vrati iz backup-a…** ne uvodi paralelni restore: prikazuje jasno upozorenje i otvara postojeću aplikacijsku sekciju `Podešavanja → Podaci → Vrati backup` (`#restore=1`, `ui/backup-agent.js`), gde postojeći `restoreFullBackup` i dalje radi validaciju, potvrdu, Camera suspend i reload;
  - taskbar/launcher ostaje dostupan i posle zatvaranja WebView2 prozora aplikacije, sa mogućnošću ponovnog otvaranja aplikacije (postojeći „Otvori aplikaciju“ sada fokusira otvoren WebView2 prozor ili ga ponovo otvara);
  - `--external-browser`, `--webview2-simulate-missing`, `--webview2-fallback-browser`, `--browser-probe`, `--browser-no-launch` i WebView2 test hookovi zadržani; u dijagnostičkim/test režimima bez izričite bridge konfiguracije UI ne kontaktira podrazumevani produkcijski Bridge;
  - `WebView2Form.NavigateTo()` omogućava navigaciju postojećeg WebView2 prozora na restore URL bez gubljenja IndexedDB profila.
  - provereno vizuelno (isolated state, bez produkcijskih foldera): tamna i svetla tema, glavni prozor i dijalog podešavanja backup-a.

### 1.2 Automatski backup — arhitektura

- `launcher/BackupService.cs` (novi, `ILocalHttpHandler`, `IDisposable`):
  - **izvor podataka**: aplikacijska stranica (`ui/backup-agent.js`) poziva postojeći `EkspertizaDB.exportSnapshot(withPhotos)` (isti format kao ručni „Prezmi backup sa fotografijama“ / `storage/backups.js`), ne pravi novi backup format;
  - **autentifikacija**: loopback-only `127.0.0.1:<port>`, provera `Host`, opcionog `Origin`, i tajnog `X-Backup-Token` header-a (constant-time poredjenje); token se generiše po sesiji ili se zadaje preko `--backup-token`; prenosi se aplikaciji kroz URL fragment `#backup=<token>`, ne loguje se i uklanja se iz URL-a odmah po prijemu; `ui/migration.js` ga čuva kroz migracioni redirect;
  - **API rute** (sve pod `/api/backup/`, bez keširanja, bez CORS odobrenja):
    - `POST /ready` — stranica javlja da je `init()`/IndexedDB migracija završena;
    - `GET /next` — agent preuzima aktivni zahtev (poll ~700 ms);
    - `POST /upload?id=<requestId>` — upload JSON snapshot-a (Content-Type application/json, Content-Length, max 512 MB);
    - `POST /error` — idempotentna prijava greške iz aplikacije;
    - `GET /status`, `GET /settings`, `POST /settings`, `POST /request` (manual/auto, `wait` true/false).
  - **dnevni raspored**: najviše jedan uspešan automatski backup po kalendarskom danu (lokalna zona); proverava se na startu/`ready`/`next`, na promenu datuma (timer, default tick 10 s) i posle promene podešavanja; ručni backup ne troši dnevni automatski termin;
  - **bezbednost podataka**:
    - ako aplikacija nije spremna (`appReady=false`), nema izvoza niti fajla;
    - preuzimanje se piše u `.ekspertiza-backup-<id>.part` u istom folderu, `Flush(true)`, pa se **tek posle uspešne validacije** atomično `File.Move` na konačno ime;
    - validacija formata: `format == "ekspertiza-backup"`, `version == 5`, `kv` niz sa bar jednim ispravnim zapisom, `photos` niz, `photosIncluded` logička vrednost koja odgovara zahtevu (fotografije uključene/isključene), ispravni `d` podaci fotografija;
    - greške/neuspeh/disk pun/prekinut prenos brišu `.part`, ne ostavljaju nevalidan finalni fajl i beleže `lastError`;
    - preostali `.part` fajlovi iz prekinutog procesa čiste se na startu (i pre novog upload-a u aktivnom folderu); prekinuto stanje `running` se pri restartu normalizuje u `failed` sa porukom o prekidu;
    - rotacija se izvršava **samo** posle uspešnog automatskog backup-a, **samo** nad `Ekspertiza-auto-*.json`, čuva tekući backup i najviše `keep` automatskih (default 30); ručni (`Ekspertiza-manual-*`), safety i svi ostali fajlovi se nikada ne brišu;
    - provera slobodnog prostora prema rezervi (`--backup-free-reserve-mb` / `--backup-min-free-bytes`, default 8 MB) i tokom upload-a; nedostatak prostora daje `disk_full` / HTTP 507 bez fajla;
    - duplikat zahtev/upload je odbijen pod lock-om (`409 busy` / `wrong-request` / `no-active-request` / `upload-in-progress`), a očišćeno telo zahteva se isprazni pre odgovora da klijent ne dobije TCP reset;
    - neuspešan automatski backup se ponavlja po backoff-u (`--backup-retry-seconds`, default 120 s; u testovima 1 s), ručni odmah.
  - **default folder**: `%LOCALAPPDATA%\EkspertizaBackups` (može se promeniti u UI/API/config-u; čuva se u `<state>\backup-settings.json`); stanje u `<state>\backup-state.json`; imena fajlova `Ekspertiza-auto-YYYY-MM-DD_HHmmss.json`, `Ekspertiza-manual-...` (sa sufiksom `-2` i sl. ako postoji kolizija);
  - **status**: `lastSuccessDate/Text`, `lastAutoSuccessDate`, `lastBackupName/Path`, `lastSize/Text`, `lastAttemptText/Status`, `lastError`, `nextExpectedText`, `directory`, `backupCount`, `files[]`, `settings`; UI ih prikazuje u kartici i pill-u;
  - **podešavanja** (`backup-settings.json`): `enabled`, `directory`, `keep`, `includePhotos`, `autoRotate`; opcije `--backup-dir`, `--backup-keep`, `--no-auto-backup`, `--backup-no-photos`, `--backup-no-rotate`, `--backup-token`, `--backup-tick-ms`, `--backup-retry-seconds`, `--backup-timeout-seconds`, `--backup-min-free-bytes`, `--backup-free-reserve-mb`; `launcher.config.example.json` i `Models.cs` prošireni odgovarajućim poljima (`BackupDirectory`, `AutoBackup`, `BackupKeep`, `BackupIncludePhotos`, `BackupAutoRotate`).
- `ui/backup-agent.js` (novi, učitan u `index.html` i u SW asset listi):
  - čita `#backup=<token>` i `#restore=1`, uklanja ih iz URL-a i token drži u `sessionStorage` (preživljava reload, ne u localStorage/backup);
  - čeka eksplicitni `ekspertiza-ready` događaj koji `js/app.js` emituje tek posle `EkspertizaDB.init()`, migracije i `updateBackupInfo()`; ima fallback za starije app stranice bez događaja;
  - radi `ready`, poll `/next`, `exportSnapshot`, upload, idempotentni `/error`; poštuje `includePhotos`;
  - `restore=1` otvara postojeća `Podešavanja → Podaci`, fokusira `Vrati backup` i prikazuje toast upozorenje; sam restore i dalje radi postojeći app kod.
- `js/app.js`: samo dodat `window.EkspertizaAppReady = true` i `ekspertiza-ready` event na kraju `init()` (nema promene poslovne logike).
- `ui/migration.js`: `appUrl()` sada čuva i `backup` parametar pored `camera` kroz migracioni redirect.
- `launcher/CameraIntegrationService.cs`: izdvojen `BuildStatusDictionary` + `QueryUiStatus(timeout)` za launcher UI status (postojeći `/api/camera/status` odgovor i Camera protokol nepromenjeni).
- `launcher/Program.cs`: `BackupService` uključen u `CompositeLocalHttpHandler` u `--serve` režimu; `LauncherApp` ga uključuje u GUI režimu; dodate pomoći u `--help`.
- `launcher/build.ps1`: dodati `BackupService.cs`, `LauncherUi.cs` i `/codepage:65001` (UTF-8 izvori).

### 1.3 Važne napomene o kompatibilnosti

- Backup format, IndexedDB šema, Camera API/protokol, app restore i manualni export nisu menjani.
- `launcher/release-lib.mjs` (`APP_ROOT_FILES`) je dopunjen sa `ux.css` — to je bio propust iz prethodne UX faze: `index.html` referencira `ux.css`, a release/update verifikator ga nije uključivao u test paket (zato su Phase 3 update testovi padali sa `verify-failed`). Sada je production-only lista potpuna; testovi `tests/phase3/release.test.mjs` i svi updater testovi prolaze.
- `tests/phase3/webview2-cases.mjs`: očekivani Service Worker cache ključ je ažuriran na `ekspertiza-v64-20261225-launcher-backup` jer je `sw.js` cache podignut zbog `ux.css` / `ui/backup-agent.js` / novog app ready koda; nije maskiran nijedan drugi kvar.
- Launcher-ov validator fajla zahteva `version: 5` (svi postojeći v5 exporti ga imaju); aplikacijski `EkspertizaDB.restoreSnapshot` i dalje zadržava svoju postojeću tolerantnu validaciju za starije backup-e. Postojeći backup-i u folderu se nikada ne prepisuju niti brišu (osim automatskih koji ulaze u rotaciju).
- Automatski backup se pravi samo kada je launcher učitao aplikaciju i stranica se javila kao spremna; prazna/prekinuta baza ne pravi nevalidan fajl.
- U test/dijagnostičkim režimima sa legacy hookovima (`--webview2-*`, `--browser-probe`, `--test-suppress-dialogs`, itd.) bez izričitog backup foldera automatski backup je isključen i ne dira default `%LOCALAPPDATA%\EkspertizaBackups`; podsistem za Camera UI proveru se ne kontaktira bez izričite bridge konfiguracije.

## 2. Mapiranje traženih test scenarija (15)

Novi test fajl: `tests/phase4/launcher-backup.test.mjs` (7 test blokova, svi prolaze; koriste izolovane temp `--state`, `--backup-dir`, `--port 8080`, `--bridge-url http://127.0.0.1:9`, bez produkcijskog Bridge-a i bez default backup foldera):

| # | Scenario | Gde je pokriveno |
|---|---|---|
| 1 | Prvi start / prvi automatski backup | `first start creates one daily full v5 file...` — real app + `#backup=token`, proveren fajl, format v5, kv, 2 fotografije, status i SHA/bez `.part` |
| 2 | Restart istog dana bez novog backup-a | isti test — drugi server isti state/folder, nova app sesija; auto fajl ostaje 1, mtime nepromenjen |
| 3 | Sledeći kalendarski dan | isti test — juče fajl/state, novi dan pravi nov današnji auto fajl, juče fajl sačuvan |
| 4 | Ručni backup | isti test — `/api/backup/request kind=manual`, real app agent izvoz/upload; `Ekspertiza-manual-*`, hash odgovara, auto datum nepromenjen |
| 5 | Neuspešan backup + retry | `failed upload is rejected and retried automatically...` — nevalidan/truncated JSON odbijen 400, bez fajla/`.part`, status failed + retry; automatski retry posle 1 s; validan upload uspeva i briše grešku |
| 6 | Malo prostora na disku | `low disk reserve fails without partial files...` — `--backup-free-reserve-mb 1000000000`, auto i manual `disk_full` / 507, bez fajlova i `.part` |
| 7 | Prekid procesa | `killed process mid-upload leaves no final file...` — stvarni kill launcher-a u sredini upload-a ostavlja `.part`; restart čisti `.part`, čuva postojeći manual backup, novi validan backup uspeva |
| 8 | Duplikat zahtev/upload | `failed upload...` — dok je auto request aktivan, duplikat manual request `409 busy`, pogrešan upload id `409 wrong-request`, posle uspeha duplikat upload `409 no-active-request`, ponovljeni `/ready` ne pravi drugi backup |
| 9 | Velike fotografije / prilozi | `real app with large photos/attachments exports complete valid snapshot` — ~9 MB snapshot iz real app `exportSnapshot` (7×1.2 MB foto + 2 priloga), >8 MB fajl, svi podaci sačuvani, validacija prolazi |
| 10 | Integritet arhive | `failed upload...` (odbijen nevalidan JSON, hash upload-a = hash fajla, bajt-identičan sadržaj), `first start...` (validan v5 JSON, SHA), `killed process...` (nema finalnog nevalidnog fajla) |
| 11 | Vraćanje postojećeg backup-a | `restore entry opens existing Settings restore section...` — `#restore=1&backup=...` otvara `dSet` na tabu `podaci`, fokus `bkRestore`, toast upozorenje; zatim stvarni `restoreFullBackup` vraća launcher-ov auto backup (menjan naziv servisa + marker) i reload-uje app sa očuvanim nalozima/fotografijama |
| 12 | Rotacija na 30 | `rotation keeps 30 auto backups...` — 35 starih auto + manual/safety/existing/unrelated; posle novog auto tačno 30 auto (29 najnovijih starih + tekući), najstariji uklonjeni, svi ne-auto fajlovi sačuvani; `autoRotate=false` čuva svih 6 auto |
| 13 | Promena lokacije | `low disk reserve...` — `POST /settings` menja folder i opcije; backup odlazi u novi folder, stari ostaje netaknut; restart čita sačuvana podešavanja; isti dan posle promene foldera nema duplikata |
| 14 | Isključen automatski backup | isti test — `enabled:false` se čuva, `/ready` ne šalje request, nema auto fajla, status „isključen“; ponovno uključenje pokreće dnevnu proveru |
| 15 | Kompatibilnost sa postojećim backup-ima | `rotation...` — validan postojeći današnji auto fajl se prepoznaje (i pored novijeg nevalidnog decoy fajla), ne pravi se duplikat, manual backup i dalje radi; golden full/no-photos backup-i se listaju i ne diraju; `phase2`/`characterization` golden restore testovi prolaze |

Dodatno pokriveno: auth/loopback (`403` bez/pogrešnog tokena, tuđi `Origin`), `includePhotos=false`, `keep`/`autoRotate` perzistencija, `nextExpectedText`, `backupCount`, `lastSize`, `lastError`, `.part` cleanup, real app `EkspertizaDB.validateSnapshot`, real Camera/migration regresije.

## 3. Verifikacija (sve komande pokrenute u `-work`)

1. **Build launcher-a** (dev build, ne release):
   - `powershell -NoProfile -ExecutionPolicy Bypass -File launcher\build.ps1`
   - rezultat: `C:\Users\Mihic\Desktop\ekspertiza - work\launcher\bin\EkspertizaLauncher.exe` (241.664 B), bez warning-a.

2. **Novi backup testovi**:
   - `node --test --test-concurrency=1 tests/phase4/launcher-backup.test.mjs`
   - **7/7 pass** (~136 s sa svim browser/server restartovima; ponovljeno i posle finalne izmene interrupted-state/default foldera).
   - Ciljani run posle finalne izmene interrupted-state logike: `killed process mid-upload...` **1/1 pass**.

3. **Postojeća regresija**:
   - `node --test --test-concurrency=1 tests/characterization/01-orders-numbering.test.mjs tests/characterization/02-domain-warranty.test.mjs tests/characterization/03-history-dashboard-search.test.mjs tests/characterization/04-documents-mail.test.mjs tests/characterization/05-backup-storage.test.mjs tests/phase2/storage-integrity.test.mjs tests/ux/ux-regression.test.mjs tests/phase3/shortcuts.test.mjs`
     - **42/42 pass**.
   - `node --test --test-concurrency=1 tests/phase3/launcher.test.mjs tests/phase3/release.test.mjs`
     - **26/26 pass** (svi launcher/update/rollback/shortcut/WebView2/migration/Excel testovi + release ZIP/signature testovi). Ponovljeni finalni run je takođe 26/26; jedan intermedijarni run je imao prolazni WebView2 `Failed to read large IndexedDB value` u postojećem large-migration testu, koji je prošao izolovano i u ponovljenom full run-u (nije povezan sa backup izmenama — taj test koristi fake app/legacy hook režim bez backup agenta).
   - `node --test --test-concurrency=1 tests/phase4/camera-page.test.mjs tests/phase4/launcher-bridge-e2e.test.mjs`
     - **10/10 pass** (Camera API, real Windows Bridge E2E, IndexedDB photos, target/lease/ACK/NACK).
   - `node tests/golden/capture.mjs --verify`
     - **GOLDEN VERIFY OK: 16 outputs match tests/golden/manifest.json** (12 byte-exact, 4 canonicalized binary).

4. **Manuelna UI provera (izolovan state/config, bez produkcijskih putanja)**:
   - pokrenut GUI u tamnoj temi, screenshot glavnog prozora (status pills, kartica aplikacije, kartica backup-a, dugmad);
   - kliknut theme toggle → svetla tema, proveren rebuild UI-ja i screenshot;
   - otvoren dijalog „Podešavanja backup-a“, sačuvan bez izmena → `backup-settings.json` upisan sa default vrednostima; proveren layout dijaloga.
   - provereno da default `%LOCALAPPDATA%\EkspertizaBackups` nije nastao tokom testova (`NO_DEFAULT_BACKUP_DIR`).

## 4. Izmenjeni / novi fajlovi

Novi:
- `launcher/BackupService.cs`
- `launcher/LauncherUi.cs`
- `ui/backup-agent.js`
- `tests/phase4/launcher-backup.test.mjs`
- `LAUNCHER-BACKUP-IMPLEMENTATION-REPORT.md`

Izmenjeni:
- `launcher/LauncherApp.cs` — novi UI, backup status/akcije/dijalog, restore ulaz, camera status, zadržana update/rollback/open/shortcut logika
- `launcher/WebView2Form.cs` — `NavigateTo()` za restore u postojećem WebView2 profilu
- `launcher/CameraIntegrationService.cs` — `QueryUiStatus()` / `BuildStatusDictionary()` za UI status bez promene API-ja
- `launcher/Program.cs` — `BackupService` u `--serve`, help opcije
- `launcher/Models.cs`, `launcher/launcher.config.example.json` — backup config polja
- `launcher/build.ps1` — novi izvori + UTF-8 codepage
- `launcher/release-lib.mjs` — `ux.css` u `APP_ROOT_FILES`
- `launcher/bin/EkspertizaLauncher.exe` — rebuild-ovan dev launcher (tracked binary, necommit-ovan)
- `ui/migration.js` — čuvanje `backup` tokena kroz migraciju
- `index.html` — učitavanje `ui/backup-agent.js`
- `js/app.js` — `EkspertizaAppReady` / `ekspertiza-ready` signal
- `sw.js` — cache `ekspertiza-v64-20261225-launcher-backup` + `ui/backup-agent.js` u asset listi
- `tests/phase3/webview2-cases.mjs` — očekivani SW cache ključ ažuriran na v64

## 5. Ograničenja i preporuke

- Restore je svesno **fallback kroz postojeću aplikacijsku sekciju** (traženo kao dozvoljena opcija): launcher ne čita/prepisuje IndexedDB direktno i ne uvodi drugi restore format.
- Launcher ostaje otvoren posle zatvaranja aplikacionog WebView2 prozora (radi pristupa backup statusu/podešavanjima); to je namerna UX izmena u odnosu na ranije automatsko zatvaranje launcher-a.
- Pre produkcijske objave treba poštovati `RELEASE-POLICY.md`: release isključivo iz čistog `-release` checkout-a odobrenog commita/taga, uz eksplicitno odobrenje; ovaj radni prostor nije release izvor.
- Preporučena ručna provera pre objave na realnoj instalaciji: jednom pokrenuti launcher sa pravim WebView2 profilom, proveriti da se default folder `%LOCALAPPDATA%\EkspertizaBackups` pravi i da se postojeći ručni backup fajl iz app-a može vratiti kroz „Vrati iz backup-a…“.
