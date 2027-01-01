# Test coverage gaps — Ekspertiza v5.4.0

Dokazi: inventar `tests/**/*.test.mjs` (26 test fajla), rezultati audit prolaza (60 testova prošlo), `tests/docs/MANUAL-CHECKS.md`, `EVIDENCE/*.json` i nalazi iz ostalih izveštaja.

## 1. Šta je pokrenuto u ovom auditu

| Suite / fajl | Broj testova | Rezultat |
|---|---:|---|
| `tests/characterization/01-orders-numbering.test.mjs` | 5 | PASS |
| `tests/characterization/02-domain-warranty.test.mjs` | 5 | PASS |
| `tests/characterization/03-history-dashboard-search.test.mjs` | 7 | PASS |
| `tests/characterization/04-documents-mail.test.mjs` | 5 | PASS |
| `tests/characterization/05-backup-storage.test.mjs` | 6 | PASS |
| `tests/characterization/06-phase1-architecture.test.mjs` | 2 | PASS |
| `tests/phase2/storage-integrity.test.mjs` | 5 | PASS |
| `tests/phase2/migrations.test.mjs` | 3 | PASS |
| `tests/phase2/large-dataset.test.mjs` (~6.000 naloga) | 1 | PASS |
| `tests/phase5/p3-rollover.test.mjs` | 2 | PASS |
| `tests/phase5/p4-restore.test.mjs` | 4 | PASS |
| `tests/ux/ux-regression.test.mjs` | 4 | PASS |
| `tests/phase3/shortcuts.test.mjs` | 5 | PASS |
| `tests/phase3/launcher.test.mjs` (ciljano 6 testova: GUI startup legacy config, embedded PerMonitorV2 + offline vendor, fresh start auto-skip migration, startup update background/failure/offline) | 6 | PASS |
| **Ukupno** | **60** | **60 PASS, 0 FAIL** |

Nisu ponovo pokretani u ovom audit prolazu (postoje u suite-u, ranije zeleni; preporuka da se uključe u CI pre release-a):
- `tests/phase3/launcher.test.mjs` ostali testovi (serve mode, update security/recovery, E2E browser update preservation, shortcut edge slučajevi, example config, update size limit, shortcut icon priority);
- `tests/phase3/release.test.mjs` (release CLI, signing key guard);
- `tests/phase4/camera-page.test.mjs`, `launcher-backup.test.mjs`, `launcher-bridge-e2e.test.mjs`, `launcher-hardening.test.mjs`, `launcher-hotfix.test.mjs`, `launcher-milestone-c.test.mjs`, `webview2-camera.test.mjs` — Camera Bridge/launcher backup/webview2 testovi (Camera Bridge nije diran u auditu);
- `tests/phase5/p1-ekpz.test.mjs`, `p2-scheduler.test.mjs`, `p5-expiry.test.mjs` — pokriveni kodom/ranijim izveštajima; deo p3/p4 je ponovljen.

## 2. Rupe u pokrivenosti (prioritetno)

### G-01 — Neuspesi „fire-and-forget“ upisa nisu pokriveni (P0, povezano sa H-01)
- Postojeći phase2 test pokriva neuspeh `saveNalog` atomičnog upisa (`nalozi`), ali **nema testova** koji simuliraju `IDBObjectStore.put` grešku za:
  - `bSetSave` / Podešavanja → očekivati grešku, dijalog otvoren, keš star;
  - `PREZ` / preuzimanje (`#op_ok`) → očekivati rollback checkbox-a/`#ordS` i toast greške;
  - `ordClose` → očekivati rollback reda i toast greške;
  - brisanje dokumenta u `dHist` (`LS.set(Hist.K, ...)`) → očekivati da dokument ostaje u listi i poruka greške;
  - `stSkip`/`stDone` setup → očekivati da setup ostaje otvoren ako `setup_done` nije upisan;
  - `setServiser`/potpisi → očekivati grešku, ne lažni uspeh;
  - `exportDoc`/`#bSnap` kada `Hist.lastSavePromise` odbije → očekivati poruku „nije sačuvano“ i da se ne tvrdi uspeh.
- **Zašto je važno:** ovo je najveći rizik audita (H-01); bez testova regresija je laka.

### G-02 — Nema automatske vizuelne/DPI regresije (P1, H-02, M-01, M-02)
- Nema testa koji proverava da `BackupSettingsDialog` staje u `Screen.WorkingArea` na 125/150/200%.
- Nema screenshot/DOM metrike za 1280×720 i 1366×768 (M-01) niti za efektivne CSS viewporte 911×512 / 960×540 (M-02); `responsive-probe.mjs` je audit skript, ne CI test.
- Nema testa za fizički multi-monitor/mixed-DPI (može biti manual/VM check).

### G-03 — Nema testa za statusnu traku (P1, M-03)
- `updateBackupInfo` tekst „Arhiva: N naloga“ nije pokriven testom; test bi odmah uhvatio 16 vs 12.

### G-04 — Pristupačnost nije automatski testirana (P1, M-04, L-01, L-02)
- Nema axe/DOM a11y testa; audit skript je brojao placeholder kao ime i nije merio pseudo-elemente/hover stanja. Nema testa za labele dinamičkih polja (`data-sname`, `#pv_new`, `#pv_q`, `#t_h/m/s`) niti za radio group name.
- Nema testa za kontrast tokena kroz sve teme (light/dark/linear + hover/disabled).
- Nema NVDA/Narrator/High Contrast/focus-order fizičkog testa (NIJE TESTIRANO).

### G-05 — Native `confirm()` tokovi i shortcut konzistentnost (P2, L-03, L-04)
- UX testovi koriste override `window.confirm` i zato ne proveravaju da li stvarni app tok koristi custom `dConfirm` ili native; restore/arhiva/duplikat dokumenta nisu pokriveni custom dijalog testom.
- `Alt+N` vs `Ctrl+Alt+N` različito ponašanje je potvrđeno testom za Ctrl+Alt+N (native confirm), ali nema testa koji zahteva isto ponašanje za obe prečice.

### G-06 — Migracija: nema E2E testa sa pravim/lažnim legacy profilom (P2, L-07)
- Postoji auto-skip test za svež profil; nema automatizovanog testa source→target prenosa kroz stvarni Chromium profil (sa `Default/IndexedDB/http_127.0.0.1_8080.indexeddb.leveldb`), provere SHA-256, prekida i `verifyExistingPending`, niti testa za drugi port/browser.
- Postoji H1 test za token log zaštitu, ali nije ponovo pokrenut u ovom prolazu.

### G-07 — Offline ponašanje nije E2E testirano (P2)
- `offline-probe` je pokazao da je keš kompletan i da nema eksternih zahteva, ali nema automatizovanog testa „server ugašen / offline → reload → otvori formu → izvoz DOCX/XLSX/PDF“ niti testa da `sw.js` `ASSETS` odgovara stvarnom setu fajlova (build check).
- Preporuka: `sw.js` lista se generiše ili validira u build/test skripti (sada je 82/82, ali `catch(()=>0)` bi sakrio budući propust).

### G-08 — Fizički/OS testovi koji ostaju manual (P2)
Iz `tests/docs/MANUAL-CHECKS.md` i Windows/DPI obima, **NIJE TESTIRANO** u ovom auditu:
- stvarni PDF „Sačuvaj kao PDF“ iz Windows print dijaloga (pojedinačni PDF) i vizuelna provera strana/preloma/fontova/fotografija/Reversa;
- clipboard i mail klijent (`Otvori mejl`, `Kopiraj`);
- izvoz/download fajlova (JSON backup, ZIP, XLSX/DOCX) kroz pravi download dijalog;
- realni WebView2 prozor (DPI, resize, minimize/restore, ProcessFailed), WebView2 Runtime missing fallback;
- installer/update/rollback na čistoj Windows mašini, UAC/AV, desktop shortcut na OneDrive/AV, tray ikona;
- fizički 125/150/200% scaling i multi-monitor mixed-DPI; High Contrast; NVDA/Narrator; touch/pen;
- stvarna kamera/Bridge (van obima, nije dirano) i stvarni GAUS (ne postoji u kodu).

### G-09 — Performansa: mali broj uzoraka i nema soak testa (P2)
- Benchmark je rađen sa `repeats=1`, `warmups=0` — nema pouzdanog p95; preporuka `repeats>=5`.
- Nema soak testa za višesatni rad, veliki broj fotografija, ponovljene reload-e; nema realnog kvota/disk-full testa.
- Nema testa za patološki oblik istorije (L-06).

## 3. Predloženi novi testovi (konkretno)

1. `tests/phase2/storage-write-failure.test.mjs` — za svaki tok iz G-01: monkey-patch `IDBObjectStore.put` da baci `QuotaExceededError`; tvrditi UI grešku, rollback DOM-a, nepromenjenu bazu posle reload-a i da nema lažnog toast-a. Uključiti i `Hist.lastSavePromise` odbijanje za `exportDoc`/`#bSnap`.
2. `tests/ux/responsive-layout.test.mjs` — otvoriti app na 1280×720, 1366×768, 911×512, 960×540, 1024×576; tvrditi `scrollWidth <= clientWidth`, da nijedan `.bdg.b-act` nema `scrollWidth > clientWidth`, i da ključni tekst nije odsečen (ili ima `title`).
3. `tests/ux/a11y.test.mjs` — DOM scan bez placeholder fallback-a; provera labela za dinamička polja, radio grupe, kontrast tokena (uključujući hover), minimalne target veličine; po mogućstvu axe-core.
4. `tests/phase3/backup-dialog-dpi.test.mjs` — provera da `BackupSettingsDialog` dimenzije/`Bounds` staju u radnu površinu za 96/120/144/192 dpi (može biti refaktor konstruktora da prihvati DPI/working area radi unit testa).
5. `tests/phase3/migration-e2e.test.mjs` — na izolovanom Chromium profilu sa sintetičkom `ekspertiza-v5` bazom: detekcija, source→upload→target import, SHA-256 mismatch rollback, `verifyExistingPending`, skip, drugi port.
6. `tests/phase3/offline-reload.test.mjs` — nakon SW ready zaustaviti server / emulirati offline, reload, proveriti učitavanje i izvoz DOCX/XLSX/PDF offline; build provera `sw.js` ASSETS.
7. `tests/phase5/statusbar-count.test.mjs` — 12 naloga/16 dokumenata → „Arhiva: 12 naloga“ (ili dogovoreni tekst).
8. `tests/phase5/history-pathological.test.mjs` — 50k dokumenata na 12 naloga; tvrditi da je otvaranje istorije < npr. 2 s (nakon cap-a/virtualizacije).
9. Existing `tests/phase2/storage-integrity.test.mjs` proširiti za `LS.set`/`PREZ.set` semantiku ili je zameniti async API-jem.

## 4. Zaključak

Automatizovana pokrivenost je iznad proseka za ovakvu aplikaciju (26 test fajlova, karakterizacioni golden testovi, fazni testovi, E2E launcher/bridge testovi). Najveće rupe su upravo oko nalaza audita: neuspesi ne-atomičnih upisa (H-01), vizuelni/DPI layout (H-02, M-01, M-02), a11y (M-04, L-01, L-02) i pravi E2E migracije/offline reload-a. Sve su popravljive malim, ciljanim testovima; prioritet P0 je test za H-01, zatim P1 za vizuelne/statusne/a11y regresije.
