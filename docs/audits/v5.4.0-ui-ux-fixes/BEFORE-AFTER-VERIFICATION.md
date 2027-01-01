# Ponovljene reprodukcije - pre / posle

Datum provere: 2027-01-01. Originalni audit dokazi su u `docs/audits/v5.4.0-ui-ux/` (nisu menjani). Novi dokazi su u `docs/audits/v5.4.0-ui-ux-fixes/EVIDENCE/`.

Okruženje: Windows 11, jedan 1920x1080@100% ekran, Node v26.15.0, Edge/Chromium 159 headless za web probe, WebView2 Runtime 159 za launcher testove. Fizički multi-monitor/DPI, realni browser profil, realni štampač/PDF i čitač ekrana nisu dostupni u ovom okruženju (`NIJE TESTIRANO`).

## 1. H-01 - lažni uspeh pri neuspelom upisu

Pre (`docs/audits/v5.4.0-ui-ux/EVIDENCE/functional-probe.json`):
- Podešavanja: toast „Podesavanja sacuvana.”, dijalog zatvoren, ali `lastFailure` postoji i keš/baza nisu promenjeni.
- Preuzimanje: toast „Preuzimanje akumulatora je evidentirano.”, checkbox `true`, a keš/baza `null`; posle reload-a nema preuzimanja.
- Zatvaranje naloga: prazan toast, `lastFailure` postoji, red i `closedMap` prikazuju zatvoreno iako upis nije prošao.

Posle (`EVIDENCE/h01-probe.json`):
- Podešavanja: toast „Podešavanja nisu sačuvana: nema dovoljno lokalnog prostora (kvota).”, dijalog otvoren, keš i baza `SERVIS PRIMER DOO`; posle retry-ja „Podešavanja sačuvana.” i upisano `PROBE PROMENA`.
- Preuzimanje: toast „Preuzimanje nije sačuvano: ... kvota”, checkbox `false`, `ordS` bez `PREUZETO`, keš/baza `null`; retry upisuje i keš = baza.
- Zatvaranje naloga: toast „Nalog nije zatvoren: ... kvota”, dijalog otvoren, keš/baza `null`; retry zatvara i keš = baza.
- Brisanje istorije: prvi pokušaj ostavlja 16 dokumenata u kešu, DOM-u i bazi; retry briše (15).
- `exportDoc`: neuspeh vraća `false`, toast „Dokument nije sačuvan u istoriji: ... kvota”, `printCount=0`, baza bez izmene; retry vraća `true`, `printCount=1`, baza sadrži izmenu.
- `AbortError` (request success pa `tx.abort()`): toast „upis je prekinut”, dijalog otvoren, keš i baza na staroj vrednosti.
- `pageExceptions = []`.

## 2. H-02 - BackupSettingsDialog DPI

Pre: statički nalaz audita (fiksni 640x540, `AutoScaleMode.Dpi`, dugmad van radne površine na 150%/200%) - nije postojao geometrijski probe.

Posle (`EkspertizaLauncher.exe --backup-layout-probe "1366x728@144,1920x1040@192,1280x680@120,800x560@144,1366x728@96,1920x1040@96"`):
- Svih 6 scenarija: `buttonsVisible=true`, `buttonsNoOverlap=true`, `fitsWorkingArea=true`.
- 1366x728@144: client 960x584, scrollNeeded=true, dugmad 57 px visine; 1920x1040@192: client 1280x848, scrollNeeded=true; 1280x680@120: client 800x560, scrollNeeded=true; 800x560@144: client 704x416, scrollNeeded=true; 100% scenariji: client 640x540, scrollNeeded=false.
- Fizički DPI/multi-monitor: **NIJE TESTIRANO**.

## 3. M-01/M-02 - dashboard i badge

Pre (`docs/audits/v5.4.0-ui-ux/EVIDENCE/audit-results.json`, `responsive-probe.json`):
- 1366x768: `span.o-n` „JELENA UZORAK / KRAGUJEVAC · 0600000004” `scrollWidth=325` vs `clientWidth=310` (sečeno), bez tooltip-a.
- Sva 3 efektivna high-DPI viewporta (1366@150%, 1920@200%, 1280@125%): `-180d`/`-217d`/`-344d`/`-773d` badge `scrollWidth 40-42` vs `clientWidth 34` (sečeno).

Posle (`EVIDENCE/verify-ui-probe.json`, `EVIDENCE/responsive-probe.json`):
- 1280x720, 1366x768, 1366@150% (911x512), 1920@200% (960x540), 1280@125% (1024x576), 1920x1080: `clippedCount=0`, `badgeClippedCount=0`, `offscreen=[]`, `scrollWidth == clientWidth`, `rowTitles=true` za sve ćelije.
- `EVIDENCE/screenshots/after-dashboard-*.png` snimljeni za 1280x720, 1366x768, 1366@150%, 1920@200%; `responsive-probe.mjs` je ponovo snimio i `probe-dashboard-*.png` u novom folderu.

## 4. M-03 - broj naloga

Pre: status „Arhiva: 16 naloga” (16 je broj dokumenata, fixture ima 12 naloga).
Posle (`EVIDENCE/verify-ui-probe.json`, test `UI M-03`):
- status: `Arhiva: 12 naloga · 16 dok.`
- Podešavanja: `Arhiva: 12 naloga · 16 dokumenata · 2 fotografija · 1 automatskih kopija...`
- Prazna baza: `Arhiva: 0 naloga · 0 dok.`; 3 naloga bez dokumenata: `Arhiva: 3 naloga · 0 dok.`; 5 dokumenata na 2 naloga: `Arhiva: 2 naloga · 5 dok.`

## 5. M-04 / L-01 / L-02 - pristupačnost

Pre (`docs/audits/v5.4.0-ui-ux/ACCESSIBILITY-AUDIT.md` i `audit-results.json`):
- Nedostajale programske labele za `data-sname`, `#pv_new`, `#pv_q`, `#t_h/#t_m/#t_s`, radio grupu odluke.
- `.pri:hover` beli tekst na `#3b74f0` = 4.25:1 (< 4.5).
- Camera status pill visina 22 px.

Posle (`EVIDENCE/verify-ui-probe.json`, testovi `UI M-04`, `UI L-01`, `UI L-02`):
- Labele prisutne: `pvNew`, `pvQ`, `dq`, `tH/tM/tS`, `timeGroup=group/...`, `radiogroup` + `odlukaLabel` -> „Odluka”, dinamički `sname` -> „Ime i prezime servisera”.
- Hover kontrast: svi akcenti light min 5.61 (plava 7.49), dark min 4.51 (plava 4.51); live CSS `#124ac4`/`#fff` = 7.49.
- Camera pill: `h=32`, dot 7x7.

## 6. L-03 / L-04 / L-05 - potvrde, prečice, zatvaranje naloga

Pre:
- Restore/brisanje arhive/duplikat dokumenta: native `confirm`.
- Alt+N: custom leave dijalog; Ctrl+Alt+N: native `confirm`.
- `ordClose`: bez potvrde, bez čekanja upisa, bez toast-a posle commit-a.

Posle (testovi `UI L-03`, `UI L-05`, `tests/v541/shortcuts-l04.test.mjs`, `tests/phase3/shortcuts.test.mjs`, `tests/v541/h01-data-integrity.test.mjs`):
- Duplikat dokumenta i restore otvaraju custom `dConfirm`; cancel ne menja podatke.
- Alt+N i Ctrl+Alt+N otvaraju isti `dLeave`; „Sačuvaj” čuva stari nalog u kešu i bazi i otvara prazan novi nalog.
- Zatvaranje naloga sa dokumentima prikazuje potvrdu sa brojem naloga, korisnikom i posledicom; cancel ne menja stanje; upis se čeka i uspešan toast sledi tek posle commit-a.

## 7. L-06 - performanse istorije

Pre (`docs/audits/v5.4.0-ui-ux/EVIDENCE/scale-probe.json`, patološki 50.000 dokumenata / 12 naloga):
`startupPerformanceNowMs=32738`, `historyOpenMs=30043.7`, `historySearchInputMs=1855.9`, `domNodes=10369`.

Posle (`EVIDENCE/scale-probe.json`, isti scenario):
`startupPerformanceNowMs=1274`, `historyOpenMs=277.9`, `historySearchInputMs=65.6`, `domNodes=5520`, `historyCount=50000` (nema gubitka).

Realan scenario (`scale-realistic-probe.json`, 12.500 naloga / 50.000 dokumenata):
pre: `startup=1578`, `open=219.9`, `search=55.6`; posle: `startup=2372`, `open=272.7`, `search=65.5` - isti red veličine, bez gubitka (`historyCount=50000`, `dashboardOrders=12500`).
Dodatno (`EVIDENCE/history-scale-probe.json`): `historyOpenMs=166.2`, inicijalno 240 redova, 12 grupa, posle „Prikaži još” 290 redova.

## 8. L-07 - migracija

Pre: detekcija samo `Default`/`Profile*` u 4 root-a za konfigurisani port; prvo bezuspešno pokretanje trajno upisuje `completed.json`.

Posle (`EVIDENCE/test-v541-phase5-first-run-with-2-flakes.txt` i ponovljeni `tests/v541/launcher-h02-migration.test.mjs` 4/4):
- `--migration-probe` na sintetičkim root-ovima: pronalazi `profile/IndexedDB/http_127.0.0.1_8080...` u proizvoljnom profilu, ignoriše strani origin i druge portove, nepostojeći root se preskače; bez root-ova `rootsChecked=0` (ne dira stvarne profile).
- `--migration-root` i `config MigrationRoots` daju detekciju; kombinacija daje 2 pogotka.
- GUI/WebView2 re-check test: postojeći automatski skip marker se otvara ponovo i prikazuje `ui/migration.html` kada sintetički root sada sadrži legacy origin.
- Pravi legacy profil i pravi prenos: **NIJE TESTIRANO**.

## 9. S-01 - fotografije

Pre: nema ograničenja veličine za ručne slike.
Posle (`tests/v541/photo-policy-s01.test.mjs`):
- 25 MB limit; fajl 25 MB + 1 odbijen bez `FileReader` poziva (`reads=0`), toast sadrži „maks. 25,0 MB”.
- Mala slika prihvaćena sa originalnim bajtovima; postojeće 2 fotografije netaknute.
- Simulirana kvota -> toast „Fotografije nisu trajno sačuvane ... prostora”, lista/baza nepromenjene; retry upisuje.

## 10. Offline / Service Worker

Pre (`docs/audits/v5.4.0-ui-ux/EVIDENCE/offline-probe.json`): keš `ekspertiza-v68-20270101-v5.4.0-dpi-offline`, 74 resursa, `external=[]`, vendor biblioteke u kešu.

Posle (`EVIDENCE/offline-probe.json`): keš `ekspertiza-v69-20270101-v5.4.0-fixes`, 74 resursa, `external=[]`, `docx/xlsx/saveAs` učitani, vendor fajlovi u kešu; `sw.js` ima 82/82 jedinstvena asseta i svi fajlovi postoje na disku; phase3 test proverava da `/api/migration/*` nije keširan i da su svi vendor fajlovi u kešu.
