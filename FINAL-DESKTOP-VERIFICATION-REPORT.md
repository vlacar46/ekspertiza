# FINAL-DESKTOP-VERIFICATION-REPORT — Ekspertiza (kandidat 5.3.0; radna osnova 5.2.0)

Datum: 2026-12-25
Izvršeno u: `C:\Users\Mihic\Desktop\ekspertiza - work`
Izvršni fajl: `launcher\bin\EkspertizaLauncher.exe` (developerski build, 253.440 bajtova, rebuildovan
komandom `powershell -NoProfile -ExecutionPolicy Bypass -File launcher\build.ps1`).

Napomena o verzionisanju: praktična provera je izvršena neposredno pre konačnog version bump-a
(5.2.0 → 5.3.0). Funkcionalni kod je isti kao u kandidatu 5.3.0; razlike su konstanta verzije,
Service Worker cache ključ, dokumentacija i packaging skripte. Regresiona provera nad kandidatom
5.3.0 ponovljena je nakon bump-a i u čistom release checkout-u (Faza 6).

Ovaj izveštaj beleži **praktičnu proveru razvojnog launchera** i povezanih tokova. Ono što nije
izvršeno označeno je kao **NEIZVRŠENO**; automatizovana provera je označena kao **PASS (automatizovano)**
i ne predstavlja se kao ručna provera.

## 0. Izolacija i bezbednost okruženja

- Korišćen je isključivo razvojni exe: `launcher\bin\EkspertizaLauncher.exe` (ne root EXE, ne
  instalirana aplikacija `Ekspertiza-Install`, ne `-release`).
- Svi praktični scenariji korišćeni su sa **privremenim**:
  - `StateDir` (temp), `logs\launcher.log` (temp), `WebView2` User Data Folder (u temp state-u),
  - backup folder (temp),
  - Camera Bridge data/cert/token folder (temp),
  - `launcher.config.json` (temp),
  - testni tokeni za backup/camera (slučajni, per-run),
  - sintetički nalozi (`7-26`, `8-26`, `99-26`) i originalni testni JPEG
    `camera/testdata/test-photo-320x240.jpg`.
- Korišćen je izolovani development Camera Bridge (headless `dotnet` build, temp data, slučajni
  portovi, `--host 127.0.0.1`, `--no-mdns`); produkcijski Bridge (8444/8443) nije korišćen niti je
  menjan. Port 8080 je pre i posle testova bio slobodan.
- Instalirana aplikacija, produkcijski tokeni, korisnički podaci, backup arhive i `-release` nisu
  dirani. Nije rađen kopiranje podataka iz produkcije.

## 1. Rezultat praktične automatizovane provere kroz realni WebView2 (izolovano)

Privremeni Node skript (nije deo repozitorijuma) pokrenuo je realan GUI launcher, realan WebView2
prozor, realan development Bridge i realnu aplikaciju u temp okruženju. **27/27 provera je prošlo**:

| Provera | Rezultat | Dokaz |
| --- | --- | --- |
| Izolovani dev Bridge start | PASS | lan/adapter temp portovi (npr. 61309/61310), `/admin/state` 200 |
| WebView2 prvi start + app data | PASS | 2 naloga, 1 realna JPEG fotografija, backup agent aktivan |
| Kreiranje sintetičkih naloga | PASS | `7-26`, `8-26` u IndexedDB i u snapshotu |
| Čuvanje originalnih JPEG bajtova | PASS | `data:image/jpeg;base64,...` identičan testnom JPEG-u |
| Camera agent publikuje target | PASS | WebView2 strana poslala target `7-26` izolovanom Bridge-u |
| WebView2 probe URL sanitizovan | PASS | `http://127.0.0.1:8080/` bez hash/query/tokena |
| WebView2 prozor / naslov / ikona | PASS | `windowTitle=Ekspertiza`, `title=BATTERY SERVIS`, ikona prisutna, runtime 159.0.4402.78 |
| Backup status spreman | PASS | `appReady=true`, `appSession=active` |
| Camera API povezan sa dev Bridge-om | PASS | `/api/camera/status` → `bridgeConnected=true` |
| Ručni backup zahtev | PASS | `/api/backup/request` prihvaćen, agent preuzeo i uploadovao |
| Backup format v5 | PASS | `format=ekspertiza-backup`, `version=5`, `photosIncluded=true` |
| Backup sadrži naloge i fotografiju | PASS | `nalozi[7-26]`, `nalozi[8-26]`, `nalog:7-26` sa originalnim JPEG-om |
| Backup status posle uspeha | PASS | `lastAttemptStatus=success`, `lastError=""`, `backupCount=2` |
| Nema `.part` posle uspeha | PASS | 0 temp fajlova |
| Graciozno zatvaranje launchera | PASS | `CloseMainWindow` + izlaz procesa |
| Ponovni start istog stanja | PASS | nalоzi i fotografija sačuvani u istom WebView2 profilu |
| Isti dan bez dupliranja auto backup-a | PASS | najviše jedan `Ekspertiza-auto-*` fajl |
| Graciozno zatvaranje posle drugog starta | PASS | PASS |
| Log bez backup/camera tokena | PASS | `launcher.log` ne sadrži nijedan test token |
| Log bez token hash parametara | PASS | nema `#backup=`, `#camera=`, `#target=`, `#source=` |
| Restore u čistom izolovanom profilu | PASS | `restoreFullBackup` + reload kroz dev launcher `--serve` |
| Pre-restore je drugačije stanje | PASS | samo nalog `99-26`, snapshot validan |
| Restore zamenjuje podatke | PASS | `99-26` uklonjen; `7-26` i `8-26` vraćeni sa tačnim imenima kupaca |
| Restore čuva originalnu fotografiju | PASS | 1 fotografija, bajtovi identični, SHA-256 `06e15353…c94c` |
| Backup fajl validan | PASS | `EkspertizaDB.validateSnapshot` true |
| Ručni backup arhiva | PASS | `Ekspertiza-manual-2026-12-25_231546.json`, 12.406 bajtova, SHA-256 `59117553…a151` |

## 2. Launcher — praktična provera po stavkama

| Stavka | Status | Detalj |
| --- | --- | --- |
| Prvi start razvojnog launchera | PASS (automatizovano) | realan GUI + WebView2, izolovan temp state/config |
| Ponovno pokretanje | PASS (automatizovano) | isti state/profil, podaci postojani |
| Zatvaranje i otvaranje | PASS (automatizovano) | graceful close + start; prozor aplikacije zatvoren kroz FormClosed u H2 testu |
| Ponovno otvaranje aplikacije iz launcher dugmeta | NEIZVRŠENO (ručno) | H2 automated test pokriva zatvaranje i status; klik na „Otvori aplikaciju“ nije ručno izveden kroz GUI |
| Light tema (vizuelno) | NEIZVRŠENO | sistem je bio u dark temi (`AppsUseLightTheme=0`); svetla tema nije vizuelno potvrđena u ovoj fazi; `LauncherTheme` podržava obe palete |
| Dark tema (vizuelno) | PASS (vizuelno) | screenshot realnog launcher prozora: dark paleta, čitljivi statusi, ikona/logo, dugmad |
| Status servera | PASS | screenshot/status: „Server: radi“; API 200 na 127.0.0.1:8080 |
| Status WebView2 | PASS (automatizovano) | probe potvrđuje prozor, naslov, ikonu i runtime; H2 test potvrđuje FormClosed → `appReady=false` |
| Status Camera Bridge-a | PASS (automatizovano) / NEIZVRŠENO (vizuelno) | dev Bridge `bridgeConnected=true` i target publikovan; screenshot sa namerno nedostupnim Bridge-om prikazuje „Kamera Bridge: nije dostupan“; vizuelni connected pill nije ručno slikan |
| Status backup-a | PASS | API status + screenshot za „Backup: čeka aplikaciju“; nakon uspeha `success`, bezbedno nakon zatvaranja H2 test |
| Backup podešavanja | PASS (automatizovano) | postojeći `launcher-backup` test menja folder/keep/includePhotos/autoRotate, disable/enable i restart perzistenciju; vizuelni dijalog nije ručno otvaran |
| Ručni backup | PASS (automatizovano) | API zahtev kroz realni WebView2 agent; arhiva v5 sa podacima; takođe H2/H3 testovi |
| Otvaranje backup foldera | NEIZVRŠENO (ručno) | Explorer nije pokretan; `OpenFolder` pokriven statički/`BackupService` testovima |
| Restore ulazna tačka | PASS (automatizovano) | `launcher-backup` test `restore entry ...` + praktični restore gore; ručni klik na launcher dugme nije izveden |
| Backup status posle zatvaranja app | PASS (automatizovano) | H2 real GUI test: FormClosed → `unavailable`, prethodni success ostaje |

## 3. Aplikacija — praktična provera po stavkama

| Stavka | Status | Dokaz |
| --- | --- | --- |
| Kreiranje naloga | PASS (automatizovano) | characterization 01 + UX testovi; praktični WebView2 kreirao `7-26`/`8-26` preko app storage API-ja (ne ručnim formularom) |
| Izmena naloga | PASS (automatizovano) | characterization 01 (`editNalog` renaming) + UX forma/NALOG testovi |
| Pretraga | PASS (automatizovano) | characterization 03 (dashboard/history pretraga, filteri) + UX F1 test |
| Navigacija tastaturom | PASS (automatizovano) | UX 4 testa: roving focus, modal wrap/restore, Enter/Shift+Enter, Tab/select/radio, F2, Esc; Phase 3 shortcuts 5/5 |
| F1 pomoć / pretraga | PASS (automatizovano) | UX test `dashboard roving focus, modal wrap/restore, F1 contextual help/search` |
| F2 čuvanje | PASS (automatizovano) | UX test `truthful NALOG status, F2 save/stay, three-way leave ...` |
| Dokumenti | PASS (automatizovano) | characterization 04 (DOCX/HTML/XLSX, mail), Phase 2 restore, golden 16/16 |
| PDF generisanje | PASS (automatizovano) / NEIZVRŠENO (print dijalog) | golden PDF/print HTML + characterization export; stvarni Windows „Sačuvaj kao PDF“ dijalog nije ručno izvršen |
| Fotografije | PASS (automatizovano) | UX photos test (real upload trigger, original bytes, galerija, undo), Phase 4 12MP original, praktični WebView2 JPEG |
| Podešavanja | PASS (automatizovano) | characterization settings export/import + UX settings dirty/F2/tab |
| Migracija | PASS (automatizovano) | Phase 3 real WebView2 migration testovi (uključujući 29 MB synthetic payload, prekid/oporavak) |
| Zatvaranje aplikacije | PASS | H2 FormClosed test + praktični graceful close; podaci ostaju u IndexedDB |

Napomena: praktični skript je kreirao naloge kroz stvarne globalne storage funkcije aplikacije unutar
realnog WebView2 procesa; interakcija mišem/tastaturom kroz formu u samom desktop WebView2 prozoru
nije izvedena ručno, već je pokrivena Chromium/WebView2 automatizovanim testovima iz Phase 3/4/UX.

## 4. Backup i restore — pokrivenost 22 zahteva

| # | Scenario | Rezultat | Dokaz |
| --- | --- | --- | --- |
| 1 | Prvi start | PASS | `launcher-backup` test 1 + H2 restart test + praktični GUI start |
| 2 | Automatski dnevni backup | PASS | test 1, praktični (auto fajl) |
| 3 | Ponovni start istog dana | PASS | test 1, H2 restart, praktični |
| 4 | Sledeći kalendarski dan | PASS | test 1 (simulacija datuma kroz state/ime fajla) |
| 5 | Ručni backup | PASS | test 1, praktični, H3 |
| 6 | Neuspešan backup i retry | PASS | test 2 (nevalidan upload → retry) |
| 7 | Nedostatak prostora | PASS | test 3 (ogromna rezerva → disk_full, bez fajlova) |
| 8 | Prekid procesa | PASS | test 4 (taskkill usred upload-a, cleanup `.part` na restartu) |
| 9 | Prekid upload-a | PASS | H3 test 1 (mrežni prekid + `/unavailable`) |
| 10 | Konkurentni zahtevi | PASS | H3 test 3 (200/409 busy, isti `/next`, upload-in-progress) |
| 11 | Veliki broj fotografija i priloga | PASS | test 5 (7×~1.2 MB + prilozi, >8 MB snapshot) |
| 12 | Validnost arhive | PASS | testovi 1/2/5 + H3 + praktični `validateSnapshot`/format v5 |
| 13 | Restore postojećeg backup-a | PASS | test 7 + praktični restore |
| 14 | Rotacija automatskih kopija | PASS | test 6 (35→30, najstariji uklonjeni) |
| 15 | Zaštita ručnih i sigurnosnih kopija | PASS | test 6 (manual/safety/existing/unrelated netaknuti) |
| 16 | Promena lokacije | PASS | test 3 (novi folder, stari netaknut) |
| 17 | Isključivanje automatskog backup-a | PASS | test 3 (disable + perzistencija) |
| 18 | Zatvaranje aplikacije tokom čekanja scheduler-a | PASS | H2 lifecycle test (deferred, bez novih zahteva) |
| 19 | Zatvaranje tokom backup-a | PASS | H2 lifecycle/H3 test (409 backup_canceled, bez orphan-a) |
| 20 | Ponovno otvaranje aplikacije | PASS | H2 lifecycle (reopen → deferred dan završen) |
| 21 | Oporavak nakon prekida procesa | PASS | test 4 + H3 test 1 |
| 22 | Kompatibilnost postojećih v5 arhiva | PASS | test 1/6 (postojeći dnevni auto fajl se priznaje), Phase 2 compatibility testovi, golden |

Sintetički podaci korišćeni u ovim testovima su isključivo testni (fiksturi `tests/fixtures/data`,
`camera/testdata` i ručno napravljeni nalozi `7-26`, `8-26`, `99-26`). U praktičnom restore toku
provereni su: broj naloga (2), imena kupaca, prisustvo i tačni bajtovi fotografije (SHA-256), a
prethodni podaci (`99-26`) su uklonjeni. Postojeći testovi dodatno proveravaju 12 naloga, 2
fotografije, podešavanja (naziv servisa), marker u kv store-u i pun Phase 2 skup.

## 5. Camera Bridge — praktična provera

- Korišćen je **izolovani development Bridge** (self-contained build iz `camera/bridge/...`), bez
  produkcijske konfiguracije i bez LAN izlaganja (`--host 127.0.0.1`, `--no-mdns`, temp data/cert).
- PASS (automatizovano): realan launcher + realan Bridge + realna stranica + IndexedDB + protokol
  telefona (auto, promena target-a, manual, dva telefona, greške) — `launcher-bridge-e2e.test.mjs`.
- PASS (automatizovano): realan WebView2 prozor + realan Bridge + upload sa telefona; originalni
  JPEG bajtovi upisani u WebView2 IndexedDB i ACK tek posle upisa — `webview2-camera.test.mjs`.
- PASS (automatizovano): praktični skript je potvrdio da WebView2 strana publikuje target `7-26`
  izolovanom Bridge-u i da je `/api/camera/status` prijavio `bridgeConnected=true`.
- NEIZVRŠENO (ručno): vizuelni GUI Bridge prozor, skeniranje QR koda kamerom telefona i ručno
  uparivanje na fizičkom telefonu; ovo zahteva ljudsku interakciju i nije rađeno u ovoj sesiji.
- Protokol Bridge-a i `ui/camera.js` nisu menjani u ovom ciklusu.

## 6. Ograničenja i stavke koje nisu izvršene

Sledeće stavke su **NEIZVRŠENE** (nisu označene kao PASS):

1. Ručna vizuelna provera light teme launcher-a (sistem je bio u dark temi; nije menjana Windows
   tema niti je uspešno automatski kliknuto dugme za temu).
2. Ručni klik na launcher dugmad: „Otvori aplikaciju“ (ponovno otvaranje prozora), „Otvori folder
   backup-a“ (Explorer), „Podesi backup…“ dijalog, „Vrati iz backup-a…“ dugme.
3. Ručna interakcija mišem/tastaturom kroz formu u realnom WebView2 prozoru (kreiranje/izmena
   naloga, F1/F2, PDF print dijalog, izbor fajla za fotografije). Ove funkcionalnosti su pokrivene
   automatizovanim Chromium/WebView2 testovima i golden izlazima, ali ne ručnim desktop prolazom.
4. Ručno uparivanje telefona/QR i GUI pregled Camera Bridge-a na fizičkom telefonu.
5. Stvarni Windows print-to-PDF dijalog, otvaranje DOCX/XLSX u Microsoft Wordu/Excelu i batch
   izbor foldera kroz File System Access API.
6. Provera na drugoj/čistoj Windows mašini (nije izvršena).

## 7. Ograničenja nasleđena iz hotfix audita (van H1–H3)

- Stari `launcher.log` fajlovi pre hotfix-a nisu brisani; tretirati ih kao osetljive.
- H2: Chromium timer throttling može privremeno prikazati `expired` dok je prozor minimiziran;
  heartbeat se vraća i backup se nastavlja (nema gubitka podataka).
- H3: uski crash/power-loss prozor između `File.Move` i upisa state-a može ostaviti validnu finalnu
  arhivu bez uspešnog state zapisa (auto recovery skenira današnji auto fajl; manual fajl ostaje
  vidljiv; nema gubitka/korupcije). `SaveStateLocked`/`SaveSettingsLocked` i dalje gutaju greške
  upisa (M1), a validacija velikih fajlova je memorijski zahtevna (M4) i nema apsolutnog timeout-a
  upload-a (M5).
- `x.bat`/postojeći eksterni server režim nema backup API (M3), a `POST /api/backup/settings` ne
  blokira izmenu tokom aktivnog upload-a (nizak rizik).
- Detalji su u `LAUNCHER-BACKUP-POST-HOTFIX-AUDIT.md` i `LAUNCHER-BACKUP-FINAL-AUDIT.md`.

## 8. Zaključak Faze 4

- Razvojni launcher je uspešno pokrenut u potpuno izolovanom okruženju sa realnim WebView2 i
  realnim development Bridge-om; praktični tok **kreiranje podataka → ručni backup → ponovni
  start → restore u čist profil** je prošao bez gubitka podataka (27/27 provera).
- Kompletna automatizovana regresija (Faza 3) je prošla: **100/100 testova** (48 + 26 + 15 + 11),
  golden **16/16 OK**, fixture determinism PASS.
- Stavke iz sekcije 6 su jasno označene kao **NEIZVRŠENE** i ne predstavljaju se kao PASS.
  Nema neuspešnog kritičnog testa i nema novog High rizika u H1–H3; preporuka je nastavak na
  Fazu 5/6 uz evidenciju ovih preostalih ručnih provera u završnom izveštaju.
