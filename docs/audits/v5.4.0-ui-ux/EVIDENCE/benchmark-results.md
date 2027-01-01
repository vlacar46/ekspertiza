# Phase 0 baseline benchmark — Ekspertiza

Generisano: 2027-01-01T03:03:45.421Z → 2027-01-01T03:04:29.644Z

## Okruženje i uslovi

| Stavka | Vrednost |
| --- | --- |
| OS | Windows_NT 10.0.26300 (Windows 11 Pro), x64 |
| CPU | Intel(R) Core(TM) i5-8500T CPU @ 2.10GHz — 6 logičkih jezgara @ 2112 MHz |
| RAM | 15.8 GiB ukupno (2.8 GiB slobodno na startu) |
| Node / V8 | v26.15.0 / 14.6.202.34-node.58 |
| Browser | Edg/159.0.4402.78 (@61046c966d521af1a09faa023fb22cbcbb7fe70e); JS 15.9.17.7 |
| Browser flags | `--headless=new --remote-debugging-port=55384 --remote-allow-origins=* --user-data-dir=C:\Users\Mihic\AppData\Local\Temp\ekspertiza-p0-browser-S8i4Pn --no-first-run --no-default-browser-check --disable-background-networking --disable-component-update --disable-sync --disable-extensions --disable-features=Translate,MediaRouter,OptimizationHints,msEdgeTranslate,msEdgeSidebarV2 --metrics-recording-only --mute-audio --window-size=1366,900 --force-device-scale-factor=1 --enable-precise-memory-info --js-flags=--expose-gc --disable-popup-blocking about:blank` |
| Benchmark origin | http://127.0.0.1:55383 (testprofile=1, privremeni profil) |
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
    "small",
    "1000",
    "10000"
  ],
  "repeats": 1,
  "coldRepeats": 1,
  "warmups": 0,
  "warmStartupWarmups": 0,
  "startupTimeoutMs": 60000,
  "scenarioTimeoutMs": 180000,
  "onlyScenarios": [
    "dashboard-render",
    "dashboard-search",
    "dashboard-filter",
    "history-all",
    "history-customer-search",
    "save-order",
    "statistics",
    "doc-docx",
    "doc-pdf",
    "batch-vector-pdf"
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
| startup | small | cold | firstDashboardAt | 1 | 218.20 | 218.20 | 218.20 – 218.20 | 0 |
| startup | small | cold | readyAt | 1 | 377.20 | 377.20 | 377.20 – 377.20 | 0 |
| startup | small | cold | loadEventAt | 1 | 366.20 | 366.20 | 366.20 – 366.20 | 0 |
| startup | small | warm | firstDashboardAt | 1 | 327.50 | 327.50 | 327.50 – 327.50 | 0 |
| startup | small | warm | readyAt | 1 | 354.50 | 354.50 | 354.50 – 354.50 | 0 |
| startup | small | warm | loadEventAt | 1 | 438.50 | 438.50 | 438.50 – 438.50 | 0 |
| dashboard-render | small | warm | renderMs | 1 | 3.70 | 3.70 | 3.70 – 3.70 | 0 |
| dashboard-render | small | warm | toFrameMs | 1 | 3.90 | 3.90 | 3.90 – 3.90 | 0 |
| dashboard-search | small | warm | inputToFrameMs | 1 | 153.20 | 153.20 | 153.20 – 153.20 | 0 |
| dashboard-filter | small | warm | clickHandlerMs | 1 | 4.50 | 4.50 | 4.50 – 4.50 | 0 |
| dashboard-filter | small | warm | toFrameMs | 1 | 5.90 | 5.90 | 5.90 – 5.90 | 0 |
| history-all | small | warm | clickHandlerMs | 1 | 52.50 | 52.50 | 52.50 – 52.50 | 0 |
| history-all | small | warm | toFrameMs | 1 | 52.90 | 52.90 | 52.90 – 52.90 | 0 |
| history-customer-search | small | warm | inputHandlerMs | 1 | 1.30 | 1.30 | 1.30 – 1.30 | 0 |
| history-customer-search | small | warm | toFrameMs | 1 | 4.60 | 4.60 | 4.60 – 4.60 | 0 |
| save-order | small | warm | handlerMs | 1 | 29.30 | 29.30 | 29.30 – 29.30 | 0 |
| save-order | small | warm | persistMs | 1 | 41.80 | 41.80 | 41.80 – 41.80 | 0 |
| statistics | small | warm | clickHandlerMs | 1 | 21.20 | 21.20 | 21.20 – 21.20 | 0 |
| statistics | small | warm | toFrameMs | 1 | 21.60 | 21.60 | 21.60 – 21.60 | 0 |
| doc-docx | small | warm | ms | 1 | 342.60 | 342.60 | 342.60 – 342.60 | 0 |
| doc-pdf | small | warm | ms | 1 | 83.00 | 83.00 | 83.00 – 83.00 | 0 |
| batch-vector-pdf | small | warm | ms | 1 | 2618.30 | 2618.30 | 2618.30 – 2618.30 | 0 |
| startup | 1000 | cold | firstDashboardAt | 1 | 462.80 | 462.80 | 462.80 – 462.80 | 0 |
| startup | 1000 | cold | readyAt | 1 | 615.40 | 615.40 | 615.40 – 615.40 | 0 |
| startup | 1000 | cold | loadEventAt | 1 | 291.00 | 291.00 | 291.00 – 291.00 | 0 |
| startup | 1000 | warm | firstDashboardAt | 1 | 358.10 | 358.10 | 358.10 – 358.10 | 0 |
| startup | 1000 | warm | readyAt | 1 | 454.30 | 454.30 | 454.30 – 454.30 | 0 |
| startup | 1000 | warm | loadEventAt | 1 | 257.60 | 257.60 | 257.60 – 257.60 | 0 |
| dashboard-render | 1000 | warm | renderMs | 1 | 47.80 | 47.80 | 47.80 – 47.80 | 0 |
| dashboard-render | 1000 | warm | toFrameMs | 1 | 48.10 | 48.10 | 48.10 – 48.10 | 0 |
| dashboard-search | 1000 | warm | inputToFrameMs | 1 | 184.10 | 184.10 | 184.10 – 184.10 | 0 |
| dashboard-filter | 1000 | warm | clickHandlerMs | 1 | 90.50 | 90.50 | 90.50 – 90.50 | 0 |
| dashboard-filter | 1000 | warm | toFrameMs | 1 | 124.00 | 124.00 | 124.00 – 124.00 | 0 |
| history-all | 1000 | warm | clickHandlerMs | 1 | 141.50 | 141.50 | 141.50 – 141.50 | 0 |
| history-all | 1000 | warm | toFrameMs | 1 | 141.90 | 141.90 | 141.90 – 141.90 | 0 |
| history-customer-search | 1000 | warm | inputHandlerMs | 1 | 6.40 | 6.40 | 6.40 – 6.40 | 0 |
| history-customer-search | 1000 | warm | toFrameMs | 1 | 28.20 | 28.20 | 28.20 – 28.20 | 0 |
| save-order | 1000 | warm | handlerMs | 1 | 141.70 | 141.70 | 141.70 – 141.70 | 0 |
| save-order | 1000 | warm | persistMs | 1 | 223.60 | 223.60 | 223.60 – 223.60 | 0 |
| statistics | 1000 | warm | clickHandlerMs | 1 | 72.30 | 72.30 | 72.30 – 72.30 | 0 |
| statistics | 1000 | warm | toFrameMs | 1 | 72.60 | 72.60 | 72.60 – 72.60 | 0 |
| startup | 10000 | cold | firstDashboardAt | 1 | 1370.40 | 1370.40 | 1370.40 – 1370.40 | 0 |
| startup | 10000 | cold | readyAt | 1 | 1936.00 | 1936.00 | 1936.00 – 1936.00 | 0 |
| startup | 10000 | cold | loadEventAt | 1 | 548.20 | 548.20 | 548.20 – 548.20 | 0 |
| startup | 10000 | warm | firstDashboardAt | 1 | 784.50 | 784.50 | 784.50 – 784.50 | 0 |
| startup | 10000 | warm | readyAt | 1 | 898.60 | 898.60 | 898.60 – 898.60 | 0 |
| startup | 10000 | warm | loadEventAt | 1 | 339.30 | 339.30 | 339.30 – 339.30 | 0 |
| dashboard-render | 10000 | warm | renderMs | 1 | 182.40 | 182.40 | 182.40 – 182.40 | 0 |
| dashboard-render | 10000 | warm | toFrameMs | 1 | 182.80 | 182.80 | 182.80 – 182.80 | 0 |
| dashboard-search | 10000 | warm | inputToFrameMs | 1 | 339.60 | 339.60 | 339.60 – 339.60 | 0 |
| dashboard-filter | 10000 | warm | clickHandlerMs | 1 | 228.90 | 228.90 | 228.90 – 228.90 | 0 |
| dashboard-filter | 10000 | warm | toFrameMs | 1 | 269.80 | 269.80 | 269.80 – 269.80 | 0 |
| history-all | 10000 | warm | clickHandlerMs | 1 | 159.00 | 159.00 | 159.00 – 159.00 | 0 |
| history-all | 10000 | warm | toFrameMs | 1 | 159.60 | 159.60 | 159.60 – 159.60 | 0 |
| history-customer-search | 10000 | warm | inputHandlerMs | 1 | 26.10 | 26.10 | 26.10 – 26.10 | 0 |
| history-customer-search | 10000 | warm | toFrameMs | 1 | 80.40 | 80.40 | 80.40 – 80.40 | 0 |
| save-order | 10000 | warm | handlerMs | 1 | 275.10 | 275.10 | 275.10 – 275.10 | 0 |
| save-order | 10000 | warm | persistMs | 1 | 411.20 | 411.20 | 411.20 – 411.20 | 0 |
| statistics | 10000 | warm | clickHandlerMs | 1 | 137.30 | 137.30 | 137.30 – 137.30 | 0 |
| statistics | 10000 | warm | toFrameMs | 1 | 137.90 | 137.90 | 137.90 – 137.90 | 0 |

## Kontekst prvog uspešnog uzorka i long tasks

| Scenario | Dataset | Mode | Kontekst | Long tasks (podržano; broj po uzorku; max ms) |
| --- | --- | --- | --- | --- |
| startup | small | cold | source=cdp-probe; readyStateAtFirstDashboard=interactive; readyStateAtReady=complete; loadEventAt=366.20000000298023; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=true | da; counts=[3]; max=76.00 |
| startup | small | warm | source=cdp-probe; readyStateAtFirstDashboard=interactive; readyStateAtReady=interactive; loadEventAt=438.5; swController=true; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=false; note=isti browser profil, HTTP keš i SW aktivni posle zagrevanja | da; counts=[0]; max=0.00 |
| dashboard-render | small | warm | rows=12; orders=12; domOrders=12; domDividers=2; bentoButtons=4 | da; counts=[0]; max=0.00 |
| dashboard-search | small | warm | query=exide; rows=4; domOrders=4 | da; counts=[0]; max=0.00 |
| dashboard-filter | small | warm | filter=open; rows=4; domOrders=4 | da; counts=[0]; max=0.00 |
| history-all | small | warm | countText=Pronađeno: 10 naloga, 16 dok. (ukupno u arhivi: 16); groups=10; docRows=16; totalDocs=16 | da; counts=[1]; max=52.00 |
| history-customer-search | small | warm | query=MARKO TESTIĆ; countText=Pronađeno: 2 naloga, 3 dok. (ukupno u arhivi: 16); groups=2; docRows=3 | da; counts=[0]; max=0.00 |
| save-order | small | warm | broj=1-27; view=dash; rows=13; dialogOpen=true; expectedZadnji=1; persistedZadnji=1; pollAttempts=2; toast=Nalog 1-27 je sačuvan. | da; counts=[1]; max=65.00 |
| statistics | small | warm | sections=6; kpiCards=3; innerTextLength=615; summary=9 ukupno 0 ovaj mesec 22% opravdanih (2) | da; counts=[0]; max=0.00 |
| doc-docx | small | warm | ok=true; doc=EKSPERTIZA; broj=1-24; saved={"name":"Ekspertiza(1-24)-MARKO TESTIĆ.docx","size":167370,"type":"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}; toast=PDF je napravljen. | da; counts=[0]; max=0.00 |
| doc-pdf | small | warm | ok=true; printCalls=1; printHtmlChars=223304; doc=EKSPERTIZA; broj=1-24; toast=PDF je napravljen. | da; counts=[0]; max=0.00 |
| batch-vector-pdf | small | warm | selected=14; ok=14; failed=0; status=Sačuvano PDF fajlova: 14 od 14 (ZIP je preuzet).; progress=Izvoz je završen.; zip={"name":"PDF-izvoz-2027-01-01.zip","size":2850591,"type":"application/zip"} | da; counts=[0]; max=0.00 |
| startup | 1000 | cold | source=cdp-probe; readyStateAtFirstDashboard=complete; readyStateAtReady=complete; loadEventAt=291; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=true | da; counts=[3]; max=173.00 |
| startup | 1000 | warm | source=cdp-probe; readyStateAtFirstDashboard=complete; readyStateAtReady=complete; loadEventAt=257.59999999403954; swController=true; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=false; note=isti browser profil, HTTP keš i SW aktivni posle zagrevanja | da; counts=[3]; max=102.00 |
| dashboard-render | 1000 | warm | rows=1000; orders=1000; domOrders=200; domDividers=1; bentoButtons=4 | da; counts=[0]; max=0.00 |
| dashboard-search | 1000 | warm | query=exide; rows=214; domOrders=200 | da; counts=[0]; max=0.00 |
| dashboard-filter | 1000 | warm | filter=open; rows=419; domOrders=200 | da; counts=[2]; max=118.00 |
| history-all | 1000 | warm | countText=Prikazano 60 od 794 naloga (ukupno dokumenata u arhivi: 1147) — suzite pretragu.; groups=60; docRows=87; totalDocs=1147 | da; counts=[1]; max=141.00 |
| history-customer-search | 1000 | warm | query=MARKO TESTIĆ; countText=Pronađeno: 10 naloga, 17 dok. (ukupno u arhivi: 1147); groups=10; docRows=17 | da; counts=[1]; max=166.00 |
| save-order | 1000 | warm | broj=1-27; view=dash; rows=1001; dialogOpen=true; expectedZadnji=1; persistedZadnji=1; pollAttempts=2; toast=Nalog 1-27 je sačuvan. | da; counts=[1]; max=187.00 |
| statistics | 1000 | warm | sections=6; kpiCards=3; innerTextLength=2548; summary=646 ukupno 0 ovaj mesec 29% opravdanih (190) | da; counts=[1]; max=72.00 |
| startup | 10000 | cold | source=cdp-probe; readyStateAtFirstDashboard=complete; readyStateAtReady=complete; loadEventAt=548.1999999880791; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=true | da; counts=[7]; max=325.00 |
| startup | 10000 | warm | source=cdp-probe; readyStateAtFirstDashboard=complete; readyStateAtReady=complete; loadEventAt=339.29999999701977; swController=true; helperLongTaskSupported=true; helperGcAvailable=true; helperMemoryAvailable=true; freshProfile=false; note=isti browser profil, HTTP keš i SW aktivni posle zagrevanja | da; counts=[4]; max=304.00 |
| dashboard-render | 10000 | warm | rows=10000; orders=10000; domOrders=200; domDividers=1; bentoButtons=4 | da; counts=[2]; max=183.00 |
| dashboard-search | 10000 | warm | query=exide; rows=1997; domOrders=200 | da; counts=[2]; max=173.00 |
| dashboard-filter | 10000 | warm | filter=open; rows=4126; domOrders=200 | da; counts=[2]; max=401.00 |
| history-all | 10000 | warm | countText=Prikazano 60 od 8017 naloga (ukupno dokumenata u arhivi: 11856) — suzite pretragu.; groups=60; docRows=89; totalDocs=11856 | da; counts=[1]; max=159.00 |
| history-customer-search | 10000 | warm | query=MARKO TESTIĆ; countText=Prikazano 60 od 76 naloga (ukupno dokumenata u arhivi: 11856) — suzite pretragu.; groups=60; docRows=91 | da; counts=[2]; max=192.00 |
| save-order | 10000 | warm | broj=1-27; view=dash; rows=10001; dialogOpen=true; expectedZadnji=1; persistedZadnji=1; pollAttempts=2; toast=Nalog 1-27 je sačuvan. | da; counts=[2]; max=347.00 |
| statistics | 10000 | warm | sections=6; kpiCards=3; innerTextLength=2552; summary=6648 ukupno 0 ovaj mesec 28% opravdanih (1892) | da; counts=[1]; max=137.00 |

## Memorija / heap (osvežen mount)

| Dataset | usedJSHeapSize (MB) | totalJSHeapSize (MB) | limit (MB) | DOM čvorovi (aplikacija) | CDP nodes / documents / listeners | GC | longtask API |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| small | 11.45 | 16.33 | 4192.00 | 1663 | 4419 / 3 / 207 | da | da |
| 1000 | 14.08 | 32.59 | 4192.00 | 5045 | 10995 / 3 / 207 | da | da |
| 10000 | 37.62 | 105.00 | 4192.00 | 5042 | 10988 / 3 / 207 | da | da |

## Preskočeni scenariji

- `doc-docx` na datasetu `1000`: scenario definisan samo za: small
- `doc-pdf` na datasetu `1000`: scenario definisan samo za: small
- `batch-vector-pdf` na datasetu `1000`: scenario definisan samo za: small
- `doc-docx` na datasetu `10000`: scenario definisan samo za: small
- `doc-pdf` na datasetu `10000`: scenario definisan samo za: small
- `batch-vector-pdf` na datasetu `10000`: scenario definisan samo za: small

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

