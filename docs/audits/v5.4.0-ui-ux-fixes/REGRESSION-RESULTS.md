# Regresioni rezultati

Datum: 2027-01-01. Svi testovi su rađeni na izolovanim browser/WebView2 profilima i sintetičkim fiksturima. Stvarni korisnički podaci, stvarni browser profili, `-release`, instalirana aplikacija i legacy folder nisu dirani.

## 1. Rezime

| Grupa | Broj testova | Rezultat | Dokaz |
|---|---:|---|---|
| Characterization 01-06 | 30 | PASS | `EVIDENCE/test-core-after.txt` |
| Phase 2 (storage-integrity, migrations, large-dataset) | 9 | PASS | `EVIDENCE/test-core-after.txt` |
| Phase 3 shortcuts | 5 | PASS | `EVIDENCE/test-core-after.txt` |
| UX regression | 4 | PASS | `EVIDENCE/test-core-after.txt` |
| Phase 3 launcher (uklj. WebView2, update, migracija, offline) | 26 | PASS | `EVIDENCE/test-phase3-launcher-after2.txt` |
| Phase 3 release CLI | 2 | PASS | `EVIDENCE/test-release-milestone-after2.txt` |
| Phase 4 (camera, backup, bridge, hardening, hotfix, milestone C, WebView2) | 39 | PASS (posle stabilizacije 2 flaky testa) | `EVIDENCE/test-phase4-first-run-with-2-flakes.txt`, `EVIDENCE/test-rerun-after.txt`, `EVIDENCE/test-release-milestone-after2.txt` |
| Phase 5 (p1-p5) | 20 | PASS (posle stabilizacije datuma u p5) | `EVIDENCE/test-v541-phase5-first-run-with-2-flakes.txt`, `EVIDENCE/test-rerun-after.txt` |
| Novi v541 testovi | 24 | PASS | `EVIDENCE/test-rerun-after.txt`, `EVIDENCE/test-v541-phase5-first-run-with-2-flakes.txt`, `EVIDENCE/test-release-milestone-after2.txt`, `EVIDENCE/test-phase3-launcher-after2.txt` |
| **Ukupno** | **159** (135 postojećih + 24 nova) | **PASS** | - |

Dodatne provere:
- Fixture determinism: `node tests/fixtures/generate-fixtures.mjs --check` -> 4/4 dataseta OK, exit 0.
- Golden: `node tests/golden/capture.mjs --verify` -> 16/16 outputa odgovara `tests/golden/manifest.json` (12 byte-exact, 4 canonicalized binary), exit 0.
- Offline: `EVIDENCE/offline-probe.json` -> 0 eksternih zahteva, keš `ekspertiza-v69-20270101-v5.4.0-fixes`, vendor biblioteke u kešu; `sw.js` 82/82 asseta postoje; phase3 WebView2 test potvrđuje SW cache ključ i da API nije keširan.

## 2. Novi v541 testovi (24)

| Fajl | Testova | Rezultat |
|---|---:|---|
| `tests/v541/h01-data-integrity.test.mjs` | 10 | PASS (`test-rerun-after.txt`) |
| `tests/v541/ui-a11y-ux.test.mjs` | 7 | PASS (`test-v541-phase5-first-run-with-2-flakes.txt`; svi osim p5 dela tog fajla) |
| `tests/v541/launcher-h02-migration.test.mjs` | 4 | PASS (posle dodavanja L-07 re-check testa) |
| `tests/v541/history-scale-l06.test.mjs` | 1 | PASS |
| `tests/v541/photo-policy-s01.test.mjs` | 1 | PASS |
| `tests/v541/shortcuts-l04.test.mjs` | 1 | PASS |

Napomena: u `test-v541-phase5-first-run-with-2-flakes.txt` su 2 neuspeha (p5 datum i H-01 close retry race); oba su stabilizovana i ponovo prošla u `test-rerun-after.txt` (27/27: h01 10, camera-page 9, launcher-milestone-c 6, p5 2).

## 3. Flaky / osetljivi testovi i stabilizacija

Sve promene ispod su u testovima (nema promene produkcijske logike zbog njih):

1. **`tests/phase5/p5-expiry.test.mjs` - datum zavisnost.** Test je očekivao da je godišnji backup za 2021. „active” (ističe 2027-01-01), a sistem je 2027-01-01 pa je status već „expired”. Test je stabilizovan da koristi relativne godine u odnosu na tekuću godinu, uz iste retention formule (Y+6 za 5 godina, Y+8 za 7 godina).
2. **`tests/v541/h01-data-integrity.test.mjs` - close retry race.** Posle simulirane kvote dugme `ordClose` se re-enable-uje u `finally`; test je odmah kliknuo i ponekad promašio. Dodat `waitFor(!ordClose.disabled)` pre retry klika.
3. **`tests/phase4/camera-page.test.mjs` - target release race.** `EkspertizaCamera.getState().published` se čisti pre nego što asinhroni `POST /api/camera/target {state:'closed'}` stigne do Bridge-a, pa je test odmah proveravao `backend.target === null`. Dodat `waitUntil(backend.target === null)`; Camera Bridge/camera kod nije menjan.
4. **`tests/phase4/launcher-milestone-c.test.mjs` - WebView2 ProcessFailed log race.** Test je čitao log odmah posle `appReady`, pre nego što je `NavigationCompleted` upisao drugi „WebView2 navigation completed:” red. Dodat `waitFor` na 2 pojave u logu.
5. **`tests/phase4/launcher-milestone-c.test.mjs` - H2 multi-tab focus heartbeat.** Startni heartbeat je umeo biti u toku kada test pošalje `focus` (heartbeat() koalescira dok je `heartbeatBusy`), pa je `afterFocus` bio 0. Test sada čeka 400 ms da se startni heartbeat završi pre snimanja fetch poziva.

Svi ostali testovi su prošli iz prvog pokušaja u svojim grupama.

## 4. Postojeći testovi ažurirani zbog namerne promene ponašanja

- `tests/characterization/01-orders-numbering.test.mjs`, `03-history-dashboard-search.test.mjs`: čekanje async zatvaranja/otvaranja naloga, brisanja istorije i potvrde; prodavci async.
- `tests/characterization/05-backup-storage.test.mjs`: novi tekst brojanja (`naloga · dokumenata · fotografija · kopija`).
- `tests/phase3/shortcuts.test.mjs`: unifikovan Alt+N/Ctrl+Alt+N + async `Ctrl+S` čekanje.
- `tests/phase3/webview2-cases.mjs`: novi SW cache ključ `ekspertiza-v69-20270101-v5.4.0-fixes`.
- `tests/phase3/launcher.test.mjs`: provera novih launcher argumenata/ponašanja (ukupno 26/26).
- Testovi stabilizovani zbog flaky stanja: `tests/phase4/camera-page.test.mjs`, `tests/phase4/launcher-milestone-c.test.mjs`, `tests/phase5/p5-expiry.test.mjs` (vidi sekciju 3).

## 5. Šta nije testirano (`NIJE TESTIRANO`)

- Fizički Windows scaling 125/150/200%, multi-monitor mixed-DPI, realni `Screen.WorkingArea` na drugom monitoru.
- Stvarni PDF „Sačuvaj kao PDF” iz Windows print dijaloga i vizuelna provera PDF-a (testovi stubuju `print`).
- Stvarni mail klijent / clipboard / download dijalog kroz OS.
- Stvarni WebView2 prozor na fizičkom DPI-ju, resize/minimize/restore ponašanje na realnom desktopu (deo je pokriven WebView2 testovima).
- Instalacija/update/rollback na čistoj Windows mašini, UAC/AV, tray na realnom desktopu.
- NVDA/Narrator/High Contrast, touch/pen.
- Stvarni legacy browser profil i pravi prenos podataka iz njega.
- Stvarni disk-full / realna IndexedDB kvota (simulirani su exception-i).
- Stvarna kamera/telefon i Camera Bridge (van obima; nisu menjani).
- GAUS: nije prisutan u kodu (samo tekstualni pomen u dokumentima).
