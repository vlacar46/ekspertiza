# Ekspertiza Camera — Završni izveštaj integracije (Faze 2–6)

- **Datum:** 2026-12-25
- **Status:** Završene Faze 2–6 u okviru tehničkih i bezbednosnih granica; sve automatske provere PASS; završni Windows paketi, Android APK-ovi i uputstva pripremljeni.
- **Ekspertiza:** verzija **5.2.0**, `releaseId` `2026.12.25-camera1`, `releaseDate` `2026-12-25`
- **Ekspertiza Camera Bridge:** verzija **1.1.0** (self-contained Windows x64)
- **Android Ekspertiza Camera:** ostala **1.0.0** (`versionCode 2`), izvorni kod Android aplikacije **nije menjan**
- **Izvori:** Git repozitorijum (`<repo-root>`); Bridge, Android, packaging, testovi i sintetički test podaci u `camera/` direktorijumu
- **Release staging:** `<release-staging>`
- **Isporuka:** `<release-output>`
- **Backup originala:** `<original-backup>`

> Ovaj paket je lokalno pripremljen i **nije objavljen** na GitHub; Git tagovi, postojeći release paketi i instalirana Ekspertiza 5.1.1 nisu dirani.

---

## 1. Završene faze

| Faza | Sadržaj | Status |
|---|---|---|
| **Faza 2 — Adapter u Ekspertizi** | `ui/camera.js`, `appendCameraPhoto` u `js/storage.js`, bezbedno određivanje aktivnog sačuvanog naloga, target lease/heartbeat/release, guard neposredno pre IndexedDB transakcije, originalni JPEG bez rekompresije, SHA-256, idempotencija, serijalizacija sa `persistPhotos`, osvežavanje galerije, ponašanje pri promeni/preimenovanju/brisanju naloga | **ZAVRŠENO** |
| **Faza 3 — Povezivanje komponenti** | Android Camera → Windows Bridge → Launcher API → Ekspertiza adapter → IndexedDB → ACK → Android potvrda; `CameraIntegrationService` u launcher-u, `/api/camera/*`, katalog naloga, target lease, delivery queue, claim/content/ack/nack, automatsko i ručno pridruživanje; Bridge ne pristupa IndexedDB | **ZAVRŠENO** |
| **Faza 4 — Stabilnost i bezbednost** | Automatizovani testovi celog toka i graničnih slučajeva, stvarni telefon, stvarni WebView2, stvarni Bridge, race guard, gubitak ACK-a, storage greška, restart Bridge-a, bezbednosne provere; 0 pogrešnih naloga / 0 duplikata / 0 izgubljenih originala u testovima | **ZAVRŠENO** |
| **Faza 5 — Korisnički interfejs** | Bridge GUI 1.1.0: Pregled, Uparivanje/QR, Telefoni, Prenosi, Čeka Ekspertizu, Greške; status adaptera/Ekspertize, target lease, katalog, red isporuke; ručno pridruživanje; Android dizajn netaknut | **ZAVRŠENO** |
| **Faza 6 — Pakovanje i instalacija** | Kombinovani per-user Setup (Ekspertiza + Bridge), samostalni Bridge Setup, portable Bridge ZIP, Ekspertiza app ZIP, Android debug APK + unsigned release APK + skripta/uputstvo za potpisivanje, autostart opcija, očuvanje podataka pri upgrade-u/deinstalaciji, uputstva i SHA-256 | **ZAVRŠENO** (vidi ograničenja) |

---

## 2. Arhitektura konačnog sistema

```text
Android Ekspertiza Camera 1.0.0
  |  QR pairing, mTLS + pin, 512 KiB chunk upload, SHA-256, JPEG <= 12 MP
  v
Windows Bridge 1.1.0 (tray/GUI + headless Core, per-user)
  |  LAN HTTPS 8443 (samo privatne mreže), mDNS UDP 5353
  |  Loopback Adapter API 127.0.0.1:8444 + X-Bridge-Adapter-Token (DPAPI adapter.token)
  |  state.json (atomski upis), photos/<deviceId>/<photoId>.jpg (original), delivery queue, target lease
  ^
  |  /adapter/v1/status, catalog, target acquire/heartbeat/release,
  |  deliveries, claim, content, ack, nack, manual-assign
  |
Ekspertiza Launcher (EkspertizaLauncher.exe 5.2.0)
  |  http://127.0.0.1:8080 static server + loopback /api/migration/* + /api/camera/*
  |  /api/camera/*: X-Camera-Token (po pokretanju, u URL fragmentu #camera=..., briše se iz URL-a),
  |  Host/Origin provere, bez CORS-a, Cache-Control: no-store
  |  CameraIntegrationService čita DPAPI adapter.token i zove Bridge; ne otvara IndexedDB
  |  WebView2 prozor (bez host objekata, bez permisija, bez DevTools)
  v
Ekspertiza web stranica (index.html, ui/camera.js)
  |  aktivni nalog = otvoren sačuvan dokument u formi (ili sačuvan NALOG edit sa f_id_br === NAL_EDIT)
  |  target acquire/heartbeat/release + katalog sačuvanih naloga
  |  pending → claim → content → SHA-256 + JPEG dimenzije → guard → appendCameraPhoto → flush → ACK
  v
IndexedDB ekspertiza-v5 (VERZIJA 1, STORE-OVI I KEYPATH NEPROMENJENI)
  fotografije/nalog:<broj> { key, photos: [ { d, w, h, sha256?, sourceId?, source?, addedAt? } ], updated }
```

### 2.1 Ključne invarijante

- **`assigned` samo posle stvarnog upisa:** Android `complete` sa važećim targetom vraća
  `state=unassigned`, `reason=awaiting_ekspertiza`, `orderNo=null` (Android 1.0.0 WAITING).
  Bridge menja fotografiju u `assigned` tek na adapter `ack`, a stranica šalje `ack` tek posle
  IndexedDB transakcije i `flush()`.
- **Bezbedan aktivni nalog:** nov, nesačuvan `NALOG` nema target; dashboard nema target;
  sačuvan dokument otvoren u formi ima target; `NALOG` edit sačuvanog naloga ima target samo
  dok je `f_id_br === NAL_EDIT`. Promena broja, izlazak iz forme, brisanje/preimenovanje ili
  restore odmah uklanjaju/prisilno zatvaraju target.
- **Guard neposredno pre transakcije:** `EkspertizaDB.appendCameraPhoto` unutar jedinstvenog
  `enqueue` reda čeka `open()`, sinhrono poziva `guard()` (proverava živi UI, `Nal.peek`,
  `published.targetId`, lease i `orderInstanceId`) i tek ako prođe otvara `readwrite`
  transakciju. Ako guard odbije, nema upisa; stranica šalje `nack(target_changed/order_missing)`.
- **Bez automatskog preusmeravanja:** stara fotografija se nikada ne upisuje u novi nalog;
  ostaje nedodeljena i kasnije se eksplicitno ručno pridružuje.
- **Idempotencija:** `appendCameraPhoto` detektuje duplikat po `sourceId` ili `sha256` u istom
  nalogu i vraća `alreadyPresent=true` bez novog upisa; `updatePhotos` i `appendCameraPhoto` su
  u istom serijalizovanom redu pa ručni unos/brisanje i kamera ne mogu pregaziti jedno drugo.
- **Originalni JPEG:** nijedan sloj ne rekompresuje niti skalira; SHA-256 bajtova jednak je
  kroz telefon → Bridge → IndexedDB `d`; proverene su i dimenzije iz JPEG SOF markerа.
- **Bridge ne pristupa IndexedDB:** jedini pisac je stranica Ekspertize; Bridge čuva original i
  queue; launcher prosleđuje tok kroz loopback API.
- **Bezbednost:** `/adapter/*` samo loopback + token (DPAPI `CurrentUser`), sakriven na LAN
  listeneru (404); `/api/camera/*` i `/api/migration/*` loopback + Host/Origin + token;
  `/api/*` se ne kešira u Service Worker-u; tokeni se ne loguju niti stavljaju u localStorage.
- **Očuvanje podataka:** `ekspertiza-v5` ostaje verzija 1, `podaci` (`kv`), `fotografije`
  (`keyPath: 'key'`) i `rezervne_kopije` (`keyPath: 'id'`) nepromenjeni; nova polja u
  fotografijama su opciona i backward-compatible sa `{d,w,h}`. Backup/restore/migracija/PDF
  nastavljaju da rade (16/16 golden i svi regresioni testovi).

---

## 3. Izmenjeni i novi fajlovi

### 3.1 Ekspertiza (`ekspertiza - work`) — izmene su nekomitovane na `v5.1.1` (`bd76ba7`)

| Fajl | Promena |
|---|---|
| `ui/camera.js` | **Novo.** Page controller: token iz hash-a u memoriji, active-order derivacija, target lifecycle, katalog sync, pending/claim/content/ack/nack, SHA/dimenzije, guard, poziv `appendCameraPhoto`, refresh UI |
| `launcher/CameraIntegrationService.cs` | **Novo.** Loopback `/api/camera/*` ruter, auth (Host/Origin/X-Camera-Token), DPAPI čitanje Bridge tokena, HTTP klijent ka Bridge adapter API-ju, proxy/stream originala, mapiranje grešaka; `CompositeLocalHttpHandler` |
| `js/storage.js` | Novi `updatePhotos` i `appendCameraPhoto` unutar postojećeg `enqueue` reda; dedupe po `sourceId`/`sha256`; guard pre transakcije; bez promene šeme/verzije |
| `ui/photos.js` | `persistPhotos`, `addPhotos`, `removePhotoAt` prebačeni na serijalizovani `updatePhotos`; `applyPhotosRecord` osvežava `PHOTOS`/`thumbs` samo za otvoren nalog |
| `js/app.js` | Poziv `window.EkspertizaCamera.start()` nakon inicijalizacije; bez efekta ako nema `#camera=` tokena |
| `index.html` | Uključen `ui/camera.js` pre `js/app.js` |
| `ui/migration.js` | `appUrl()` čuva `#camera` token kroz redirect posle migracije |
| `storage/backups.js` | `restoreFullBackup` suspenduje kameru pre zamene IndexedDB; resume pri neuspehu |
| `sw.js` | Cache bump `ekspertiza-v62-20261225-camera`, dodat `ui/camera.js`; `/api/*` i dalje network-only |
| `launcher/LauncherApp.cs` | Kompozitni API handler, `CameraIntegrationService`, URL sa `#camera=` / `ui/migration.html#target=...&camera=...`, `OpenBrowser` fallback sa tokenom, `EnsureApiServices` |
| `launcher/Models.cs` | `LauncherConfig.BridgeUrl`, `BridgeDataDir` (podrazumevano `http://127.0.0.1:8444` / `%LOCALAPPDATA%\EkspertizaCameraBridgePoC`) |
| `launcher/Program.cs` | `--serve` režim koristi kompozitni handler i `CameraIntegrationService`; usage dopunjen |
| `launcher/build.ps1` | Uključen `CameraIntegrationService.cs`, referenca `System.Security.dll` (DPAPI) |
| `launcher/launcher.config.example.json` | Dodati `BridgeUrl`, `BridgeDataDir`; `AutoOpenBrowser` ostaje `false` |
| `launcher/bin/EkspertizaLauncher.exe` | Ponovo izgrađen (154.112 B); original u backup-u |
| `version.json` | `5.2.0` / `2026.12.25-camera1` / `2026-12-25` |
| `ARCHITECTURE.md` | Dokumentovana Camera integracija |
| `tests/phase4/camera-test-helpers.mjs`, `camera-page.test.mjs`, `launcher-bridge-e2e.test.mjs`, `webview2-camera.test.mjs` | **Novo.** 11 testova (vidi sekciju 5) |
| `tests/support/server.mjs` | Opcioni `onRequest` hook za test API (nema uticaja bez hooka) |
| `tests/phase3/webview2-cases.mjs` | Ažurirana očekivana SW cache oznaka i fallback browser URL sa `#camera=` |

Postojeći `EkspertizaLauncher.exe` u korenu radnog prostora i `docs/CAMERA-INTEGRATION-PLAN.md` bili su untracked pre početka i nisu dirani. Git istorija/tagovi/remote nisu menjani. `ekspertiza - release` je ostao u istom (prethodno postojećem) stanju i nije korišćen za build.

### 3.2 Camera PoC (`camera`)

| Fajl | Promena |
|---|---|
| `bridge/EkspertizaCameraBridge/Program.cs` | Mock adapter više nije podrazumevano uključen u GUI-ju; uključuje se eksplicitno `--mock-adapter` (integrisana Ekspertiza je podrazumevani adapter) |
| `bridge/EkspertizaCameraBridge/Gui/Pages.cs` | Pregled prikazuje stvarni status „EKSPERTIZA ADAPTER“ (povezana Ekspertiza/otvoren nalog/lease/katalog/red isporuke) kada mock nije aktivan; mock kartica ostaje za razvoj |
| `bridge/EkspertizaCameraBridge/Gui/MainForm.cs` | Naslovni pill „EKSPERTIZA CAMERA“ |
| `bridge/EkspertizaCameraBridge.Core/BridgeOptions.cs`, `*.csproj` | Verzija Bridge-a `1.1.0` |
| `testdata/test-photo-320x240.jpg`, `test-photo-320x240-b.jpg` | Novi sintetički mali JPEG test fixture-ovi (distinktni SHA-256) |
| `tests/real-phone-e2e.mjs` | **Novo.** Fizički Android test harness (real phone → real Bridge → real launcher/page → IndexedDB → ACK) |
| `packaging/*` | **Novo.** `prepare-staging.mjs`, `build-release.ps1`, `.iss` installer skripte, `test-installers.ps1`, Android signing skripta/uputstvo, release uputstva |
| `artifacts/final-release/*` | **Novo.** Screenshotovi finalnog GUI-ja, test logovi, installer testovi, real-phone E2E dokazi, signing smoke |
| `artifacts/phase1-gui/tests`, `legacy-tests` | Osveženi logovi/re­zultati za Bridge 1.1.0 (14/14 i 12/12) |

Android izvorni kod (`android/`), AndroidManifest, Gradle skripte i postojeći debug APK nisu menjani. Novi `app-release-unsigned.apk` je build istog Android 1.0.0 koda (`assembleRelease`). Stari Phase 1 paket `EkspertizaCameraBridge-1.0.0-phase1-win-x64.zip` i `PHASE1-REPORT.md` su sačuvani kao istorijski baseline.

### 3.3 Sačuvane originalne verzije i vraćanje

`<original-backup>\` sadrži:

- `originals\` — originalne verzije svih 17 izmenjenih tracked fajlova iz Git `HEAD` (`v5.1.1` / `bd76ba7`), uključujući originalni `launcher/bin/EkspertizaLauncher.exe` (137.216 B);
- `HEAD-originals.zip` — zip istih originala;
- `changes-from-HEAD.patch` — kompletan diff (uključujući binarne promene);
- `ORIGINALS-SHA256.txt`, `BASELINE.txt`, `GIT-STATUS-AT-BACKUP.txt`.

Vraćanje na prethodno stanje: `git -C "<repo-root>" restore -- .` (ili kopiranje iz `originals\`) i uklanjanje novih fajlova `ui/camera.js`, `launcher/CameraIntegrationService.cs`, `tests/phase4/`. Camera PoC nije Git repozitorijum; stari Phase 1 paket i izveštaj su sačuvani u `artifacts/phase1-gui/` i `PHASE1-REPORT.md`, a ovaj izveštaj dokumentuje sve izmene Bridge-a.

---

## 4. Rezultati testova

Okruženje: Windows 11 Pro x64 (build 26300), .NET SDK 10.0.405 / runtime 10.0.16, Node.js v26.15.0, JDK 23.0.2, Android SDK 35, Inno Setup 7.1.1 x64, Xiaomi test device (Android 16) preko USB RNDIS-a.

Svi rezultati su **PASS** osim eksplicitno navedenih **NOT TESTED** stavki u sekciji 6.

### 4.1 Automatski testovi

| Suite | Rezultat | Dokaz |
|---|---|---|
| C# Bridge Phase 1 (`tests/Phase1BridgeTests`, Bridge 1.1.0) | **14 / 14 PASS** | `artifacts/final-release/test-logs/dotnet-phase1-tests.log`, `artifacts/phase1-gui/tests/phase1-test-results.json` |
| C# Bridge legacy (`tests/BridgeIntegrationTests`) | **12 / 12 PASS** | `artifacts/final-release/test-logs/dotnet-legacy-tests.log`, `artifacts/phase1-gui/legacy-tests/` |
| Node characterization (`tests/characterization/01`–`06`) | **30 / 30 PASS** | `test-logs/node-characterization.log` |
| Node Phase 2 (`tests/phase2/*`) | **9 / 9 PASS** | `test-logs/node-phase2.log` |
| Node Phase 3 (`tests/phase3/*`: launcher/updater/WebView2/migration/shortcuts/release) | **31 / 31 PASS** | `test-logs/node-phase3.log` |
| Golden izlazi (`node tests/golden/capture.mjs --verify`) | **16 / 16 PASS** (12 byte-exact, 4 canonicalized binary) | `test-logs/golden-verify.log` |
| Node Phase 4 — Camera integration (`tests/phase4/*`, `--test-concurrency=1`) | **11 / 11 PASS** | `test-logs/node-phase4.log` |
| Android JUnit (`testDebugUnitTest`) | **3 / 3 PASS** | `test-logs/android-unit-tests.xml` |
| Android lint (`lintDebug`) | **0 errors, 14 warnings** (verzije zavisnosti/typography, postojeće) | `test-logs/android-lint-results-debug.txt` |
| Android `assembleRelease` | **BUILD SUCCESSFUL** | `test-logs/android-assembleRelease.log` |
| Installer testovi (test-AppId kopije, bez diranja prave 5.1.1 instalacije) | **PASS** — combined i bridge: install, HKCU Run autostart, repair/upgrade, uninstall; prava 5.1.1 instalacija i data folderi nepromenjeni | `artifacts/final-release/installer-tests/` |
| Packaged Bridge 1.1.0 smoke (`--headless` + adapter status; 6 GUI screenshotova) | **PASS** | `artifacts/final-release/packaged-bridge-smoke.txt`, `screenshots/` |
| Android signing toolchain smoke (privremeni test ključ, nije produkcijski) | **PASS** (v2/v3 potpis verifikovan) | `artifacts/final-release/signing-tool-test.txt` |

Napomena: Node Phase 4 fajlovi koji pokreću launcher/WebView2 moraju se izvršavati sekvencijalno (`--test-concurrency=1`) jer launcher ima globalni single-instance mutex; rezultat iznad je tako pokrenut.

### 4.2 Phase 4 testovi (11/11)

1. Automatska isporuka upisuje tačne JPEG bajtove u IndexedDB, osvežava UI i ACK tek posle commita.
2. Stvarni 12 MP JPEG (4000×3000): originalni bajtovi/SHA-256 sačuvani i u backup snapshot-u (`format ekspertiza-backup`, v5).
3. Promena naloga tokom preuzimanja sadržaja: atomski guard odbija upis (`target_changed`), 0 upisa u stari/novi nalog, 0 ACK.
4. Izgubljen ACK + retry: `alreadyPresent=true`, jedan upis u IndexedDB, jedan ACK, dva claim-a.
5. Ručna isporuka u izabrani nalog radi; nepostojeći nalog i nalog preimenovan između claim-a i guard-a → `nack(order_missing)`, bez upisa.
6. Simulirana `QuotaExceededError` greška upisa → `nack(storage_error)`, nema lažnog ACK-a; retry uspeva tačno jednom.
7. `suspend` (restore) oslobađa target i blokira isporuke; `resume` objavljuje novi target ID.
8. Nesačuvan novi `NALOG` nikada ne objavljuje target; brisanje otvorenog naloga oslobađa target i blokira stare isporuke.
9. Bez aktivnog naloga nema claim-a; ručno dodavanje/brisanje fotografije ne pregazi kamerinu fotografiju.
10. **Real E2E:** realan launcher `--serve` + realan Bridge 1.1.0 (DPAPI token) + realna stranica/IndexedDB + test klijent Android 1.0.0 protokola: automatska isporuka, ručno pridruživanje, promena targeta tokom upload-a, dva telefona (uključujući 12 MP), restart Bridge-a (nove target lease, sačuvani pairing/katalog) i Bridge unavailable degradacija.
11. **Real WebView2:** realan `EkspertizaLauncher.exe` GUI otvara WebView2 prozor sa `#camera=` tokenom; stranica objavljuje target realnom Bridge-u; klijent šalje fotografiju; WebView2 IndexedDB dobija identičan SHA; URL token se briše iz prikaza.

### 4.3 Fizički test na stvarnom telefonu — **PASS**

- Uređaj: **Xiaomi test device (Android 16)**, instalirana **Ekspertiza Camera 1.0.0** (debug APK SHA-256 `0d379f1c1a8711a025cd226830cb48c8504e165d664f00579b1cc9bb0e305d28`; aplikacija nije menjadi se).
- Putanja: stvarna aplikacija na telefonu (snimanje kamerom) → **realan Bridge 1.1.0** (headless, `--host <RNDIS_IP>,127.0.0.1 --port 9443`, USB RNDIS) → **realan Ekspertiza 5.2.0 launcher** (`--serve`, `/api/camera/*`, DPAPI `adapter.token`) → **realna stranica Ekspertize** u desktop browseru (CDP) → **IndexedDB `fotografije/nalog:1-24`** → ACK → telefon.
- Rezultat: fotografija `157526da-71db-482a-9205-1da31c673b16` (uređaj `<test-device-id>`), **1.244.489 bajtova**, dimenzije **3000×4000**, SHA-256:
  `068940d440832d89acf32420645981afe48f762653a515121cb651e2fc6dc1c3`
  — identičan na telefonu, Bridge originalu i IndexedDB zapisu; dodeljen nalog `1-24`, `assignmentSource=ekspertiza_active_order`; telefon nakon upload-a prikazuje „Povezano sa računarom“ i nalog `1-24`.
- Dokazi: `artifacts/final-release/real-phone-e2e/` (`sha256-phone-bridge-indexeddb.txt`, `bridge-state-after-phone-upload.json`, `indexeddb-summary.json`, UI XML-ovi, screenshot telefona `phone-home-after-upload.png`, log `test-logs/real-phone-e2e.log`).

Napomena o granici: fizički test je koristio realan launcher/API/stranicu kroz desktop browser (CDP) i USB RNDIS bez mDNS-a; WebView2 je posebno testiran realnim GUI testom (4.2 br. 11) sa klijentom protokola, a ne istovremeno sa fizičkim telefonom. Wi-Fi/mDNS putanja na stvarnom telefonu nije ponovo testirana.

### 4.4 Mapiranje obaveznih scenarija

| Scenario | Status | Pokrivenost |
|---|---|---|
| Ekspertiza nije pokrenuta | **PASS** (automatizovano) | Bridge bez adaptera/launcher targeta: T08, Phase 4 testovi bez aktivnog naloga; ručno pridruživanje kasnije radi |
| Bridge nije pokrenut | **PASS** | Phase 4 E2E: `/api/camera/status` `bridgeConnected=false`, pending 503, page `bridgeConnected=false`, IndexedDB podaci netaknuti |
| Telefon nije povezan | **PASS** | Nepoznat/odsutan klijentski sertifikat odbijen (`401/403`), revoke test; pairovanje samo QR tokenom |
| Nema aktivnog naloga | **PASS** | Fizički telefon bez targeta / Phase 4 test: `unassigned/no_active_target`, čeka ručno pridruživanje |
| Otvoren nov, nesačuvan nalog | **PASS** | Phase 4 test: `newNalog()` ne objavljuje target; nema auto upisa |
| Promena naloga tokom prenosa | **PASS** | C# T02/T09/T10; Phase 4 race guard (tokom content-a) + E2E promena pre `complete` → `target_changed`, 0 pogrešnih upisa |
| Preimenovanje/brisanje naloga | **PASS** | Phase 4: rename između claim-a i guard-a → `nack(order_missing)`; brisanje otvorenog naloga oslobađa target i blokira isporuke |
| Više telefona | **PASS** | E2E dva nezavisna telefonska identiteta (uključujući 12 MP) u isti/različite naloge |
| Više instanci Ekspertize | **PASS** | Launcher single-instance mutex (Phase 3 test `already-running`); Bridge T11 target conflict; unique `clientId` po launcher procesu |
| Bridge se ugasi tokom prenosa | **PASS** | C# T02/T03/T04/T05 (hard kill/restart, durable offset/queue); E2E restart Bridge-a dok su launcher/page aktivni i ponovni target acquire |
| Ekspertiza se ugasi tokom upisa | **PASS** (simulacija) | Phase 4 storage write failure → `nack(storage_error)`, nema lažnog ACK-a, retry bez duplikata; restore suspend; stvarno ubijanje procesa tačno u toku IndexedDB transakcije nije izvedeno (IndexedDB atomska transakcija + retry) |
| Računar se restartuje | **PASS kao simulacija; NOT TESTED stvarni OS reboot** | C# T05 hard kill Bridge+aplikativnog klijenta i novi procesi iz istog data foldera; E2E restart Bridge-a; pravi power-cycle nije izvršen |
| ACK se izgubi | **PASS** | C# T07 (bačen ACK, claim lease, retry `alreadyPresent`); Phase 4 lost-ACK test (jedan IndexedDB upis, jedan ACK) |
| Fotografija se pošalje više puta | **PASS** | C# upload idempotencija/dupli claim+ACK T06; Phase 4 dedupe po `sha256`/`sourceId`, lost ACK retry |
| Adapter privremeno nedostupan | **PASS** | C# T04/T08; Phase 4 `suspend`/Bridge down; E2E Bridge unavailable |
| Nedodeljena kasnije ručno pridružena | **PASS** | Phase 4 (manual u drugi nalog, missing/rename), E2E (fotografija bez targeta → admin/manual assign → IndexedDB → ACK → telefon) |
| Originalni JPEG i SHA-256 kroz lanac | **PASS** | 12 MP Phase 4 test, E2E 12 MP, fizički telefon (1.244.489 B, identičan SHA na 3 mesta), C# T13/legacy |
| Brisanje lokalne fotografije na telefonu ne briše kopiju na PC-ju | **PASS (projektna/code provera)** | Android briše samo lokalnu kopiju; Bridge nema delete API; Ekspertiza čuva svoj IndexedDB zapis. Fizički delete na telefonu nije ponovo izvoden u ovoj fazi |
| Postojeći podaci Ekspertize netaknuti | **PASS** | Svi testovi koriste izolovane profile/state; installer test snimio i proverio da prava 5.1.1 instalacija i data folderi nisu menjani; podaci u realnom `%LOCALAPPDATA%\EkspertizaLauncher` nisu korišćeni za testove |

---

## 5. Isporučeni paketi, putanje i SHA-256

Sve putanje su u `<release-output>\`. Kompletan manifest je u `SHA256SUMS.txt` (uključuje i dokumentaciju i `FINAL-CAMERA-REPORT.md`).

| Paket / fajl | Veličina (B) | SHA-256 |
|---|---:|---|
| `Ekspertiza-5.2.0-Setup.exe` | 45.998.542 | `4efe06aa439b0c0eb7c1a52fecb7d06410c69a5503d5a58372c149e9c51442b4` |
| `EkspertizaCameraBridge-1.1.0-Setup.exe` | 44.503.210 | `1596bf01f451d3b9713d44039d4a4615889614ea28f60db97b4a8911b70a37d3` |
| `EkspertizaCameraBridge-1.1.0-win-x64.zip` | 58.200.918 | `82ba01b9871008170b082ad46ed43e9774ee6174d7f943bf4a160e6c227b8ae8` |
| `Ekspertiza-5.2.0.zip` (web app, 84 fajla) | 1.291.453 | `ee8af0742a10fb3273f0c087d180043fd0e3c8e313388dfcd9aa6fc3c085c437` |
| `android\EkspertizaCamera-1.0.0-debug-installable.apk` | 17.640.790 | `0d379f1c1a8711a025cd226830cb48c8504e165d664f00579b1cc9bb0e305d28` |
| `android\EkspertizaCamera-1.0.0-release-unsigned.apk` | 12.904.658 | `acbd8b008800b895ef14612d79022cfee493b19c1ffdfe7b4e9bb804248ef761` |
| `android\SIGNING-README.txt` | 2.605 | `1e163e098e3b06633e9d55666577c04c99250303e904617722b2a894fc9bedb3` |
| `android\sign-release-apk.ps1` | 3.310 | `f8ed7e0d21b10104094d41aa212b6bf8f766cc4a328a44bcdd507ac9f3752e55` |
| `README-RELEASE.txt` | 1.371 | `a59748a96b2e8e888efccfe254c940ed25423d1b77009d5b40dcf96a3ebabf21` |
| `UPUTSTVO-ZA-INSTALACIJU.txt` | 7.666 | `cd0c07fc4b35b380113b4da868202f92a78fd0ca3294ebb7b7cc90489dd7dffd` |

Interno (u `EkspertizaCameraBridge-1.1.0-win-x64.zip` / staging):

- `EkspertizaCameraBridge.exe` 144.530.365 B, SHA-256 `3d29d1f9a8e54d5ec15f294bd30b9c71dd48bca7e08bf5fc7f2dbdc22e5aa9d2`
- `EkspertizaLauncher.exe` (u Ekspertiza Setup-u) 154.112 B, SHA-256 `704c0b11ada8a807118fcf7f4801fe3823b735184b6faca4154e4df3c9484f45`

> `Ekspertiza-5.2.0-Setup.exe` i `EkspertizaCameraBridge-1.1.0-Setup.exe` nisu komercijalno code-signed (nema sertifikata izdavaoca); SHA-256 proveru treba uraditi pre pokretanja. Android release APK nije potpisan jer produkcijski keystore nije dostupan; uputstvo i skripta za potpis su u `android\`.

---

## 6. Ograničenja i NOT TESTED stavke

1. **Stvarni OS reboot nije izvršen.** `T05`/cold restart je hard-kill Bridge-a i klijenta uz novo pokretanje iz istog data foldera; pravi power-cycle/prekid struje nije testiran.
2. **Windows 10 22H2 x64 i čista druga mašina nisu dostupni** — testirano na Windows 11 Pro x64 build 26300. Instalacija je per-user i cilja Windows 10 22H2+.
3. **Finalni installer sa produkcijskim AppId-om nije pokrenut na ovoj mašini** da bi se izbeglo diranje postojeće instalirane Ekspertize 5.1.1. Ista Inno Setup skripta i payload testirani su kroz privremene kopije sa test AppId-om/Run imenom (install, autostart, repair/upgrade, uninstall); prava 5.1.1 instalacija i data folderi su provereno nepromenjeni. Korisnik treba da pokrene finalni installer kada zatvori Ekspertizu/Bridge.
4. **Android release APK je unsigned.** Postojeći `.android\debug.keystore` nije produkcijski i nije korišćen za release; nema produkcijskog keystore-a u projektu. Potpisivanje je pripremljeno skriptom `android\sign-release-apk.ps1` i uputstvom `android\SIGNING-README.txt`; stvarni produkcijski potpis zavisi od korisničkog ključa. Debug APK je instalabilan i funkcionalan za testiranje.
5. **Wi-Fi/mDNS na stvarnom telefonu nije ponovo testiran.** Fizički test je koristio USB RNDIS (`<RNDIS_IP>`) i `--no-mdns`; mDNS paket i mrežna sonda su pokriveni ranijim/legacy testovima. Windows firewall prompt uživo nije automatizovan; potrebno je dozvoliti privatnu mrežu pri prvom pokretanju.
6. **Fizički telefon E2E** je vozio realnu stranicu u desktop browseru preko launcher `--serve` (CDP) i realan Bridge; realan WebView2 GUI je testiran posebno sa klijentom protokola (nije istovremeno pokrenut fizički telefon kroz WebView2 prozor). Verovatnoća razlike je mala jer je ista stranica/IndexedDB origin, ali kombinovani fizički telefon + WebView2 test nije izveden.
7. **Prekid procesa tačno u toku IndexedDB write transakcije** nije izveden na fizičkom procesu; pokriveno je simuliranom `QuotaExceededError` greškom, atomskom prirodom IndexedDB transakcije, `restore` suspendom i lost-ACK/retry testovima. Brisanje lokalne fotografije na telefonu nije ponovo izvedeno kroz UI u ovoj fazi (provereno pregledom koda i API-ja: Android briše samo lokalno, Bridge nema delete API).
8. **Potpisivanje Windows EXE-ova/installera nije urađeno** (nema code-signing sertifikata); moguća SmartScreen/antivirus upozorenja. Nema GitHub publikacije, novog Git taga niti automatskog update manifesta — svesno, po release pravilima i bez odobrenja za publish.
9. **Postojeći `EkspertizaLauncher.exe` u korenu `-work` i `docs/`** su bili untracked pre zadatka i nisu uključeni u release; `ekspertiza - release` radni prostor je ostao kakav je zatečen (sa postojećim izmenjenim `launcher/bin/EkspertizaLauncher.exe`) i nije korišćen.
10. **`EkspertizaCameraBridgePoC` naziv data foldera** je zadržan radi kompatibilnosti sa Phase 1 podacima; nije rađena migracija u novi folder. Bridge čuva originale i posle brisanja na telefonu (nema automatskog čišćenja).

---

## 7. Instalacija i prvo uparivanje (kratko)

Detaljno uputstvo: `<release-output>\UPUTSTVO-ZA-INSTALACIJU.txt`.

1. Zatvoriti Ekspertizu i Bridge. Proveriti SHA-256 (`SHA256SUMS.txt`).
2. Pokrenuti **`Ekspertiza-5.2.0-Setup.exe`** (per-user, bez admin prava; podrazumevano `%LOCALAPPDATA%\Programs\Ekspertiza`, nadograđuje postojeću 5.1.1 na istom AppId-u bez diranja podataka). Ostaviti uključen autostart Bridge-a (HKCU Run) i po želji Desktop precicu.
3. Android: instalirati `android\EkspertizaCamera-1.0.0-debug-installable.apk` za test, ili potpisati `release-unsigned.apk` produkcijskim ključem po `SIGNING-README.txt` i instalirati potpisan APK.
4. Pokrenuti **Ekspertiza 5.2.0** iz Start menija. Launcher podiže `127.0.0.1:8080`, WebView2 i `/api/camera/*`; ako migracija iz starog browsera nije završena, prati se postojeći wizard (token `#camera` se čuva kroz redirect).
5. U Bridge-u (tray/GUI, ako nije već pokrenut automatski) otvoriti **Uparivanje**, skenirati QR kod u Android aplikaciji (QR važi 5 minuta). Ako Windows firewall pita, dozvoliti privatne mreže (TCP 8443, UDP 5353; port 8444 je samo loopback).
6. U Ekspertizi otvoriti **sačuvan nalog** (npr. postojeći nalog/dokument). Bridge Pregled prikazuje „Povezana Ekspertiza“ i aktivan nalog/lease.
7. Fotografisati telefonom. Telefon šalje original; stranica proverava SHA-256/dimenzije, upisuje u IndexedDB i tek onda šalje ACK; telefon dobija `assigned` + broj naloga. Ako je nalog promenjen ili Ekspertiza nije bila otvorena, fotografija ostaje u **Čeka Ekspertizu** i tamo se ručno pridružuje sačuvanom nalogu.
8. Za USB tethering sa drugačijom IP adresom RNDIS-a, zatvoriti Bridge i pokrenuti:
   `%LOCALAPPDATA%\Programs\Ekspertiza\Bridge\EkspertizaCameraBridge.exe --host <RNDIS_IP>,127.0.0.1`

Podaci:

- Ekspertiza/IndexedDB/WebView2: `%LOCALAPPDATA%\EkspertizaLauncher`
- Bridge originali/state/token/sertifikat: `%LOCALAPPDATA%\EkspertizaCameraBridgePoC`
- Deinstalacija briše samo programske fajlove, precice i autostart unos; **ne briše** gornja dva foldera. Za brisanje fotografija korisnik mora svesno i ručno obrisati te foldere (prethodno backup).

---

## 8. Šta korisnik još mora ručno uraditi

1. Pokrenuti finalni `Ekspertiza-5.2.0-Setup.exe` na ciljnoj Windows mašini (na ovoj mašini je postojeća 5.1.1 namerno netaknuta; testiran je test-AppId installer).
2. Ako želi produkcijski Android APK: obezbediti produkcijski keystore i pokrenuti `android\sign-release-apk.ps1` po `android\SIGNING-README.txt` (ili koristiti debug APK za interne testove).
3. Pri prvom pokretanju Bridge-a odobriti Windows Firewall za privatne mreže; po potrebi podesiti `--host` za RNDIS/Wi-Fi IP.
4. Po potrebi testirati na Windows 10 22H2 i čistoj drugoj mašini, kao i Wi-Fi/mDNS putanju na telefonu (nisu bili dostupni u ovoj sesiji).
5. Za objavljivanje na GitHub-u: po `RELEASE-POLICY.md` potrebno je odobrenje, commit/tag i publish koraka — ovaj zadatak ih nije izvršio.

---

## 9. Dokazi i reprodukcija

### 9.1 Dokazi

- `<release-output>\` — svi isporučeni paketi, uputstva, `SHA256SUMS.txt`, `FINAL-CAMERA-REPORT.md`
- `<release-staging>\` — čista staging kopija (84 app fajla, launcher, WebView2 SDK, Bridge publish, instalacione skripte, `STAGING-MANIFEST.json`)
- `<original-backup>\` — originalne verzije izmenjenih fajlova, diff, SHA manifest
- `camera/artifacts/final-release/` (lokalni, Git-ignorisani dokazi) — screenshotovi finalnog Bridge GUI-ja (6 stranica), test logovi, installer testovi, real-phone E2E dokazi, signing smoke
- `camera/artifacts/phase1-gui/tests/` i `legacy-tests/` (lokalno, Git-ignorisano) — osveženi Bridge test rezultati (Bridge 1.1.0)

### 9.2 Reprodukcija glavnih provera

```powershell
# C# Bridge testovi (camera/)
$dotnet = if (Test-Path "$env:USERPROFILE\.dotnet\dotnet.exe") { "$env:USERPROFILE\.dotnet\dotnet.exe" } else { "dotnet" }
& $dotnet build camera\bridge\EkspertizaCameraBridge\EkspertizaCameraBridge.csproj -c Release
& $dotnet build camera\tests\Phase1BridgeTests\Phase1BridgeTests.csproj -c Release
& $dotnet build camera\tests\BridgeIntegrationTests\BridgeIntegrationTests.csproj -c Release
& $dotnet camera\tests\Phase1BridgeTests\bin\Release\net10.0\Phase1BridgeTests.dll
& $dotnet camera\tests\BridgeIntegrationTests\bin\Release\net10.0\BridgeIntegrationTests.dll

# Ekspertiza regression + Phase 4 (sekvencijalno zbog launcher mutexa)
Set-Location "<repo-root>"
powershell -NoProfile -ExecutionPolicy Bypass -File launcher\build.ps1
node --test tests/characterization/*.test.mjs
node --test tests/phase2/*.test.mjs
node --test tests/phase3/*.test.mjs
node --test --test-concurrency=1 tests/phase4/camera-page.test.mjs tests/phase4/launcher-bridge-e2e.test.mjs tests/phase4/webview2-camera.test.mjs
node tests/golden/capture.mjs --verify

# Release build iz čiste staging kopije (refuse ako Stage/Out postoje)
powershell -NoProfile -ExecutionPolicy Bypass -File camera\packaging\build-release.ps1

# Installer test (test AppId kopije; ne dira pravu 5.1.1)
powershell -NoProfile -ExecutionPolicy Bypass -File camera\packaging\test-installers.ps1 `
  -StageDir "<release-staging>" `
  -LogDir "camera\artifacts\final-release\installer-tests"

# Fizički telefon (parametrizovano; vidi camera/tests/README.md)
node camera\tests\real-phone-e2e.mjs
```

---

## 10. Završni pregled

1. **Šta je potpuno završeno:** Faze 2–6 — adapter u Ekspertizi (`ui/camera.js`, atomski `appendCameraPhoto`, guard, dedupe, suspend/restore), launcher `/api/camera/*` sa loopback tokenom i DPAPI pristupom Bridge-u, Bridge 1.1.0 GUI/status i adapter integracija, automatska i ručna isporuka, očuvanje originala/SHA kroz ceo lanac, sva dokumentacija, installer skripte i paketi, Android release/unsigned i signing uputstvo.
2. **Šta je testirano na stvarnom telefonu:** Xiaomi test device (Android 16) sa Ekspertiza Camera 1.0.0 — stvarno snimanje i upload preko mTLS-a na realan Bridge 1.1.0, automatski upis u realnu Ekspertizu 5.2.0 stranicu/IndexedDB i ACK; SHA-256 i bajtovi identični (1.244.489 B, `068940d4…`), prikaz povezanosti i naloga `1-24` na telefonu. Wi-Fi/mDNS i fizički WebView2+telefon kombinacija nisu ponovljeni.
3. **Šta je testirano na Windows-u:** 107 automatizovanih Node/.NET testova (30 characterization + 9 Phase 2 + 31 Phase 3 + 14 Phase 1 + 12 legacy + 11 Phase 4) + 16/16 golden + 3 Android JUnit testa + lint 0 errors + release build + real WebView2 GUI E2E + real launcher/Bridge E2E + test-AppId installer install/autostart/upgrade/uninstall + packaged Bridge smoke/screenshotovi; svi PASS. Prava instalirana Ekspertiza 5.1.1 i data folderi provereno nepromenjeni.
4. **Šta nije testirano:** stvarni OS reboot (samo cold-restart simulacija), Windows 10 22H2 / čista druga mašina, produkcijski AppId installer na ovoj mašini (testiran test-AppId ekvivalent), fizički telefon kroz WebView2 prozor, Wi-Fi/mDNS na stvarnom telefonu, produkcijski potpisan Android release APK (nema produkcijskog keystore-a), code-signing Windows izvršnih fajlova, prekid procesa tačno u toku IndexedDB transakcije, fizičko brisanje fotografije na telefonu kroz UI.
5. **Koji paketi su spremni za instalaciju:**
   - **Preporučeno:** `<release-output>\Ekspertiza-5.2.0-Setup.exe`
   - Samo Bridge: `...\EkspertizaCameraBridge-1.1.0-Setup.exe` ili portable `...\EkspertizaCameraBridge-1.1.0-win-x64.zip`
   - Android instalabilno odmah (test/debug potpis): `...\android\EkspertizaCamera-1.0.0-debug-installable.apk`
   - Android release (potpisati pre instalacije): `...\android\EkspertizaCamera-1.0.0-release-unsigned.apk` + `sign-release-apk.ps1`/`SIGNING-README.txt`
   - Web app ZIP (bez launcher-a): `...\Ekspertiza-5.2.0.zip`
