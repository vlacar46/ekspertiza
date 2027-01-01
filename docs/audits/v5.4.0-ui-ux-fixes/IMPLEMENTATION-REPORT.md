# Implementacioni izveštaj - popravke nalaza audita Ekspertiza v5.4.0

Datum: 2027-01-01
Radna kopija: `C:\Users\Mihic\Desktop\ekspertiza - work`
Grana / HEAD: `main` / `ea1de8a5935fddcc8864a7b2bfd0d34c84a52fe3` (bez commit-a, taga, push-a, instalacije ili release build-a)
Verzija: `5.4.0` (nije menjana)

Ovaj izveštaj objedinjuje realizaciju svih P0/P1/P2 nalaza audita iz `docs/audits/v5.4.0-ui-ux/`. Originalni audit folder nije menjan. Svi novi dokazi i izveštaji su u `docs/audits/v5.4.0-ui-ux-fixes/`.

## 1. Pregled nalaza i status

| ID | Prioritet | Status nakon popravki | Dokument |
|---|---|---|---|
| H-01 | P0 | Resolved - svi lokalni upisi vraćaju stvarni Promise, UI čeka commit, rollback i jasna greška bez lažnog uspeha; pokriveni svi pogođeni tokovi | `H01-DATA-INTEGRITY.md` |
| H-02 | P1 | Resolved u kodu i geometrijskim probe-ovima; fizički multi-monitor/DPI `NIJE TESTIRANO` | `H02-DPI-FIX.md` |
| M-01 | P1 | Resolved - dashboard kolone i tooltip-ovi bez seckanja na 1280x720/1366x768/high-DPI | `UI-UX-FIXES.md` |
| M-02 | P1 | Resolved - rok badge bez seckanja na karticnom layoutu (uklj. 150%/200%) | `UI-UX-FIXES.md` |
| M-03 | P1 | Resolved - statusna traka i Podešavanja razlikuju naloge, dokumente i fotografije | `UI-UX-FIXES.md` |
| M-04 | P1 | Resolved - dodate programske labele za dinamička polja, vreme, radio grupu i pretrage | `ACCESSIBILITY-FIXES.md` |
| L-01 | P1 | Resolved - hover kontrast primarne akcije >= 4.5 za sve akcente u light/dark | `ACCESSIBILITY-FIXES.md` |
| L-02 | P1 | Resolved - camera status pill ima klikabilnu visinu 32 px | `ACCESSIBILITY-FIXES.md` |
| L-03 | P1 | Resolved - destruktivni tokovi koriste jedinstveni custom `dConfirm` (native fallback samo za testove) | `UI-UX-FIXES.md` |
| L-04 | P1 | Resolved - Alt+N i Ctrl+Alt+N idu kroz isti sigurni leave tok | `UI-UX-FIXES.md` |
| L-05 | P1 | Resolved - zatvaranje/otvaranje naloga ima potvrdu, čeka upis i tek posle commit-a prikazuje uspeh | `UI-UX-FIXES.md` |
| L-06 | P2 | Resolved - istorija se paginira (bez gubitka zapisa), 50k patološki slučaj više ne blokira UI | `PERFORMANCE-FIXES.md` |
| L-07 | P2 | Resolved - detekcija svih profila + konfigurabilni root-ovi + read-only probe + auto-skip se ponovo proverava; pravi legacy profil `NIJE TESTIRANO` | `MIGRATION-REVIEW.md` |
| S-01 | P2 | Resolved kao politika - ručne fotografije max 25 MB po fajlu, originalni bajtovi sačuvani, postojeće fotografije i kamera tok nisu menjani | `PHOTO-STORAGE-POLICY.md` |
| C-01 | Cosmetic | Nije menjan (nije tražen; postojeći WebView2 test očekuje `<title>BATTERY SERVIS</title>`) | `REMAINING-ISSUES.md` |

Ukupno pregledano: 16 nalaza. Rešeno: 15 (svi P0/P1/P2). Namerno nije menjano: 1 (C-01). Otvorenih P0/P1/P2: 0. Fizički/OS testovi koji nisu izvodljivi u ovom okruženju su označeni `NIJE TESTIRANO`.

## 2. Šta je urađeno po oblastima

### 2.1 Integritet podataka (H-01)
- `js/storage.js`: `txDone()` zadržava imena grešaka (`QuotaExceededError`, `AbortError`), `trackReq()` hvata greške request-a, `setLocal`/`setLocalOwned`/`setLocals` vraćaju Promise koji se rešava tek posle IDB transakcije; optimistički keš se rollback-uje na svaku grešku (uključujući request-success-then-transaction-abort). Isto važi za `savePhotos`, `deletePhotos`, `autoBackup`, `doRestoreTx`, `importMigrationStores`, `deleteLocals`.
- `storage/local-store.js`: `LS.set`/`setOwned` i `PREZ.set` vraćaju Promise uz zadržan sinhroni keš za legacy pozivaoce; dodati `storageErrorMessage`, `describeStorageError`, `reportStorageError`, `archiveEntityCounts`.
- `storage/signatures.js`, `customers/sellers.js`: `Sig.set` i liste prodavaca vraćaju Promise; UI handleri čekaju upis, prikazuju grešku i omogućavaju ponovni pokušaj.
- UI tokovi: Podešavanja (`ui/settings.js`), setup wizard, serviser/potpisi, preuzimanje akumulatora sa rollback-om checkbox-a/badge-a, zatvaranje/otvaranje naloga (`ui/dashboard.js`), brisanje iz istorije (`ui/history.js`), čuvanje naloga (`js/app.js`), draft/sabloni (`ui/form.js`), izvoz dokumenata (`documents/exporter.js` - istorija se upisuje pre izvoza, neuspeh prekida izvoz), konflikti odluka (`orders/order-rules.js`), arhiva/backup/restore (`storage/backups.js`, `storage/restore.js`, `storage/annual.js`, `ui/archives.js`, `settings/settings-transfer.js`).
- Svi `await`-ovani upisi posle neuspeha čiste `EkspertizaDB.flush()` tako da stara greška ne truje naredni pokušaj; dupli klik je zaštićen (jedan upis).

### 2.2 Windows/DPI i launcher (H-02, L-07)
- `launcher/LauncherApp.cs`: `BackupDialogLayout.Compute` + prepisan `BackupSettingsDialog` (`AutoScaleMode.None`, skrolabilan `scrollHost`, fiksni footer, `ApplyResponsiveLayout` na Load/Shown/DpiChanged, clamp na `Screen.WorkingArea`).
- `launcher/bin/EkspertizaLauncher.exe` rebuild-ovan kroz `launcher/build.ps1` (426496 B).
- CLI dijagnostika: `--backup-layout-probe <WxH@dpi,...>` i `--migration-probe <root[;root...]>`.
- L-07: `MigrationService` skenira sve profile pod standardnim Chromium root-ovima i dodatnim root-ovima (`MigrationRoots` u configu / `--migration-root`); proverava port/origin, read-only je, loguje broj root-ova i nalaz; automatski skip bez legacy podataka se ponovo proverava na sledećem startu; `ui/migration.html` dokumentuje opciju za nestandardni profil.

### 2.3 UI/UX, pristupačnost i performanse (P1/P2)
- M-01/M-02: `ui/dashboard.js` tooltip-ovi za kolone nalog/model/status; `ux.css`/`style.css` grid kolone i `.hmore` stilovi; badge padding.
- M-03: broj naloga = unija ključeva iz istorije, `nalozi`, `nalozi_zatvoreni`, `preuzimanje`; broj dokumenata = dužina istorije; fotografije i auto kopije ostaju zasebne stavke u Podešavanjima.
- M-04/L-01/L-02: labele u `index.html`/`ui/settings.js`/`ui/ux.js`, kontrast tokeni u `style.css`/`look-linear.css`/`settings/theme-model.js`, camera pill 32 px.
- L-03/L-04/L-05: jedinstveni custom confirm (`confirmAsync`/`confirmThen`), zajednički `requestNewNalog` leave tok, potvrda i async commit za zatvaranje naloga.
- L-06: paginacija istorije (`HIST_PAGE=20`, `HIST_MORE=50`, `histLimits`) uz postojeća 45k/50k upozorenja; bez trimming-a podataka.
- S-01: `ui/photos.js` `MANUAL_PHOTO_MAX_BYTES = 25 MB`; odbijanje pre `FileReader`/dekodiranja uz jasan toast; sačuvani originalni bajtovi; kamera tok nije diran; hint u `index.html`.
- SW keš podignut na `ekspertiza-v69-20270101-v5.4.0-fixes`; 82/82 asseta postoje i u `sw.js`.

## 3. Novi regresioni testovi

Dodato je 24 nova testa u 6 fajlova:

| Fajl | Broj testova | Oblast |
|---|---:|---|
| `tests/v541/h01-data-integrity.test.mjs` | 10 | H-01 svi tokovi: storage Promise/Quota/Abort/clone, Podešavanja, preuzimanje, zatvaranje naloga, brisanje istorije, setup, potpisi/serviseri, prodavci, `#bSnap`/`exportDoc`, retry posle kvote |
| `tests/v541/ui-a11y-ux.test.mjs` | 7 | M-01/M-02/M-03/M-04, L-01/L-02/L-03/L-05 |
| `tests/v541/launcher-h02-migration.test.mjs` | 4 | H-02 DPI geometrija, L-07 probe/root/config/re-check |
| `tests/v541/history-scale-l06.test.mjs` | 1 | L-06 50.000 dokumenata bez gubitka, paginacija, brisanje, reload |
| `tests/v541/photo-policy-s01.test.mjs` | 1 | S-01 limit, rani reject, originali, quota greška, retry |
| `tests/v541/shortcuts-l04.test.mjs` | 1 | L-04 leave-save tok kroz Alt+N/Ctrl+Alt+N |

Postojeći testovi su ažurirani samo gde se namerno promenilo ponašanje (npr. custom potvrda za zatvaranje naloga, async brisanje, novi statusni tekst, unifikovana prečica, novi naziv SW keša). Tri flaky/date-zavisna testa su stabilizovana bez promene produkcijske logike (vidi `REGRESSION-RESULTS.md`).

## 4. Ograničenja i šta nije menjano

- Nije menjan `C:\Users\Mihic\Desktop\ekspertiza - release`, `C:\Users\Mihic\Desktop\Ekspertiza-Install`, `C:\Users\Mihic\Desktop\ekspertiza` (legacy), ni Camera Bridge.
- Nije menjana šema IndexedDB (`ekspertiza-v5`), generatori dokumenata, golden fajlovi ni format backup-a.
- Nisu dirani stvarni korisnički podaci niti stvarni Brave/Chrome/Edge profili; svi testovi koriste izolovane/sintetičke profile.
- Nije rađen commit, tag, push, instalacija ni release build.
- Worktree je i pre ove sesije sadržao necommitovane izmene (DPI/offline/startup/migracija/vendor biblioteke); one su sačuvane i uključene u trenutno stanje.

## 5. Dokazi

- `EVIDENCE/h01-probe.json` - ponovljen H-01 scenario (kvota, abort, retry) sa nultim page exception-ima.
- `EVIDENCE/verify-ui-probe.json` - M-01/M-02/M-04/L-01/L-02 merenja i screenshot-ovi.
- `EVIDENCE/responsive-probe.json` - ponovljen audit probe za 3 high-DPI efektivna viewporta.
- `EVIDENCE/scale-probe.json`, `EVIDENCE/scale-realistic-probe.json`, `EVIDENCE/history-scale-probe.json` - L-06 pre/posle merenja.
- `EVIDENCE/offline-probe.json` - offline/SW provera (v69 keš, 0 eksternih zahteva).
- `EVIDENCE/test-*.txt` - rezultati test grupa.

Detalji su u preostalim izveštajima u ovom folderu.
