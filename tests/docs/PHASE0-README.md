# Phase 0 — testovi, zlatni izlazi, benchmark i vraćanje na original

Ova faza je **isključivo infrastruktura za zaštitu od regresija**. Nije menjana proizvodna poslovna logika,
HTML/CSS, šabloni, baze podataka, izuzev minimalnog dodavanja argumenta `bench` u `x.bat` (vidi dole).
Svi novi fajlovi su u `tests/`; `tests/` nije linkovan iz proizvodne navigacije i ne učitava se u aplikaciji.

## Struktura

- `tests/support/` — pomoćna infrastruktura bez eksternih zavisnosti:
  - `server.mjs` — statički Node HTTP server (loopback, port 0),
  - `browser.mjs` — mali CDP klijent (Edge/Chrome headless, WebSocket + fetch iz Node-a),
  - `test-host.js` / `blank.html` — izolovan same-origin host za seed/read IndexedDB šeme `ekspertiza-v5`,
  - `app.mjs`, `harness.mjs` — pomoćnici za pokretanje nepromenjene aplikacije u temp profilu,
  - `zip.mjs`, `canonical.mjs` — ZIP čitač i kanonizacija DOCX/PDF/XLSX/JSON izlaza (SHA-256).
- `tests/fixtures/` — deterministički sintetički fiksturi (`small`, `1000`, `6000`, `10000`), generator i `data/manifest.json`.
  Nema stvarnih podataka kupaca; seed `20261223`; reference vreme `2026-12-23T09:00:00.000Z`.
- `tests/golden/` — `capture.mjs`, `manifest.json`, `outputs/small/*` (16 zlatnih izlaza: podešavanja, backup,
  DOCX, print-html PDF rute, mail HTML, Excel, batch ZIP).
- `tests/characterization/01..05*.test.mjs` — karakterizacioni testovi (28 testova).
- `tests/bench/` — benchmark stranica (`benchmark.html`, `bench.js`), CDP probe (`probe.js`) i Node runner
  (`run-benchmark.mjs`).
- `tests/docs/` — ovaj dokument, `MANUAL-CHECKS.md`, zvanični `benchmark-results.json` i `.md`.

## Pokretanje provera

Zahtevi: Node.js (razvijeno na v26.15.0), instaliran Microsoft Edge ili Chrome. Nema `npm install` koraka.
Svi testovi i benchmark koriste **privremeni browser profil** i sintetički fikstur; ne čitaju i ne pišu
proizvodne podatke korisnika. Prvi load aplikacije zahteva internet za CDN biblioteke (`docx`, `FileSaver`, `XLSX`).

```powershell
# 1) Karakterizacioni testovi (28 testova; ~50 s)
node --test tests/characterization/01-orders-numbering.test.mjs tests/characterization/02-domain-warranty.test.mjs tests/characterization/03-history-dashboard-search.test.mjs tests/characterization/04-documents-mail.test.mjs tests/characterization/05-backup-storage.test.mjs

# 2) Fiksturi: provera da su deterministički i nepromenjeni
node tests/fixtures/generate-fixtures.mjs --check

# 3) Zlatni izlazi: ponovni snimak u temp folder i poređenje sa tests/golden/manifest.json
node tests/golden/capture.mjs --verify
#    (ponovno generisanje zlatnih izlaza: node tests/golden/capture.mjs — menjati samo svesno)

# 4) Zvanični benchmark (hladan/topao start + svi scenariji; upisuje tests/docs/benchmark-results.json/.md)
node tests/bench/run-benchmark.mjs
#    brza proba: node tests/bench/run-benchmark.mjs --quick
#    opcije: --datasets=small,1000,6000,10000 --repeats=5 --cold-repeats=3 --warmups=1
#            --warm-startup-warmups=1 --scenario-timeout-ms=180000 --out-json=... --out-md=...
```

Karakterizacioni testovi hvataju **trenutno ponašanje**, uključujući poznate „quirks“ (npr. toast „PDF je napravljen.“
i za DOCX sa `noSave`, `zadnji_br_god` nije u legacy listi, `PA.start` ostavlja `PA.run=true` do zatvaranja).
Oni nisu specifikacija željenog ponašanja za buduće faze; to su zamke koje faze mogu svesno da menjaju uz ažuriranje
testa i zlatnog izlaza.

### Zlatni izlazi — način poređenja

- JSON podešavanja/backup i HTML print/mail izlazi: bajt-identični (SHA-256) ili strukturno sumirani.
- XLSX i direktni downloadi: bajt-identični (XLSX SHA-256 stabilan).
- DOCX: ZIP/XML delovi kanonizovani (docx biblioteka randomizuje nazive media fajlova i list ID-jeve).
- Vektorski PDF (batch): bajtovi se razlikuju u trailer `/ID` i `/CreationDate`; kanonizuje se PDF i hešira
  dekompresovani sadržaj stream-ova; ZIP container timestampovi se ne porede.
- Print ruta (`GeneratorPDF.render` → `iframe.print()`): u headless-u nije moguće snimiti PDF iz dijaloga štampe;
  golden čuva tačan print-ready HTML. Dijalog i „Sačuvaj kao PDF“ su u `MANUAL-CHECKS.md`.

### Benchmark — metod i granice

- Hladan start: novi browser proces + prazan privremeni profil + prazan HTTP keš + bez service worker-a; prvo
  učitavanje aplikacije u iframe-u benchmark stranice. Topao start: reload u istom profilu posle zagrevanja
  (HTTP keš i SW spremni). Ponavljanja su odvojena; zagrevanja i seed fikstura nisu deo merenja.
- Vreme se meri `performance.now()` unutar iframe-a aplikacije; startup koristi CDP probe koji beleži trenutak
  prvog dashboard-a i trenutak kada je `init()` završio (uključujući inicijalni auto-backup i `#bkInfo`).
- Medijana i p95 se računaju iz sirovih uzoraka; p95 je nearest-rank (`ceil(0.95*n)-1`). Za n<20 to je najveći uzorak.
- Memorija: `performance.memory` (precizan info flag) + CDP `Memory.getDOMCounters`; GC se pokušava ako je `gc()`
  dostupan. To je heap renderer procesa (benchmark stranica + iframe), ne izolovan heap aplikacije.
- Long tasks: `PerformanceObserver` tip `longtask` (prag 50 ms) gde browser podržava; za startup ih beleži probe.
- „Do sledećeg frejma“ (`toFrameMs`) uključuje rAF kadencu (~16.7 ms u headless-u), nije čist paint timestamp.
- Neautomatski tok download-a/štampe/dir-pickera je presretnut u benchmarku (mere se generisanje i obrada, ne
  upis na disk); stvarni download/print pokrivaju golden i ručne provere. Detaljna ograničenja su u
  `benchmark-results.md` (sekcija Ograničenja merenja) i u JSON-u (`limitations`).

### Interaktivna benchmark stranica

`x.bat bench` pokreće isti lokalni server i otvara
`http://localhost:8080/tests/bench/benchmark.html` (drugi hostname = drugi origin = izolovan IndexedDB/localStorage/SW
od proizvodnog `http://127.0.0.1:8080/`). Stranica sama učita `small` fikstur u iframe; mogu se birati dataset,
scenario, broj ponavljanja i zagrevanja, pokrenuti warm suite i preuzeti JSON rezultata. Ako se stranica otvori na
origin-u koji nije `localhost` (npr. `127.0.0.1`), prikazuje upozorenje i **odbija** da dira skladište.
Runner koristi `?auto=0&testprofile=1` u privremenom profilu gde je origin `127.0.0.1` bezbedan jer je profil prazan.
Interaktivni režim koristi približno merenje preko polling-a ako CDP probe nije injektovan; zvanična merenja su iz
runner-a (probe).

## Backup i vraćanje na original

Pre bilo kakve izmene napravljen je potpun pristine backup **izvan projekta**:

- folder: `C:\Users\Mihic\Desktop\ekspertiza-phase0-backups\20261223-phase0-original`
- manifest (SHA-256, bajtovi, mtime za svaki fajl): `C:\Users\Mihic\Desktop\ekspertiza-phase0-backups\20261223-phase0-original.manifest.json`
- ZIP: `C:\Users\Mihic\Desktop\ekspertiza-phase0-backups\20261223-phase0-original.zip`
  (SHA-256 `c2e2b8bee2236534b02cc11fc5f76f2dc0a7aeb58d24894d777246a107db87e2`)
- 43 originalna fajla, 2.491.679 bajtova; svi heševi su provereni pre izmena.

Jedini izmenjen originalni fajl u Phase 0 je `x.bat` (dodata jedna linija za `bench` argument). Svi ostali
originalni fajlovi su bajt-identični backup-u; provereno ponovo na kraju faze.

Potpuno vraćanje na stanje pre Phase 0 (samo uz svesnu odluku; briše Phase 0 testove):

```powershell
$src = 'C:\Users\Mihic\Desktop\ekspertiza-phase0-backups\20261223-phase0-original'
$dst = 'C:\Users\Mihic\Desktop\ekspertiza - work'
Copy-Item "$src\x.bat" "$dst\x.bat" -Force          # vraća originalni startup skript
Remove-Item "$dst\tests" -Recurse -Force            # uklanja samo Phase 0 test artefakte
```

Provera integriteta originala prema manifestu (bez diranja fajlova):

```powershell
$m = Get-Content 'C:\Users\Mihic\Desktop\ekspertiza-phase0-backups\20261223-phase0-original.manifest.json' -Raw | ConvertFrom-Json
$root = 'C:\Users\Mihic\Desktop\ekspertiza - work'
$m.files | ForEach-Object {
  $p = Join-Path $root $_.path
  $h = if (Test-Path $p) { (Get-FileHash -Algorithm SHA256 $p).Hash.ToLower() } else { 'MISSING' }
  [pscustomobject]@{ path = $_.path; match = ($h -eq $_.sha256); sha256 = $h }
}
```

Napomena: u Phase 0 su očekivano `x.bat` (namerna minimalna izmena) i novi fajlovi u `tests/`; proizvodni
`index.html`, `style.css`, `look-*.css`, `sw.js`, `manifest.json`, `js/*`, `data/*`, slike i fontovi nisu dirani.
