# LAUNCHER-BACKUP-HOTFIX-REPORT — H1, H2, H3

Datum: 2026-12-25
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`
Osnov: `LAUNCHER-BACKUP-FINAL-AUDIT.md` (ocena FAIL zbog H1, H2, H3).
Status: ciljane ispravke implementirane u razvojnom radnom prostoru; **sve izmene su necommit-ovane**. Nije rađen commit, tag, push, installer, release ni objavljivanje. Instalirana aplikacija, `-release`, produkcijski Camera Bridge, produkcijski tokeni i korisnički podaci nisu dirani. Backup format v5 i IndexedDB šema nisu menjani.

## 0. Zaključak

**Sva tri blokirajuća nalaza (H1, H2, H3) su rešena: DA.**

- **H1 — tokeni u logovima: REŠENO.** Centralni `LogSanitizer` + sanitizacija svih `Logger` nivoa + bezbedni URL logging u WebView2 putanjama; tokeni se ne pojavljuju u standardnim, debug/error logovima niti u dijagnostičkom backup state-u.
- **H2 — dostupnost aplikacije: REŠENO.** WebView2 `FormClosed`/failure, agent heartbeat (2 s), `pagehide` unavailable signal i server-side session expiry sprečavaju da `appReady` ostane `true`; scheduler ne pravi zahteve bez sesije, aktivni zahtev se bezbedno odlaže (`deferred`), status razlikuje server/WebView2/aplikacionu sesiju/backup servis.
- **H3 — upload transakcija: REŠENO.** Finalizacija (provera aktivnosti + izbor imena + `File.Move` + state + rotacija) je u jednom kritičnom delu pod lock-om; upload se prekida proverom aktivnosti kroz čitanje/validaciju; prekinut/neuspešan zahtev ne ostavlja orphan fajl i ne menja prethodni uspešan backup. `/api/backup/error` i prekid iz `StopServer`/update/rollback putanje su pokriveni.

Preostali rizici iz prvobitnog audita koji nisu bili deo H1/H2/H3 (npr. M1 „swallowed” upis podešavanja, M2 nemogućnost disable-a kod nedostupnog foldera, M4 memorijski zahtevna validacija, M5 nema apsolutnog timeout-a upload-a, M3 `x.bat` režim, M6/M7 restore reload/state, M8 UI listanje foldera) ostaju evidentirani u sekciji 6; oni ne poništavaju rešenost H1–H3, ali ih treba posebno tretirati pre release odluke.

---

## H1 — Zaštita tokena i logova

### 1. Uzrok problema

- `WebView2Form.InitializeAsync` je logovao ceo `startUrl` (`WebView2Form.cs` ranije `log.Info("WebView2 initialized; opening " + startUrl)`), a `startUrl` sadrži `#camera=<token>&backup=<token>` ili `#target=<migration-token>&camera=...&backup=...`.
- `WebView2Form.NavigateTo` je logovao ceo restore URL sa tokenima; `OnNavigationCompleted` je logovao `CoreWebView2.Source`, a migration stranica je zadržavala hash (`ui/migration.js` ne uklanja hash), pa su se tokeni upisivali u `launcher.log`.
- Login nije bio centralizovan: promačena log putanja ili exception poruka mogla je ponovo upisati token; `/api/backup/error` poruka se logovala i čuvala u `backup-state.json`.
- Postojeći logovi na disku iz ranijih sesija mogu sadržati stare tokenе; nisu automatski brisani.

### 2. Izmenjeni fajlovi

- `launcher/LauncherCore.cs`
- `launcher/WebView2Form.cs`
- `launcher/BackupService.cs`
- `launcher/MigrationService.cs`
- `launcher/CameraIntegrationService.cs`

### 3. Konkretno rešenje

- U `LauncherCore.cs` dodat je centralni `LogSanitizer`:
  - registracija tajni (`RegisterSecret`) za aktivne tokene: migration token (`MigrationService`), camera token i bridge token (`CameraIntegrationService`), backup token (`BackupService`); registruju se i URL-encoded varijante;
  - `Logger.Write` sada **uvek** propušta poruku kroz `LogSanitizer.Sanitize` pre upisa, za sve nivoe (`Info`, `Warn`, `Error` — nema posebnog debug kanala koji bi zaobišao zaštitu); pokriva standardne, warning i error logove;
  - `LogSanitizer.SafeUrl` za logovanje URL-ova uklanja userinfo, ceo query i ceo fragment, ostavljajući samo `scheme://host[:port]/path`;
  - `LogSanitizer.Sanitize` pored registrovanih tajni redaktuje: sve `http(s)` URL-ove kroz `SafeUrl`, parametre u query/hash (`camera`, `backup`, `migration`, `target`, `token`, ...), header-e (`X-Backup-Token`, `X-Camera-Token`, `X-Migration-Token`, `Authorization`), JSON ključ-vrednosti sa osetljivim imenima, `Bearer` tokene, kao i CR/LF (sprečava log injection). Radi i za exception poruke koje sadrže URL/token.
- `WebView2Form.cs`: sve start/navigation/redirect/error/probe URL putanje koriste `LogSanitizer.SafeUrl`:
  - `InitializeAsync` start URL;
  - `NavigateTo` (restore navigacija);
  - `OnNavigationCompleted` log i `webview2-probe` `url`;
  - `OnNavigationStarting`/`OnNewWindowRequested` blocked URL logovi;
  - `OpenExternal` log i `webview2-external-probe` zapis.
- `BackupService.HandleError` sanitizuje dolaznu error poruku pre `FailActiveIfCurrent`, pa se token ne upisuje ni u `backup-state.json`, ni u status/UI, ni u log.
- **Postojeći logovi i rotacija tokena**: logovi se ne brišu automatski. Procena: produkcijski `camera`, `backup` i `migration` tokeni se generišu kripto-random **po pokretanju launcher procesa** i ne čuvaju se u config-u; stari logovi sadrže istekle sesijske tokene koji posle restarta launchera više nisu važeći. Produkcijski Bridge adapter token (DPAPI, dugotrajan) nije logovan ni ranije. Zato automatska rotacija produkcijskih tokena nije potrebna i nije diran Camera Bridge. Ako su u nekom okruženju korišćeni fiksni `--backup-token`/`--camera-token`/`--migration-token`, te vrednosti treba rotirati spolja; logove treba tretirati kao osetljive dijagnostičke fajlove.
- Test-only `--browser-probe` ostaje namerno nepromenjen (snima stvarni launch URL radi postojeće Phase 3 provere camera tokena u URL-u); to je test hook, ne launcher log. Produkcijski `webview2-probe` URL je sanitizovan.

### 4. Testovi pre i posle izmene

- **Pre:** postojeći testovi (Phase 3/4/UX/backup) nisu skenirali `launcher.log` na tokene; audit je H1 potvrdio statički u `WebView2Form.cs` log pozivima. Nije postojao test koji bi pao na starom logovanju.
- **Posle (novi testovi u `tests/phase4/launcher-hotfix.test.mjs`):**
  1. `H1 token log protection: WebView2 start URL, migration page and redirect ...` — realni GUI WebView2 sa migration pending tokenima (`camera`+`backup`+`migration`), provera `launcher.log`; zatim custom app koji radi redirect na `redirected.html?camera=...&backup=...&target=...#camera=...&backup=...&target=...` i provera da su start i redirect URL sanitizovani bez ijednog tokena.
  2. `H1 token log protection: API/exception/error paths ...` — realan `/api/backup/error` sa porukom koja sadrži token u više formata (plain, header, URL hash, JSON, newline injection); provera da nema tokena u `launcher.log` (INFO/WARN/ERROR), nema injected linije, token nije u `backup-state.json` ni `/api/backup/status` odgovoru, a `lastError` sadrži `[redacted]`.

### 5. Rezultati testiranja

- H1 testovi: **2/2 pass** (zajednički finalni run hotfix + backup: **15/15 pass**).
- Phase 3/4 regresije nakon izmene: Phase 3 launcher/release **26/26 pass**, Phase 4 Camera/Bridge **11/11 pass**, karakterizacija/Phase 2/UX/shortcuts **42/42 pass**, golden **16/16 OK**.

### 6. Preostali rizici (H1)

- Stari `launcher.log` fajlovi (pre ove izmene) mogu i dalje sadržati istekle tokene; nisu obrisani po zahtevu. Preporuka: tretirati ih kao osetljive i po potrebi ukloniti/arhivirati spolja; ne deliti ih u support bundle-ima.
- `--browser-probe` test hook namerno upisuje sirov URL; ne koristiti u produkciji i čistiti test artefakte.
- `LogSanitizer` je odbrambeni sloj; svi novi tajni podaci moraju se registrovati kroz `LogSanitizer.RegisterSecret` ili nikada ne smeju ući u log poruku.

---

## H2 — Ispravno praćenje dostupnosti aplikacije

### 1. Uzrok problema

- `LauncherForm.ShowWebView2Window` `FormClosed` handler je samo postavljao `appForm=null`, `appStarted=false` i osvežavao UI; nije zvao `BackupService.MarkAppUnavailable`.
- `ui/backup-agent.js` nije imao heartbeat niti `pagehide` signal; spoljni pregledač/WebView2 koji se zatvori nije javljao da je sesija prestala.
- `BackupService.appReady` se vraćao na `false` samo u `MarkAppUnavailable`, koji je bio vezan za `StopServer`; posle zatvaranja aplikacije `appReady` je ostajao `true`.
- Scheduler je nakon promene datuma/retry-ja praviо zahteve bez aplikacije; zahtevi su čekali timeout (180 s), pravili nepotrebne greške/retry i UI je mogao prikazivati „u toku“/„danas sačuvan“/„uključen“ iako aplikacija nije dostupna.

### 2. Izmenjeni fajlovi

- `launcher/BackupService.cs`
- `launcher/LauncherApp.cs`
- `launcher/WebView2Form.cs` (test hook `--webview2-test-close-ms` za realnu proveru FormClosed putanje)
- `ui/backup-agent.js`
- `launcher/Program.cs` (nova dijagnostička/test opcija u help-u)

### 3. Konkretno rešenje

- **Heartbeat sesije**:
  - `ui/backup-agent.js` šalje `POST /api/backup/heartbeat` na 2 s dok je stranica aktivna (header `X-Backup-Token`; token ostaje u header-u, ne u URL-u) i šalje `POST /api/backup/unavailable` preko `fetch(..., {keepalive:true})` na `pagehide` (sa `reason` u body-ju, bez tokena u URL-u);
  - `/api/backup/heartbeat`, `/api/backup/unavailable` rute su dodate u `BackupService.TryHandle`, uz istu loopback/Host/Origin/token zaštitu kao ostale rute;
  - `/ready` i `/next` takođe osvežavaju sesiju; `TouchSessionLocked` beleži `lastAgentSeenUtc`.
- **Server-side expiry**:
  - `BackupService` čuva `appReady`, `lastAgentSeenUtc`, `sessionStaleMs` (default 8000 ms; test/dijagnostika `--backup-session-stale-ms`, min 100 ms, max 1 h);
  - `IsSessionStaleLocked`/`ExpireSessionIfStaleLocked`/`AppReadyLocked`: ako nema heartbeat-a duže od threshold-a, `appReady=false`; tokom aktivnog upload-a sesija se ne proglašava mrtvom (upload je dokaz života, a heartbeat i dalje radi);
  - `GetUiStatus` i status JSON vraćaju `appReady`, `appSession` (`active`/`unavailable`/`expired`), `appLastSeenUtc`; scheduler i `CheckDailyIfDueAsync`/`RequestBackupAsync` koriste efektivnu dostupnost, ne sirovi flag.
- **Graceful deferral**:
  - `MarkAppUnavailable` (poziva se iz WebView2 `FormClosed`, WebView2 startup failure callback-a, `StopServer` za update/rollback, i `/api/backup/unavailable`) postavlja `appReady=false`, čisti `lastAgentSeenUtc`, i ako postoji aktivan zahtev zove novi `DeferActiveIfCurrent`;
  - `DeferActiveIfCurrent` čisti aktivan request bez beleženja greške: `lastAttemptStatus="deferred"`, `lastError=""`, `nextAutoRetryUtc=MinValue`, ne dira prethodni `lastSuccess*`/`lastAutoSuccess*`; rezultat je `Skipped=true`, `Code="app_unavailable"`; nema beskonačnog retry-ja dok je aplikacija zatvorena;
  - `RequestBackupAsync` wait-loop prepoznaje istek sesije i zove `DeferActiveIfCurrent` umesto da čeka timeout; `SchedulerTick` preskače zakazivanje kada `appReady=false` i loguje jednokratni prelazak u unavailable;
  - ponovno otvaranje aplikacije (`/ready`, `/heartbeat`, `/next`) ponovo postavlja sesiju aktivnom i `QueueCheck("app-ready")` pokreće dnevni backup ako danas još nije uspešno završen.
- **UI i statusi**:
  - dodat je zaseban session pill (`Aplikacija: aktivna`, `Aplikacija: aktivna (pregledač)`, `Aplikacija: učitava…`, `Aplikacija: sesija istekla`, `Aplikacija: zatvorena`) pored Server, Camera Bridge i Backup pill-a;
  - Backup pill prioritizuje `!AppReady` pre `LastError`/„danas sačuvan“, pa se ne prikazuje „u toku“/„danas sačuvan“/„uključen“ kao spremno stanje kada je aplikacija nedostupna; `NextExpectedText` jasno kaže da aplikacija nije dostupna / čeka se ponovno pokretanje;
  - `WebView2Form.FormClosed` i startup-failure callback sada obaveštavaju `BackupService`; launcher ostaje otvoren i status se osvežava.
- Nije uvođen novi backup sistem niti direktno kopiranje IndexedDB baze; backup i dalje koristi isključivo `EkspertizaDB.exportSnapshot()` kroz aplikacioni agent.

### 4. Testovi pre i posle izmene

- **Pre:** nije postojao test koji zatvara WebView2/aplikaciju i proverava `BackupService` sesiju; audit je H2 potvrdio statički (`FormClosed` bez `MarkAppUnavailable`, nema heartbeat/pagehide signala, `appReady` ostaje true). Postojeći Phase 3 WebView2 testovi nisu pokrivali backup lifecycle.
- **Posle (novi testovi u `tests/phase4/launcher-hotfix.test.mjs`):**
  1. `H2 application session lifecycle ...` — `/ready` otvara sesiju; zatvaranje tokom čekanja schedulera (`/unavailable` → `deferred`, bez novih `Backup requested` posle 1.4 s); ponovno otvaranje i uspešan auto backup; zatvaranje tokom aktivnog backup upload-a (409 `backup_canceled`, prethodni fajl i hash/netaknut status); istek sesije bez heartbeat-a (stale → `expired`, pending deferred bez 180 s timeout-a); ponovni heartbeat i uspešan manual backup; nema `.part`.
  2. `H2 launcher restart scheduler ...` — launcher se restartuje bez aplikacije: nema zahteva ni fajlova; `/ready` pokreće dnevni backup; ponovni restart istog dana ne pravi duplikat.
  3. `H2 WebView2 FormClosed ...` — realan GUI WebView2 sa realnim backup agentom napravi auto backup, zatim `--webview2-test-close-ms` zatvori WebView2 prozor; `/api/backup/status` prelazi na `appReady=false`, `appSession=unavailable`, launcher i server ostaju aktivni, prethodni backup status ostaje success, log ne sadrži tokene.

### 5. Rezultati testiranja

- H2 testovi: **3/3 pass** (finalni kombinovani run hotfix + backup: **15/15 pass**).
- Phase 3, Phase 4, karakterizacija/UX/golden regresije: sve prolazne u finalnim run-ovima (detalji u sekciji 5. rezimea).

### 6. Preostali rizici (H2)

- Heartbeat interval je 2 s, default stale threshold 8 s; na veoma sporom/opterećenom računaru sesija može kratko preći u `expired` iako je prozor živ, ali sledeći heartbeat je vraća u `active` i `QueueCheck` nastavlja bezbedno; nije zabeležen gubitak podataka niti trajno blokiranje.
- `pagehide` `keepalive fetch` nije zagarantovan na svim browserima; zato heartbeat expiry pokriva zatvaranje i bez njega (do 8 s).
- Ako je aplikacija otvorena u eksternom pregledaču, heartbeat zavisi od tog taba; launcher UI tada prikazuje `Aplikacija: aktivna (pregledač)` (ili `zatvorena` kada istekne), što je namerno.

---

## H3 — Bezbednost upload transakcije

### 1. Uzrok problema

- `HandleUpload` je radio validaciju i `File.Move` van `gate` lock-a; `FinishActiveSuccessLocked` se zvao tek posle premeštanja pod lock-om, a `currentKind` se čitao van lock-a za `KindPrefix`.
- `MarkAppUnavailable`/`FailActiveIfCurrent` (`StopServer`, update, rollback, `/api/backup/error`) mogli su obrisati aktivan zahtev dok upload handler još validira/premešta fajl; handler bi nastavio i mogao ostaviti validan „orphan“ finalni fajl bez state-a ili ga pogrešno klasifikovati (auto/manual/safety).
- Nije bilo provere aktivnosti tokom čitanja/validacije; prekid nije sprečavao dalju obradu; greška posle `File.Move` nije čistila finalni fajl; neuspeh je mogao uticati na konfuzan status.

### 2. Izmenjeni fajlovi

- `launcher/BackupService.cs`
- `launcher/Program.cs` (help za test/dijagnostičke delay opcije)

### 3. Konkretno rešenje

- Uveden je eksplicitni `OperationAbortedException` i provere `CheckUploadActive(activeId)` / `WaitWithCancel`:
  - provera aktivnosti pre početka obrade, u svakoj iteraciji čitanja tela (pre i posle `Read`), pre i posle validacije, i pre ulaska u finalizaciju;
  - test/dijagnostičke opcije `--backup-validation-delay-ms` i `--backup-finalize-delay-ms` omogućavaju determinističku proveru prekida u tim prozorima (u produkciji 0).
- **Finalizacija pod jednim lock-om** (`lock(gate)`):
  - provera `UploadActiveLocked(activeId)` (running + uploadInProgress + isti request ID);
  - eventualni finalize delay;
  - `KindPrefix` se računa iz `currentKind` uhvaćenog pod lock-om (nema čitanja van lock-a);
  - `UniqueBackupName`, `FoundationMove(tmp, finalPath)`, `new FileInfo(size)`, `FinishActiveSuccessLocked` (upis state-a, poslednjeg uspeha, rotacije) se izvršavaju neprekidno pod istim lock-om; nijedan `/error`, `/unavailable`, `MarkAppUnavailable` ili novi request ne može se ubaciti između validacije i finalizacije;
  - `FinishActiveSuccessLocked` je ojačan da `AddRecordLocked` bude u try/catch i da se state/poslednji uspeh ažuriraju tek nakon što je finalni fajl već validiran i premešten; rotacija ostaje samo za `auto` i samo posle uspeha;
  - u slučaju `result == null` finalni fajl se briše i baca `OperationAbortedException`.
- **Čišćenje orphan fajlova**:
  - lokalna promenljiva `movedFinalPath` se postavlja odmah posle `FoundationMove`; bilo koji izuzetak pre `handedToSuccess` (uključujući `OperationAbortedException` i neočekivane greške) briše `movedFinalPath` i `.part`; nakon uspešnog `Finish` `handedToSuccess=true` i fajl je zaštićen od cleanup-a;
  - `.part` cleanup je proširen sa `CleanupStalePartsExcept` da ne obriše tekući temp fajl.
- **Prekid / greška**:
  - `MarkAppUnavailable` (StopServer/update/rollback/FormClosed/unavailable) sada zove `DeferActiveIfCurrent`: prekida aktivan zahtev bez beleženja greške, ne dira prethodni uspešan backup, čisti `uploadInProgress/running/pending`; upload handler se prekida na sledećoj proveri aktivnosti i čisti `.part`/eventualni necommit-ovan finalni fajl;
  - `FailActiveIfCurrent` (`/api/backup/error` i stvarne greške) čisti aktivan zahtev i beleži failure, ali ne dira `lastSuccess*`/`lastAutoSuccessDate`; upload handler nakon toga ne može finalizovati jer mu je `UploadActiveLocked` false;
  - `HandleRequest` mapira `app_unavailable`/`app_not_ready` na 409; duplikat zahteva ostaje 409 `busy`, duplikat upload-a 409 `upload-in-progress`/`no-active-request`; `HandleUpload` i dalje ima jedan `uploadInProgress` pod lock-om;
  - `DrainRequestBody` ostaje za bezbedno zatvaranje odgovora bez TCP reset-a.

### 4. Testovi pre i posle izmene

- **Pre:** postojeći `launcher-backup.test.mjs` je pokrivao uspešan upload, nevalidan upload, duplikat posle uspeha, kill procesa i mali deo race-a, ali ne prekid tokom upload-a/validacije/finalizacije, ne `/api/backup/error` tokom finalizacije, ne istovremeni upload i nije proveravao orphan fajlove/status prethodne kopije u tim scenarijima.
- **Posle (novi testovi u `tests/phase4/launcher-hotfix.test.mjs`):**
  1. `H3 upload transaction ...` — prekid tokom mrežnog upload-a (raw TCP pola tela + `/unavailable`, ista `MarkAppUnavailable` putanja koju koriste StopServer/update/rollback); prekid tokom validacije nakon celog tela; provera da nema `.part`/novog/orphan fajla, da prethodni manual backup ima isti SHA i da status `lastSuccessName` ostaje prethodni; zatim ponovni uspešan backup.
  2. `H3 /api/backup/error during validation/finalization and after success ...` — `/error` tokom validacije (zahtev failed, prethodni success netaknut, bez fajla/`.part`); `/error` u trku sa finalizacijom (validation 300 ms + finalize lock 800 ms): ili error pobeđuje bez fajla ili finalizacija pobeđuje sa validnim novim fajlom i `lastError=""`; nikad orphan/parcijalan fajl; prethodni fajl uvek isti; dupli `/error` posle uspeha ne menja status.
  3. `H3 concurrent requests and uploads ...` — dva istovremena manual request-a: tačno jedan 200 i jedan 409 `busy`; dupli `/next` vraća isti jedini request; drugi simultani upload dobija 409 `upload-in-progress`; posle uspeha dupli upload 409 `no-active-request`; tačno očekivani fajlovi bez `.part`/orphan, prethodni fajl netaknut.
- Napomena o pokrivenosti: direktan klik na UI dugme update/rollback tokom aktivnog upload-a nije pokrenut kroz UI automatizaciju u ovom testu; `StopServer` (koji update i rollback pozivaju) koristi istu `MarkAppUnavailable` metodu koja je testirana kroz `/api/backup/unavailable` u H3 testu, a postojeći Phase 3 update/rollback testovi prolaze 26/26. Ovo je preostali test gap (nije funkcionalni gap u implementaciji).

### 5. Rezultati testiranja

- H3 testovi: **3/3 pass** (finalni kombinovani run hotfix + backup: **15/15 pass**).

---

## 5. Ukupni rezultati testiranja nakon hotfix-a

Sve komande pokrenute u `C:\Users\Mihic\Desktop\ekspertiza - work`, nad izolovanim temp `state`, temp `backupDir`, `--bridge-url http://127.0.0.1:9`, temp bridge data dir, bez produkcijskog Bridge-a i bez produkcijskih podataka. Build je razvojni (`launcher/build.ps1` → `launcher/bin/EkspertizaLauncher.exe`, 253.440 B); nije release build.

1. **`node --test --test-concurrency=1 tests/phase4/launcher-hotfix.test.mjs tests/phase4/launcher-backup.test.mjs`**
   - **15/15 pass** (8 novih H1/H2/H3 testova + 7 postojećih backup testova).
2. **`node --test --test-concurrency=1 tests/phase3/launcher.test.mjs tests/phase3/release.test.mjs`**
   - **26/26 pass** (finalni run; launcher/update/rollback/shortcut/WebView2/migration/Excel + release ZIP/signature).
   - Tokom rada jedan intermedijarni run je imao 3 prolazna WebView2 migration timing neuspeha (source-page init race / read timing); sva 3 su pojedinačno prošla 3/3 i finalni full run je 26/26. To nije uzrokovano H1/H2/H3 izmenama i nije prikriveno.
3. **`node --test --test-concurrency=1 tests/characterization/01-... tests/characterization/02-... tests/characterization/03-... tests/characterization/04-... tests/characterization/05-backup-storage.test.mjs tests/phase2/storage-integrity.test.mjs tests/ux/ux-regression.test.mjs tests/phase3/shortcuts.test.mjs`**
   - **42/42 pass**.
4. **`node --test --test-concurrency=1 tests/phase4/camera-page.test.mjs tests/phase4/launcher-bridge-e2e.test.mjs tests/phase4/webview2-camera.test.mjs`**
   - **11/11 pass** (bez produkcijskog Bridge-a; real Bridge je pokretan u test harness-u nad temp podacima/portovima).
5. **`node tests/golden/capture.mjs --verify`**
   - **GOLDEN VERIFY OK: 16 outputs match tests/golden/manifest.json** (12 byte-exact, 4 canonicalized binary).

### Testovi pre/posle po nalozima (sažeto)

| Nalaz | Pre izmene | Posle izmene |
|---|---|---|
| H1 | Audit statički našao sirove URL logove u `WebView2Form`; nije bilo testa koji skenira log na tokene | 2 nova H1 testa (start/migration/redirect/API error/state) — pass; sve regresije pass |
| H2 | Nije bilo testa za FormClosed/stale/heartbeat; audit našao stale `appReady` | 3 nova H2 testa (lifecycle/reopen/stale/restart/real WebView2 close) — pass; sve regresije pass |
| H3 | Postojeći backup testovi nisu pokrivali prekid tokom validacije/finalizacije, `/error` race i simultani upload | 3 nova H3 testa (upload/validation/error/finalization/concurrency/no orphan) — pass; sve regresije pass |

---

## 6. Preostali rizici (van H1–H3, iz prvobitnog audita)

Ovi nalazi nisu deo tri blokirajuća hotfix zahteva i nisu menjani; ostaju za budući ciklus:

- **M1** `SaveSettingsLocked`/`SaveStateLocked` i dalje gutaju greške upisa; `UpdateSettings` može izgledati uspešno iako perzistencija nije prošla; `FileUtil.WriteAllTextAtomic` i dalje briše stari fajl pre `File.Move`.
- **M2** `UpdateSettings` i dalje zahteva upisiv folder i kada se backup isključuje; disable može biti blokiran ako je stari folder nedostupan.
- **M3** `x.bat`/postojeći eksterni server režim i dalje nema backup API na tom serveru; backup se tada ne izvršava (UI sada ispravno prikazuje sesiju, ali backup API nije dostupan).
- **M4** Validacija velikih fajlova je i dalje memorijski zahtevna (`File.ReadAllText` + `MiniJson` DOM); semantička validacija fotografija nije proširena.
- **M5** Nema apsolutnog timeout-a dok je `uploadInProgress=true`; spor/trickle upload sa važećim tokenom i dalje može dugo držati `running=true` (H2 heartbeat je aktivan, ali timeout nije apsolutan).
- **M6/M7** Restore ulaz reload-uje WebView2 pre izbora fajla; posle restore-a dnevni auto backup može ostati pre-restore stanja do sutra/ručnog backup-a.
- **M8** `ListBackups` se i dalje izvršava sinhrono na UI threadu; nedostupan mrežni folder može blokirati UI.
- **H1 test-only izuzetak**: `--browser-probe` namerno čuva sirov URL za postojeću Phase 3 proveru; stari logovi na disku nisu obrisani; rotacija produkcijskih sesijskih tokena nije potrebna jer se generišu po pokretanju, ali fiksne CLI tokene treba rotirati spolja.
- **H3 test gap**: direktan UI update/rollback tokom aktivnog upload-a nije automatizovan kroz UI klik; pokriven je zajednički `StopServer → MarkAppUnavailable` put kroz `/api/backup/unavailable` i postojeći update/rollback regresioni testovi.

## 7. Zaključna preporuka

Sva tri blokirajuća nalaza H1, H2 i H3 su implementirana i verifikovana novim regresionim testovima i postojećim suite-ovima; **nijedan od H1–H3 se ne označava kao neispravan ili PASS bez pokrića**. Preporuka: može se preći na završno testiranje hotfix izmena (H1/H2/H3), uz svest da preostali M/L rizici iz `LAUNCHER-BACKUP-FINAL-AUDIT.md` i dalje zahtevaju odluku/planiranje pre konačne release spreme. Sve izmene su necommit-ovane; nema commita, taga, installer-a ni release-a.
