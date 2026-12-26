# EKPZ CONTAINER & MANIFEST FORMAT SPECIFICATION — schema 1 (v5.4.0 Phase 1)

Status: **USAGLAŠENO — odobreno; implementacija čeka posebno odobrenje P1**
Datum: 2026-12-26
Povezani dokumenti:
- `PHASE1-ARCHITECTURE-v5.4.0.md`
- `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md`
- `COMPRESSION-BENCHMARK-v5.4.0.md`
- `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md`

Ovaj dokument je normativna specifikacija za:
1. `.ekpz` kontejner (ZIP + `archive-manifest.json`),
2. `archive-manifest.json` schema 1,
3. logicki payload za `full-backup` i `annual-archive`,
4. pravila validacije, bezbednosti i verzionisanja,
5. kompatibilnost sa postojecim v5 backup formatom (`ekspertiza-backup`, version 5).

Kljucne reci „MORA“ (MUST), „NE SME“ (MUST NOT), „TREBA“ (SHOULD) i „MOZE“ (MAY) imaju uobicajeno normativno znacenje.

---

## 1. Terminologija i konvencije

| Termin | Znacenje |
| --- | --- |
| `.ekpz` | Fajl kontejnera (ZIP) koji sadrzi `archive-manifest.json` + `payload/*` |
| `scope` | Vrsta sadrzaja: `full-backup` (puna kopija aktivne baze) ili `annual-archive` (arhiva zatvorenih naloga jedne godine) |
| `build` | Logicki objekat iz v5 snapshot-a: `{format:"ekspertiza-backup", version:5, createdAt, photosIncluded, kv:[{key,value}], photos:[{key,photos,updated?}]}` |
| `kv` | Store `podaci` (`{key,value}`), 17+ kljuceva u praksi (vidi audit sekciju 2.3) |
| `photos` | Store `fotografije` (`{key:"nalog:<broj>"|"nacrt", photos:[Photo...], updated?}`) |
| `Photo` | `{d:"data:image/...;base64,...", w, h, sha256?, sourceId?, source?, addedAt?, original?}` — cuva se 1:1, bez konverzije/rekompresije |
| `order bundle` | Za jedan kljuc naloga: `order` (`nalozi[key]` ili `null`), svi `history` snapshot-i sa `broj===key`, `closed`, `prez`, `photos` (ili eksterni photo delovi) |
| `slot` | Vremenska oznaka zakazane kopije: `YYYY-MM-DD` (daily), `YYYY-Www` (weekly ISO), `YYYY-MM` (monthly), `YYYY` (annual) |
| `manifest` | `archive-manifest.json` unutar ZIP-a, schema 1 |
| `payload` | Svi entry-ji osim `archive-manifest.json` |
| `entry` | Jedan ZIP fajl (payload JSON dokument) |

Konvencije:
- Svi JSON dokumenti su UTF-8 bez BOM-a. Unicode se NE escaping-uje u `\uXXXX` obliku u payload/manifestu (osim kontrolnih znakova koji se moraju escaping-ovati po JSON pravilima).
- Vremena su ISO-8601 UTC sa milisekundama i `Z` sufiksom (npr. `2026-12-26T12:34:56.789Z`), osim lokalnih datuma/slotova (`YYYY-MM-DD`, `YYYY-MM`, `YYYY-Www`, `YYYY`).
- Hash-evi su lowercase hex SHA-256 (64 karaktera).
- Brojevi u manifestu su JSON integeri (bez decimala) za velicine/brojanja.
- Nepoznati `schema` (veci ili manji od 1) se ODBIJA; nepoznata polja unutar `schema:1` se ignorišu uz `warning` samo ako nisu na listi zabranjenih/obaveznih i ne uticu na bezbednost.

### 1.1 Limits (usvojene konstante)

| Konstanta | Vrednost | Svrha |
| --- | ---: | --- |
| `MAX_ENTRIES` | 50.000 | maksimalan broj ZIP entry-ja po arhivi |
| `MAX_ENTRY_UNCOMPRESSED` | 256 MiB | maksimalan dekompresovan entry (dovoljno za jedan photo record do 64 MB JPEG × base64 ~85 MB + JSON) |
| `MAX_TOTAL_UNCOMPRESSED` | 16 GiB | maksimalan ukupan dekompresovan sadrzaj |
| `MAX_ARCHIVE_FILE_SIZE` | 8 GiB | maksimalna velicina `.ekpz` fajla na disku |
| `MAX_MANIFEST_UNCOMPRESSED` | 64 MiB | maksimalan manifest |
| `MAX_ENTRY_RATIO` | 1000 : 1 | odbija entry sa `raw >= 1 MiB` i odnosom većim od 1000:1 (zip bomb) |
| `MAX_TOTAL_RATIO` | 300 : 1 | odbija arhivu sa ukupnim odnosom >300:1 kada je ukupan raw >64 MiB |
| `MAX_JSON_DEPTH` | 256 | dubina JSON strukture (kao postojeca validacija) |
| `MAX_JSON_NUMBER_LEN` | 255 | duzina broja (kao postojeca validacija) |
| `MAX_PATH_LEN` | 512 B | duzina naziva entry-ja (UTF-8) |
| `MAX_ORDERS_INDEX` | 500.000 | maksimalan broj zapisa u `manifest.orders` |
| `SHARD_TARGET_BYTES` | 8 MiB | ciljna velicina order shard-a / kv chunk-a pri pisanju |
| `SHARD_MAX_ORDERS` | 250 | maksimalan broj order bundlov-a po shard-u |
| `PHOTO_CHUNK_TARGET` | 8 MiB | ciljna velicina photo chunk-a; veliki photo record se deli po fotografijama/partovima |

Ako se limiti promene, to je izmena manifest `schema`-e (ili eksplicitno dokumentovana verzija alata) i mora biti pracena testovima.

---

## 2. ZIP kontejner `.ekpz`

### 2.1 Ekstenzija i identifikacija

- Kontejner je standardni ZIP fajl sa ekstenzijom `.ekpz`.
- MIME tip za file picker: `application/zip` (fallback) ili `application/vnd.ekspertiza.ekpz+zip`; ekstenzija je primarna.
- Ime fajla:
  - backup: `Ekspertiza-<category>-<slot-stamp>.ekpz`
    - `daily`: `Ekspertiza-daily-YYYY-MM-DD.ekpz` (ako isti slot vec postoji validan, ne pravi se novi; kolizioni sufiks `-2` samo ako je prethodni invalid/obrisan, vidi scheduler spec)
    - `weekly`: `Ekspertiza-weekly-YYYY-Www.ekpz`
    - `monthly`: `Ekspertiza-monthly-YYYY-MM.ekpz`
    - `manual`: `Ekspertiza-manual-YYYY-MM-DD_HHmmss.ekpz`
    - `safety`: `Ekspertiza-safety-YYYY-MM-DD_HHmmss.ekpz`
    - `annual`: `Ekspertiza-annual-YYYY.ekpz` (D-08: odvojen od annual arhive; puna kopija baze sa fotografijama, 5 godina/expiry)
  - annual archive: `<backupDir>/Archives/<YYYY>/Ekspertiza-archive-<YYYY>.ekpz` za prvi deo; dodatni delovi za istu godinu `Ekspertiza-archive-<YYYY>-p02.ekpz`, `-p03`, … (odluka o visestrukim delovima je u open decisions).
  - legacy v5 JSON fajlovi (`Ekspertiza-auto-*.json`, `-manual-*.json`, `-safety-*.json`) ostaju nepromenjeni i ne preimenuju se.

### 2.2 ZIP pravila za pisanje

- ZIP verzija: standardni PKWARE APPNOTE; po potrebi ZIP64 (velicina >4 GiB ili >65.535 entry-ja). Citaoc MORA podrzati ZIP64.
- Metode kompresije koje su dozvoljene u `schema:1`: `0` (Stored) i `8` (Deflate). Sve druge (ukljucujuci 93 Zstd, 12 BZIP2, 14 LZMA, 9 Deflate64) se odbijaju u schema 1.
- GPBF (general purpose bit flag):
  - bit 11 (UTF-8 naziv) MORA biti postavljen za sve entry-je;
  - bit 3 (data descriptor) MOZE biti postavljen ako pisac ne zna velicine unapred; citaoc ga MORA podrzati citanjem central directory-ja;
  - svi ostali bitovi (ukljucujuci bit 0 enkripcija) MORAJU biti 0. Enkripcija nije podrzana u v5.4.0 (odluka korisnika br. 12).
- Ekstra polja: dozvoljena su samo ZIP64 i timestamps; ne upisivati custom/TLS/UNIX ekstra polja. External attributes: 0 (obicni fajl); directory bit nije dozvoljen (svi entry-ji su fajlovi). Symlink/Unix mode se ne upisuje; citaoc odbija entry sa UNIX symlink atributima ili directory externals.
- Nazivi entry-ja su relativni, razdvojeni `/`, ASCII-only sema sa dozvoljenim znakovima iz allowlist-e (vidi 2.3), bez `..`, bez pocetnog `/`, bez `\`, bez `:`, bez NUL/kontrolnih karaktera. Duplikat naziva (case-insensitive) je zabranjen.
- Timestamp u ZIP lokalnom headeru: `createdAt` konvertovan u lokalno vreme pisca ili fiksno 1980-01-01; informativan je i ne koristi se za poslovnu logiku (redosled/rotacija/expiry idu iz manifesta i state-a).
- **Kompresija (D-15, usvojeno):** Deflate (`ZipArchive`/`DeflateStream` `CompressionLevel.Optimal`, zlib default/≈ nivo 6; u .NET Framework 4.8 izmereno ≈1,5% veći izlaz od Node zlib-6 na 10k JSON, prihvaćeno) za JSON/tekst payload; pisac MOŽE/MORA koristiti `Stored` (Store) za entry kada je `compressedSize >= rawSize` (fallback za male/nekompresibilne entry-je). Za JSON payload entry-je pisac TREBA da koristi Deflate (benchmark: 9,4–9,6% za 10k metadata snapshot; 75,1–75,6% za JSON sa base64 JPEG, ≈100% originalnih JPEG bajtova; .NET 4.8 benchmark potvrđuje 100% SHA-256 round-trip). Zstd/Brotli se ne koriste u schema 1.
- Manifest se upisuje kao **poslednji entry** (`archive-manifest.json`) da bi pisac mogao stream-ovati payload i tek na kraju formirati manifest sa svim hash-evima/velicinama. Citaoc ga pronalazi preko central directory-ja i NE sme zahtevati da bude prvi.
- Determinizam: isti ulaz + ista verzija zlib-a treba da daje isti sadrzaj payload-a i isti manifest (redosled entry-ja je deterministicki), ali tacan SHA-256 fajla nije unapred definisan kao ugovor (zavisi od ZIP/deflate implementacije); hash finalnog fajla se uvek racuna i cuva u launcher indeksu/audit-u.

### 2.3 Dozvoljene putanje (allowlist)

Tacno jedan od oblika:

```text
archive-manifest.json
payload/format.json
payload/orders/<4+ cifre>.json          (npr. payload/orders/0001.json)
payload/kv/<4+ cifre>.json              (npr. payload/kv/0001.json)
payload/photos/<4+ cifre>.json          (npr. payload/photos/0001.json)
```

- Redni broj u nazivu je decimalni, najmanje 4 cifre, najvise 9 cifara, jedinstven unutar direktorijuma.
- `archive-manifest.json` se ne pojavljuje u `manifest.entries`.
- Nijedan drugi fajl/direktorijum/entry nije dozvoljen; citaoc odbija sve sto nije na allowlisti (ukljucujuci `.DS_Store`, `__MACOSX`, prazne direktorijume, dodatne fajlove).

---

## 3. Logicki payload

### 3.1 Zajednicki `payload/format.json`

```json
{
  "format": "ekspertiza-payload",
  "schema": 1,
  "scope": "full-backup",
  "createdAt": "2026-12-26T12:34:56.789Z",
  "year": null,
  "source": {
    "snapshotFormat": "ekspertiza-backup",
    "snapshotVersion": 5,
    "photosIncluded": true
  }
}
```

- `scope` je `"full-backup"` ili `"annual-archive"`.
- `year` je integer za `annual-archive` i `annual` backup (slot `YYYY`), `null` za ostale `full-backup` kategorije.
- `photosIncluded` je logicka vrednost; za `daily` backup je `false` (odluka korisnika br. 7).
- Ovaj entry se validira kao prvi logicki dokument; mora odgovarati `manifest.scope`, `manifest.year` i `manifest.source`.

### 3.2 `scope: "full-backup"` — kompletna kopija aktivne baze

Svrha: zamena postojeceg v5 snapshot-a; sadrzi sve kv kljuceve i (ako je ukljuceno) sve photo record-e, bez `rezervne_kopije` store-a. Struktura je logicki ekvivalentan v5 snapshot:

```text
archive-manifest.json
payload/format.json
payload/kv/0001.json ...      (chunk-ovi kv podataka)
payload/photos/0001.json ...  (samo ako photosIncluded=true; chunk-ovi fotografija)
```

#### 3.2.1 Manifest `kv` sekcija

```json
"kv": [
  {
    "key": "aktivni_serviser",
    "mode": "entry",
    "chunks": [
      { "path": "payload/kv/0001.json", "sha256": "...", "size": 123, "compressedSize": 100, "method": "deflate" }
    ]
  },
  {
    "key": "istorija_ekspertiza",
    "mode": "array",
    "chunks": [
      { "path": "payload/kv/0002.json", "items": 250, "sha256": "...", "size": 123456, "compressedSize": 9000, "method": "deflate" }
    ]
  },
  {
    "key": "nalozi",
    "mode": "object",
    "chunks": [
      { "path": "payload/kv/0020.json", "items": 250, "sha256": "...", "size": 123456, "compressedSize": 9000, "method": "deflate" }
    ]
  }
]
```

- `mode`:
  - `"entry"`: vrednost je jednostruka; chunk JSON je `{ "kind": "entry", "key": "<key>", "value": <value> }` i mora biti jedini chunk.
  - `"array"`: vrednost je JSON niz; chunk JSON je `{ "kind": "array-chunk", "key": "<key>", "items": [ ... ] }`. Rekonstrukcija: spojiti `items` u redosledu chunk-ova kako su navedeni u manifestu. Redosled elemenata se cuva 1:1.
  - `"object"`: vrednost je JSON objekat; chunk JSON je `{ "kind": "object-chunk", "key": "<key>", "items": [ ["kljuc", <value>], ... ] }`. Rekonstrukcija: upisivati parove u redosledu chunk-ova i u redosledu `items` (cuva se originalni redosled kljuceva gde je to JSON dozvoljavao).
- Svaki chunk ima ciljnu velicinu `SHARD_TARGET_BYTES` (8 MiB); jedan element veci od cilja (npr. ogroman snapshot ili `logoData`) ide kao zaseban chunk (moze biti do `MAX_ENTRY_UNCOMPRESSED`).
- `manifest.counts.kvEntries` = broj kljuceva u `manifest.kv`; `manifest.counts.historySnapshots` se racuna iz `istorija_ekspertiza` chunkova (ako kljuc postoji); `manifest.counts.orders` iz `nalozi` chunkova (ako postoji). Prazni nizovi/objekti se cuvaju kao prazan niz/objekat (bar jedan chunk sa `items: []` ili `mode:"entry", value:[]`).
- Svi kv kljucevi iz aktivne baze MORAJU biti ukljuceni (ukljucujuci `draft_v3`, podesavanja, potpise, sablone, `zadnji_br*`, `v5_last_auto_backup`, `nalozi_zatvoreni`, `preuzimanje`). Ne ukljucuju se `rezervne_kopije`.

#### 3.2.2 Manifest `photos` sekcija (full backup)

```json
"photos": {
  "included": true,
  "batches": [
    { "path": "payload/photos/0001.json", "sha256": "...", "size": 1234, "compressedSize": 1200, "method": "deflate" }
  ]
}
```

- Ako `photosIncluded=false`: `"included": false, "batches": []`; nijedan `payload/photos/*` entry ne postoji; `counts.photoRecords=0, counts.photos=0`.
- Ako `photosIncluded=true`: chunk JSON je jedan od:
  - batch vise kompletnih record-a (cilj 4–8 MiB):
    ```json
    { "kind": "photo-batch", "records": [
        { "key": "nalog:12-26", "updated": 1798000000000, "photos": [ { "d": "data:image/...;base64,...", "w": 4032, "h": 3024 } ] }
    ] }
    ```
  - jedan veliki record podeljen u delove (kada record > `PHOTO_CHUNK_TARGET`; deli se po pojedinacnoj fotografiji tako da svaki deo stane u `MAX_ENTRY_UNCOMPRESSED`):
    ```json
    { "kind": "photo-part", "key": "nalog:12-26", "updated": 1798000000000, "part": 1, "parts": 3, "photos": [ ... ] }
    ```
    Delovi istog kljuca se redjaju uzastopno u `manifest.photos.batches`, sa `part` 1..`parts`. Rekonstrukcija spaja `photos` nizove i upisuje jedan record `{key, photos, updated}`. Photo objekti se cuvaju 1:1 (sva polja, redosled niza).
- `manifest.counts.photoRecords` = broj rekonstruisanih record-a (jedan po `key`); `counts.photos` = ukupan broj `Photo` objekata.
- `updated` polje: ako photo record u v5 snapshot-u nema `updated`, u `.ekpz` se cuva `null`/izostavlja i pri restore-u se ne dodaje (postuje se originalni oblik zapisa). Preporuka: u payload-u uvek pisati `"updated": <broj|null>` i pri restore-u upisati `updated` samo ako nije null, da bi se sacuvao originalni shape.

### 3.3 `scope: "annual-archive"` — arhiva zatvorenih naloga godine

Svrha: cuvanje svih podataka i priloga arhiviranih (zatvorenih, `done`) naloga jedne godine, sa mogucnoscu pojedinacnog restore-a bez dekompresije cele arhive.

```text
archive-manifest.json
payload/format.json                         (scope:"annual-archive", year:YYYY, photosIncluded:true)
payload/orders/0001.json ...                (order shard-ovi)
payload/photos/0001.json ...                (samo eksterni photo delovi, ako postoje)
```

#### 3.3.1 Order shard

```json
{
  "format": "ekspertiza-order-shard",
  "schema": 1,
  "orders": [
    {
      "key": "12-26",
      "order": { "broj": "12-26", "vreme": "...", "f": { ... } },
      "history": [ { "doc": "EKSPERTIZA", "broj": "12-26", "vreme": "...", "f": { ... }, "c": { ... }, "id": 3410000000012, "zakljucak": "...", "zav": "..." } ],
      "closed": "2026-03-01T10:00:00.000Z",
      "prez": { "dat": "15.03.2026.", "nap": "" },
      "photos": { "key": "nalog:12-26", "updated": 1798000000000, "photos": [ { "d": "data:image/...", "w": 4032, "h": 3024 } ] },
      "photoEntries": []
    }
  ]
}
```

- `key` MORA odgovarati regexu `^\d+-\d{2}$` (vazi za arhivirane naloge; `#id`/bez-broj snapshot-i se ne arhiviraju).
- Polja:
  - `order`: tacan `nalozi[key]` objekat iz v5 (bez izmena), ili `null` ako zapis nije postojao (npr. rekonstruisan iz istorije).
  - `history`: svi snapshot-i iz `istorija_ekspertiza` sa `broj === key`, u originalnom redosledu (ukljucujuci ponistene i starije verzije dokumenata); moze biti `[]`.
  - `closed`: vrednost `nalozi_zatvoreni[key]` ili `null`.
  - `prez`: vrednost `preuzimanje[key]` ili `null`.
  - `photos`: ceo `fotografije['nalog:'+key]` record (ukljucujuci `key`, `photos`, `updated` ako je postojao) ili `null`; koristi se kada ceo record staje u shard.
  - `photoEntries`: lista eksternih photo entry-jeva za ovaj nalog; ako je prazna, `photos` je inline ili `null`; ako nije prazna, `photos` MORA biti `null` i svi delovi se nalaze u navedenim entry-jima (redosled = redosled delova).
- Order bundle (order+history) se stavlja u shard; shard se puni dok `ordersCount < 250` i procenjena velicina ≤ `SHARD_TARGET_BYTES`. Ako order bundle sa fotografijama prelazi target, fotografije se izdvajaju u `payload/photos/*` (inline `photos=null`, `photoEntries=[...]`). Ako i order+history prelazi `MAX_ENTRY_UNCOMPRESSED`, plan se odbija sa jasnom greskom (ne ocekuje se u praksi).
- Eksterni photo entry (`payload/photos/NNNN.json`):
  - kompletan record ako staje: `{ "format": "ekspertiza-photo-entry", "schema": 1, "key": "nalog:12-26", "updated": ..., "photos": [ ... ] }`;
  - ili deo: `{ "format": "ekspertiza-photo-entry", "schema": 1, "key": "nalog:12-26", "updated": ..., "part": 1, "parts": N, "photos": [ ... ] }` (pojedina fotografija se nikada ne deli; svaki deo je ≤ `MAX_ENTRY_UNCOMPRESSED`).
  - Delovi se spajaju u redosledu `part`; restore formira isti `{key, photos, updated}` record.
- Identitet naloga u manifestu (`orders` summary) MORA odgovarati shard sadrzaju: za svaki `manifest.orders[i]` postoji tacno jedan bundle sa tim `key` u navedenom shard-u, i obrnuto (nijedan dodatni bundle koji nije u manifest.orders, nijedan duplikat).
- Manifest `orders` summary polja (minimum):
  ```json
  {
    "key": "12-26",
    "year": 2026,
    "orderYear": 2026,
    "status": "done",
    "closed": false,
    "prijem": "2026-01-12",
    "korisnik": "MARKO TESTIC",
    "model": "VARTA TEST P0 60",
    "serijski": "P0S000012",
    "documents": 3,
    "historySnapshots": 4,
    "photos": 1,
    "shard": "payload/orders/0001.json",
    "photoEntries": []
  }
  ```
  - `prijem` je ISO datum `YYYY-MM-DD` izveden iz `f_d_prijem` (ili `null` ako nije parsiran); `year` je kalendarska godina arhive (`manifest.year`); `orderYear` je izvedena godina naloga po pravilima rollover specifikacije; `status` je `"done"` (arhiva sadrzi samo `done` naloge).
  - `documents` = broj dokumenata u `history` ciji je `doc` u `FINISH_DOCS` i `docDone` (ili broj zavrsnih dokumenata po `buildOrders` pravilu); `historySnapshots` = `history.length`; `photos` = ukupan broj `Photo` objekata u record-u.
  - Summary NE sadrzi email, telefon, adresu ni komentare (minimum PII u manifestu; pun PII je u payload-u). Ovo je lokalni fajl i nije enkriptovan.
  - Summary sluzi za listu/pretragu/detalje bez dekompresije payload-a.

#### 3.3.2 Manifest `orderShards` sekcija

```json
"orderShards": [
  { "path": "payload/orders/0001.json", "orders": 250, "sha256": "...", "size": 1234567, "compressedSize": 130000, "method": "deflate" }
]
```

- Zbir `orders` u `orderShards` MORA biti jednak `counts.orders` i duzini `manifest.orders`.
- Svaki `manifest.orders[i].shard` MORA biti u `orderShards`; ako su svi bundle-i datog shard-a? Dozvoljeno je da shard sadrzi samo bundlove iz manifesta (nema dodatnih).

#### 3.3.3 Ogranicenje sadrzaja annual archive

Annual archive sadrzi SAMO:
- `payload/format.json`;
- order bundle-ove za arhivirane naloge (`nalozi` + `istorija_ekspertiza` snapshot-i sa `broj === key` + `nalozi_zatvoreni[key]` + `preuzimanje[key]` + `fotografije['nalog:'+key]`);
- manifest.

Ne sadrzi: podesavanja, potpise, sablone, `draft_v3`, `doc`, `zadnji_br*`, `v5_last_auto_backup`, `fotografije['nacrt']`, niti podatke o nalozima koji nisu arhivirani. (Odluka korisnika br. 8: „Godisnja arhiva sadrzi sve podatke i priloge arhiviranih naloga.“)

---

## 4. `archive-manifest.json` — schema 1

### 4.1 Pregled polja

| Polje | Tip | Obavezno | Opis |
| --- | --- | --- | --- |
| `format` | string | da | tacno `"ekspertiza-archive"` |
| `schema` | integer | da | `1` |
| `container` | object | da | `{ "type": "zip", "methods": ["deflate","store"] }` |
| `scope` | string | da | `"full-backup"` ili `"annual-archive"` |
| `kind` | string | da | `"backup"` ili `"annual-archive"` (mora odgovarati `scope`: full-backup→backup, annual-archive→annual-archive) |
| `category` | string \| null | da | `"daily"`, `"weekly"`, `"monthly"`, `"manual"`, `"safety"`, `"annual"`, `"annual-archive"` |
| `slot` | string \| null | da | slot za kategoriju; `null` za manual/archive |
| `year` | integer \| null | da | `YYYY` za annual archive i `annual` backup (slot `YYYY`), inace `null` (D-08) |
| `archivePart` | integer | za annual archive | 1-based broj dela za godinu (1 za prvi fajl `...-archive-YYYY.ekpz`; 2+ za `-p02` itd.) |
| `createdAt` | string | da | ISO UTC vreme kreiranja |
| `appVersion` | string | da | verzija aplikacije koja je inicirala (npr. `5.4.0`) |
| `launcherVersion` | string | da | verzija launcher-a koja je pisala arhivu |
| `source` | object | da | `{ "snapshotFormat": "ekspertiza-backup", "snapshotVersion": 5, "photosIncluded": bool }` |
| `compression` | object | da | `{ "entryMethod": "deflate-or-store", "deflateLevel": 6 }` |
| `counts` | object | da | `{ "orders", "historySnapshots", "kvEntries", "photoRecords", "photos", "entries" }` (svi integer ≥0; `entries` = broj payload entry-ja u `manifest.entries`) |
| `retention` | object | da | `{ "years": integer|null, "permanent": bool, "expiresAt": ISO UTC string|null }` — za `annual-archive` i `annual` backup: `years=retentionYears` (default 5), `permanent` prema podešavanju, `expiresAt = 1.1.(Y+years+1)` lokalno ako nije permanent (D-16); za `daily/weekly/monthly`: `{years:null, permanent:false, expiresAt:null}` (rotiraju se po `keep`, ne po expiry); za `manual/safety`: `{years:null, permanent:true, expiresAt:null}` (ne rotiraju se automatski) |
| `kv` | array | za full-backup | lista kv sekcija (3.2.1); za annual-archive odsutno ili prazno |
| `photos` | object | za full-backup | `{ "included": bool, "batches": [ ... ] }`; za annual-archive odsutno (foto record-i su u shard-u/photoEntries) |
| `orders` | array | za annual-archive | summary lista arhiviranih naloga (3.3.1) |
| `orderShards` | array | za annual-archive | lista shard entry-ja (3.3.2) |
| `entries` | array | da | lista svih payload entry-ja (bez manifesta), sortirana po `path`: `{ "path", "type", "size", "compressedSize", "method", "sha256" }` |
| `integrity` | object | da | `{ "payloadSha256": "..." }` |

`entries[].type` dozvoljene vrednosti:
- `"format"` (`payload/format.json`),
- `"kv-entry"`, `"kv-array-chunk"`, `"kv-object-chunk"` (full-backup),
- `"photo-batch"`, `"photo-part"` (full-backup),
- `"order-shard"` (annual-archive),
- `"photo-entry"` (annual-archive eksterni photo deo).

### 4.2 `integrity.payloadSha256`

Racuna se kanonski nad payload entry-jima sortiranim strogo rastuce po `path` (UTF-8/ASCII):

```text
payloadSha256 = SHA256( concat( path + "\n" + sha256 + "\n" + size + "\n" + compressedSize + "\n" + method + "\n" ) )
```

gde su `path`, `sha256`, `size`, `compressedSize`, `method` iz `manifest.entries` (lowercase hex, decimal brojevi, method `"deflate"` ili `"store"`). Ovo omogucava brzu proveru integriteta manifesta protiv stvarnih entry-ja.

### 4.3 Spoljni hash manifesta i fajla

- `manifestSha256 = SHA-256(exact bytes of archive-manifest.json entry, uncompressed)`.
- `archiveSha256 = SHA-256(exact bytes of final .ekpz file)`.
- Oba se cuvaju u launcher `archive-index.json`/`backup-state.json` i `archive-audit.jsonl` i u app `arhiva_indeks_v1` (summary). Unutar samog manifesta nema `manifestSha256` polja (samoreferenca nije moguca); verifikacija manifesta bez spoljnog indeksa radi strukturnu + hash proveru svih entry-ja (`payloadSha256`), dok se protiv izmene manifesta/sadržaja oslanja na spoljni hash pri exportu/restore-u ako je dostupan.

### 4.4 Primer manifesta (skraceno, full-backup daily metadata-only)

```json
{
  "format": "ekspertiza-archive",
  "schema": 1,
  "container": { "type": "zip", "methods": ["deflate", "store"] },
  "scope": "full-backup",
  "kind": "backup",
  "category": "daily",
  "slot": "2026-12-26",
  "year": null,
  "createdAt": "2026-12-26T03:00:05.123Z",
  "appVersion": "5.4.0",
  "launcherVersion": "5.4.0",
  "source": { "snapshotFormat": "ekspertiza-backup", "snapshotVersion": 5, "photosIncluded": false },
  "compression": { "entryMethod": "deflate-or-store", "deflateLevel": 6 },
  "counts": { "orders": 1000, "historySnapshots": 1180, "kvEntries": 17, "photoRecords": 0, "photos": 0, "entries": 9 },
  "retention": { "years": null, "permanent": false, "expiresAt": null },
  "kv": [ { "key": "aktivni_serviser", "mode": "entry", "chunks": [ { "path": "payload/kv/0001.json", "sha256": "…", "size": 42, "compressedSize": 40, "method": "deflate" } ] } ],
  "photos": { "included": false, "batches": [] },
  "entries": [
    { "path": "payload/format.json", "type": "format", "size": 190, "compressedSize": 160, "method": "deflate", "sha256": "…" },
    { "path": "payload/kv/0001.json", "type": "kv-entry", "size": 42, "compressedSize": 40, "method": "deflate", "sha256": "…" }
  ],
  "integrity": { "payloadSha256": "…" }
}
```

(Stvarni manifest sadrzi sve kv sekcije i sve entry-je; ovde je skraceno radi pregleda.)

### 4.5 Primer manifesta (annual archive, skraceno)

```json
{
  "format": "ekspertiza-archive",
  "schema": 1,
  "container": { "type": "zip", "methods": ["deflate", "store"] },
  "scope": "annual-archive",
  "kind": "annual-archive",
  "category": "annual-archive",
  "slot": null,
  "year": 2025,
  "archivePart": 1,
  "createdAt": "2026-01-01T00:10:00.000Z",
  "appVersion": "5.4.0",
  "launcherVersion": "5.4.0",
  "source": { "snapshotFormat": "ekspertiza-backup", "snapshotVersion": 5, "photosIncluded": true },
  "compression": { "entryMethod": "deflate-or-store", "deflateLevel": 6 },
  "counts": { "orders": 842, "historySnapshots": 1031, "kvEntries": 0, "photoRecords": 611, "photos": 780, "entries": 8 },
  "retention": { "years": 5, "permanent": false, "expiresAt": "2031-01-01T00:00:00.000Z" },
  "orders": [
    {
      "key": "12-25", "year": 2025, "orderYear": 2025, "status": "done", "closed": false,
      "prijem": "2025-12-01", "korisnik": "MARKO TESTIC", "model": "VARTA TEST P0 60", "serijski": "P0S000012",
      "documents": 2, "historySnapshots": 3, "photos": 1,
      "shard": "payload/orders/0004.json", "photoEntries": []
    }
  ],
  "orderShards": [
    { "path": "payload/orders/0001.json", "orders": 250, "sha256": "…", "size": 2345678, "compressedSize": 210000, "method": "deflate" }
  ],
  "entries": [
    { "path": "payload/format.json", "type": "format", "size": 210, "compressedSize": 180, "method": "deflate", "sha256": "…" },
    { "path": "payload/orders/0001.json", "type": "order-shard", "size": 2345678, "compressedSize": 210000, "method": "deflate", "sha256": "…" }
  ],
  "integrity": { "payloadSha256": "…" }
}
```

---

## 5. Validacija i streaming pravila

### 5.1 Opsta pravila citanja

1. Citalac NIKADA ne ucitava ceo `.ekpz`/manifest u jedan bajt niz izvan `MAX_MANIFEST_UNCOMPRESSED`; manifest se cita kroz ZIP entry stream uz limit velicine.
2. Central directory se koristi za pronalazenje entry-ja; entry se cita kroz `ZipArchiveEntry.Open()`/ekvivalent streaming; svaki entry se dekompresuje u 64 KiB bufferima uz istovremeno racunanje SHA-256 i brojanje bajtova; prekoracenje `MAX_ENTRY_UNCOMPRESSED` prekida citanje.
3. Pre svake obrade (kompresija, dekompresija, validacija, restore) proveravati cancellation token; cancel prekida u roku od jednog chunk-a (64 KiB) i cisti temp.
4. ZIP CRC/velicine: proveriti `uncompressedSize` i `compressedSize` iz central directory prema manifestu; SHA-256 dekompresovanog sadrzaja mora odgovarati `manifest.entries[].sha256`; `size` mora odgovarati; `method` mora odgovarati.
5. `compressedSize` iz ZIP-a mora odgovarati manifestu; `entry` u ZIP-u koji nije u `manifest.entries` ili obrnuto → greska; `archive-manifest.json` tacno jedan.
6. Validacija JSON-a: parser sa ogranicenjem dubine (256), duzine broja (255), velicine stringa/kljuca u razumnim granicama; duplikati polja u JSON objektu se odbijaju (za razliku od starog `MiniJson` ponasanja gde poslednji pobeđuje — u `.ekpz` payload/manifestu duplikat je greska).
7. Nakon strukturne i hash validacije, za `full-backup` se proverava semanticka rekonstrukcija:
   - svaki kv kljuc jedinstven, `mode`/`kind`/`key` konzistentni, svi chunk-ovi prisutni;
   - rekonstrukcija daje isti broj kljuceva kao `counts.kvEntries`;
   - `istorija_ekspertiza` je niz (ako postoji), `nalozi` objekat;
   - photo batch/part rekonstrukcija daje tacan broj record-a i fotografija;
   - `photosIncluded=false` → nijedan photo entry i prazni count-i.
8. Za `annual-archive`:
   - `manifest.orders` nema duplikate `key`; svaki `key` odgovara regexu; svaki ima tacno jedan bundle u navedenom shard-u;
   - svaki shard ima tacno onoliko bundlova koliko je navedeno u `orderShards[].orders`; nema bundlova van `manifest.orders`;
   - `history` snapshot-i svi imaju `broj === key`; nijedan pripada drugom kljucu;
   - `photos`/`photoEntries`: tacno jedan izvor (inline ili eksterni, ne oba); eksterni entry-ji postoje u `manifest.entries` tipa `photo-entry`, redosled `part` 1..N bez rupa; zbir `photos` u summary-u odgovara rekonstruisanom record-u;
   - `counts` se racunaju iz sadrzaja i moraju se poklapati sa manifestom (ne verovati manifestu).
9. Opcioni „brzi“ pregled liste (`list`) cita samo manifest (velicina, hash manifesta protiv spoljnog indeksa ako postoji) bez dekompresije payload-a; svaka akcija izvoza/restore-a i dugme „Proveri“ rade punu validaciju (sve gore).

### 5.2 Validacija pri pisanju (pre atomic rename)

Pre nego sto temp postane finalni `.ekpz`, launcher MORAJU:
1. zatvoriti ZIP i `Flush(true)` na temp fajlu;
2. ponovo otvoriti temp i streaming-validirati manifest + svaki entry hash/velicinu/limite + semantiku (kao 5.1);
3. tek onda `File.Move(temp, final)` bez overwrite-a;
4. izracunati `archiveSha256`/`manifestSha256` finalnog fajla (ili iz temp-a pre move-a isti bajtovi), upisati indeks/audit/state i javiti app-u potvrdu.

Ako bilo koji korak ne uspe: temp se brise, nijedan postojeci fajl i nijedan aktivni IDB zapis se ne menja.

---

## 6. Kompatibilnost sa v5 backup formatom

### 6.1 Odnos formata

- Legacy v5 (`ekspertiza-backup`, version 5) ostaje **prvi i nepromenjen** ulazni format za restore; fajlovi ostaju na disku nepromenjeni.
- `.ekpz` schema 1 je novi kontejner ciji je logicki sadrzaj ekvivalent v5 snapshot-a za `full-backup`, odnosno v5 podskup po nalozima za `annual-archive`. Interni payload format (`ekspertiza-payload`, `ekspertiza-order-shard`, `ekspertiza-photo-entry`) je nova aditivna schema; ne menja v5 JSON strukturu na ulazu/izlazu.
- `.ekpz` NIJE v5 JSON fajl i ne moze se citati v5.3.1 klijentom; v5.4.0 mora zadrzati legacy v5 JSON izvoz (postojeci „Preuzmi backup (bez fotografija)“ i „Preuzmi backup sa fotografijama“) i legacy restore.
- Vec kompresovani `rezervne_kopije` snapshot-i u IDB se ne re-pakuju automatski; ostaju kako jesu.

### 6.2 Mapiranje v5 snapshot ↔ `.ekpz` full-backup

| v5 snapshot | `.ekpz` full-backup |
| --- | --- |
| `format`, `version`, `createdAt`, `photosIncluded` | `payload/format.json` + `manifest.source`/`manifest.createdAt` |
| `kv: [{key,value}]` | `manifest.kv` + `payload/kv/*.json` po tipu (entry/array-chunk/object-chunk) |
| `photos: [{key,photos,updated?}]` | `manifest.photos.batches` + `payload/photos/*.json` (photo-batch/photo-part) |
| `rezervne_kopije` (nije u snapshot-u) | izostavljeno (kao i u v5) |

- Rekonstrukcija full-backup-a daje isti skup kv kljuceva/vrednosti i istih photo record-a kao v5 snapshot; JSON semanticka jednakost (red nizova sacuvan; red kljuceva objekata sacuvan kroz `object-chunk` parove gde je moguce).
- `photosIncluded:false` u full-backup-u (daily metadata-only ili legacy): restore semantika je **konačna (D-04)** — `podaci` se zamenjuju, postojeće `fotografije` se ne brišu i ne menjaju; potvrda eksplicitno navodi da fotografije ostaju; nema opcije brisanja fotografija u v5.4.0.

### 6.3 Verzionisanje i buduce izmene

- `manifest.schema` se povecava za svaku nekompatibilnu promenu (nove metode, nova obavezna polja, promenjen layout). Citalac schema 1 odbija sve `schema != 1`.
- Aditivna opciona polja unutar schema 1 su dozvoljena samo ako ne uticu na validaciju/bezbednost i stari citalac ih moze ignorisati; pisac ih ne sme zahtevati za restore.
- Ako se u buducnosti doda Zstd (metoda 93), to je nova schema/manifest method allowlist (ne schema 1); odluka i benchmark se dokumentuju odvojeno.
- ZIP64 je deo schema 1 (obavezan za citanje/po potrebi pisanje); arhive ispod 4 GiB/65.535 entry-ja mogu koristiti klasican ZIP.

---

## 7. Bezbednosna pravila kontejnera (normativno)

1. **Path traversal**: validirati svaki entry naziv pre bilo kakve obrade: odbiti `..` segment, apsolutne puteve (`/` pocetak ili `C:`), `\`, dvotacku, NUL/kontrolne karaktere, prazne segmente, nazive van allowlist-a (2.3), duplikate case-insensitive. Ne ekstraktovati na disk po nazivu iz ZIP-a; sve u temp folderu sa generisanim imenima ili streamovati u memoriju po odobrenom entry-ju.
2. **Zip bomba / ogranicenja**: primenjivati `MAX_ENTRIES`, `MAX_ENTRY_UNCOMPRESSED`, `MAX_TOTAL_UNCOMPRESSED`, `MAX_ARCHIVE_FILE_SIZE`, `MAX_ENTRY_RATIO`, `MAX_TOTAL_RATIO`, `MAX_MANIFEST_UNCOMPRESSED`, `MAX_JSON_DEPTH`, `MAX_JSON_NUMBER_LEN` u toku streaming citanja (ne verovati velicinama iz central directory-ja bez provere stvarnog broja dekompresovanih bajtova).
3. **Metode/enkripcija/atributi**: odbiti enkripciju (GPBF bit 0), nepoznate metode (samo 0/8), directory/symlink/Unix specijalne atribute, ne-UTF8 nazive, visestruke centrale/duplicate entry-je, ostecene CRC/deflate streamove.
4. **Manifest**: odbiti nepoznat `schema`, pogresan `format`/`scope`/`kind`, nekonzistentne `counts`, nepoznate/extra entry-je, hash mismatch, nevalidan JSON, duplikat polja, prevelik manifest; ne verovati manifestu da je sadrzaj bezbedan bez pune validacije payload-a.
5. **Otkazivanje i temp**: svaka operacija pisanja/validacije/restore-a proverava cancel u svakom chunk-u; temp fajlovi/folderi se uvek ciste u `finally`, na cancel i na startu (stale `.ekpz-*.part`/`.ekpz-tmp-*`); nikada ne ostavljati polovičan final.
6. **Atomski upis**: temp fajl u istom folderu/volumes-u kao final, `Flush(true)`, `File.Move` bez overwrite-a, journal pre move-a/posle move-a (vidi rollover/recovery spec).
7. **Pristup**: sve API rute loopback-only, Host/Origin/token/page-lease provere kao postojeci `/api/backup/*`; nikad ne primati sirove putanje od klijenta — samo allowlist ID/kljuceve; log sanitizacija, bez PII/tajni u logovima i manifestu (minimum summary polja).
8. **Tajne**: `.ekpz` nije enkriptovan (odluka korisnika br. 12); ne upisivati tokene, lozinke, kljuceve niti sistemske putanje van relativnih naziva; test fixture sinteticki.
