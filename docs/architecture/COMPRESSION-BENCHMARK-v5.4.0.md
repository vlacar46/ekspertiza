# COMPRESSION BENCHMARK — v5.4.0 (Phase 1)

Datum: 2026-12-26
Status: **USAGLAŠENO — D-15 odobren: ZIP + Deflate (Optimal/≈nivo 6) + Store fallback; .NET Framework 4.8 benchmark izvršen**
Sirovi rezultati: `docs/architecture/compression-benchmark-results-v5.4.0.json` (Node) i `docs/architecture/net48-compression-benchmark-results-v5.4.0.json` (.NET Framework 4.8)
Format spec: `EKPZ-FORMAT-SPEC-v1.md`

> Svi uzorci su sintetički ili postojeći test fixture-i iz repozitorijuma (bez stvarnih korisničkih podataka, bez tajni). Benchmark je rađen read-only nad repoom; nijedan produkcijski fajl nije menjan.

---

## 1. Cilj i odluka

Cilj je izabrati kompresiju/kontejner za `.ekpz` (schema 1) tako da:
1. round-trip bude **lossless** (byte-identical za svaki payload; bez lossy rekompresije JPEG-a),
2. streaming radi u ograničenoj memoriji za 10.000+ naloga i velike fotografije,
3. format bude čitljiv/pouzdan na .NET Framework 4.8 i Node test harness-u bez novih rizičnih native zavisnosti,
4. dobitak kompresije bude smislen za JSON/metapodatke i realan za već kompresovane medije.

**Konačna odluka (D-15, odobreno):** ZIP kontejner `.ekpz` + **Deflate** (`ZipArchive` `CompressionLevel.Optimal`, zlib default/≈ nivo 6) za JSON/tekst payload entry-je, uz **Store fallback** za entry kada kompresija ne smanji veličinu; za buduće raw binarne entry-je (van schema 1 payload-a) `STORE` za JPEG/PNG/PDF/DOCX i već kompresovane formate, Deflate/probe za XLSX i mali tekst. **Bez Zstd/Brotli u schema 1** (objašnjenje u sekciji 6).

---

## 2. Metodologija

- Okruženje: Node `v26.15.0`, Windows x64, 6 CPU, `zlib 1.4-02826db` (Node ugrađeni `zlib`), 2026-12-26.
- Kompresija/dekompresija: single-shot `zlib.deflateRawSync` (nivoi 1/6/9), `gzipSync` (6), `brotliCompressSync` (kvalitet 5), `zstdCompressSync` (nivo 3); za svaki uzorak rađen je SHA-256 round-trip (`decompress(compress(x))` mora dati identičan SHA-256).
- Vreme: `process.hrtime.bigint()` oko kompresije i dekompresije (ms, na jednoj mašini; apsolutne vrednosti su indikativne, odnosi su relevantni).
- Streaming probe: Deflate raw nivo 6 kroz Node stream pipeline (64 KiB chunk, 64 KiB `chunkSize`) nad generisanim podacima veličine 16/64/128 MiB, kompresija u temp fajl pa dekompresija uz SHA-256; meren je RSS pre/peak/posle (poll na 10 ms, sa `--expose-gc`), bez držanja ulaza u memoriji.
- Sharding probe: `dataset-1000.json` i `dataset-10000.json` razbijeni u order shardove (250/100/500 naloga) i Deflate-6 po shardu, uz procenu ZIP header overhead-a; upoređeno sa single-entry deflate-om.
- Ograničenja merenja: Node zlib na jednoj mašini (nije .NET Framework); Node RSS uključuje GC/allocator šum; stvarni .NET benchmark i memory test se ponavljaju u P1/P2 kroz test harness. Rezultati zavise od sadržaja podataka (sintetički fixture-i su repetitivniji od realnih podataka; vidi 8).

---

## 3. Korpus (23 uzorka)

| Grupa | Uzorci |
| --- | --- |
| JSON snapshot | generisani v5 snapshot 0/1/100 naloga (sintetički, 1–1.2 dok/nalog), golden `Ekspertiza-v5-backup-2026-12-23.json` (26 KB, 12 naloga, 2 male PNG), fixture `dataset-1000.json` (1.000 naloga), `dataset-10000.json` (10.000 naloga + 11 malih PNG), isti bez fotografija (metadata-only), JSON sa ugrađenim 8,4 MB JPEG kao base64 (~11,2 MB) |
| Tekst | sintetički Unicode JSON-ish tekst (srpska latinica/cirilica/emoji, 1,57 MB), 3.000 identičnih JSON linija (duplikati, 423 KB), golden HTML print export (223 KB) |
| Mediji | repo testdata JPEG 12MP (8,4 MB), 13MP (4,55 MB), 320×240 (6,7 KB); PNG icon (29,7 KB), PNG logo (155 KB), sintetički već-deflated PNG-like (787 KB); golden PDF export (206 KB) |
| Office | golden DOCX export (167 KB), golden XLSX export (37 KB) |
| Nekompresibilno | sintetički random 1 MB |
| Oštećeno/truncated | truncated JPEG (prvih 200 KB), truncated PDF (prvih 50 KB) |

Napomena o formatima: DOCX/XLSX/PDF su već ZIP/kompresovani container-i; JPEG/PNG su kompresovani formati. „Corrupt/truncated“ uzorci su proizvoljni binarni nizovi radi provere da kompresija ostaje lossless i za nevalidne ulaze (sama validacija sadržaja je odvojena).

---

## 4. Rezultati (Deflate-6 primarni; poređenje D9/Zstd/Brotli)

Sve vrednosti su iz `compression-benchmark-results-v5.4.0.json`; `roundTripSha256=true` za **sve** kombinacije (138/138).

| ID | Grupa | Raw (B) | Deflate-6 (B) | Odnos D6 | D6 ms | D9 % | Zstd-3 % | Brotli-5 % |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| snap-0-orders | json-snapshot | 602 | 338 | 56,1% | 0,1 | 56,1% | 60,3% | 55,0% |
| snap-1-order | json-snapshot | 1.897 | 762 | 40,2% | 0,1 | 40,2% | 42,8% | 39,8% |
| snap-100-orders | json-snapshot | 128.163 | 10.507 | 8,2% | 1,2 | 7,7% | 7,4% | 4,7% |
| golden-backup-26k | json-snapshot | 26.422 | 4.559 | 17,3% | 0,4 | 17,1% | 18,0% | 16,2% |
| fixture-1000-orders | json-snapshot | 1.747.370 | 166.130 | 9,5% | 20,1 | 8,9% | 8,7% | 5,9% |
| fixture-10000-orders-tiny-photos | json-snapshot | 17.869.837 | 1.687.128 | 9,4% | 244,0 | 8,9% | 9,2% | 6,7% |
| fixture-10000-metadata-only | json-snapshot | 17.867.577 | 1.686.837 | 9,4% | 208,4 | 8,9% | 9,2% | 6,7% |
| snapshot-embedded-jpeg-json | json-snapshot | 11.199.072 | 8.415.106 | 75,1% | 308,0 | 75,1% | 74,9% | 74,9% |
| unicode-json-text | text | 1.571.558 | 76.900 | 4,9% | 8,2 | 4,8% | 2,8% | 2,1% |
| duplicates-json-lines | text | 423.000 | 1.785 | 0,4% | 1,8 | 0,4% | 0,0% | 0,0% |
| html-print-export | text | 223.377 | 159.120 | 71,2% | 19,2 | 71,2% | 71,7% | 71,0% |
| jpeg-12mp-synthetic-test | media | 8.399.162 | 8.382.988 | 99,8% | 253,4 | 99,8% | 100,0% | 100,0% |
| jpeg-13mp-synthetic-test | media | 4.553.893 | 4.527.389 | 99,4% | 130,3 | 99,4% | 100,0% | 99,2% |
| jpeg-320x240 | media | 6.721 | 4.446 | 66,1% | 0,1 | 66,1% | 66,9% | 66,1% |
| png-icon-192 | media | 29.734 | 29.634 | 99,7% | 0,6 | 99,7% | 100,0% | 99,4% |
| png-logo | media | 155.328 | 154.730 | 99,6% | 4,0 | 99,6% | 100,0% | 100,0% |
| png-synthetic-raw-deflate | media | 786.681 | 786.926 | 100,0% | 21,7 | 100,0% | 100,0% | 100,0% |
| pdf-export-fixture | media | 206.569 | 200.916 | 97,3% | 5,2 | 97,3% | 97,8% | 96,9% |
| docx-export-fixture | office | 167.369 | 165.986 | 99,2% | 4,4 | 99,2% | 99,4% | 99,0% |
| xlsx-export-fixture | office | 37.436 | 7.705 | 20,6% | 0,6 | 20,4% | 20,5% | 18,6% |
| random-1mb | incompressible | 1.048.576 | 1.048.901 | 100,0% | 26,6 | 100,0% | 100,0% | 100,0% |
| truncated-jpeg-200k | corrupt-or-truncated | 204.800 | 204.259 | 99,7% | 5,9 | 99,7% | 100,0% | 100,0% |
| truncated-pdf-50k | corrupt-or-truncated | 51.200 | 46.837 | 91,5% | 1,2 | 91,5% | 91,5% | 91,0% |

Napomena: „D9 %“ je odnos na nivou 9; „Zstd-3 %“ i „Brotli-5 %“ su odnosi tih algoritama za isti uzorak. Ukupan zbir svih uzoraka nije reprezentativan jer dominiraju već kompresovani JPEG/PNG fajlovi (ukupno 66,7 MB raw → 27,77 MB Deflate-6 = 41,6%, ali je najveći deo toga Store-ovanje medija).

### 4.1 Po grupama (Deflate-6)

| Grupa | Zaključak |
| --- | --- |
| JSON metapodaci (1k/10k naloga, bez fotografija) | **8,2–9,5%** raw-a; Deflate-6 9,4% na 17,9 MB za 244 ms; Deflate-9 8,9% ali 3× sporije (697 ms); Zstd-3 9,2% za 46 ms; Brotli-5 6,7% za 280 ms |
| Golden v5 backup (26 KB) | 17,3% (JSON + male PNG); realan manji snapshot dobro kompresuje |
| JSON sa ugrađenim JPEG (base64) | **75,1%** od JSON-a; pošto je base64 4/3 originala, to je ~**100,2% originalnih JPEG bajtova** — Deflate vraća base64 overhead (~25%) bez gubitka |
| Unicode tekst | **4,9%** (Deflate), 2,8% Zstd, 2,1% Brotli — Deflate odličan zahvaljujući UTF-8/JSON ponavljanju |
| Duplicirani JSON | 0,4% Deflate (0,0% Zstd/Brotli) — dedup nije potreban za kompresiju ponavljanja |
| HTML print export | 71,2% (već sadrži kompresovane delove/base64) |
| JPEG (veliki) | **99,4–99,8%** — kompresija ne pomaže; gubi vreme (130–253 ms po slici); treba izbegavati Deflate na već kompresovanim JPEG bajtovima (ali u `.ekpz` v1 su oni unutar JSON base64, gde Deflate ima smisla) |
| JPEG (mali 6,7 KB) | 66,1% — mali/niskokvalitetni JPEG može imati dobitak; nije dovoljno za politiku „uvek Deflate JPEG“ |
| PNG | 99,6–100% — Store |
| PDF | 97,3% — Store |
| DOCX | 99,2% — Store |
| XLSX | 20,6% — Deflate pomaže (XML delovi unutar ZIP-a); Store ne bi bio optimalan za XLSX |
| Random/nekompresibilno | 100% — Store fallback |
| Truncated/oštećeni | lossless round-trip potvrđen; Deflate ne pomaže (osim tekstualnog PDF dela 91,5%) |

---

## 5. Streaming memorija/propusnost (Deflate-6, 64 KiB chunk)

| Ulaz | Kompresovano | Odnos | Kompresija | Dekompresija | Throughput | RSS peak delta | Round-trip SHA |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 16 MiB | 48.895 B | 0,29%* | 116,4 ms | 61,9 ms | 137,5 MB/s | 0 B | true |
| 64 MiB | 195.370 B | 0,29%* | 400,9 ms | 240,6 ms | 159,6 MB/s | 15,2 MB | true |
| 128 MiB | 390.670 B | 0,29%* | 807,9 ms | 485,0 ms | 158,4 MB/s | 31,3 MB | true |

\* Generisani chunk je veoma repetitivan (veštački nizak odnos); probe služe za proveru da memorija ne raste linearno sa ulazom i za orijentacioni throughput. Rezultati pokazuju da streaming Deflate radi ~140–160 MB/s na ovoj mašini i da RSS peak delta ostaje reda veličine desetina MB (GC/allocator šum), bez držanja ulaza u memoriji. Stvarni .NET `DeflateStream` test u P1 meriće managed/working set na 10k snapshot-u i velikim fotografijama (cilj <256 MB).

---

## 6. Poređenje algoritama i odluka

| Algoritam | Prednost | Nedostaci u v5.4.0 kontekstu | Odluka |
| --- | --- | --- | --- |
| **Deflate (ZIP metoda 8), nivo 6** | Ugrađen u .NET Framework 4.8 (`System.IO.Compression`/`DeflateStream`), Node `zlib`; standardni ZIP; JSON 8–17% (realno), Unicode 5%, base64 JSON 75% (~100% originalnih JPEG bajtova); nema novih zavisnosti | Slabiji od Zstd/Brotli na velikom tekstu (ali metadata JSON je i ovako mali deo u odnosu na fotografije) | **Izabran za schema 1** (uz Store fallback) |
| Zstd nivo 3 | Brži (46 ms vs 244 ms za 10k) i 9,2% vs 9,4% na 10k; 2,8% vs 4,9% na Unicode | .NET Framework 4.8 nema ugrađen Zstd; zahteva native biblioteku/paket → release/installer/bezbednosna površina; dobitak na metadata JSON ~0,2–0,5 pp (30 KB na 17,9 MB) | **Ne za schema 1**; eventualno u budućoj schemi ako se doda pouzdan provider (metoda 93) |
| Brotli kvalitet 5 | 6,7% na 10k (2,7 pp bolje od Deflate), 2,1% na Unicode; u Node-u dostupan | Nije ugrađen u .NET Framework 4.8 (zahteva paket); malo veća složenost; dobitak uglavnom na metapodacima, ne na foto-dominiranim backup-ima | **Ne za schema 1**; može se razmotriti u budućnosti |
| GZip | Isto kao Deflate + header | Nema prednost nad Deflate u ZIP-u | Ne koristi se posebno |
| Store (metoda 0) | Nema CPU troška, byte-identical | Ne kompresuje JSON | Fallback za nekompresibilne entry-je; politika za buduće raw medije |

**Politika kompresije za `.ekpz` schema 1:**
1. Svi payload JSON entry-ji (uključujući JSON photo entry-je sa base64 fotografijama) se kompresuju **Deflate nivo 6** (uz Store fallback ako `compressedSize >= rawSize`).
2. Manifest i format JSON: Deflate (mali).
3. Za buduće raw binarne entry-je (nisu deo schema 1 payload-a): JPEG/PNG/PDF/DOCX i nepoznati binarni → Store; XLSX i mali JSON/tekst → Deflate/probe; pravilo: za entry ≤1 MiB probaj Deflate i izaberi manji; za velike medijske formate Store (probe opciono).
4. ZIP header/nazivi su ASCII/UTF-8, kompresija ne utiče na originalne bajtove fotografija/dokumenata (nema rekompresije slike).
5. Nema dedup-a u v5.4.0 (odluka 11); ušteda dolazi od kompresije + uklanjanja base64 overhead-a u arhivama, ne od deljenja objekata.

---

## 7. Rezultati .NET Framework 4.8 ZIP/Deflate benchmarka

Ponovljeno u .NET Framework 4.8 (`Release 534296`, `csc.exe 14.8.10001.0`, `System.IO.Compression` 4.0.0.0, `ZipArchive` + `CompressionLevel.Optimal` i `CompressionLevel.Fastest`, kao i raw `DeflateStream` Optimal) na istom korpusu od 23 uzorka; za svaki uzorak proveren round-trip SHA-256 za ZIP Optimal, ZIP Fastest i raw Deflate. Sirovi podaci: `net48-compression-benchmark-results-v5.4.0.json`.

**Provera round-trip:** **23/23 uzorka × 3 metode + 3 streaming probe = svi `roundTripSha256 = true`** (0 grešaka).

| ID | Raw (B) | ZIP Optimal (B) | ZIP Opt % | ZIP Opt ms | ZIP dec ms | Raw Deflate Opt (B) | Raw Def % | Node zlib-6 % | ZIP Fastest % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| snap-0-orders | 602 | 449 | 74,6% | 4,8 | 0,8 | 335 | 55,6% | 56,1% | 75,9% |
| snap-1-order | 1,897 | 865 | 45,6% | 0,1 | 0,1 | 751 | 39,6% | 40,2% | 47,5% |
| snap-100-orders | 128,163 | 10,619 | 8,3% | 2,0 | 0,7 | 10,505 | 8,2% | 8,2% | 12,0% |
| golden-backup-26k | 26,422 | 4,684 | 17,7% | 0,6 | 0,3 | 4,570 | 17,3% | 17,3% | 21,6% |
| fixture-1000-orders | 1,747,370 | 168,831 | 9,7% | 37,3 | 12,7 | 168,717 | 9,7% | 9,5% | 14,8% |
| fixture-10000-orders-tiny-photos | 17,869,837 | 1,713,314 | 9,6% | 419,9 | 306,3 | 1,713,200 | 9,6% | 9,4% | 14,8% |
| fixture-10000-metadata-only | 17,867,577 | 1,713,013 | 9,6% | 338,5 | 97,9 | 1,712,899 | 9,6% | 9,4% | 14,8% |
| snapshot-embedded-jpeg-json | 11,199,072 | 8,467,729 | 75,6% | 678,0 | 171,6 | 8,467,615 | 75,6% | 75,1% | 76,8% |
| unicode-json-text | 1,571,558 | 78,618 | 5,0% | 20,1 | 7,2 | 78,504 | 5,0% | 4,9% | 6,0% |
| duplicates-json-lines | 423,000 | 1,899 | 0,4% | 3,6 | 2,4 | 1,785 | 0,4% | 0,4% | 0,8% |
| html-print-export | 222,378 | 159,941 | 71,9% | 12,1 | 3,5 | 159,827 | 71,9% | 71,2% | 73,6% |
| jpeg-12mp-synthetic-test | 8,399,162 | 8,386,398 | 99,9% | 362,7 | 129,6 | 8,386,284 | 99,9% | 99,8% | 99,9% |
| jpeg-13mp-synthetic-test | 4,553,893 | 4,527,426 | 99,4% | 203,2 | 72,8 | 4,527,312 | 99,4% | 99,4% | 99,3% |
| jpeg-320x240 | 6,721 | 4,552 | 67,7% | 0,3 | 0,1 | 4,438 | 66,0% | 66,2% | 68,1% |
| png-icon-192 | 29,734 | 29,749 | 100,0% | 1,1 | 0,6 | 29,635 | 99,7% | 99,7% | 100,1% |
| png-logo | 155,328 | 154,822 | 99,7% | 5,0 | 0,8 | 154,708 | 99,6% | 99,6% | 99,7% |
| png-synthetic-raw-deflate | 786,681 | 787,035 | 100,0% | 26,5 | 2,4 | 786,921 | 100,0% | 100,0% | 100,0% |
| pdf-export-fixture | 206,569 | 200,939 | 97,3% | 8,4 | 1,3 | 200,825 | 97,2% | 97,3% | 97,5% |
| docx-export-fixture | 167,369 | 166,066 | 99,2% | 6,2 | 0,8 | 165,952 | 99,2% | 99,2% | 99,3% |
| xlsx-export-fixture | 37,436 | 7,783 | 20,8% | 0,9 | 0,4 | 7,669 | 20,5% | 20,6% | 23,7% |
| random-1mb | 1,048,576 | 1,049,010 | 100,0% | 37,5 | 3,2 | 1,048,896 | 100,0% | 100,0% | 100,0% |
| truncated-jpeg-200k | 204,800 | 204,443 | 99,8% | 8,2 | 3,1 | 204,329 | 99,8% | 99,7% | 99,9% |
| truncated-pdf-50k | 51,200 | 46,905 | 91,6% | 1,7 | 0,6 | 46,791 | 91,4% | 91,5% | 92,2% |

**Streaming ZIP (ZipArchive Optimal, 64 KiB buffer, .NET Framework 4.8):**

| Ulaz | ZIP izlaz | ZIP ms | Dekompresija ms | Throughput | Round-trip SHA | Managed posle | Peak Working Set |
| ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| 16 MiB | 49,010 B | 180,8 ms | 90,2 ms | 88,5 MB/s | true | 0,34 MB | 24,8 MB |
| 64 MiB | 195,485 B | 708,1 ms | 349,5 ms | 90,4 MB/s | true | 0,83 MB | 25,0 MB |
| 128 MiB | 390,785 B | 1430,6 ms | 691,0 ms | 89,5 MB/s | true | 0,97 MB | 25,0 MB |

Zaključci .NET benchmarka:
- `ZipArchive`/`CompressionLevel.Optimal` je u rangu Node `deflateRawSync` nivoa 6: na 10k JSON metadata **9,59% vs 9,4%** (≈ +1,5% relativno, +26 KB na 17,87 MB), na golden backup-u 17,7% vs 17,3%, na Unicode tekstu 5,0% vs 4,9%, na base64 JPEG JSON-u 75,6% vs 75,1%. `CompressionLevel.Fastest` je znatno gorši (14,8% na 10k JSON) → koristi se **Optimal**, ne Fastest.
- ZIP header/central directory overhead je mali: npr. raw Deflate Optimal 1.712.899 B → ZIP 1.713.013 B (+114 B za jedan entry `data.bin`); za shardove (40 entry-ja) red veličine nekoliko KB.
- **Streaming memorija:** ZIP Optimal kroz `ZipArchive` u temp fajl radi stabilno ~88–90 MB/s uz **peak working set ≈25 MiB (≈26 MB) konstantan** za 16/64/128 MiB ulaza i managed memoriju ~0,34–0,97 MiB posle GC-a; nema držanja ulaza u memoriji. Ovo je jači dokaz bounded-memory ponašanja od Node RSS probe.
- **Lossless:** svih 23×3 + 3 streaming round-trip SHA-256 prolazi (uključujući JPEG/PNG/PDF/DOCX/XLSX/random/truncated/Unicode/duplikate).
- **ZIP64 provera:** `ZipArchive` u .NET Framework 4.8 je uspešno upisao i pročitao jedan entry od 4.300.000.000 bajtova (>4 GiB; Deflate izlaz 4.179.548 bajtova ZIP, `Length=4300000000`, pročitano 4.300.000.000 bajtova) — ZIP64 radi u praksi; format spec podržava ZIP64 do limita (`MAX_ARCHIVE_FILE_SIZE` 8 GiB, `MAX_TOTAL_UNCOMPRESSED` 16 GiB).

---

## 8. Sharding probe (annual archive / full backup chunking)

Da bi single-order restore bio moguć bez dekompresije cele arhive, a ZIP overhead i gubitak kompresije minimalni, testirano je grupisanje u shardove (250 naloga po shardu, Deflate-6 po shardu):

| Fixture | Način | Shardova | Raw JSON (B) | Deflate (B) | Odnos | ZIP header overhead (proc.) | Ukupno (proc.) | Vreme |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| dataset-1000 | shard 250 | 4 | 1.806.921 | 156.964 | 8,7% | ~404 B | 157.368 B | 32 ms |
| dataset-1000 | shard 100 | 10 | 1.806.993 | 166.042 | 9,2% | ~1.010 B | 167.052 B | 34 ms |
| dataset-1000 | shard 500 | 2 | 1.806.897 | 153.824 | 8,5% | ~202 B | 154.026 B | 30 ms |
| dataset-1000 | single-entry ceo fajl | 1 | 1.747.370 | 166.130 | 9,5% | — | — | — |
| dataset-10000 | shard 250 | 40 | 18.479.519 | 1.598.971 | 8,7% | ~4.040 B | 1.603.011 B | 310 ms |
| dataset-10000 | shard 100 | 100 | 18.480.239 | 1.687.819 | 9,1% | ~10.100 B | 1.697.919 B | 306 ms |
| dataset-10000 | shard 500 | 20 | 18.479.279 | 1.566.666 | 8,5% | ~2.020 B | 1.568.686 B | 328 ms |
| dataset-10000 | single-entry ceo fajl | 1 | 17.869.837 | 1.687.128 | 9,4% | — | — | — |

Zaključak: shard 250 naloga (ili 8 MiB) **ne kvari kompresiju** (čak je neznatno bolja po shardu: 8,7% vs 9,4%, jer su slični zapisi grupisani), a ZIP overhead je zanemarljiv (40 shardova ≈ 4 KB na 10.000 naloga). Zato EKPZ spec usvaja `SHARD_MAX_ORDERS=250` / `SHARD_TARGET_BYTES=8 MiB` i eksterne photo delove za velike fotografije (8 MiB target po photo chunku, hard limit 256 MiB po entry-ju). Ovo omogućava single-order restore sa dekompresijom samo jednog shard-a (≤8 MiB tipično) + eventualnog photo entry-ja.

---

## 9. Ograničenja i rizici merenja

1. **Sintetički podaci**: 10.000-order fixture koristi ograničen rečnik (imena, modeli, mesta) pa je 9,4–9,6% verovatno optimističniji od realnih podataka sa raznovrsnijim sadržajem; golden 26 KB backup daje 17,3–17,7%. Za realne metapodatke očekivati ~10–30% raw-a; u svakom slučaju metadata je mali deo u odnosu na fotografije. Projekcija prostora u `SPACE-PROJECTION-v5.4.0.md` koristi izmerenih 9,4% za metadata i 75,1% za base64 fotografije (≈100% originalnih JPEG bajtova) — konzervativno za fotografije, optimistično za metadata; metadata je u apsolutnim GB zanemarljiva u foto-scenarijima.
2. **Node zlib ≠ .NET Framework DeflateStream**: sada je izmeren i .NET Framework 4.8 (sekcija 7): `ZipArchive` Optimal je ≈1,5% veći izlaz od Node zlib-6 na 10k JSON, ali isti kvalitativni odnosi i 100% round-trip; `CompressionLevel.Optimal` je izabran kao .NET implementacija „≈ nivoa 6“; `Fastest` je odbačen (14,8% na 10k).
3. **RSS merenje**: Node RSS varira zbog GC-a; vrednosti u sekciji 5 su indikativne. Obavezni bounded-memory testovi u P1/P2 meriće managed/working set .NET procesa i najveći pojedinačni objekat u JS-u.
4. **JPEG uzorci** su repo `camera/testdata` fiktivni test fajlovi; prave fotografije mogu imati drugačije odnose (ali su i one JPEG ~100% nekompresibilne Deflate-om).
5. **Zstd/Brotli** poređenje je urađeno Node ugrađenim implementacijama; .NET Framework bi zahtevao dodatne pakete/native biblioteke što nije opravdano za 0,2–2,7 pp na metadata JSON-u.
6. **ZIP writer** overhead i tačan .NET `ZipArchive` format (data descriptor, ZIP64) biće provereni u P1 testovima; sharding probe je procenio header trošak (≈101 B po entry-ju).

---

## 10. Konačna odluka (D-15 — odobreno)

**Usvojeno: ZIP + Deflate (`CompressionLevel.Optimal`, ≈ nivo 6) + Store fallback za `.ekpz` schema 1.** Time se zadržava nulta nova zavisnost, standardni format, lossless round-trip, bounded streaming i dobra kompresija JSON/metapodataka + uklanjanje base64 overhead-a za fotografije. Zstd/Brotli ostaju van schema 1 (eventualna schema 2 sa metodom 93 zahteva novu odluku).

Reprodukcija: Node rezultati su u `compression-benchmark-results-v5.4.0.json`; .NET Framework 4.8 rezultati su u `net48-compression-benchmark-results-v5.4.0.json`. U P1 će se isti .NET benchmark pretvoriti u test harness (automatska provera round-trip SHA-256 i performansi u okviru dogovorenih granica).
