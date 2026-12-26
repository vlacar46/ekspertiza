# EKSPERTIZA-FINAL-RELEASE-REPORT — Ekspertiza v5.3.0 (RELEASED)

Datum: 2026-12-25/26 (objavljeno 2026-12-25T23:14:21Z; lokalno 2026-12-26)
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`
Clean release checkout: `C:\Users\Mihic\Desktop\Ekspertiza-v5.3.0-Release-Clean`
Release-artifacts: `C:\Users\Mihic\Desktop\Ekspertiza-v5.3.0-Release-Artifacts`
Staging: `C:\Users\Mihic\Desktop\Ekspertiza-v5.3.0-Staging-Clean`
GitHub Release: **https://github.com/vlacar46/ekspertiza/releases/tag/v5.3.0** (ID `497818173`)
Post-release verifikacija: `GITHUB-RELEASE-VERIFICATION-REPORT.md`

> **STATUS: RELEASED — uspešno objavljeno i verifikovano.**
> Korisnik je izričito odobrio javnu objavu v5.3.0. Sve pre-publish i post-release provere su
> prošle: 15/15 artefakata objavljeno i SHA-256 verifikovano, RSA potpis manifesta validan,
> prethodni release v5.2.0 netaknut. Instalacija nove verzije preko postojeće instalacije nije
> pokrenuta.

## 1. Početno stanje projekta

- Repozitorijum: `https://github.com/vlacar46/ekspertiza.git`, grana `main` na početku:
  `75fc578b3a44dc55b103194c0843d56d3d9b4406` (`Release: Ekspertiza v5.2.0`); postojeći tagovi
  `v5.0.0`, `v5.1.0`, `v5.1.1`, `v5.2.0`.
- Published GitHub Release `v5.2.0` (Ekspertiza v5.2.0, `2026-12-25T08:49:16Z`) sa 15 asset-a
  (Setup.exe, ZIP, Bridge Setup/ZIP, Android APK-ovi, latest.json, latest.json.sig,
  release-info.json, SHA256SUMS.txt, uputstva, FINAL-CAMERA-REPORT.md) — ostao netaknut.
- U `-work` su postojale necommitovane UX i launcher-backup izmene iz prethodnih faza, kao i
  početni audit izveštaji. Instalirana aplikacija (`Ekspertiza-Install`), legacy folder
  (`ekspertiza`), `ekspertiza - release` (istorijski checkout) i produkcijski Camera Bridge nisu
  dirani tokom ovog procesa.
- Pre izmena provereni su Git status, branch, HEAD, tagovi, remote i `RELEASE-POLICY.md` /
  `AGENTS.md`.

## 2. Nalazi post-hotfix audita (Faza 1)

Kreiran je `LAUNCHER-BACKUP-POST-HOTFIX-AUDIT.md` (nezavisan statički pregled stvarnog koda):

| Nalaz | Ocena | Blokirajući problem |
| --- | --- | --- |
| H1 — LogSanitizer / tokeni | PASS WITH WARNINGS | Ne |
| H2 — Životni ciklus aplikacije | PASS WITH WARNINGS | Ne |
| H3 — Transakcioni integritet upload-a | PASS WITH WARNINGS | Ne |

Preostala upozorenja (detaljno u auditu):
- H1: stari logovi pre hotfix-a nisu brisani; tretirati kao osetljive; `--browser-probe` je namerno
  sirov test-only hook; fiksne CLI tokene rotirati spolja ako su korišćene.
- H2: Chromium timer throttling može privremeno prikazati `expired` dok je prozor minimiziran;
  nema pravog background export-a kada je aplikacija zatvorena (zahtev se odlaže);
  multi-tab/agent deli sesijski token; hard crash se detektuje heartbeat expiry-jem (≤8 s).
- H3: uski crash/power-loss prozor između `File.Move` i upisa state-a može ostaviti validnu
  arhivu bez state zapisa (auto recovery je pronalazi; nema gubitka podataka); otkazivanje posle
  ulaska u finalizacioni lock linearno je posle uspeha (idempotentno); M1/M4/M5 ostaju Medium.

Nije bilo potrebe za novim blokirajućim ispravkama u Fazi 2; nijedan H1–H3 problem nije prećutan.

## 3. Izvršene izmene / ispravke

### 3.1 Nasleđene UX + launcher-backup izmene (sada u commit-u)
- Launcher backup servis: `launcher/BackupService.cs` — automatski dnevni i ručni backup kroz
  postojeći `EkspertizaDB.exportSnapshot()` (format `ekspertiza-backup` v5), podešavanja
  (folder/keep/includePhotos/autoRotate), rotacija samo `Ekspertiza-auto-*.json` kopija, `.part`
  upload + validacija + atomično premeštanje, state/status.
- Session lifecycle: heartbeat 2 s, `/api/backup/heartbeat`, `/api/backup/unavailable`,
  stale expiry (8 s default), `deferred` ponašanje i ponovno otvaranje na `/ready`/`/next`,
  WebView2 `FormClosed`/startup failure i `StopServer` (update/rollback).
- Bezbednost: `LogSanitizer` u `launcher/LauncherCore.cs`, registracija tajni (migration, camera,
  bridge adapter, backup), sanitizacija URL-ova/headera/JSON-a/CR/LF u svim log nivoima;
  sanitizovani WebView2 probe i error poruke; bezbedne upload transakcije i cleanup.
- UI/UX: `launcher/LauncherUi.cs`, `LauncherApp.cs`, `ui/ux.js`, `ux.css` i UI moduli — Windows 11
  tema (light/dark), statusi servera/aplikacije/Bridge-a/backupa, tastaturna navigacija, modali,
  F1/F2, fotografije, bezbednost forme/drafta; `ui/backup-agent.js`; `index.html`, `sw.js`.
- Release/packaging alati: `launcher/build.ps1`, `release-lib.mjs` (uključen `ux.css`),
  `launcher.config.example.json`, `camera/packaging` skripte i dokumentacija.

### 3.2 Ispravke u ovom ciklusu
- `version.json`: `5.2.0` → **`5.3.0`**, `releaseId` **`2026.12.25-backup1`**, `2026-12-25`,
  release notes za v5.3.0.
- `launcher/LauncherCore.cs`: `LauncherVersion` `1.0.0` → **`5.3.0`** (usklađeno sa izdanjem).
- `sw.js`: cache ključ `ekspertiza-v65-20261225-v5.3.0-backup`; odgovarajuća provera u
  `tests/phase3/webview2-cases.mjs`.
- `camera/packaging`: preimenovan `Ekspertiza-5.2.0.iss` → `Ekspertiza-5.3.0.iss`, verzije i
  releaseId ažurirani u ISS/build-release/prepare-staging/test-installers; `prepare-staging.mjs`
  dodaje backup podrazumevana podešavanja u javni `launcher.config.json`; README-RELEASE,
  UPUTSTVO i README ažurirani na 5.3.0.
- `ARCHITECTURE.md` i `camera/README.md`: verzija/releaseId i opis v5.3.0 launcher backup/security/UX.
- `ui/dashboard.js`: uklonjen trailing whitespace (diff hygiene).
- **Test stabilizacija** (`tests/phase3/webview2-cases.mjs`, commit `1375638`): uklonjen
  nedeterministički race u WebView2 migration interruption testovima:
  - target test skript sada drži 4 s pre početka importa posle signaliziranja faze `importing`, pa
    kill zaista nastupa pre završetka importa;
  - posle kill-a se čeka 1.2 s pre restarta recovery-ja da WebView2 profil bude oslobođen.
  Ovo ne menja proizvodni kod i ne skriva grešku; oba testa su 3× ponovljena uspešno (2/2 svaki).

## 4. Spisak izmenjenih fajlova

Commit `7add6dd2643ff175e565fa3fca3c79c99d1e1743` (53 fajla):
`ARCHITECTURE.md`, `FINAL-DESKTOP-VERIFICATION-REPORT.md`, `KEYBOARD-NAVIGATION-AUDIT.md`,
`LAUNCHER-BACKUP-FINAL-AUDIT.md`, `LAUNCHER-BACKUP-HOTFIX-REPORT.md`,
`LAUNCHER-BACKUP-IMPLEMENTATION-REPORT.md`, `LAUNCHER-BACKUP-POST-HOTFIX-AUDIT.md`,
`UX-AUDIT-EKSPERTIZA.md`, `UX-IMPLEMENTATION-REPORT.md`, `version.json`, `index.html`, `sw.js`,
`camera/README.md`, `camera/packaging/Ekspertiza-5.2.0.iss → Ekspertiza-5.3.0.iss`,
`camera/packaging/README-RELEASE.txt`, `camera/packaging/README.md`,
`camera/packaging/UPUTSTVO-ZA-INSTALACIJU.txt`, `camera/packaging/build-release.ps1`,
`camera/packaging/prepare-staging.mjs`, `camera/packaging/test-installers.ps1`,
`documents/batch-export.js`, `documents/exporter.js`, `documents/mail.js`, `js/app.js`,
`js/generator_pdf.js`, `launcher/BackupService.cs`, `launcher/CameraIntegrationService.cs`,
`launcher/LauncherApp.cs`, `launcher/LauncherCore.cs`, `launcher/LauncherUi.cs`,
`launcher/MigrationService.cs`, `launcher/Models.cs`, `launcher/Program.cs`,
`launcher/WebView2Form.cs`, `launcher/bin/EkspertizaLauncher.exe`, `launcher/build.ps1`,
`launcher/launcher.config.example.json`, `launcher/release-lib.mjs`,
`tests/phase3/webview2-cases.mjs`, `tests/phase4/launcher-backup.test.mjs`,
`tests/phase4/launcher-hotfix.test.mjs`, `tests/ux/ux-regression.test.mjs`,
`ui/autocomplete.js`, `ui/backup-agent.js`, `ui/camera.js`, `ui/dashboard.js`, `ui/form.js`,
`ui/history.js`, `ui/migration.js`, `ui/photos.js`, `ui/settings.js`, `ui/ux.js`, `ux.css`.

Dodatno u commit-u `13756384cee29740e61e459259c6d8c7c6a613d2` (finalni tag `v5.3.0`):
`tests/phase3/webview2-cases.mjs` (stabilizacija testa, 4 insertions / 1 deletion).

## 5. Rezultati svih testova (Faza 3 i Faza 6 clean checkout)

Svi testovi su izvršavani sekvencijalno (`--test-concurrency=1`) zbog fiksnog porta 8080 i
launcher mutex-a, u izolovanim temp state/backup/bridge folderima; bez produkcijskog Bridge-a,
produkcijskih tokena i korisničkih podataka.

### 5.1 Finalni clean release checkout (`1375638`, tag `v5.3.0`)
| Grupa | Komanda | Rezultat |
| --- | --- | --- |
| Characterization + Phase 2 + shortcuts + UX | `node --test --test-concurrency=1 tests/characterization/01…06 tests/phase2/*.test.mjs tests/ux/ux-regression.test.mjs tests/phase3/shortcuts.test.mjs` | **48/48 pass**, 0 fail, 0 skipped |
| Phase 3 launcher + release | `node --test --test-concurrency=1 tests/phase3/launcher.test.mjs tests/phase3/release.test.mjs` | **26/26 pass**, 0 fail, 0 skipped |
| Phase 4 backup + hotfix | `node --test --test-concurrency=1 tests/phase4/launcher-hotfix.test.mjs tests/phase4/launcher-backup.test.mjs` | **15/15 pass**, 0 fail, 0 skipped |
| Phase 4 Camera/Bridge/WebView2 (nakon `dotnet build` Bridge-a u clean checkout-u) | `node --test --test-concurrency=1 tests/phase4/camera-page.test.mjs tests/phase4/launcher-bridge-e2e.test.mjs tests/phase4/webview2-camera.test.mjs` | **11/11 pass**, 0 fail, 0 skipped |
| Golden | `node tests/golden/capture.mjs --verify` | **16/16 OK** (12 byte-exact, 4 canonicalized binary) |
| Fixtures determinism | `node tests/fixtures/generate-fixtures.mjs --check` | **4/4 OK** |

**Ukupno: 100/100 testova PASS; 0 fail; 0 skipped; golden 16/16; fixture determinism PASS.**

### 5.2 Transparentne napomene o toku izvršavanja
- Prvi clean-checkout pokušaj Phase 3 grupe (pre test stabilizacije) pao je 1/26 na
  `migration interruption: aborted` (race: import je završio pre kill-a). Uzrok je bio
  nedeterministički test, ne proizvodni kod; test je stabilizovan u commitu `1375638`, ponovljen
  3× u `-work` (svaki put 2/2 pass) i finalni clean run je 26/26 pass.
- Prvi clean-checkout pokušaj Phase 4 Camera grupe pao je 2/11 jer u svežem klonu nedostaje
  git-ignored build izlaz Bridge DLL-a (`dotnet build` nije bio preduuslov u testu). Nakon
  `dotnet build camera/bridge/EkspertizaCameraBridge/EkspertizaCameraBridge.csproj -c Release`
  (0 warning, 0 error) ponovljen je 11/11 pass. Nije product greška.
- U `-work` su pre version bump-a takođe sve grupe prošle: 48/48, 26/26, 15/15, 11/11, golden
  16/16, fixture PASS; posle bump-a ponovljeni su release/launcher/hotfix testovi (24/24, 10/10).
- Tokom rada nije bilo preskočenih testova, nije uklonjen nijedan test i nijedan neuspeh nije
  prećutan.

## 6. Rezultati praktičnog testiranja (Faza 4)

Detalji: `FINAL-DESKTOP-VERIFICATION-REPORT.md` (u release checkout-u kandidata).

- Korišćen je isključivo razvojni `C:\Users\Mihic\Desktop\ekspertiza - work\launcher\bin\EkspertizaLauncher.exe`
  (253.440 B, rebuildovan iz izvora) sa potpuno izolovanim temp state/log/WebView2/backup/bridge
  folderima i slučajnim test tokenima; bez produkcijskog Bridge-a i bez korisničkih podataka.
- Automatizovani praktični WebView2+dev Bridge skript: **27/27 provera PASS**:
  realan GUI start, WebView2 prozor/naslov/ikona/runtime 159.0.4402.78, sanitizovan URL,
  2 sintetička naloga + originalna JPEG fotografija u IndexedDB, Camera target publikovan
  izolovanom dev Bridge-u (`bridgeConnected=true`), ručni backup kroz launcher API + WebView2
  agent, format v5, sadržaj naloga i JPEG-a, status success, 0 `.part`, graceful close,
  ponovni start sa perzistentnim podacima, bez duplog auto backup-a istog dana, log bez tokena
  i bez token-hash parametara.
- Restore u čist izolovani profil kroz dev launcher `--serve` + Chromium: uklonjen prethodni
  `99-26`, vraćeni `7-26`/`8-26` sa tačnim imenima kupaca i originalnom JPEG fotografijom
  (SHA-256 `06e15353067fc1bfff7c07d82607f2f280b8d7a3c2098fbe062f2603ff75c94c`); manual arhiva
  `Ekspertiza-manual-2026-12-25_231546.json` 12.406 B, SHA-256
  `591175538f16ac7d94ef1e9109bf02d0e4ca723ea10f0e1e6899b79321b3a151`.
- Vizuelno je snimljen i pregledan dark screenshot launcher-a (paleta, statusi, dugmad,
  „Svetla tema” dugme). Svetla tema nije uspešno kliknuta automatski; označena je kao
  **NEIZVRŠENO** u izveštaju.
- Jasno su označene **NEIZVRŠENE** ručne stavke: vizuelni light theme, ručni klikovi na launcher
  dugmad (Otvori aplikaciju / Otvori folder / Podesi backup / Vrati iz backup-a), ručni unos
  formom u WebView2, Windows print-to-PDF dijalog, otvaranje DOCX/XLSX u Wordu/Excelu,
  batch folder picker, fizički telefon/QR GUI Bridge. Funkcionalno su pokrivene automatizovanim
  testovima i/ili golden izlazima, ali nisu lažno predstavljene kao ručno PASS.

## 7. Backup i restore verifikacija

- Format `ekspertiza-backup` **v5** i IndexedDB šema (`ekspertiza-v5`, 3 object store-a) nisu
  menjani; nema migracije baze.
- Svih 22 backup scenarija iz zahteva je pokriveno postojećim i novim testovima (tabela u
  `FINAL-DESKTOP-VERIFICATION-REPORT.md`, sekcija 4): prvi start, dnevni auto backup, isti dan
  restart bez duplikata, sledeći dan, ručni backup, neuspeh + retry, nedostatak prostora, prekid
  procesa, prekid upload-a, konkusije/duplikati, veliki broj fotografija/priloga, validnost v5
  arhive, restore, rotacija 35→30, zaštita manual/safety/existing, promena foldera, disable/enable,
  zatvaranje tokom čekanja/backup-a, ponovno otvaranje, oporavak posle prekida, kompatibilnost
  starijih v5 arhiva.
- Sintetički podaci: fiksturi (`tests/fixtures/data`, `camera/testdata`) i test nalozi; nisu
  korišćeni produkcijski podaci. Restore provera poredi broj naloga, imena kupaca, broj i tačne
  bajtove/ SHA-256 fotografije; opsežniji testovi pokrivaju 12 naloga/podešavanja/istoriju/2
  fotografije i Phase 2 skup.

## 8. Bezbednosna i sadržinska provera (Faza 5)

- `git diff --check`: OK pre commita; nema trailing whitespace u finalnom commit-u.
- U clean release checkout-u nema trackovanih zabranjenih fajlova: `launcher.config.json`,
  `.env`, `.pem/.key/.p12/.pfx`, `.db/.sqlite/.ldb`, logovi, `launcher-state/` — **NONE**.
- Release ZIP: **87 fajlova**, samo produkcijski allowlist (`collectAppFiles`), bez `tests/`,
  `launcher/`, `dist/`, dotfiles, keys, config-a; sadrži `index.html`, `version.json`,
  `js/app.js`, `js/storage.js`, `sw.js`, `style.css`, `ux.css`, `ui/ux.js`, `ui/backup-agent.js`,
  `ui/camera.js`, `ui/migration.js`; svi lokalni `src/href` iz `index.html` se razrešavaju u ZIP-u;
  `version.json` u ZIP-u je `5.3.0`; bajtovi svih 87 fajlova identični su `collectAppFiles` iz
  clean checkout-a.
- Release artifact folder (15 fajlova): nema zabranjenih ekstenzija/fajlova; `SHA256SUMS.txt`
  verifikovan za svih 14 preostalih fajlova.
- Signing: production private key je izvan repozitorijuma i nikada nije štampan/kopiran/pakovan;
  `latest.json` potpis verifikovan (RSA PKCS#1 v1.5 SHA-256) i ugrađenim javnim ključem iz
  `launcher/TrustedPublicKey.cs` i produkcijskim javnim PEM-om; potvrđeno da su isti ključ;
  tamper-ovan manifest odbijen.
- Installer izolovani test (`camera/packaging/test-installers.ps1`): kombinovani i Bridge installer
  kompajlirani sa test AppId-jevima, instalirani u temp folder, provereni required fajlovi,
  HKCU Run autostart, repair/upgrade i uninstall; **PASS**; potvrđeno da je postojeća stvarna
  instalacija i njeni data folderi netaknuti (launcher hash, uninstall record, data listings
  nepromenjeni).
- `Ekspertiza-5.3.0-Setup.exe` i `EkspertizaCameraBridge-1.1.0-Setup.exe`: `NotSigned` kod
  Authenticode (kao i prethodna izdanja; nema komercijalnog code-signing sertifikata); integritet
  se proverava SHA-256 kroz `SHA256SUMS.txt`.
- Produkcijski Bridge procesi/instalacija i `C:\Users\Mihic\Desktop\ekspertiza - release` nisu
  dirani.

## 9. Git commit i tag

- Release commit (sve izmene osim stabilizacije testa):
  `7add6dd2643ff175e565fa3fca3c79c99d1e1743` — `Release: Ekspertiza v5.3.0 (launcher backup, security, UX)`
- Finalni commit na koji pokazuje tag (uključuje stabilizaciju testa):
  **`13756384cee29740e61e459259c6d8c7c6a613d2`** — `Stabilize WebView2 migration interruption tests`
- Tag: **`v5.3.0`** (annotated; push-ovan na `origin` u okviru odobrene objave). Remote tag
  objekat: `2a3d2b4d5f276044fa51ef243389d251a1019d18`; peeled commit:
  `13756384cee29740e61e459259c6d8c7c6a613d2`.
- Clean release checkout je kloniran iz taga `v5.3.0` sa `core.autocrlf=false` i potvrđen kao
  detached HEAD na `13756384cee29740e61e459259c6d8c7c6a613d2`, `describe --tags --exact-match`
  = `v5.3.0`. U njemu je nakon build-a jedina tracked izmena rebuildovani
  `launcher/bin/EkspertizaLauncher.exe` (iz istog izvornog koda); svi ostali tracked fajlovi
  odgovaraju tagu.
- Push-ovan je **isključivo tag**; remote `main` i dalje pokazuje na
  `75fc578b3a44dc55b103194c0843d56d3d9b4406`.

## 10. Release verzija

- Verzija: **5.3.0** (prethodno izdanje 5.2.0; minor povećanje zbog novih funkcionalnosti i
  većeg UX/launcher skupa izmena; nije ponovo korišćen nijedan postojeći tag).
- `releaseId`: **`2026.12.25-backup1`**; `releaseDate`: **`2026-12-25`**; `app`: `ekspertiza`.
- Usklađeno u: `version.json`, `LauncherVersion` (launcher EXE), `latest.json`, `release-info.json`,
  ZIP `version.json`, Inno Setup installer (`Ekspertiza-5.3.0.iss`, test-installer verifikacija),
  build/staging skripte, README-RELEASE/UPUTSTVO, `ARCHITECTURE.md`, objavljeni Git tag
  `v5.3.0` i GitHub release naslov `Ekspertiza v5.3.0`.
- Namera: čist web update paket + pun Windows combined installer (Ekspertiza 5.3.0 + Camera
  Bridge 1.1.0) + isti Bridge 1.1.0/Android Camera 1.0.0 kompatibilni artefakti; bez promene
  Camera protokola i bez promene backup formata v5.

## 11. GitHub release URL / status objave

- **Objavljeni URL:** **https://github.com/vlacar46/ekspertiza/releases/tag/v5.3.0**
  (GitHub release ID `497818173`, `draft=false`, `prerelease=false`, `target_commitish=main`,
  `published_at=2026-12-25T23:14:21Z`).
- Korisnik je izričito odobrio javnu objavu v5.3.0; push-ovan je samo tag `v5.3.0`, kreiran je
  GitHub Release `Ekspertiza v5.3.0` sa pripremljenim release notes i uploadovano je svih
  **15/15** artefakata iz `Ekspertiza-v5.3.0-Release-Artifacts` bez izmene sadržaja.
- **Transportna napomena:** prvi upload `EkspertizaCameraBridge-1.1.0-win-x64.zip` (58 MB)
  prekinut je mrežnim `fetch failed`-om i ostavio nekompletan GitHub asset u stanju `starter`
  (bez digest-a). Taj sopstveni nekompletni upload je obrisan, isti fajl je ponovo uploadovan
  streaming metodom; finalni asset je `uploaded` i SHA-256 mu odgovara lokalnom
  (`36bffb0c…604f`). Sadržaj nijednog artefakta nije menjan.
- GitHub prikazuje APK/skripte/fajlove iz lokalnog `android/` podfoldera pod baznim imenima
  (isto kao v5.2.0); svi bajtovi i SHA-256 su identični lokalnim fajlovima.
- **Post-release verifikacija:** 94/94 provera PASS u
  `GITHUB-RELEASE-VERIFICATION-REPORT.md`: 15/15 asseta `uploaded` sa digest-ima; svih 15
  skinuto sa GitHub release URL-ova i SHA-256 upoređen; `latest.json` i `.sig` skinuti i RSA
  potpis validan ugrađenim (`TrustedPublicKey.cs`) i produkcijskim javnim ključem; v5.2.0
  identičan pre/posle snapshot-u (15 asseta netaknuto); release stranica HTTP 200.

## 12. SHA-256 kontrolne sume (objavljeno i verifikovano)

Ceo `SHA256SUMS.txt` je objavljen na GitHub Release-u; svih 15 objavljenih asseta je skinuto i
SHA-256 je potvrđen. Ključne sume:

| Fajl | Veličina (B) | SHA-256 |
| --- | ---: | --- |
| `Ekspertiza-5.3.0-Setup.exe` | 46.063.817 | `93a5bd4f4c07877e1adbc1492773f74893426700fa77d7bd07c7aa7f0a73816c` |
| `Ekspertiza-5.3.0.zip` | 1.326.160 | `a1e25c390aa816b76210b414aa3d6eb7d6fea10e3a3f868a6a10f459d1490066` |
| `EkspertizaCameraBridge-1.1.0-Setup.exe` | 44.500.470 | `e2374b5a0f466dfc6135009b0348bdc5467cfbb926b08d74b8ca9115e4b24d38` |
| `EkspertizaCameraBridge-1.1.0-win-x64.zip` | 58.201.043 | `36bffb0c79fe56c9e9e79bda18c7401e6fef33540196f33a624b75f7e556604f` |
| `android/EkspertizaCamera-1.0.0-debug-installable.apk` | 17.011.278 | `80ac6d8b60438c28e40f082088a6a9602b008a6c4e58cef964daff5653b726fc` |
| `android/EkspertizaCamera-1.0.0-release-unsigned.apk` | 12.904.658 | `acbd8b008800b895ef14612d79022cfee493b19c1ffdfe7b4e9bb804248ef761` |
| `latest.json` | 769 | `2c686f2ed185b45062729b3620274b357ee685cd463f698a2273e5ff4367aa1c` |
| `latest.json.sig` | 513 | `5fbaf76774c269b78305c26a8ac234535b88a55f456e03b1f0bb500ef923d00f` |
| `release-info.json` | 332 | `d87f0e9e4fb2fbe00e3b1ff19a8dd544fc5eeff704e77e6712cddd739621a9f5` |
| `README-RELEASE.txt` | 1.318 | `381adce30f53257d9d3b24f5356004da57d1e5ace4bb90e442c3aa70c23dcbf6` |
| `UPUTSTVO-ZA-INSTALACIJU.txt` | 7.668 | `ecc1939563fd53d14c463a899359c899db08677a49b76dbc21edcf20023c6972` |
| `FINAL-CAMERA-REPORT.md` (istorijski Camera izveštaj) | 34.685 | `f603f446c5169ce388ffdde86189cc324e205ef6fb52d87ed926f4ebfa7555ef` |
| `SHA256SUMS.txt` (sadrži svih 14) | 1.329 | (nije sam sebe uključivao) |

`latest.json` package SHA-256 i size se poklapaju sa ZIP-om i `release-info.json`.

## 13. Preostali rizici i ograničenja

1. **H1–H3 Warnings** iz post-hotfix audita (stari logovi, timer throttling/transient expired,
   power-loss prozor, M1/M4/M5 ostaju Medium, `x.bat` režim bez backup API-ja, restore reload/
   stale daily auto, UI listanje foldera). Nisu blokirajući za ovaj release, ali ostaju u
   `LAUNCHER-BACKUP-POST-HOTFIX-AUDIT.md` i `LAUNCHER-BACKUP-FINAL-AUDIT.md`.
2. **Neizvršene ručne provere** (svetla tema, ručni GUI klikovi, print dijalog, Office otvaranje,
   fizički telefon) — navedene u `FINAL-DESKTOP-VERIFICATION-REPORT.md`, sekcija 6. Preporuka:
   uraditi kao deo prihvatne provere na ciljnoj Windows mašini.
3. **Instalatori nisu komercijalno code-signirani** (NotSigned); SHA-256 manifest je jedini
   integritetni dokaz pre pokretanja.
4. **`FINAL-CAMERA-REPORT.md`** u release paketu je istorijski v5.2.0 Camera izveštaj (Bridge/
   Android komponente su nepromenjene); glavni release notes za v5.3.0 su u `latest.json` i na
   GitHub Release-u.
5. **Lokalni artefakti** (`Ekspertiza-v5.3.0-*` na Desktop-u) i izveštaji
   (`EKSPERTIZA-FINAL-RELEASE-REPORT.md`, `GITHUB-RELEASE-VERIFICATION-REPORT.md`) nisu u Git
   tagu/release paketu; predstavljaju post-release dokumentaciju.

## 14. Konačna ocena

**RELEASED — uspešno objavljeno i verifikovano.**

- GitHub Release URL: **https://github.com/vlacar46/ekspertiza/releases/tag/v5.3.0**
- Tag/commit: **`v5.3.0`** → **`13756384cee29740e61e459259c6d8c7c6a613d2`**
- Objavljeno artefakata: **15/15**, svi preuzeti i SHA-256 verifikovani
- `latest.json` RSA potpis: **validan** (ugrađeni i produkcijski javni ključ)
- Prethodni release `v5.2.0`: **netaknut** (15 asseta identično pre/posle)
- Instalacija/upgrade postojeće aplikacije: **nije izvršena** (u skladu sa odobrenjem)
- Detaljna post-release verifikacija: `GITHUB-RELEASE-VERIFICATION-REPORT.md` (94/94 PASS)
