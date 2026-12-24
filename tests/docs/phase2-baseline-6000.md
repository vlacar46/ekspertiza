# Phase 0 baseline benchmark — Ekspertiza

Generisano: 2026-12-23T23:32:15.662Z → 2026-12-23T23:33:48.015Z

## Okruženje i uslovi

| Stavka | Vrednost |
| --- | --- |
| OS | Windows_NT 10.0.26300 (Windows 11 Pro), x64 |
| CPU | Intel(R) Core(TM) i5-8500T CPU @ 2.10GHz — 6 logičkih jezgara @ 2112 MHz |
| RAM | 15.8 GiB ukupno (8.8 GiB slobodno na startu) |
| Node / V8 | v26.15.0 / 14.6.202.34-node.58 |
| Browser | Edg/159.0.4402.72 (@0d5c29413492f83d7b7780815a9e5499657edbdc); JS 15.9.17.7 |
| Browser flags | `--headless=new --remote-debugging-port=64618 --remote-allow-origins=* --user-data-dir=C:\Users\Mihic\AppData\Local\Temp\ekspertiza-p0-browser-dW9oyO --no-first-run --no-default-browser-check --disable-background-networking --disable-component-update --disable-sync --disable-extensions --disable-features=Translate,MediaRouter,OptimizationHints,msEdgeTranslate,msEdgeSidebarV2 --metrics-recording-only --mute-audio --window-size=1366,900 --force-device-scale-factor=1 --enable-precise-memory-info --js-flags=--expose-gc --disable-popup-blocking about:blank` |
| Benchmark origin | http://127.0.0.1:64617 (testprofile=1, privremeni profil) |
| Prozor / ekran | window-size 1366x900; screen {"width":800,"height":600,"availWidth":800,"availHeight":600}; DPR 1 |
| Jezik / zona | en-US / Europe/Budapest |
| Hardverska paralelnost / deviceMemory | 6 / 16 GiB |
| Server | lokalni Node HTTP server (tests/support/server.mjs), loopback, port 0 |
| Vreme | pravi sistemski sat (nije zamrznut); fikstur ima fiksne datume; vremenska zona browsera kao na hostu |
| Merni metod | performance.now() unutar iframe-a aplikacije; CDP probe za startup; rAF za "do sledećeg frejma"; longtask PerformanceObserver; performance.memory (GC pokušan) |

## Konfiguracija

```json
{
  "datasets": [
    "6000"
  ],
  "repeats": 3,
  "coldRepeats": 1,
  "warmups": 1,
  "warmStartupWarmups": 1,
  "startupTimeoutMs": 60000,
  "scenarioTimeoutMs": 180000,
  "onlyScenarios": [
    "dashboard-render",
    "history-all",
    "history-customer-search",
    "customer-autocomplete",
    "save-order",
    "backup-create",
    "backup-restore",
    "statistics"
  ],
  "quick": false,
  "p95Method": "nearest-rank on sorted samples: index ceil(0.95*n)-1",
  "measurementClock": "performance.now() inside app iframe (ms); startup probe timestamps in iframe timeline",
  "fixtureSeeding": "excluded (TestHost.seed before mount); fixture seeding also runs before each cold sample",
  "warmDefinition": "same browser profile after service worker ready and excluded warm-up reload(s)"
}
```

Fiksturi (deterministički, sintetički; seed 20261223):

| Dataset | Fajl | Nalozi | Dokumenti | Kupci | Modeli | Fotografije | Bajtovi | SHA-256 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| small | dataset-small.json | 12 | 16 | 8 | 20 | 2 | 25527 | `6e8d671177314be6933dc006fbb4ce0505cb928f2a573ccc70db5d588b779d66` |
| 1000 | dataset-1000.json | 1000 | 1147 | 348 | 20 | 12 | 1747370 | `2115e081e267e479c5c450a14b5ea2f26bf30e636e1a7523d8b6b2338d77d9d5` |
| 10000 | dataset-10000.json | 10000 | 11856 | 3408 | 20 | 12 | 17869837 | `57013ffbd490fa92bf33d747d9ac1852659fafa9d753bdcb5b98e2e78cdccf54` |
| 6000 | dataset-6000.json | 6000 | 7048 | 2048 | 20 | 12 | 10652835 | `97b424d69c1f863e1fa30401f4c7e7dd72f57b24fe5e7d888e3cf52f41828a07` |

## Rezultati (ms)

Medijana i p95 su izračunati po metrici iz sirovih uzoraka; p95 = nearest-rank (indeks `ceil(0.95*n)-1` u sortiranom nizu). `n` je broj uspešnih uzoraka; greške su navedene u koloni. Detaljni sirovi uzorci su u JSON-u.

| Scenario | Dataset | Mode | Metrika | n | Medijana | p95 | Min–max | Greške |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | ---: |
| startup | 6000 | cold | firstDashboardAt | 1 | 2038.90 | 2038.90 | 2038.90 – 2038.90 | 0 |
| startup | 6000 | cold | readyAt | 1 | 2787.40 | 2787.40 | 2787.40 – 2787.40 | 0 |
| startup | 6000 | cold | loadEventAt | 1 | 693.10 | 693.10 | 693.10 – 693.10 | 0 |
| startup | 6000 | warm | firstDashboardAt | 3 | 1519.10 | 1569.80 | 1465.00 – 1569.80 | 0 |
| startup | 6000 | warm | readyAt | 3 | 1945.50 | 1957.90 | 1828.80 – 1957.90 | 0 |
| startup | 6000 | warm | loadEventAt | 3 | 287.40 | 321.70 | 261.70 – 321.70 | 0 |
| dashboard-render | 6000 | warm | renderMs | 3 | 906.40 | 912.10 | 898.40 – 912.10 | 0 |
| dashboard-render | 6000 | warm | toFrameMs | 3 | 906.60 | 912.20 | 898.60 – 912.20 | 0 |
| history-all | 6000 | warm | clickHandlerMs | 3 | 1964.10 | 2101.70 | 1958.50 – 2101.70 | 0 |
| history-all | 6000 | warm | toFrameMs | 3 | 1964.50 | 2102.20 | 1959.00 – 2102.20 | 0 |
| history-customer-search | 6000 | warm | inputHandlerMs | 3 | 1847.50 | 2719.60 | 1617.30 – 2719.60 | 0 |
| history-customer-search | 6000 | warm | toFrameMs | 3 | 1907.10 | 2767.40 | 1678.90 – 2767.40 | 0 |
| customer-autocomplete | 6000 | warm | inputHandlerMs | 3 | 57.20 | 68.90 | 47.50 – 68.90 | 0 |
| save-order | 6000 | warm | handlerMs | 3 | 917.60 | 940.90 | 915.40 – 940.90 | 0 |
| save-order | 6000 | warm | persistMs | 3 | 992.80 | 1018.50 | 988.90 – 1018.50 | 0 |
| backup-create | 6000 | warm | ms | 3 | 327.70 | 398.70 | 327.50 – 398.70 | 0 |
| backup-restore | 6000 | warm | ms | 3 | 196.80 | 202.80 | 194.50 – 202.80 | 0 |
| statistics | 6000 | warm | clickHandlerMs | 3 | 64.90 | 66.00 | 64.40 – 66.00 | 0 |
| statistics | 6000 | warm | toFrameMs | 3 | 66.30 | 70.40 | 64.70 – 70.40 | 0 |

## Kontekst prvog uspešnog uzorka i long tasks

| Scenario | Dataset | Mode | Kontekst | Long tasks (podržano; broj po uzorku; max ms) |
| --- | --- | --- | --- | --- |
| startup | 6000 | cold | source=cdp-probe; readyStateAtFirstDashboard=complete; readyStateAtReady=complete; loadEventAt=693.0999999940395; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=true | da; counts=[10]; max=1146.00 |
| startup | 6000 | warm | source=cdp-probe; readyStateAtFirstDashboard=complete; readyStateAtReady=complete; loadEventAt=321.69999999552965; swController=true; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=false; note=isti browser profil, HTTP keš i SW aktivni posle zagrevanja | da; counts=[7,7,7]; max=1069.00 |
| dashboard-render | 6000 | warm | rows=6000; orders=6000; domOrders=200; domDividers=1; bentoButtons=4 | da; counts=[2,2,2]; max=912.00 |
| history-all | 6000 | warm | countText=Prikazano 60 od 4772 naloga (ukupno dokumenata u arhivi: 7048) — suzite pretragu.; groups=60; docRows=85; totalDocs=7048 | da; counts=[1,1,1]; max=2102.00 |
| history-customer-search | 6000 | warm | query=MARKO TESTIĆ; countText=Pronađeno: 53 naloga, 84 dok. (ukupno u arhivi: 7048); groups=53; docRows=84 | da; counts=[2,2,2]; max=9488.00 |
| customer-autocomplete | 6000 | warm | query=MARKO; suggestions=8; first=MARKO TESTIĆ ZEMUN · 0600000001 · 63×; htmlLength=778 | da; counts=[0,0,0]; max=0.00 |
| save-order | 6000 | warm | broj=2354-26; view=dash; rows=6001; dialogOpen=true; expectedZadnji=2354; persistedZadnji=2354; pollAttempts=3; toast=Nalog 2354-26 je sačuvan. | da; counts=[1,1,1]; max=1057.00 |
| backup-create | 6000 | warm | created=true; createdAt=2026-12-23T23:33:38.735Z; backupsBefore=1; backupsAfter=2; newIds=["auto-1798068818735"] | da; counts=[2,2,2]; max=229.00 |
| backup-restore | 6000 | warm | ok=true; kvEntries=17; photoRecords=11 | da; counts=[0,0,0]; max=0.00 |
| statistics | 6000 | warm | sections=6; kpiCards=3; innerTextLength=2557; summary=3955 ukupno 74 ovaj mesec 28% opravdanih (1122) | da; counts=[1,1,1]; max=66.00 |

## Memorija / heap (osvežen mount)

| Dataset | usedJSHeapSize (MB) | totalJSHeapSize (MB) | limit (MB) | DOM čvorovi (aplikacija) | CDP nodes / documents / listeners | GC | longtask API |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| 6000 | 29.50 | 95.99 | 4192.00 | 3916 | 9676 / 3 / 140 | da | da |

## Greške i prekidi

Nije bilo grešaka ni timeout-a u merenim uzorcima.

## Ograničenja merenja

- Hladan start meri prvi mount aplikacije u novom browser procesu/privremenom profilu; benchmark stranica je već učitana pre merenja. Zagrevanje JIT-a/keša je stoga drugačije nego kod ručnog otvaranja index.html u već pokrenutom browseru.
- Topao start je reload u istom profilu nakon što je service worker spreman; sw.js koristi mreža-prvo (network-first) pa se lokalni fajlovi i eksterni CDN skriptovi i dalje osvežavaju sa mreže kada je dostupna.
- Aplikacija učitava docx/FileSaver/XLSX sa eksternih CDN-ova (unpkg/cdnjs); brzina mreže i keš utiču na startup/loadEventAt i na doc-docx scenario. doc-docx je izmeren samo na small fiksturu.
- Vremena do sledećeg frejma koriste requestAnimationFrame u headless browseru (kadenca frejmova ~16.7 ms); toFrameMs uključuje tu kadencu, nije čist paint timestamp.
- dashboard-search uključuje ugrađeni debounce od 150 ms u aplikaciji (input -> MutationObserver -> rAF).
- save-order: handlerMs je sinhroni click handler (saveNalog + renderDash + openChooser); persistMs je od klika do trenutka kada je novi zadnji_br vidljiv u IndexedDB kroz ponovljene read-only transakcije (uključuje otvaranje nove veze, čekanje serijskog write lanca i readback), pa sadrži i tu malu readback režiju; pollAttempts je zabeležen u kontekstu.
- backup-create/restore mere IndexedDB upis/brisanje i uključuju upis celokupne istorije i naloga; rezervne kopije napravljene tokom benchmarka brišu se u cleanup-u van merenja. Snapshot za backup-restore drži se u memoriji iframe-a van merenja.
- doc-docx presreće FileSaver.saveAs i meri generisanje DOCX blob-a bez stvarnog download-a; doc-pdf presreće window.print skrivenog iframe-a (uključuje ugrađeno setTimeout 50 ms u GeneratorPDF.render) i ne otvara dijalog štampe; batch-vector-pdf presreće saveBlob i meri vektorsku izgradnju PDF-ova i ZIP-a bez download-a. Stvarni download/print tok i bajtovi pokriveni su zlatnim izlazima (tests/golden/) i ručnim proverama.
- batch-vector-pdf je meren samo na small fiksturu (svih 14 izabranih dokumenata); za 1.000/10.000 bi izvoz trajao više minuta i nije deo Phase 0 baseline-a.
- performance.memory i CDP Memory.getDOMCounters obuhvataju renderer proces (benchmark stranicu i iframe aplikacije zajedno), ne izolovan JS heap same aplikacije; GC je pokušan samo ako je gc() dostupan (--js-flags=--expose-gc). Broj DOM čvorova aplikacije je posebno zabeležen.
- Long tasks (PerformanceObserver tip longtask, prag 50 ms) su mereni gde ih browser podržava; odsustvo long taska ne znači da nema zadržavanja kraćih od 50 ms. Startup long tasks se odnose na dokument do trenutka readyAt.
- Sve mereno je na jednoj mašini u jednom procesu po uzorku; medijana/p95 su deskriptivni za ovaj baseline, ne statistički test performansi. Prag p95 za n<20 je najveći uzorak (nearest-rank).
- Fiksturi su sintetički i deterministički (seed 20261223), izolovani od proizvodnih podataka; stvarni podaci mogu imati drugačiju raspodelu i veličinu fotografija.
- Benchmark stranica je test-only i nije povezana iz proizvodne navigacije; interaktivni režim radi na localhost origin-u radi izolacije od proizvodnih podataka na 127.0.0.1.

