# MILESTONE C — Launcher sesija i release zrelost (rezultat)

Datum: 2026-12-26  
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`  
Status: **implementirano i verifikovano u razvojnom prostoru; sve izmene su necommitovane.**  
Nije uradjen commit, tag, release build iz `-release`, instalacija, publish niti je dirana instalirana aplikacija
(`Ekspertiza-Install`), legacy folder (`ekspertiza`), produkcijski Camera Bridge ni korisnicki podaci.

## 1. H2 — WebView2 sesija, minimiziranje, multi-tab i ProcessFailed

### Implementirano
- **Per-page sesije (`launcher/BackupService.cs`)**:
  - `ready`, `heartbeat`, `next`, `unavailable` i `upload` primaju `X-Backup-Page` header (podrzani su i JSON
    `pageId`/`tabId` i query `page`/`pageId`); stari pozivi bez page ID-a koriste `default` lease (backward-compatible).
  - Svaka stranica ima sopstveni `PageSession` lease. `unavailable` sa jedne stranice uklanja samo taj lease; sesija
    ostaje aktivna dok postoji bilo koja sveza stranica. Tek zatvaranje poslednje stranice poziva
    `MarkAppUnavailable` i odlaze aktivan zahtev (bez prekida upload-a druge stranice).
  - `/next` dodeljuje pending zahtev prvoj stranici koja ga preuzme (`ClaimedPageId`); druga stranica ne dobija
    duplikat. Ako stranica koja je preuzela zahtev zatvori/istekne, druga stranica preuzima isti zahtev.
- **Minimizirani WebView2 / throttle (`launcher/BackupService.cs`, `launcher/LauncherApp.cs`, `launcher/WebView2Form.cs`)**:
  - `WebView2Form.Resize`/`Activated` javljaju `BackupService.SetAppWindowMinimized(bool)`.
  - Dok je prozor minimiziran, sesija ostaje `active` bez obzira na to sto Chromium throttluje JS tajmere; na
    restore/fokus se svim aktivnim page lease-ovima osvezava grace vreme.
- **Fokus/visibility heartbeat (`ui/backup-agent.js`)**:
  - Svaki dokument generise svoj `pageId` (novi po reload-u, da stari `pagehide` ne ugasi novi lease) i salje ga u
    `X-Backup-Page` header-u.
  - `focus`, `pageshow` i `visibilitychange` (kada je stranica vidljiva) odmah salju heartbeat i pokrecu poll;
    `heartbeat` ima in-flight guard.
- **ProcessFailed (`launcher/WebView2Form.cs`, `launcher/LauncherApp.cs`)**:
  - `CoreWebView2.ProcessFailed` je pretplacan. Svaki dogadjaj se loguje (bez tokena), `LauncherApp` odmah zove
    `BackupService.MarkAppUnavailable`, prikazuje status i osvezava UI.
  - `BrowserProcessExited`: forma se zatvara (launcher ostaje aktivan u tray-u).
  - Ostali procesni prekidi (npr. `RenderProcessExited`): stranica se reload-uje; nakon reload-a novi agent lease
    ponovo vraca sesiju u `active`.
  - Test hookovi: `--webview2-test-minimize-ms`, `--webview2-test-restore-ms`,
    `--webview2-test-process-failed-ms`, `--webview2-test-process-failed-kind`.

### Regresija
- `tests/phase4/launcher-milestone-c.test.mjs`:
  - multi-tab API: page A/B lease, claim handoff, zatvaranje jednog taba ne prekida zahtev, poslednji tab -> deferred;
  - realni browser: `focus`/`visibilitychange` salju trenutni heartbeat;
  - realni GUI WebView2: minimiziran > 2x stale threshold -> sesija ostaje aktivna; restore -> aktivna;
  - realni GUI WebView2: `BrowserProcessExited` -> `appReady=false/unavailable`; `RenderProcessExited` -> reload i
    ponovno `active`.

## 2. M3 — x.bat / existing-server rezim

- `BackupService` ima eksplicitan `ExternalServerMode` / `ExternalServerMessage`:
  - `/api/backup/status` vraca `backupAvailable=false`, `externalServerMode=true`, `externalServerMessage`;
  - `CheckDailyIfDueAsync`/`RequestBackupAsync` vracaju `external_server_mode` sa jasnom porukom umesto lazne
    „backup ukljucen“/„ceka aplikaciju“.
- `LauncherApp`:
  - kada detektuje postojeci server na portu, zove `backup.MarkExternalServerMode(...)` i ne dodaje backup/camera
    tokene u URL stranice (`BuildAppUrl`);
  - UI pill: `Backup: nije dostupan (x.bat)`, session pill `Aplikacija: eksterni server`, backup dugmad
    (Napravi backup/Podesi backup) onemogucena, jasan tekst razloga.
  - Kada launcher ponovo pokrene sopstveni server, `ClearExternalServerMode()` vraca normalno stanje.
- CLI `--serve` existing-app-server rezultat sada nosi `backupAvailable=false`, `externalServerMode=true` i poruku
  da backup API nije dostupan.
- `x.bat` ispisuje jasnu napomenu da u tom rezimu automatski backup i backup API nisu dostupni i da treba pokrenuti
  `EkspertizaLauncher.exe` za automatski backup.
- Test: `M3 existing-server/x.bat mode ...` (URL bez tokena, log poruke, tray hide, CLI rezultat).

## 3. Tray, single-instance i „samo WebView2“ ponovno pokretanje

- `LauncherForm` sada ima `NotifyIcon` tray ikonu sa menijem:
  - `Otvori Ekspertizu` (otvara/aktivira WebView2),
  - `Prikazi launcher`,
  - `Izlaz` (stvarno zatvara launcher, WebView2 i server).
- Kada nema dostupnog/instaliranog update-a, launcher se posle starta automatski sakriva u tray
  (`Launcher hidden to tray (no update available)`); minimizacija i korisnicko zatvaranje prozora (X) takodje
  sakrivaju u tray dok postoji tray rezim. Update/rollback i dalje rade iz launcher prozora.
- **Single-instance IPC (`LauncherIpc`, `Program.RunGuiMode`, named pipe po state folderu)**:
  - vec pokrenut launcher slusa named pipe; drugi GUI poziv (npr. ponovni klik na desktop precicu) salje `open-app`
    i izlazi sa kodom 0 bez MessageBox-a i bez pokretanja drugog servera/launchera;
  - postojeci launcher tada poziva `OpenAppFromLauncher`, sto aktivira postojeci WebView2 prozor ili otvara samo novi
    WebView2 prozor; launcher prozor ostaje sakriven u tray-u;
  - ako je drugi poziv stigao tokom startup-a, zahtev se pamti i izvrsava odmah posle zavrsetka startup-a.
- `ShowWebView2Window` vise ne prikazuje launcher prozor pri otvaranju aplikacije.
- Bridge je i ranije imao tray ponasanje (`NotifyIcon`, minimize/close u tray, `Izlaz`); nije mu menjan kod.
- Test: `Launcher tray: no-update startup hides to tray; second desktop launch ...` (start -> hide log, app closed
  -> launcher ziv, drugi proces exit 0, log „opening/activating WebView2 only“, broj navigacija 2, broj server startova 1).

### Launcher i Bridge u jednom Setup EXE
- Verifikovana je kombinovana Inno Setup specifikacija `Ekspertiza-5.3.0.iss` i build guard u
  `camera/packaging/build-release.ps1`:
  - jedan `Ekspertiza-5.3.0-Setup.exe` sadrzi Launcher EXE, produkcijski `app\` i Bridge EXE (+ WebView2 DLL-ove,
    config, precice, opcioni autostart Bridge-a);
  - build sada pre kompajliranja proverava prisustvo sva tri payload-a i da ih `.iss` stvarno ukljucuje.
- Napomena o arhitekturi: „jedan EXE“ je kombinovani **installer**; instalirani Launcher (.NET Framework 4.8
  WinForms) i Camera Bridge (.NET 10 self-contained) ostaju odvojeni procesi/EXE fajlovi, sto je postojeci
  potvrdeni dizajn; nije radjen rizican merge dva razlicita runtime-a u jedan proces.
- Test: `Milestone C release maturity ...` proverava `.iss` payload i build guard.

## 4. Odluka o komercijalnom code-signing-u i provera u release proceduri

- **Odluka:** za ovu release liniju Windows EXE/installer-i ostaju **unsigned** — nema komercijalnog OV/EV
  Authenticode sertifikata u projektu i nije napravljen lazan/self-signed zamenski sertifikat. SmartScreen
  upozorenje je dokumentovan rizik; integritet se proverava preko `SHA256SUMS.txt`.
- `camera/packaging/build-release.ps1` sada podrzava komercijalno potpisivanje:
  - `-SignThumbprint <sha1>` + opciono `-SignToolPath`/`-TimestampUrl` (podrazumevano DigiCert RFC 3161);
  - SHA-256 + timestamp potpis staged `EkspertizaLauncher.exe`, staged `EkspertizaCameraBridge.exe`, kombinovanog
    Setup-a i Bridge Setup-a, sa `Get-AuthenticodeSignature` verifikacijom `Status=Valid`;
  - `-RequireCodeSignature` odbija build bez thumbprint-a (provereno: exit 1, nije napravljen staging/out);
  - upisuje `CODE-SIGNING.json` u release izlaz sa odlukom, statusom, signerom i timestamp-om; SHA256SUMS ga ukljucuje.
- `RELEASE-POLICY.md` sekcija 13 dokumentuje odluku, zabranu lazno potpisanih izjava, korake verifikacije
  (`CODE-SIGNING.json` + `Get-AuthenticodeSignature` na installerima) i stop-uslove; `README-RELEASE.txt` i
  `UPUTSTVO-ZA-INSTALACIJU.txt` azurirani.
- Provereno na razvojnom exe-u: `Get-AuthenticodeSignature launcher\bin\EkspertizaLauncher.exe` -> `NotSigned`
  (ocekivano za decision).

## 5. Rucne prihvatne provere (stvarno izvrseno / ogranicenja)

| Stavka | Rezultat | Dokaz / napomena |
| --- | --- | --- |
| Svetla tema launcher-a | **PASS (realan GUI screenshot + provera svetline)** | Launch sa `--launcher-theme light --launcher-screenshot`, realan WebView2 prozor; PNG 996x939, prosecna svetlina 238.2, ugao RGB 192,206,220, log `theme=light`. Tamna tema ostaje podrazumevana po Windows podesavanju. |
| GUI dugme „Napravi backup sada“ | **PASS (realan GUI handler + WebView2 agent)** | Seeded WebView2 profil, `--test-manual-backup-on-ready` pokrenuo `RunManualBackupAsync` iz launcher UI-a; sacuvan `Ekspertiza-manual-2026-12-26_182520.json` (1580 B, kv=7, nalog `1-26` prisutan, format v5/photosIncluded=true); log `Manual backup saved from launcher UI`. |
| GUI dugme „Otvori folder backup-a“ | **PASS** | `--test-open-folder-on-ready` pokrenuo `OpenBackupFolder`; log `Backup folder opened: <temp backup dir>`; Windows Shell COM enumerisao stvarni Explorer prozor za taj folder (zatvoren nakon provere). |
| GUI dugme „Vrati iz backup-a“ | **PASS (automatizovani realni GUI test iz Milestone B)** | `M6 launcher restore entry opens restore UI in existing WebView2 page without navigation/reload` + in-page restore test; potvrdjeno bez reload-a launcher stranice i sa svjezim auto backup-om posle restore-a. |
| Print / Office | **PASS (automatizovana kompatibilnost) / ograniceno** | Microsoft Word/Excel nisu instalirani; LibreOffice headless je uspesno otvorio app-exportovane fajlove: DOCX -> PDF 172.781 B (`%PDF-`), XLSX -> PDF 135.106 B; Edge headless `--print-to-pdf` na app print HTML -> 276.424 B PDF. Stvarni Windows print-to-PDF dijalog i rucni klik u Microsoft Wordu/Excelu nisu izvedeni (nema Office-a/print dijaloga u ovoj sesiji). |
| Fizicki telefon / QR | **NEIZVRSENO (fizicko skeniranje)** | Bridge GUI `--page qr --screenshot` u izolovanom temp profilu uspesno renderovao QR stranicu (67.387 B PNG). Nema ADB/USB uredjaja; Xiaomi 14T Pro je prisutan samo kao Bluetooth audio uredjaj, pa fizicko skeniranje QR-a Android aplikacijom nije izvedeno. Protokol/mTLS/QR payload su pokriveni postojecim automatizovanim testovima. |

## 6. Rezultati regresije (finalni prolaz)

- Launcher build: `launcher\bin\EkspertizaLauncher.exe` (294.912 B) — `launcher\build.ps1` PASS.
- Phase 4 launcher/backup/hotfix/hardening/milestone-c: **28/28 PASS**
  - ukljucuje M1/M2/M4/M5/crash-journal/M6/M7/M8 (7), H1/H2/H3 hotfix (8), backup suite (7), Milestone C (6).
- Phase 3 launcher/release/WebView2: **26/26 PASS**.
- Phase 4 camera/Bridge/WebView2: **11/11 PASS** (prvi prolaz je jednom imao timeout postojeceg race testa
  `order change during content download`; pojedinacni rerun 9/9 i ceo ponovljeni group 11/11 PASS).
- Characterization/Phase 2/UX/shortcuts: **48/48 PASS**.
- Golden verify: **16/16 OK**; fixture determinism: **PASS**.
- **Ukupno: 113/113 testova PASS**, golden 16/16, fixtures PASS.
- Nije radjen release build iz `-release`, niti je diran instalirani `Ekspertiza-Install` / produkcijski Bridge.

## 7. Preostale napomene
- Windows code-signing ostaje otvorena poslovna odluka: kada se nabavi komercijalni sertifikat, treba ga uvesti u
  Windows cert store i pokrenuti build sa `-SignThumbprint` + `-RequireCodeSignature`, pa verifikovati `CODE-SIGNING.json`.
- Fizicki telefon/QR skeniranje i rucni Microsoft Office/print dijalog ostaju ljudske prihvatne tacke (gore jasno
  oznacene), dok su sve funkcionalne putanje pokrivene automatizovanim testovima.
