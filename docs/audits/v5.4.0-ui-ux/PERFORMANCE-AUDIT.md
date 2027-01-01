# Performance audit — Ekspertiza v5.4.0

Dokazi:
- `EVIDENCE/benchmark-results.md` i `.json` — `node tests/bench/run-benchmark.mjs --datasets=small,1000,10000 --repeats=1 --cold-repeats=1 --warmups=0 --warm-startup-warmups=0 --only=dashboard-render,dashboard-search,dashboard-filter,history-all,history-customer-search,save-order,statistics,doc-docx,doc-pdf,batch-vector-pdf`
- `EVIDENCE/scale-probe.json` — patološki sintetički stres: 50.000 dokumenata na 12 naloga (5000 dokumenata po nalogu, ponovljeni tipovi)
- `EVIDENCE/scale-realistic-probe.json` — realan stres: 12.500 naloga × 4 dokumenta = 50.000 dokumenata
- Test `tests/phase2/large-dataset.test.mjs` (~6.000 naloga / 7.048 dokumenata) — prošao u audit prolazu (`PHASE2_6000_RESULTS`)

Okruženje: Windows 11 Pro 10.0.26300 x64, Intel i5-8500T (6 logičkih jezgara), 15,8 GiB RAM, Edge 159 headless (čist profil, `--force-device-scale-factor=1`, `--enable-precise-memory-info`), Node v26.15.0, lokalni loopback server, `performance.now()` unutar iframe-a aplikacije. Fiksturi su deterministički sintetički.

## 1. Ograničenja merenja

- Korišćeno je `repeats=1`, `cold-repeats=1`, `warmups=0` — brojevi su **indikativni**, a ne statistički pouzdan p95. Za zvanični p95 treba `repeats>=5` (i zagrevanje).
- Meren je Chromium/browser sa lokalnim serverom, ne pravi WebView2 prozor niti hladan Windows start launcher-a → „vreme do prvog prozora“ u realnoj instalaciji **NIJE TESTIRANO**.
- PDF/DOCX merenja ne uključuju korisnikov dijalog štampe za pojedinačni PDF; batch PDF je vektorski i ne zavisi od print dijaloga.
- Nije merena memorija kroz duge sesije (soak test) niti ponašanje pod realnim diskovnim opterećenjem → **NIJE TESTIRANO**.

## 2. Rezultati — standardni benchmark (ms, jedan uzorak)

### Start i dashboard

| Metrika | small (12 naloga) | 1000 naloga | 10000 naloga |
|---|---:|---:|---:|
| cold `firstDashboardAt` | 218,2 | 462,8 | 1370,4 |
| cold `readyAt` | 377,2 | 615,4 | 1936,0 |
| cold `loadEventAt` | 366,2 | 291,0 | 548,2 |
| warm `firstDashboardAt` | 327,5 | 358,1 | 784,5 |
| warm `readyAt` | 354,5 | 454,3 | 898,6 |
| dashboard render (`renderMs`) | 3,7 | 47,8 | 182,4 |
| dashboard render do frejma | 3,9 | 48,1 | 182,8 |
| dashboard pretraga (uklj. 150 ms debounce) | 153,2 | 184,1 | 339,6 |
| dashboard filter (handler / do frejma) | 4,5 / 5,9 | 90,5 / 124,0 | 228,9 / 269,8 |
| history sve (handler / do frejma) | 52,5 / 52,9 | 141,5 / 141,9 | 159,0 / 159,6 |
| history pretraga kupca (handler / do frejma) | 1,3 / 4,6 | 6,4 / 28,2 | 26,1 / 80,4 |
| statistika (handler / do frejma) | 21,2 / 21,6 | 72,3 / 72,6 | 137,3 / 137,9 |
| čuvanje naloga (handler / persist) | 29,3 / 41,8 | 141,7 / 223,6 | 275,1 / 411,2 |

Long tasks (PerformanceObserver, prag 50 ms), cold start:
- small: 3 long task-a, max 76 ms;
- 1000: 3, max 173 ms;
- 10000: 7, max 325 ms.
Warm start: small 0, 1000 3 (max 102 ms), 10000 4 (max 304 ms).

### Dokumenti (samo small dataset u ovom prolazu)

| Scenario | Vreme | Kontekst |
|---|---:|---|
| `doc-docx` | 342,6 ms | fajl 167.370 B, DOCX generisan lokalno |
| `doc-pdf` (pojedinačni, print ruta) | 83,0 ms | `printCalls=1`, 223.304 znaka print HTML-a; ne uključuje interakciju u print dijalogu |
| `batch-vector-pdf` | 2618,3 ms | 14/14 PDF uspešno, ZIP 2.850.591 B (~187 ms/dokument) |

Zapažanja iz benchmark konteksta: stariji `tests/docs/phase2-*.md` pominju CDN za docx/FileSaver/XLSX; u trenutnoj radnoj kopiji su sve tri biblioteke lokalne (`js/vendor_*.js`) i u SW kešu (`EVIDENCE/offline-probe.json`), pa nema CDN latencije. Opis u starim benchmark izveštajima je zastareo, ne kod.

## 3. Reality check — 50.000 dokumenata

### Realan oblik: 12.500 naloga × 4 dokumenta = 50.000 dokumenata (`scale-realistic-probe.json`)

| Metrika | Vrednost |
|---|---:|
| Seed (pisanje u IndexedDB) | 294 ms za 12.500 naloga + 50.000 dokumenata |
| Navigacija + init (wall) | 802 ms |
| `startupPerformanceNowMs` nakon `waitFor` | 1578 ms |
| `renderDash()` | 141,6 ms |
| Otvaranje istorije (`bHist` click) | 219,9 ms |
| Pretraga istorije „KUPAC 42“ | 55,6 ms |
| Rezultat pretrage | „Prikazano 60 od 121 naloga (ukupno dokumenata u arhivi: 50000)“ |
| DOM posle pretrage | 10.023 čvorova |
| JS heap posle | 51,5 MB |

Zaključak: pri realnom odnosu dokumenata po nalogu (max 4 po nalogu) i 50.000 dokumenata aplikacija ostaje upotrebljiva; istorija se ograničava na prvih 60 grupa. Ovo je ohrabrujuće.

### Patološki sintetički oblik: 12 naloga × ~4167 dokumenata = 50.000 (`scale-probe.json`)

| Metrika | Vrednost |
|---|---:|
| Seed | 224 ms |
| `startupPerformanceNowMs` | **32.738 ms** |
| `renderDash()` | 35,6 ms |
| Otvaranje istorije | **30.043,7 ms** |
| Pretraga u istoriji (input) | **1855,9 ms** |
| DOM posle pretrage | 10.369 čvorova |

**Objašnjenje:** `ui/history.js:12` renderuje **svaki** dokument iz `shown` (prvih 60 grupa). Ako jedna grupa (nalog) ima hiljade snapshotova — što normalan rad ne proizvodi (jedan dokument po tipu po nalogu se ažurira u mestu), ali može doći iz oštećenih/uvezenih/legacy podataka — `innerHTML` napravi desetine hiljada redova i blokira UI 30 s. Slično i start skenira sve dokumente. Ovo je **L-06 (LOW, hardening)** jer nije realan scenario u normalnom radu, ali je jeftino zaštititi.

## 4. Test ~6.000 naloga (automatski, `tests/phase2/large-dataset.test.mjs`, prošao)

`PHASE2_6000_RESULTS` iz audit prolaza:
- loaded 6.000 naloga / 7.048 dokumenata; `dashboardMs` 99,9 ms; history all 31,1 ms; history search 21,5 ms; autocomplete 68,3 ms; statistics 110 ms; backup create 285,3 ms; snapshot export 65,1 ms; restore 218,8 ms — sve u granicama i bez grešaka.

## 5. Nalazi

### L-06 — Istorija renderuje sve dokumente iz prvih 60 grupa (LOW)

- **Status:** potvrđeno na patološkom sintetičkom obliku; normalan rad nije pogođen.
- **Reprodukcija:** Seed 50.000 snapshotova sa 12 `broj` vrednosti (svaki nalog ~4167 dokumenata), reload, klik na „Dokumenti“.
- **Očekivano:** Otvaranje istorije u razumno vreme (sub-second na 10k–50k zapisa) bez obzira na raspodelu; ograničen broj redova po grupi.
- **Stvarno:** 30 s za gradnju DOM-a; startup 32,7 s. Sa realnom raspodelom (50k/12,5k) 220 ms / 1,58 s.
- **Predlog:** U `histRender` ograničiti broj prikazanih dokumenata po grupi (npr. prvih 10–20 + „Prikaži još“) ili koristiti virtualizaciju; eventualno limitirati `g.docs` render; zadržati pretragu preko svih zapisa (već radi). Dodati test sa abnormalnom raspodelom (mnogo dokumenata istog tipa/naloga).
- **Rizik:** Nizak — UI prikaz istorije; pazi da korisnik i dalje može doći do svih dokumenata („Prikaži još“).

### Preporuke/P2 (nije bug)

1. **10.000 naloga hladan start** ima 7 long task-ova, max 325 ms; na slabijem hardveru (npr. 4 jezgra, HDD) može biti primetno zaglavljenje. Razmotriti fazno renderovanje dashboarda/„Prikazi još“ i odlaganje ne-kritičnih inicijalizacija (statistika, backup status) posle prvog frejma. Prvo izmeriti sa `repeats>=5` i na realnom WebView2.
2. **Pretraga dashboarda na 10k** 340 ms uključuje 150 ms debounce; čist render ~190 ms. Pri 20k+ naloga razmotriti indeksiranje/normalizaciju u kešu ili manji debounce; za sada prihvatljivo.
3. **Snimanje naloga na 10k** 275 ms + 411 ms persist (ukupno ~0,7 s) je blago sporo; `saveNalog` već prikazuje toast i čeka persist; razmotriti optimizaciju kloniranja velikog `istorija` niza (npr. inkrementalni upis snapshot-a umesto celog niza) ako poraste preko 10k.
4. **Benchmark ponoviti** sa `repeats=5` i `warmups>=1` pre donošenja performansnih zaključaka; sačuvati rezultate u `docs/audits` ili CI artefakt.
5. **Soak/memory test** (više sati rada, mnogo otvaranja/zatvaranja naloga i fotografija) **NIJE TESTIRANO**; heap 51,5 MB na realnom 50k je dobar znak, ali nema dokaza o curenju kroz vreme.

## 6. Zaključak

Performansa je dobra za realne veličine (do 10.000 naloga i 50.000 dokumenata u normalnoj raspodeli). Jedini potvrđeni performansni problem je patološki oblik istorije (L-06), koji ne nastaje normalnim radom ali može zaključati UI ako podaci imaju ekstremnu koncentraciju dokumenata po nalogu. Fizičko vreme pokretanja launcher + WebView2 i ponašanje na slabijem hardveru **NIJE TESTIRANO**.
