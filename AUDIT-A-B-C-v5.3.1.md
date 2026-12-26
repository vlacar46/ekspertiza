# AUDIT A+B+C — Ekspertiza v5.3.1

Datum: 2026-12-26  
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`  
Audit obim: Milestone A (cleanup/release sadrzaj), Milestone B (backup integritet), Milestone C (launcher sesija, tray/single-instance, external mode, code-signing procedura, combined installer), plus bezbednosni i regresioni pregled.  
Metod: nezavisan pregled stvarnog Git stanja, diff-a, izvornog koda, pakovanja i ponovljeno izvrsavanje kompletne regresije.  
Status odluke: **PASS WITH WARNINGS (nema CRITICAL/HIGH blokera; release v5.3.1 dozvoljen)**.

> U audit fazi nije menjan kod osim pripreme verzije `5.3.1` nakon sto je gate utvrdjen kao PASS WITH WARNINGS.
> Instalirana aplikacija, produkcijski Camera Bridge, korisnicki podaci, backup arhive i `-release` nisu dirani.
> Testovi su izvrseni isključivo sa sintetičkim podacima i izolovanim privremenim direktorijumima.

## 1. Faza 0 — Git i projektna inventura

### 1.1 Stanje pre release pripreme
- Branch: `main`
- HEAD: `13756384cee29740e61e459259c6d8c7c6a613d2` (tag `v5.3.0`)
- Remote: `origin https://github.com/vlacar46/ekspertiza.git`
- Tagovi: `v5.0.0`, `v5.1.0`, `v5.1.1`, `v5.2.0`, `v5.3.0`
- `v5.3.1` nije postojao lokalno ni na remote-u pre pripreme (provereno `git show-ref --tags v5.3.1` i `git ls-remote --tags origin refs/tags/v5.3.1`, prazno).
- `git diff --check`: PASS.
- Ignored fajlovi: samo build/Android output (`camera/android/.gradle`, `.kotlin`, `app/build`, `camera/bridge/.../bin|obj`, `camera/tests/.../bin|obj`); nisu izvor release paketa.
- Untracked pre pripreme: `docs/releases/v5.3.0/` (2 istorijska izvestaja), `MILESTONE-C-LAUNCHER-RELEASE-REPORT.md`, `tests/phase4/launcher-hardening.test.mjs`, `tests/phase4/launcher-milestone-c.test.mjs`.

### 1.2 Mapa promena A+B+C

| Oblast | Izmene | Relevantni fajlovi | Testovi | Rizik |
| --- | --- | --- | --- | --- |
| A — cleanup sadržaja | Uklonjena 4 mrtva fajla (`look-classic.css`, `js/vendor/jspdf.umd.min.js`, `data/editorakumulatora.html`, `data/editortekstova.html`); allowlista ociscena (`look-linear.css`, `js/`, `ui/backup-agent.js` ostaju); post-release izvestaji prebaceni u `docs/releases/v5.3.0/`; release pakovanje ne ukljucuje istorijske izvestaje osim eksplicitnog `-ReportPath` | `look-classic.css` (D), `js/vendor/jspdf.umd.min.js` (D), `data/editorakumulatora.html` (D), `data/editortekstova.html` (D), `launcher/release-lib.mjs`, `camera/packaging/build-release.ps1`, `README.txt`, `camera/packaging/README-RELEASE.txt`, `camera/packaging/UPUTSTVO-ZA-INSTALACIJU.txt`, `camera/packaging/build-release.ps1`, `tests/phase3/release.test.mjs`, `docs/releases/v5.3.0/*` | `tests/phase3/release.test.mjs`, `prepare-staging.mjs` izolovani test | Nizak — potvrdjeno odsustvo referenci i fajlova u ZIP-u |
| B — M1 atomika i propagacija gresaka | `FileUtil.WriteAllTextAtomic` temp+flush+`File.Replace`/`File.Move`, cleanup temp-a; `SaveStateLocked`/`SaveSettingsLocked` ne gutaju greske; rollback in-memory stanja; error kodovi `state_save_failed`/`settings_save_failed`; fail cleanup bez orphan fajlova | `launcher/LauncherCore.cs`, `launcher/BackupService.cs` | `tests/phase4/launcher-hardening.test.mjs` (M1 deo), `tests/phase4/launcher-hotfix.test.mjs` | Nizak |
| B — M2 disable kod nedostupnog foldera | `UpdateSettings` preskace proveru upisivosti samo kada se backup iskljucuje; enable i dalje validira folder | `launcher/BackupService.cs` | `launcher-hardening.test.mjs` | Nizak |
| B — M4 streaming validacija | Zamena `File.ReadAllText` + `MiniJson` DOM-a bounded-memory stream validatorom; cuva semantiku gresaka, duplih kljuceva, tipova, kv/foto brojaca, cancellation | `launcher/BackupService.cs` | `launcher-hardening.test.mjs` (semantika + ~20 MB snapshot), Phase 2/golden | Nizak/Srednji — pokriveno testovima i pregledom |
| B — M5 apsolutni upload timeout | `--backup-upload-timeout-seconds` apsolutni deadline kroz read/validaciju/finalizaciju/waiter; `upload_timeout` 408; cleanup `.part`/final/journal; ogrаничен drain | `launcher/BackupService.cs`, `launcher/Program.cs` | `launcher-hardening.test.mjs` (trickle read/waiter, validation, finalization) | Nizak |
| B — M6/M7 restore | `EkspertizaBackupAgent.openRestore()` bez navigacije; `WebView2Form.OpenRestoreSection` skripta + fallback; restore `notifyRestored` -> `/api/backup/restored`; ciscenje auto statusa i `autoInvalidatedBeforeUtc`; aktivan zahtev se odlaze | `ui/backup-agent.js`, `storage/backups.js`, `launcher/WebView2Form.cs`, `launcher/LauncherApp.cs`, `launcher/BackupService.cs` | `launcher-hardening.test.mjs` (M6/M7), `launcher-backup.test.mjs` (restore) | Nizak — videti F-01 za edge notifikacije |
| B — M8 async listanje | Background refresh + cache, UI ne poziva `Directory.GetFiles`; HTTP status ceka refresh; invalidation na promenu/success | `launcher/BackupService.cs`, `launcher/LauncherApp.cs` | `launcher-hardening.test.mjs` (M8), postojeci backup testovi | Nizak |
| B — crash journal | Journal pre `File.Move`; recovery validira SHA/validnost i upisuje success; invalid/stale orphan se brise; state save failure cuva journal/final za retry; test hook `--backup-crash-after-move` | `launcher/BackupService.cs` | `launcher-hardening.test.mjs` (valid recovery + corrupt orphan) | Nizak |
| C — H2 sesija | Per-page lease (`X-Backup-Page`), `/next` claim/handoff, poslednji tab unavailable, minimiziran prozor cuva sesiju, focus/visibility/pageshow heartbeat, `ProcessFailed` callback/reload/close | `launcher/BackupService.cs`, `launcher/LauncherApp.cs`, `launcher/WebView2Form.cs`, `ui/backup-agent.js` | `launcher-milestone-c.test.mjs` (2 testa), `launcher-hotfix.test.mjs` H2 | Nizak — videti F-02/F-03 |
| C — M3 external/x.bat | `ExternalServerMode`, `backupAvailable=false`, jasan UI status, bez tokena u URL-u, bez pozadinskih backup pokusaja, CLI `--serve` rezultat, x.bat napomena | `launcher/BackupService.cs`, `launcher/LauncherApp.cs`, `launcher/Program.cs`, `x.bat` | `launcher-milestone-c.test.mjs` (M3), Phase 3 launcher test | Nizak — videti F-04/F-07 |
| C — tray/single instance | Tray icon/meni, no-update auto-hide, minimize/close u tray, `Izlaz` stvarno zatvara; named pipe `open-app`, drugi proces exit 0 bez drugog servera, samo WebView2 aktivacija | `launcher/LauncherApp.cs`, `launcher/LauncherCore.cs`, `launcher/Program.cs` | `launcher-milestone-c.test.mjs` (tray/single-instance) | Nizak — videti F-05 |
| C — code signing/release | Dokumentovana odluka unsigned; `-SignThumbprint`/`-RequireCodeSignature`, SHA-256/RFC3161, `Get-AuthenticodeSignature`, `CODE-SIGNING.json`; fail-closed guard pre staginga | `camera/packaging/build-release.ps1`, `RELEASE-POLICY.md`, `camera/packaging/README-RELEASE.txt`, `camera/packaging/UPUTSTVO-ZA-INSTALACIJU.txt` | `launcher-milestone-c.test.mjs` (static), rucni fail-closed `-RequireCodeSignature` test | Nizak — videti F-06 |
| C — combined installer | Jedan Setup EXE payload: Launcher + app + Bridge; build guard proverava staging i `.iss`; dokumentovano da su instalirani procesi odvojeni | `camera/packaging/Ekspertiza-5.3.1.iss` (renamed from 5.3.0), `camera/packaging/prepare-staging.mjs`, `camera/packaging/build-release.ps1`, `camera/packaging/test-installers.ps1` | `launcher-milestone-c.test.mjs` (static), `prepare-staging` izolovani test | Nizak — instalacioni test u izolovanom VM-u nije izvrsen u ovoj sesiji |
| Release metadata | Verzija podignuta na `5.3.1`, releaseId `2026.12.26-milestone-abc`, datum `2026-12-26`; LauncherVersion, SW cache, ISS, test ocekivanja | `version.json`, `launcher/LauncherCore.cs`, `sw.js`, `camera/packaging/*`, `tests/phase3/webview2-cases.mjs`, `tests/phase4/launcher-milestone-c.test.mjs` | Phase 3 WebView2/release, Milestone C static | Nizak |

Sve promene su deo A+B+C ili pripreme verzije 5.3.1; nema nepovezanih izmena.

## 2. Faza A — cleanup i release sadrzaj

### 2.1 Uklonjeni fajlovi i reference
- `Test-Path` potvrduje da u `-work` ne postoje:
  `look-classic.css`, `js\vendor\jspdf.umd.min.js`, `data\editorakumulatora.html`, `data\editortekstova.html`.
- `js\vendor` direktorijum ne postoji; `js\jspdf.umd.min.js` (produkcijski fajl koji se koristi) postoji.
- Pretraga `index.html`, `sw.js`, `js/*.js`, `ui/*.js`, `storage/*.js`, `*.css`, `launcher/*`, `camera/packaging/*`, `tests/phase3/release.test.mjs` nije nasla reference na uklonjene putanje (`js/vendor`, `look-classic`, `editorakumulatora`, `editortekstova`). Preostali pomeni `jspdf.umd.min.js` odnose se na postojeci `js/jspdf.umd.min.js`.
- Arhive u `C:\Users\Mihic\Desktop\ekspertiza-old\removed-from-work-cleanup-20261226` i `...\work-old-artifacts-20261226` nisu koriscene kao izvor niti menjane.

### 2.2 Allowlista i release izvestaji
- `launcher/release-lib.mjs` allowlista: `APP_ROOT_FILES` sadrzi `look-linear.css`, `ux.css`, `style.css`, `sw.js`, `version.json`, `README.txt`; nema `look-classic.css` i nema `js/vendor/`.
- `APP_DIRS` ukljucuje `js`, `ui`, `data`, `storage`, `pdf`, `fonts`, `img` i ostale produkcijske direktorijume; `ALLOWED_EXTS` ogranicen na web/asset ekstenzije. Nema test/launcher/dist/config/log fajlova.
- `camera/packaging/build-release.ps1` istorijske izvestaje kopira samo ako je eksplicitno prosledjen `-ReportPath`; nema fallback-a na `FINAL-CAMERA-REPORT.md` niti bilo koji istorijski izvestaj.

### 2.3 Izolovani staging test (pre version bump-a)
Komanda: `node camera\packaging\prepare-staging.mjs --work "C:\Users\Mihic\Desktop\ekspertiza - work" --staging <temp>`  
Rezultat: `appFiles=83`, `appFilesOnDisk=83`, `stagedFiles=95`, `zipName=Ekspertiza-5.3.0.zip`, `zipSize=1193871 B` (prethodni baseline 83 fajla / 1.193.493 B; razlika +378 B objasnjena izmenama `ui/backup-agent.js` u Milestone C), `zipSha256=ff4ff69e7d73d8677587ffadc1b960ed1ddf17213878affef9ac8ee7fc3c47b4`.
Provere: sva 4 uklonjena fajla odsutna; `ux.css`, `ui/backup-agent.js`, svi potrebni HTML/JS/CSS/js/pdf fajlovi prisutni; ZIP sadrzi samo allowlist produkcijske fajlove. Staging je obrisan nakon testa.

## 3. Faza B — backup integritet (nalazi pregleda)

- **M1**: `FileUtil.WriteAllTextAtomic` pise u `.tmp-<guid>` u istom folderu, `StreamWriter.Flush` + `FileStream.Flush(true)`, zatim `File.Replace(tmp, path, null)` za postojeci fajl ili `File.Move` za novi; u `finally` brise temp ako commit nije uspeo. Read-only cilj je u testu izazvao `UnauthorizedAccessException`, stari fajl ostao netaknut, temp uklonjen. `SaveStateLocked`/`SaveSettingsLocked` vise ne hvataju exception; pozivi u `UpdateSettings`, `RequestBackupAsync` start/early-fail, `FinishActiveSuccessLocked`, `HandleRestored`, `DeferActiveIfCurrent`, `FailActiveIfCurrent`, recovery/check adoption imaju rollback snapshot-a ili vracaju `state_save_failed`/`settings_save_failed`. Preostali catch blokovi u tim putanjama su cleanup/notify/rotation/reading best-effort ili logovanje, ne pretvaraju neuspeh perzistencije u uspeh.
- **M2**: `UpdateSettings` zove `EnsureWritableDirectory` samo ako je `updated.Enabled`; disable sa nedostupnim/neispravnim folderom prolazi i cuva settings, enable sa istim folderom vraca 409 i ne menja persisted settings. Testirano u `launcher-hardening.test.mjs`.
- **M5**: deadline se postavlja pri prihvatanju upload-a i ne resetuje se; `UploadReadTimeoutMs` racuna preostalo vreme do deadline-a; `WaitWithCancel` proverava active+deadline svakih <=50 ms; waiter proverava `uploadDeadlineUtc` dok je `uploadInProgress`; timeout baca `OperationAbortedException("upload_timeout",408)`; catch u `HandleUpload` brise tmp/final/journal, zove `FailActiveIfCurrent("upload_timeout")` i drain je ogranicen na 600 ms. Testirano trickle upload-om (read+waiter), validation delay i finalization delay; nema `.part`/final/journal ostataka i nema laznog success-a.
- **M4**: stream validator cita UTF-8 u 32 KB bufferu, cuva najvise kratke capture stringove (64/32/0) i broji zapise; ne gradi DOM; ima depth limit 256, limit broja tokena i cancellation callback. Uporedjena semantika: format/version/photosIncluded/kv/photos redosled gresaka, duplirani kljucevi (poslednji pobeđuje), tipovi, prazni key/d, brojaci; testirano 24 semantic reject slucaja, duplicate/unknown field valid slucaj i ~20 MB snapshot. Nema memorijskog OOM puta u normalnom radu.
- **Crash journal**: journal se pise atomically pre `FoundationMove`; `RecoverUploadJournal` proverava sigurnost putanje/imena, postojanje finala, SHA-256 i punu semanticku validaciju; validan final upisuje success i brise journal; stariji journal u odnosu na noviji state brise necommitovan final; nevalidan/mismatch final brise i arhivira journal; state save greska cuva journal i final za sledeci restart; dva restarta ne dupliraju evidentiranje. Testiran crash posle move-a (valid recovery) i corrupt final (orphan removed, no false success).
- **M6/M7**: `restoreFullBackup` ceka `saveImportedBackup`, zatim `notifyRestored` (`/api/backup/restored`) pre reload-a; neuspesan import ne salje notifikaciju; uspesan restore brise `lastAutoSuccess*`, beleži `autoInvalidatedBeforeUtc`, odlaze aktivan zahtev pod istim `gate` lock-om (bez race-a sa finalizacijom) i `FindValidAutoBackupForDate` ignoriše auto fajlove starije od invalidation vremena; testirano in-page/GUI restore bez reload-a i novi auto fajl sa restauriranim podacima. Videti F-01 za failure notifikacije.
- **M8**: UI put `GetUiStatus` koristi cache (`CachedFilesSnapshot` -> `RequestFilesRefresh` pokrece background `Task.Run`), nikad ne poziva `Directory.GetFiles` na UI threadu; `ListBackups()` (synchronous) nije pozvan iz UI/API ruta; HTTP `/api/backup/status` ceka refresh sa `listDelayMs+5000` timeout-om; `UpdateSettings`/success/startup/invalidacija pokrecu refresh. Testirano `--backup-list-delay-ms 2500`: startup i `/ready` ne blokiraju, status vraca tacan sadrzaj.

## 4. Faza C — sesija, WebView2, external, tray, signing, installer

- **Per-page leases**: `X-Backup-Page`/`X-Backup-Tab`/JSON `pageId`/`tabId`/query `page`; normalizacija na 80 alnum/._- znakova; prazno/nevalidno -> `default`; `ready/heartbeat/next/upload` osvezavaju lease; `unavailable` brise samo svoj lease; poslednji lease -> `MarkAppUnavailable` + defer; `/next` claim `ClaimedPageId` sprečava duplikat, preuzima ako claimant vise nije aktivan/stale; page ID nije tretiran kao auth token (auth ostaje `X-Backup-Token` + Host/Origin). Dve stranice i handoff testirani API testom; real browser testirao pageId/header i heartbeat.
- **Browser lifecycle**: `focus`, `pageshow`, `visibilitychange` (visible) salju heartbeat+poll; `pagehide` salje keepalive unavailable sa pageId; heartbeat interval 2 s sa in-flight guard; reload generise novi pageId pa stari pagehide ne gasi novi lease. Blokiran JS thread moze privremeno izazvati stale expiry posle `sessionStaleMs`, zatim sledeci heartbeat/poll vraca `active` i QueueCheck; videti F-02.
- **Minimize/restore**: `WebView2Form.Resize/Activated` zovu `BackupService.SetAppWindowMinimized`; dok je minimized `IsSessionStaleLocked` ne expire-uje i ne brise lease; restore osvezava `LastSeenUtc` svih lease-ova. Real GUI test minimizirao > 2x stale threshold (600 ms) i potvrdio `appReady=true`, `windowMinimized=true`, zatim restore i `active`; log potvrduje oba prelaza.
- **ProcessFailed**: `CoreWebView2.ProcessFailed` je pretplacan; callback loguje, zove `MarkAppUnavailable`; `BrowserProcessExited` zatvara formu (launcher ostaje u tray-u, AppStarted reset); ostali kindovi reload-uju stranicu; realan GUI test sa `--webview2-test-process-failed-kind BrowserProcessExited` i `RenderProcessExited` potvrdio unavailable i recovery/reload; visestruki/utility kindovi prolaze kroz isti handler i reload/close grane.
- **External/x.bat**: `ExternalServerMode` se postavlja u GUI detect putu; `BuildAppUrl` ne dodaje backup/camera tokene; `GetUiStatus`/UI prikazuju `Backup: nije dostupan (x.bat)`, session pill `Aplikacija: eksterni server`, backup dugmad onemogucena, `NextExpectedText` jasna poruka; `CheckDailyIfDueAsync`, `RequestBackupAsync`, `SchedulerTick` odbijaju/ne pokrecu backup; CLI `--serve` vraca `existing-app-server` + `backupAvailable=false`, `externalServerMode=true`; `x.bat` ispisuje napomenu. Nema puta ka `RequestBackupAsync` iz UI-a u external modu (dugme onemoguceno i handler proverava mode).
- **Tray/single-instance**: `NotifyIcon` sa `Otvori Ekspertizu`/`Prikazi launcher`/`Izlaz`; no-update start hide u tray; minimize/close hide u tray; `Izlaz` postavlja exiting i zatvara appForm+server; Windows shutdown `CloseReason` prolazi cleanup; `DisposeTrayIcon` brise ikonu/meni. IPC: named pipe ime je SHA-256 hash normalizovanog `stateDir` (24 hex), server cita jednu liniju i validira `show`/default `open-app`, klijent salje `open-app` kratkim timeout-om (1800 ms) i izlazi exit 0; ako pipe nije dostupan fallback MessageBox (stari proces). Testirano stvarnim drugim GUI procesom: exit 0, nema drugog server loga/nav, postojeci launcher otvorio novi WebView2 prozor, ostao u tray-u.
- **Code-signing**: politika i skripta provereni; `-RequireCodeSignature` bez thumbprint-a vraca exit 1 pre staging/output kreiranja (provereno); unsigned put states `NotSigned`; `Sign-AndVerify` poziva `signtool sign /sha1 ... /fd SHA256 /tr ... /td SHA256`, zatim `Get-AuthenticodeSignature` zahteva `Valid`; `CODE-SIGNING.json` beleži odluku/status/signer/timestamp za Launcher, Bridge i oba installera; SHA256SUMS ga ukljucuje. Nema laznog/self-signed potpisa. Videti F-06 za timestamp cert assertion.
- **Combined installer**: `Ekspertiza-5.3.1.iss` payload ukljucuje `Ekspertiza\EkspertizaLauncher.exe`, `Ekspertiza\app\*`, `Bridge\EkspertizaCameraBridge.exe`; build proverava staging fajlove i `.iss` needle-e pre kompajliranja; `prepare-staging.mjs` dinamicki kopira `Ekspertiza-<version>.iss`; Bridge ostaje `1.1.0` (nema Bridge izmena). Instalirani Launcher/Bridge su odvojeni EXE/procesi, jasno dokumentovano. Instalacioni test sa test-AppId nije pokrenut u ovoj sesiji jer nema izolovanog Windows profila/VM-a (videti F-09).

## 5. Nalazi

| ID | Ozbiljnost | Lokacija | Dokaz / uslovi | Uticaj | Preporuka |
| --- | --- | --- | --- | --- | --- |
| F-01 | LOW (dokumentovano) | `storage/backups.js:6-11`, `launcher/BackupService.cs` `HandleRestored`, `CheckDailyIfDueAsync` | Ako `saveImportedBackup` uspe, a `notifyRestored` fetch ne stigne (npr. launcher se zatvara u tom trenutku), restore se i dalje zavrsava i reload; launcher ostaje sa starim `lastAutoSuccessDate=today` i starim auto fajlom. Pri sledecem pokretanju istog dana `CheckDailyIfDueAsync` vidi `lastAutoSuccessDate==today` i preskace novi auto backup; stari auto fajl ostaje kao dodatna kopija, a novi auto backup se pravi sledeceg dana ili rucnim backup-om. Nema gubitka/korupcije podataka jer su restaurirani podaci u IndexedDB. | Backup posle restore-a moze biti zastareo do sutra/rucnog backup-a u retkom prekidu notifikacije. | Poželjno: perzistirati pending restore invalidation pre/nezavisno od HTTP-a ili na sledecem `/ready` uporediti marker; nije blocker za v5.3.1. |
| F-02 | LOW (poznati H2 residual) | `ui/backup-agent.js` heartbeat, `launcher/BackupService.cs` `IsSessionStaleLocked` | Blokiran JS main thread duže od `sessionStaleMs` (npr. veliki PDF/export) zaustavlja heartbeat; ako upload nije u toku, sesija moze privremeno preci u expired; sledeci heartbeat/poll je vraca u active i QueueCheck. | Privremeno `expired`/odlozen backup; nema gubitka podataka ni trajnog zastoja. | Sledeci ciklus: produžiti native grace ili koristiti WebView2/native heartbeat za vreme dugih JS operacija. |
| F-03 | LOW | `ui/backup-agent.js` `pagehide`/`heartbeat`; `BackupService.HandleUnavailable` | In-flight heartbeat koji stigne posle `unavailable` moze kratko vratiti lease do `sessionStaleMs` (8 s default) iako je tab zatvoren; zatim lease istekne. | Kratkotrajno pogresan `activePages`; eventualno odlozen zahtev. | Sledeci ciklus: generisati monotonic lease epoch/token i ignorisati starije heartbeat-e. |
| F-04 | LOW | `x.bat` | `x.bat` ne radi preflight proveru porta; ako server vec radi, Python/Node bind ne uspe (OS ne dozvoljava drugi listener na istom portu), ali se URL ipak otvara. `x.bat` nije deo release ZIP-a. | Konfuzan console ispis/dupli browser tab; nema drugog servera niti korupcije. | Dodati preflight `netstat`/TCP proveru pre pokretanja servera u buducem dev skriptu. |
| F-05 | LOW | `LauncherIpc`/`LauncherForm.IpcLoop` | Named pipe nema eksplicitni `PipeSecurity` niti max duzinu linije; podrazumevani Windows ACL za per-user pipe i poruka samo `open-app`/`show`; lokalni isti-korisnik proces moze poslati veliku liniju (ogranicen rizik same-user). | Same-user UI activation/DoS najvise; nema pristupa podacima/tokenima preko pipe-a. | Sledeci ciklus: eksplicitni ACL za CurrentUser + max frame duzina i validacija. |
| F-06 | LOW | `camera/packaging/build-release.ps1` `Sign-AndVerify` | Kada se koristi komercijalni cert, proverava se `Status=Valid`; ne proverava se eksplicitno da je `TimeStamperCertificate` prisutan (signtool `/tr /td` bi trebalo da failuje, ali nema posebnog assertion-a). Trenutno izdanje je unsigned. | Potencijalno potpisan bez timestamp-a ako bi signtool vratio 0 bez timestamp-a. | Pre prvog potpisanog izdanja dodati uslov `state.timestampSigner` non-empty u `Sign-AndVerify`; za sada unsigned put je bezbedan. |
| F-07 | LOW | `LauncherApp.StartServerIfNeeded` | Ako je pri startu detektovan x.bat/externi server, launcher ostaje u external rezimu do restarta; nema automatskog preuzimanja servera kada x.bat prestane. | Korisnik mora restartovati launcher; status je jasan i backup se ne laze. | Sledeci ciklus: retry dugme / periodic detection. |
| F-08 | LOW | `SnapshotStreamValidator.ReadNumber` | Broj token duzi od 255 znakova se odbija kao neispravan; `MiniJson` bi teoretski parsirao neke patoloski duge brojeve. Realni Ekspertiza snapshotovi ne sadrze takve brojeve. | Nema uticaja na validne backup-e; strozija zastita od DoS-a. | Dokumentovano kao namerna granica; po potrebi povecati limit. |
| F-09 | INFO / NOT TESTED | combined installer / Office / physical QR | Instalacioni test sa test-AppId nije izvrsen u izolovanom Windows profilu/VM-u; Microsoft Word/Excel nisu instalirani (LibreOffice/Edge headless smoke PASS); fizicki telefon/QR skeniranje nije izvrseno (nema ADB/USB uredjaja; QR GUI render PASS). | Ostaje ljudska/VM prihvatna provera; nije dokaz neispravnosti. | Izvesti u izolovanom VM-u i na fizickom telefonu pre siroke distribucije; ne predstavljati kao PASS. |

Nema CRITICAL ni HIGH nalaza. MEDIUM nema; svi nalazi su LOW/INFO i dokumentovani.

## 6. Analiza test coverage-a

| Funkcionalnost | Tip testa | Pokrivenost | Ogranicenja | Rizik |
| --- | --- | --- | --- | --- |
| Cleanup/allowlista | Integration (ZIP build + Node assert), source inspection | 4 uklonjena fajla, allowlista, prepare-staging | Ne testira Inno installer runtime | Nizak |
| M1 atomic persistence / rollback | Integration (real launcher server + read-only fajlovi) | Settings/state start fail, finish fail, old file preserved, no orphan | Read-only atribut; nije testiran lock drugog procesa | Nizak |
| M2 disable sa nedostupnim folderom | Integration (HTTP API + failed path) | Disable prolazi, enable odbija, persisted state | UI dijalog nije kliknut rucno | Nizak |
| M5 apsolutni timeout | Integration (trickle socket, validation/finalization delay) | Sva 3 fazа + waiter + cleanup | Nije testiran stvarni mrezni prekid na svakom bajtu | Nizak |
| M4 streaming validacija | Integration/E2E (upload + ~20 MB fajl) + source inspection | Semantika, duplirani kljucevi, greske, veliki fajl | Nije meren RSS profil za 512 MB maksimum | Nizak |
| Crash journal | Integration (real crash hook `Environment.Exit(86)`) | Valid recovery, corrupt orphan, state failure | Nije testiran svaki moguci filesystem power-loss | Nizak |
| M6/M7 restore | E2E real Chromium/WebView2 + real GUI | No-reload open, notify, fresh auto backup, invalidacija | Failure notify edge F-01 nije E2E testiran | Nizak |
| M8 async listing | Integration (HTTP status + delay hook + startup timing) | Nonblocking startup/ready, cached status | Nije testiran stvarni spor mrezni disk | Nizak |
| H2 multi-tab/leases | Integration API + real browser events | 2 tabele, handoff, last unavailable, focus/visibility heartbeat | Nije testiran vise Windows sesija | Nizak |
| H2 minimize | Real GUI WebView2 test | >2x stale threshold, restore heartbeat | Nije testirano vise sati minimized | Nizak |
| H2 ProcessFailed | Real GUI test sa test hookom + source inspection | BrowserProcessExited close/unavailable, RenderProcessExited reload/recovery | Utility/visestruki realni procesi nisu odvojeno izazvani | Nizak |
| M3 external/x.bat | Real GUI external-browser probe + CLI serve test + static x.bat | URL bez tokena, log/status, CLI rezultat | Nije rucno kliknut UI u external rezimu | Nizak |
| Tray/single-instance | Real GUI process + named pipe second process | Auto-hide, close/tray survival, drugi proces exit 0, samo novi WebView2 | Nije testiran Windows shutdown ni multi-user sesija | Nizak/Srednji |
| Code-signing procedura | Source inspection + fail-closed `-RequireCodeSignature` CLI test | Unsigned decision, guard, JSON metadata | Commercial cert potpis/timestamp nije moguce testirati bez certa | Nizak (F-06) |
| Combined installer payload | Static/source inspection + staging/manifest | Launcher+app+Bridge u spec-u i stagingu | Instalacija/repair/uninstall nije izvrsena u ovoj sesiji (F-09) | Srednji (van release izvrsenja) |
| Office/print | LibreOffice/Edge headless smoke | DOCX/XLSX/print HTML validni | Microsoft Office/print dijalog nisu testirani | Srednji (ogranicenje) |
| Physical phone/QR | Bridge GUI screenshot render | QR GUI se renderuje | Fizicko skeniranje nije izvrseno | Srednji (ogranicenje) |
| H1 token leakage | Integration + real GUI log scan | Tokeni/URL/hash/headers nisu u logu | Stariji logovi pre hotfix-a nisu brisani | Nizak |
| H2/H3 hotfix regressions | Integration/E2E + real GUI | Session lifecycle, FormClosed, race, validation/finalization | Poznati residuali F-02/F-03 | Nizak |

## 7. Ponovljena kompletna regresija (u `-work`, posle version bump-a)

Sve komande su pokrenute iz `C:\Users\Mihic\Desktop\ekspertiza - work` sa `--test-concurrency=1`; svi testovi su koristili izolovane temp direktorijume i sinteticke podatke.

| Grupa | Komanda | Exit | PASS | FAIL | SKIP | Vreme | Log |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| G1 Characterization + Phase 2 + UX + shortcuts | `node --test --test-concurrency=1 tests/characterization/01-orders-numbering.test.mjs ... 06-phase1-architecture.test.mjs tests/phase2/large-dataset.test.mjs tests/phase2/migrations.test.mjs tests/phase2/storage-integrity.test.mjs tests/ux/ux-regression.test.mjs tests/phase3/shortcuts.test.mjs` | 0 | 48 | 0 | 0 | 390.9 s | tool output ovog audita |
| G2 Phase 3 launcher + release | `node --test --test-concurrency=1 tests/phase3/launcher.test.mjs tests/phase3/release.test.mjs` | 0 | 26 | 0 | 0 | 142.9 s | tool output ovog audita |
| G3 Phase 4 launcher/backup/hotfix/hardening/milestone-c | `node --test --test-concurrency=1 tests/phase4/launcher-hotfix.test.mjs tests/phase4/launcher-backup.test.mjs tests/phase4/launcher-hardening.test.mjs tests/phase4/launcher-milestone-c.test.mjs` | 0 | 28 | 0 | 0 | 312.5 s | tool output ovog audita |
| G4 Camera/Bridge/WebView2 | `node --test --test-concurrency=1 tests/phase4/camera-page.test.mjs tests/phase4/launcher-bridge-e2e.test.mjs tests/phase4/webview2-camera.test.mjs` | 0 | 11 | 0 | 0 | 112.5 s | tool output ovog audita |
| Golden verify | `node tests/golden/capture.mjs --verify` | 0 | 16/16 outputs | 0 | 0 | ~? | tool output |
| Fixture determinism | `node tests/fixtures/generate-fixtures.mjs --check` | 0 | 4/4 datasets | 0 | 0 | ~? | tool output |
| Ukupno | gornje grupe | 0 | **113 testova** | 0 | 0 | ~959 s | — |

Napomena: u prethodnom (Milestone C) prolazu jedan postojeci camera race test (`order change during content download`) je jednom istekao; pojedinacan rerun i ceo G4 su zatim prosli 9/9 i 11/11; u ovom finalnom post-bump G4 prolazu 11/11 bez ponavljanja.

## 8. Release gate odluka

- CRITICAL: **0**
- HIGH: **0**
- MEDIUM: **0** (dokumentovani LOW/INFO residuali F-01..F-09)
- Kompletna regresija: **113/113 PASS** (plus golden 16/16, fixtures PASS)
- Golden verify: **PASS**
- Fixture determinism: **PASS**
- Release ZIP allowlist/cleanup: **PASS** (izolovani staging; finalni clean-checkout build se dokumentuje u `RELEASE-v5.3.1-REPORT.md`)
- Installer payload: **PASS (static/staging/build check)**; instalacioni repair/uninstall test u izolovanom VM-u: **NOT RUN** (F-09)
- Code-signing: **unsigned odluka dokumentovana**; fail-closed guard `-RequireCodeSignature` **PASS**; komercijalni cert nije prisutan.
- Bezbednost: nema CRITICAL/HIGH; H1 token leakage i loopback auth provereni kroz testove i pregled; F-05/F-06 LOW hardening preporuke.
- Integritet podataka: nema CRITICAL/HIGH; M1/M4/M5/journal/M6/M7 provereni.

**Odluka: AUDIT PASS WITH WARNINGS — dozvoljena priprema i objava v5.3.1.**

## 9. Ogranicenja / NOT TESTED
- Fizicki telefon i QR skeniranje: **NOT TESTED** (nema ADB/USB uredjaja; Xiaomi 14T Pro je prisutan samo kao Bluetooth audio uredjaj). Bridge QR GUI render u izolovanom temp profilu: PASS kao vizuelni/pipeline smoke, ne kao fizicko uparivanje.
- Microsoft Word/Excel GUI: **NOT TESTED** (nisu instalirani). LibreOffice headless DOCX/XLSX -> PDF i Edge headless print-to-PDF su prosli kao kompatibilnostni smoke, ne kao Microsoft Office test.
- Windows print-to-PDF dijalog: **NOT TESTED** rucno; print putanja pokrivena WebView2 testom (print pozvan) i Edge print-to-PDF smoke-om.
- Instalacioni test (install/repair/uninstall u izolovanom profilu/VM-u): **NOT RUN** u ovoj sesiji; payload i .iss provereni, build ce biti izvrsen iz clean checkout-a.
- Multi-user Windows sesije i stvarni Windows shutdown: **NOT TESTED**; kod pregledan (CloseReason, per-user pipe, tray disposal).
- Stvarni prekid napajanja u svakoj tacki journal-a: **NOT TESTED**; pokrivene glavne crash tacke kroz `--backup-crash-after-move`, corrupt orphan i state-save failure.
