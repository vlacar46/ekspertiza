# LAUNCHER-BACKUP-POST-HOTFIX-AUDIT — Ekspertiza v5.2.0 (+ necommitovane izmene)

Datum: 2026-12-25
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`
Vrsta pregleda: **nezavisan, read-only statički audit stvarnog koda i testova** posle hotfix-a.
Pregledani dokumenti: `LAUNCHER-BACKUP-FINAL-AUDIT.md`, `LAUNCHER-BACKUP-HOTFIX-REPORT.md`,
`LAUNCHER-BACKUP-IMPLEMENTATION-REPORT.md`, `RELEASE-POLICY.md`, `AGENTS.md`.
U ovoj fazi nisu pokretani produkcioni procesi, produkcijski Camera Bridge, build, installer, release,
niti su menjani izvorni fajlovi, baza, korisnički podaci, backup arhive ili konfiguracija.
U ovoj fazi nisu ponovo izvršavani testovi; rezultati testova se verifikuju u Fazi 3.

## 0. Odluka

| Nalaz | Ocena | Blokirajući problem |
| --- | --- | --- |
| H1 — Zaštita tokena i logova | **PASS WITH WARNINGS** | Ne |
| H2 — Životni ciklus aplikacije i dostupnost | **PASS WITH WARNINGS** | Ne |
| H3 — Transakcioni integritet upload-a | **PASS WITH WARNINGS** | Ne |

Nema blokirajućih problema. Preostala upozorenja su dokumentovana u sekciji 4 i prenose se u završni
izveštaj; nisu razlog za zaustavljanje release procesa, ali moraju ostati vidljiva.

---

## 1. H1 — LogSanitizer i tokeni

### 1.1 Provereno u kodu

- **Centralna sanitizacija**: `Logger.Write` u `launcher/LauncherCore.cs` propušta svaku poruku kroz
  `LogSanitizer.Sanitize` pre nego što je upiše; `Info`, `Warn` i `Error` sve idu kroz isti `Write`.
  Nema posebnog debug kanala niti direktnog `File.AppendAllText` za log van `Logger`.
- **Registracija tajni pre upotrebe**:
  - `BackupService` konstruktor registruje backup token odmah posle izbora/generisanja, pre ijednog loga
    koji sadrži token i pre starta scheduler-a;
  - `MigrationService` konstruktor registruje migration token pre bilo kog loga;
  - `CameraIntegrationService` konstruktor registruje camera token i `--bridge-token` override;
  - DPAPI Bridge adapter token se registruje odmah posle uspešnog `ProtectedData.Unprotect` u
    `GetBridgeToken`, pre nego što se koristi u HTTP zahtevu;
  - URL-encoded varijanta se takođe registruje (`Uri.EscapeDataString`).
  - Provereni su svi `log.Info/Warn/Error` pozivi u `launcher/*.cs`; nijedan ne loguje sirov token
    pre registracije.
- **URL query/fragment/userinfo**:
  - `LogSanitizer.SafeUrl` za apsolutne `http/https` URL-ove izostavlja userinfo, ceo query i ceo
    fragment i vraća samo `scheme://host[:port]/path`;
  - za ostale apsolutne šeme seče query/fragment; `Sanitize` dodatno redaktuje parametre
    `camera`, `backup`, `migration`, `target`, `token`, `access_token`, `refresh_token`,
    `adapter_token`, `bridge_token` i njihove varijante;
  - `WebView2Form` koristi `SafeUrl` za start URL, `NavigateTo`, navigation completed log,
    `webview2-probe` URL, blocked navigation/popup i external URI probe/log;
  - `MigrationService.SourceUrl` i `BuildAppUrl` i dalje nose tokene u fragmentu za stvarnu
    navigaciju; to je funkcionalno potrebno i ne završava u logu.
- **Exception / API / JSON / header / alternativni zapisi**:
  - `Logger.Write` pokriva i exception poruke (uključujući `e.ToString()`);
  - `BackupService.HandleError` sanitizuje dolaznu `message` pre upisa u memoriju, `backup-state.json`
    i log; `lastError` i `records[].error` ne sadrže tokene;
  - `JsonRegex`, `HeaderRegex`, `PlainTokenRegex` i `BearerRegex` pokrivaju JSON, header-e
    (`X-Backup-Token`, `X-Camera-Token`, `X-Migration-Token`, `Authorization`), plain `key=value`
    i Bearer oblike;
  - registrovane tajne se redaktuju pre URL/JSON regex-a, pa su pokrivena i različita URL/JSON
    enkodiranja za stvarne tokene; produkcijski tokeni su heksadecimalni (bez karaktera koji se
    menjaju URL enkodiranjem);
  - CR/LF se zamjenjuju razmakom, čime je onemogućen log injection kroz error poruke.
- **Test-only putanje**:
  - `--browser-probe` u `LauncherApp.OpenBrowserUrl` namerno upisuje sirov URL (za postojeću Phase 3
    proveru camera tokena u URL-u). To nije `launcher.log`, nego test hook koji se ne koristi u
    produkciji; dokumentovano je kao test artefakt.
  - `webview2-probe` i `webview2-external-probe` u `WebView2Form` sada upisuju sanitizovan URL.
- **Stari logovi i rotacija**:
  - postojeći `launcher.log` fajlovi na disku nisu brisani; mogu sadržati tokene iz ranijih sesija;
  - procena iz hotfix izveštaja je tehnički ispravna: backup/camera/migration tokeni se generišu
    kripto-random po pokretanju procesa i ne čuvaju se u config-u, pa stari logovi sadrže istekle
    sesijske tokene posle restarta; produkcijski Bridge adapter token (DPAPI) nije logovan;
  - fiksne vrednosti iz `--backup-token`/`--camera-token`/`--migration-token` (test/dijagnostika)
    ostaju važeće dok se eksplicitno ne promene i treba ih rotirati spolja ako su korišćene van
    izolovanih testova.

### 1.2 Test pokrivenost (postojeći testovi)

- `H1 token log protection: WebView2 start URL, migration page and redirect ...` pokriva realan GUI
  WebView2 start/migration/redirect sa sva tri tokena i proverava odsustvo tokena/hash/query u logu.
- `H1 token log protection: API/exception/error paths ...` pokriva `/api/backup/error` sa tokenom u
  plain/header/URL/JSON/newline oblicima i proverava log, `backup-state.json` i `/api/backup/status`.
- `H2 WebView2 FormClosed ...` i ostali testovi dodatno proveravaju da tokeni nisu u logu.

### 1.3 Preostala upozorenja (H1)

1. Stari logovi pre hotfix-a nisu obrisani i tretiraju se kao osetljivi dijagnostički fajlovi; ne
   deliti ih u support paketima. Za fiksne CLI tokene uraditi spoljnu rotaciju.
2. `--browser-probe` je namerno sirov test hook; koristiti ga samo u izolovanim temp folderima.
3. Svaki budući tajni podatak mora biti registrovan kroz `LogSanitizer.RegisterSecret` ili ne sme
   ući u log poruku.

**Ocena H1: PASS WITH WARNINGS (nema blokirajućeg problema).**

---

## 2. H2 — Životni ciklus aplikacije i dostupnost

### 2.1 Provereno u kodu

- **Heartbeat i stale expiry**:
  - `ui/backup-agent.js` šalje `POST /api/backup/heartbeat` svake 2 s dok je stranica aktivna i
    `POST /api/backup/unavailable` sa `keepalive` na `pagehide`; token je u header-u, ne u URL-u;
  - `/ready`, `/next`, `/heartbeat` osvežavaju `lastAgentSeenUtc` (`TouchSessionLocked`);
  - `BackupService.IsSessionStaleLocked`/`ExpireSessionIfStaleLocked`/`AppReadyLocked` posle
    `--backup-session-stale-ms` (default 8000 ms) postavljaju `appReady=false`; tokom aktivnog upload-a
    stale se ne proglašava jer je upload dokaz života;
  - `GetUiStatus`/`StatusDictionary` vraćaju `appReady`, `appSession`
    (`active`/`unavailable`/`expired`), `lastAgentSeenUtc`, `lastSuccessName`,
    `lastSuccessPath`, `lastAutoSuccessName`.
- **Zatvaranje / startup failure / update / rollback**:
  - `WebView2Form.FormClosed` u `LauncherApp.ShowWebView2Window` zove
    `backup.MarkAppUnavailable("WebView2 aplikacija je zatvorena.")`;
  - startup-failure callback zove `backup.MarkAppUnavailable("WebView2 aplikacija se nije uspela pokrenuti.")`;
  - `StopServer` (update i rollback) zove `backup.MarkAppUnavailable("Lokalni server je zaustavljen ...")`;
  - `MarkAppUnavailable` odmah postavlja `appReady=false`, čisti `lastAgentSeenUtc` i ako postoji
    aktivan zahtev zove `DeferActiveIfCurrent`, koji bez beleženja greške postavlja
    `lastAttemptStatus="deferred"`, `lastError=""`, čisti `running/pending/uploadInProgress` i
    ostavlja prethodni uspešan backup netaknut;
  - odsustvo WebView2 procesa/ crash zavisi od heartbeat expiry-ja (nema `ProcessFailed` handlera),
    što je pokriveno 8 s prozorom.
- **Scheduler kada app nije dostupna**:
  - `SchedulerTick` ne poziva `QueueCheck` ako `!enabled || !ready || run`;
  - `CheckDailyIfDueAsync` i `RequestBackupAsync` proveravaju efektivnu dostupnost (`AppReadyLocked`)
    i vraćaju skipped `app_not_ready`/`app_unavailable` bez kreiranja fajla ili retry petlje;
  - `RequestBackupAsync` wait-loop prepoznaje stale/prekinutu sesiju i zove `DeferActiveIfCurrent`,
    umesto da čeka 180 s timeout;
  - novi `/ready`, `/heartbeat` ili `/next` ponovo otvaraju sesiju i `QueueCheck("app-ready")`
    pokreće dnevni backup ako danas još nije uspešan.
- **Status u UI**:
  - `ApplySessionPill` prikazuje `Aktivna`, `Aktivna (pregledač)`, `učitava…`, `sesija istekla`,
    `zatvorena` u zavisnosti od `AppReady`, `AppSessionState` i `appForm` stanja;
  - `RefreshBackupUi` prioritizuje `!AppReady` ispred greške/uspeha i ne prikazuje „u toku“,
    „danas sačuvan“ ili „uključen“ kao spremno stanje kada aplikacija nije dostupna;
  - `NextExpectedText` jasno razlikuje „čeka aplikaciju“ od „danas sačuvan“/„sutra“.
- **Gubitak/dupliranje deferred zahteva**:
  - deferred auto zahtev se ne retry-uje dok je app zatvorena; nakon otvaranja novi `/ready`
    pokreće dnevni check; pošto `lastAutoSuccessDate` nije postavljen, backup se izvršava;
  - uspešan dnevni backup sprečava duplikat istog dana i posle restarta;
  - manual zahtev prekinut zatvaranjem se vraća pozivaocu kao `Skipped`/`app_unavailable`
    (korisnik dobija poruku „nije sačuvan“), ne ostaje zauvek `running`.
- **Testovi**:
  - `H2 application session lifecycle ...` (open → defer → reopen → success → close during upload →
    stale → heartbeat → manual success);
  - `H2 launcher restart scheduler ...` (nema zahteva bez app, /ready pokreće, isti dan bez duplikata);
  - `H2 WebView2 FormClosed ...` (realni GUI WebView2 auto backup pa zatvaranje prozorom preko
    `--webview2-test-close-ms`, provera `appReady=false`/`unavailable`, server ostaje živ).

### 2.2 Preostala upozorenja (H2)

1. **Chromium timer throttling**: kada je WebView2 prozor minimiziran/ sakriven duže vreme, Chromium
   može prorediti `setInterval` heartbeat (intenzivno throttling do 1/min); `appSession` može
   privremeno preći u `expired` iako je prozor živ. Sledeći heartbeat (ili `/next`) vraća sesiju u
   `active` i `QueueCheck("app-ready")` nastavlja; nema gubitka podataka, ali status može biti
   privremeno netačan. Isto važi i ako je JS main thread blokiran duže od threshold-a (npr. veliki
   PDF/export).
2. **Nema pravog background export-a**: launcher ne pokreće skriveni WebView2; ako je aplikacija
   zatvorena, dnevni backup se odlaže do sledeće dostupne sesije (namerno, u skladu sa zahtevom
   „scheduler samo dok app može exportSnapshot“).
3. **Više tabova/agenata**: svi dele isti sesijski token; `pagehide` jednog taba može kratko
   označiti sesiju nedostupnom i odložiti aktivan upload, dok drugi tab heartbeat-om ne oporavi.
4. **WebView2 hard crash**: nema `ProcessFailed` callback-a; oslanja se na heartbeat expiry (≤8 s).
   Ako je upload u toku, `uploadInProgress` odlaže stale expire do prekida stream-a (povezano sa M5).

**Ocena H2: PASS WITH WARNINGS (nema blokirajućeg problema).**

---

## 3. H3 — Transakcioni integritet upload-a

### 3.1 Provereno u kodu

- **Provere aktivnosti kroz upload/validaciju**:
  - `OperationAbortedException` sa kodom `backup_canceled` (409);
  - `CheckUploadActive(id)` se zove pre početka, u svakoj iteraciji čitanja tela (pre i posle
    `Stream.Read`), pre i posle validacije i pre ulaska u finalizaciju;
  - `WaitWithCancel` se koristi za test/dijagnostičke delay-eve (`--backup-validation-delay-ms`,
    `--backup-finalize-delay-ms`, default 0) i prekida čekanje ako zahtev više nije aktivan.
- **Jedan kritični deo za finalizaciju** (`lock(gate)` u `HandleUpload`):
  - ponovna provera `UploadActiveLocked(activeId)` (running + uploadInProgress + isti id);
  - `currentKind` i `currentIncludePhotos` se čitaju pod lock-om (nema čitanja `currentKind` van
    lock-a; nema pogrešne klasifikacije `auto`/`manual`/`safety`);
  - `UniqueBackupName` bira ime pod lock-om; `FoundationMove(tmp, finalPath)` se izvršava tek
    posle toga; `FileInfo.Length` i `FinishActiveSuccessLocked` (upis state-a, poslednjeg uspeha,
    rotacije) su u istom kritičnom delu;
  - `FinishActiveSuccessLocked` čuva `AddRecordLocked` u try/catch; state/poslednji uspeh se
    ažuriraju tek posle validacije i premeštanja; rotacija se zove samo za `currentKind == "auto"`
    i `settings.AutoRotate`, posle uspeha.
- **Cleanup / orphan fajlovi**:
  - `movedFinalPath` se postavlja odmah posle `FoundationMove`; bilo koji izuzetak pre
    `handedToSuccess` briše `movedFinalPath` i `.part` (`TryDelete`);
  - ako `result == null` (zahtev je poništen u međuvremenu), finalni fajl se briše i baca se
    `OperationAbortedException`;
  - `handedToSuccess = true` posle uspešne finalizacije štiti validan fajl od cleanup-a u catch-u;
  - `.part` se briše na prekid/grešku; start launcher-a čisti preostale
    `.ekspertiza-backup-*.part` u efektivnom folderu (`CleanupStaleParts`); `CleanupStalePartsExcept`
    čuva tekući `.part` tokom upload-a.
- **Prekid / greška i prethodni backup**:
  - `MarkAppUnavailable`/`DeferActiveIfCurrent` čiste aktivan zahtev bez beleženja greške i bez
    diranja `lastSuccess*`/`lastAutoSuccess*`; upload handler na sledećoj proveri prekida rad i
    čisti temp/finalni fajl;
  - `FailActiveIfCurrent` (`/api/backup/error`, timeout) beleži failure, ali ne dira prethodni
    uspešan backup; `/error` posle već završenog uspeha je idempotentno no-op;
  - `HandleRequest` mapira `app_unavailable`/`app_not_ready` na 409; duplikat request-a je 409
    `busy`; duplikat upload-a je 409 `upload-in-progress`/`no-active-request`;
  - `uploadInProgress` se postavlja pod lock-om; istovremeni upload-i su odbijeni; druga
    `RequestBackupAsync` dobija `Busy`.
- **Integritet fajla**:
  - upis u `.part`, SHA-256 streaming, `fs.Flush(true)`, validacija celog JSON-a, zatim
    `File.Move` bez prepisivanja (`FoundationMove` odbija postojeći destinacioni fajl);
    `UniqueBackupName` + lock sprečavaju sudar imena;
  - rotacija `RotateAutoLocked` dira samo `Ekspertiza-auto-*.json` i eksplicitno čuva tekući fajl;
    manual/safety/existing fajlovi se ne brišu.
- **Testovi**:
  - `H3 upload transaction ...`: prekid tokom mrežnog upload-a (raw TCP pola tela + `/unavailable`,
    ista `MarkAppUnavailable` putanja kao `StopServer`/update/rollback), prekid tokom validacije,
    bez `.part`/orphan fajla, prethodni backup i SHA netaknuti, nakon toga uspešan backup;
  - `H3 /api/backup/error during validation/finalization and after success ...`: `/error` tokom
    validacije, trka sa finalizacijom (validation 300 ms + finalize lock 800 ms) — ili error pobeđuje
    bez fajla ili finalizacija pobeđuje sa validnim fajlom i `lastError=""`; nema orphan/parcijalnog
    fajla; kasni duplikat `/error` ne menja status;
  - `H3 concurrent requests and uploads ...`: dva simultana request-a (jedan 200, jedan 409 `busy`),
    ponovljen `/next` vraća isti jedini zahtev, drugi simultani upload 409 `upload-in-progress`,
    posle uspeha duplikat upload-a 409 `no-active-request`, tačno očekivani fajlovi, bez `.part`;
  - postojeći `launcher-backup.test.mjs` pokriva i kill procesa tokom upload-a i pronalazak
    `.part`-a koji se čisti na restartu.

### 3.2 Preostala upozorenja (H3)

1. **Uski power-loss/crash prozor posle `File.Move` a pre upisa state-a**: ako proces padne tačno
   između atomskog preimenovanja i `SaveStateLocked`, finalna arhiva je validna i vidljiva u
   folderu/listi, ali `backup-state.json` može ostati na `running`/starom uspehu. Na restartu
   `LoadState` beleži prekinut pokušaj; za auto backup `FindValidAutoBackupForDate` pronalazi
   današnji validan auto fajl i evidentira recovery, dok je manual fajl i dalje vidljiv u listi
   (nema gubitka ni korupcije podataka, ali status poslednjeg pokušaja može biti „prekinut“).
   Potpuna atomičnost preko dva fajla (arhiva + state) bez journal-a nije zagarantovana.
2. **Otkazivanje posle ulaska u finalizacioni lock**: pošto finalizacija drži `gate` kroz
   `File.Move` + state, `/error`/`unavailable` koji stigne u tom trenutku čeka lock i linearno je
   posle uspešne finalizacije (idempotentno no-op). Alternativa je „commit point“: zahtev je tada
   već završen uspešno, nema orphan-a. Prekidi pre finalizacionog lock-a zaustavljaju finalizaciju.
3. **M1 (nenapravljeno)**: `SaveStateLocked`/`SaveSettingsLocked` gutaju greške upisa, a
   `FileUtil.WriteAllTextAtomic` briše stari fajl pre `File.Move`; neuspeh perzistencije može
   ostaviti state/settings starijim od stvarnosti (arhive se ne brišu).
4. **M4/M5 (nenapravljeno)**: validacija celog snapshot-a je memorijski zahtevna
   (`File.ReadAllText` + `MiniJson`), a `uploadInProgress` nema apsolutni timeout (samo per-read
   timeout); ovo ostaje Medium rizik iz prvobitnog audita.
5. **Promena podešavanja u toku upload-a**: UI onemogućava dijalog dok je `running`, ali
   `POST /api/backup/settings` ne odbija izmenu tokom aktivnog upload-a; upload ostaje u
   `activeDir` (ispravno), a rotacija koristi tadašnje `settings.Keep/AutoRotate`. Nizak rizik.
6. **Test gap**: update/rollback tokom aktivnog upload-a nije pokrenut kroz sam UI klik, ali
   `StopServer` (koji update/rollback zovu) koristi istu `MarkAppUnavailable` putanju testiranu
   kroz `/api/backup/unavailable`; postojeći Phase 3 update/rollback testovi prolaze.

**Ocena H3: PASS WITH WARNINGS (nema blokirajućeg problema).**

---

## 4. Zaključak audita

- Sva tri blokirajuća nalaza iz `LAUNCHER-BACKUP-FINAL-AUDIT.md` (H1, H2, H3) su u kodu adresirana;
  nema novih blokirajućih problema u okviru H1–H3.
- Preostala upozorenja su uglavnom teorijski/robustnost rizici (stari logovi, timer throttling,
  power-loss prozor, M1/M4/M5) i zahtevaju dokumentovanje u završnom izveštaju, ne zaustavljanje
  procesa.
- Sledeća faza: kompletna regresiona provera (Faza 3), zatim praktična provera razvojnog launchera
  (Faza 4), završna provera projekta (Faza 5), release priprema (Faza 6) i kontrolna tačka pre
  objavljivanja (Faza 7).
