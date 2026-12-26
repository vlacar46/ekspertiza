# PHASE 1 — COMPLETE ARCHITECTURE PROPOSAL FOR v5.4.0 (DESIGN ONLY)

Datum: 2026-12-26
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`
Baseline: `v5.3.1` (`b75c70530f78d4f791a5a0f431abff31572761b4`)
Status: **USAGLAŠENO — arhitektura i sve odluke odobrene; produkcijski kod nije menjan; implementacija P1 čeka posebno odobrenje**

Povezani Phase 1 dokumenti (svi u `docs/architecture/`):
- `EKPZ-FORMAT-SPEC-v1.md` — normativna specifikacija `.ekpz` kontejnera, manifesta, payload-a, limita i validacije
- `COMPRESSION-BENCHMARK-v5.4.0.md` + `compression-benchmark-results-v5.4.0.json` + `net48-compression-benchmark-results-v5.4.0.json` — Node i .NET Framework 4.8 benchmark, izbor kompresije
- `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md` — detaljne procedure za rollover, scheduler, restore/merge, integritet i recovery
- `SPACE-PROJECTION-v5.4.0.md` — projekcija prostora za 1, 5 i 10 godina (uključuje annual backup)
- `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md` — **konačne odluke** (svih 17 audit odluka + D-01…D-22 rešeno)
- `TEST-MATRIX-v5.4.0.md` — test matrica

> Ovaj dokument ne menja produkcijski kod, ne dira IndexedDB korisnika, instaliranu aplikaciju, backup foldere ni `-release`. Svi primeri su sintetički. Nema commita, taga, push-a, release-a ni instalacije.

---

## 1. Usaglašene odluke (sažetak)

Korisnik je odobrio arhitekturu v5.4.0 i doneo konačne odluke D-01, D-03a, D-04, D-05, D-06, D-07, D-08, D-09, D-11, D-13, D-15, D-16, D-17, D-18, D-19, D-20 i D-22 prema dostavljenim predlozima. **Nema preostalih otvorenih odluka.** Sve 17 audit odluka su rešene (detalji: `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md`).

| Tema | Konačna odluka |
| --- | --- |
| Lokacija arhiva (D-01) | `<backupDir>/Archives/<YYYY>/Ekspertiza-archive-<YYYY>[-pNN].ekpz`; backup `.ekpz` u `<backupDir>/`; state/journal/audit u `<stateDir>/`. Postojeći default folder `%LOCALAPPDATA%\EkspertizaBackups` se ne preimenuje; `Ekspertiza-Backups/Archives/YYYY` je logički layout. |
| Rollover — prvi (Q2) | Obavezan preview + potvrda korisnika; bez potvrde nema arhive ni brisanja. |
| Rollover — kasniji (D-18) | Automatski na prvom `app-ready` u novoj godini ako ima kandidata, uz toast/notifikaciju i audit; ručna akcija „Arhiviraj godinu“ uvek preview+potvrda. Odbijen rollover = bez ikakvih izmena (`rollover-declined`). |
| Šta se arhivira (Q3, D-03a) | Samo `done` (`fin.length > 0 \|\| nalozi_zatvoreni[key]`); `cekaPrez` ne blokira, `preuzimanje` se čuva u bundle-u; otvoreni/parcijalni/ambigous ostaju aktivni. |
| Godina naloga | Deterministički `orderYear` (f_d_prijem vs broj `-YY` pivot 70; neslaganje = ambiguous → ostaje aktivan; inače vreme). |
| Arhiva immutable (D-20) | Postojeći deo se ne menja; naknadno zatvoreni stari nalozi → novi deo `-p02.ekpz`; vraćeni nalozi (`restoredKeys`) izuzeti iz automatskog ponovnog arhiviranja, vidljivi u „Vraćeni iz arhive“; „Arhiviraj ponovo“ je eksplicitna akcija. |
| Daily/weekly/monthly/annual/manual/safety (Q9, D-08, D-09) | daily = metadata-only, keep 30; weekly = sa fotografijama, keep 4; monthly = sa fotografijama, keep 12; annual backup = puna kopija baze sa fotografijama, 1× godišnje, 5 godina/expiry; manual = sa fotografijama, ne rotira se; safety = pun sa fotografijama, ne rotira se. |
| Scheduler (D-07) | Lokalno vreme; daily `YYYY-MM-DD`, weekly ISO `YYYY-Www` (pon–ned), monthly `YYYY-MM`, annual `YYYY`; jedan backup po dospelom slotu, bez backfill-a; prvi run samo tekući slotovi. |
| Restore `photosIncluded:false` (D-04) | `podaci` se zamenjuju; postojeće fotografije ostaju netaknute; potvrda to eksplicitno navodi; nema opcije brisanja fotografija u v5.4.0. |
| Annual MERGE (Q5, D-05) | MERGE je jedini režim za annual arhivu u v5.4.0; konflikti default Preskoči, „Zameni aktivni arhivskim“ samo uz eksplicitnu potvrdu; arhiva ostaje nepromenjena; replace iz arhive se ne nudi. |
| Single-order konflikt (D-06) | Default bez izmena + upozorenje; overwrite uz posebnu potvrdu; „uvezi kao novi broj“ se ne nudi. |
| Istorija >50.000 (D-11) | Tihi trim se uklanja; bez hard limita; upozorenje na 45.000/50.000 + predlog arhiviranja/izvoza; nijedan zapis se ne odbacuje automatski. |
| IndexedDB (Q12) | Bez novog object store-a; `ekspertiza-v5` v1 i 3 store-a; indeks/journal-i su aditivni kv ključevi. |
| Legacy JSON i in-page (D-19, D-22) | Legacy `.json` backup-i se ne diraju, ne ulaze u novu rotaciju, prikazuju se kao „legacy v5“; in-page auto se ne izvršava dok je launcher backup aktivan (offline fallback ostaje), rotira samo `kind:'auto'`, manual/import se ne brišu; `saveImportedBackup` API ostaje nepromenjen, novi restore engine ne kreira `import-*` kopije. |
| Format (D-15) | ZIP `.ekpz` + Deflate (`Optimal`, ≈ nivo 6) + Store fallback; schema 1; bez Zstd/Brotli; potvrđeno .NET 4.8 benchmark-om. |
| Expiry/permanent (D-16) | `expiresAt = 1.1.(Y + retentionYears + 1)` lokalno, default 5; permanent bez expiry upozorenja; ručno brisanje permanent samo uz eksplicitnu potvrdu + audit; EXPIRED se nikad ne briše automatski. |
| Enkripcija (Q14) | `.ekpz` nije enkriptovan; enkriptovani ZIP se odbija. |
| Dedup (Q10) | Dedup/refcount/GC van v5.4.0; arhive self-contained. |
| `x.bat`/external (D-13) | Backup/arhiva/restore i `/api/archive/*` nedostupni; legacy in-page v5 JSON u browseru radi; nema browser-side `.ekpz`. |
| UI (D-17) | ARHIVA modal iz dashboard headera/nav-a; godišnji filter (tekuća svi + prethodna otvoreni + „Raniji otvoreni“ + „Vraćeni iz arhive“); Settings summary sa realnim merenjima/uštedom; launcher prikaz po kategorijama; progress + cancel. |

---

## 2. Arhitektura — pregled

### 2.1 Podela odgovornosti

| Domen | Vlasnik | Gde se čuva | Napomena |
| --- | --- | --- | --- |
| Aktivni podaci (`podaci`, `fotografije`, `rezervne_kopije`) | Web aplikacija (stranica) | IndexedDB `ekspertiza-v5` v1 | jedini pisac; bez novog object store-a (odluka 9) |
| Semantika naloga, godine, statusa, plan arhive | Web aplikacija | JS moduli (`orders/`, `history/`, novi `storage/archives.js` / `ui/archives.js`) | deterministicno; `planHash`; preview |
| Fajlovi `.ekpz` (backup/arhiva), ZIP writer/reader, manifest, kompresija, limiti, SHA-256 | Launcher | novi `launcher/ArchiveService.cs` (ili proširenje `BackupService.cs`) | streaming, bounded memory, atomski upis, temp cleanup |
| Scheduler, rotacija, retencija, expiry, audit | Launcher | `backup-settings.json`, `backup-state.json`, `archive-index.json`, `archive-audit.jsonl` (+ temp journal) | kategorije nezavisne; manual/safety izuzeti |
| Arhivski indeks (brzi prikaz) | Launcher (autoritativno) + app keš u kv `arhiva_indeks_v1` | state folder + kv | može se rebuild-ovati skeniranjem `Archives/**` manifesta |
| Restore/merge primena | Web aplikacija | IndexedDB transakcije + `arhiva_restore_journal_v1` | launcher validira/streamuje; app upisuje |
| Rollover journal | Web aplikacija | kv `arhiva_journal_v1` | 2-phase; recovery na init-u |
| Audit | Launcher | `<stateDir>/archive-audit.jsonl` (append-only) | bez tajni/PII izvan minimuma |

Nema novog IndexedDB object store-a: arhivski indeks, rollover journal i restore journal su aditivni kv ključevi (`arhiva_indeks_v1`, `arhiva_journal_v1`, `arhiva_restore_journal_v1`), koje stari klijenti ignorišu. IndexedDB ostaje `ekspertiza-v5` version 1 sa istim 3 store-a i keyPath-ovima.

### 2.2 Novi/modifikovani moduli (planirano, neimplementirano)

| Fajl | Uloga |
| --- | --- |
| `launcher/ArchiveService.cs` (nov) ili proširenje `BackupService.cs` | ZIP writer/reader, manifest, kompresija, limiti, verifikacija, arhivski API, scheduler/rotacija, indeks/audit, journal |
| `launcher/LauncherApp.cs` | launcher UI: kategorije, merene veličine/uštede, progress + cancel, dijalog podešavanja, upozorenja za EXPIRED |
| `storage/archives.js` (nov) | app API za planiranje/izvršenje rollover-a, streaming iterator za izvoz, primenu restore/merge-a, čitanje indeksa |
| `ui/archives.js` (nov) | ARHIVA dijalog/sekcija: lista, pretraga, detalji, izvoz, verify, restore, expired upozorenja, progress/cancel |
| `ui/dashboard.js` | godišnji filter/prikaz: tekuća godina svi + prethodna otvoreni + ranije otvoreni; ARHIVA ulaz u headeru/nav-u |
| `ui/settings.js`, `ui/downloads.js`, `index.html` | backup summary merenih veličina, manual backup = manual, legacy v5 JSON izvoz, `.ekpz` izvoz, progres |
| `ui/backup-agent.js` | novi streaming protokol sa launcher-om (chunk/entry umesto celog JSON stringa), polling operacije/cancel |
| `js/storage.js` | čitanje po zapisu/cursor bez celog snapshot stringa; `flush`; bez promene šeme; fiksiranje `HIST_MAX` tihog trim-a (odluka 10) |
| `orders/order-store.js` | uklanjanje tihog `slice(-HIST_MAX)` skraćivanja; upozorenje/politika prema D-11 |
| `sw.js`, `launcher/release-lib.mjs` | novi UI/storage fajlovi u cache listi / release allowlisti je automatski pokriva `APP_DIRS` (`ui`, `storage`) — proveriti u P2 |
| `tests/phase5/*` | nova test matrica (sintetički podaci, izolovani temp folderi/portovi) |

### 2.3 Tokovi (dijagram tekstom)

**Backup (daily/weekly/monthly/manual/safety):**
```
launcher scheduler/UI
  -> RequestBackup(category, slot, includePhotos)
  -> app /next dobija zahtev (poll 700ms)
  -> app čita IDB po chunk-ovima (kv entry/array/object chunk ~8MiB; photo batch/part ~4–8MiB)
  -> POST /api/archive/begin -> /api/archive/entry (streaming, SHA-256 po entry-ju) -> /api/archive/finish
  -> launcher: ZIP temp (Deflate/Store) + manifest (poslednji) -> verify temp (streaming) -> Flush -> atomic rename
  -> launcher upisuje indeks/audit/state -> rotacija kategorije tek posle validacije -> odgovor app-u
  -> app prikazuje status/veličine; nikad ne čuva ceo snapshot string u memoriji
```

**Annual rollover (2-phase):**
```
app init (nova godina) ili korisnik "Arhiviraj godinu"
  -> plan: buildOrders() -> done nalozi sa orderYear < tekuća godina (samo done; otvoreni/parcijalni ostaju)
  -> preview + potvrda (prvi rollover obavezno; kasniji automatski na prvom app-ready u novoj godini uz notifikaciju — D-18)
  -> kv journal planned (planHash) -> launcher begin (preflight space, lock)
  -> app streamuje payload/format.json + payload/orders/*.json (+ eksterne photo delove)
  -> launcher finish: manifest -> ZIP -> verifikacija temp -> atomic rename u Archives/YYYY/
  -> launcher indeks/audit potvrda (archiveSha256, manifestSha256, counts)
  -> app: journal archive_committed -> JEDNA IDB readwrite transakcija:
       ponovna provera planHash-a -> brisanje arhiviranih iz podaci/fotografije ->
       upis arhiva_indeks_v1 -> journal completed/obrisan -> rebuild cache/flush -> UI refresh
  -> recovery na init-u za svaku tačku prekida (vidi ROLLOVER-SCHEDULER-RESTORE spec)
```

**Restore / merge:**
```
korisnik bira (a) legacy v5 JSON ili .ekpz backup, (b) pojedinačni nalog iz arhive, (c) celu arhivu (MERGE default)
  -> launcher/app streaming validacija (manifest, SHA, limiti, semantika) + plan (uključujući konflikte)
  -> preview/konflikt lista + potvrda (bez overwrite-a bez potvrde)
  -> SAFETY BACKUP prvo (full dB sa fotografijama, validiran); ako ne uspe -> abort bez izmena
  -> restore journal -> primena:
       - full backup: zatvara sve operacije/kameru; batch IDB tx po chunk-u uz journal; rollback iz safety-ja na grešku/prekid
       - pojedinačni nalog: jedna IDB tx (order+history+maps+photos+indeks)
       - MERGE arhive: po nalogu jedna IDB tx; konflikti rešeni prema potvrdi (default skip — D-05)
  -> success: rebuild cache, /api/backup/restored (invalidira dnevni auto), audit, UI refresh/reload
```

Detaljne sekvence i recovery tabele su u `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md`.

---

## 3. Streaming kompresija/dekompresija i protokol (sažetak)

Normativni format/limiti su u `EKPZ-FORMAT-SPEC-v1.md`; ovde arhitektonski deo.

### 3.1 Principi

1. **Nikada ceo snapshot/DB/arhiva kao string u memoriji.** App generiše payload entry-je (≤8 MiB ciljno; izuzetak pojedinačna fotografija/photo record do limita 256 MiB) i šalje ih jedan po jedan; launcher ih streamuje u ZIP temp (64 KiB buffer).
2. **Launcher je jedini pisac/čitač `.ekpz` fajlova.** Deflate/Store, ZIP, SHA-256, manifest, verify, limits, temp, atomic rename, journal su na jednom mestu (C# `System.IO.Compression` + `DeflateStream`), bez novih native zavisnosti.
3. **App ne kompresuje/dekompresuje `.ekpz` u osnovnom toku.** Za restore/verify launcher streamuje dekompresovane entry-je preko autentifikovanog loopback API-ja; app ih čita jedan po jedan i primenjuje na IndexedDB. (Legacy v5 JSON restore ostaje u browseru, ali sa streaming parserom umesto `file.text()`+`JSON.parse` za velike fajlove — vidi P4.)
4. **Bounded memory:** najveći pojedinačni objekat u memoriji je jedan payload entry/chunk (ciljno ≤8 MiB; pojedinačna fotografija može biti do 64 MB JPEG tj. ~85 MB base64, hard limit 256 MiB) + jedan IDB record/fotografija; broj zapisa i veličina arhive ne utiču na radnu memoriju.
5. **Otkazivost:** svaka operacija ima `operationId`; cancel flag se proverava u svakom 64 KiB chunk-u u launcher-u i između entry-ja u app-u; temp se briše; final nastaje samo posle kompletne validacije.

### 3.2 Loopback API (konačno; ista autentifikacija kao postojeći `/api/backup/*`)

Sve rute zahtevaju: `Host == 127.0.0.1:<port>`, `Origin` (ako postoji) == baseUrl, `X-Backup-Token`, page lease (`X-Backup-Page`/`pageId`), i single-flight lock (jedna aktivna operacija u launcher-u).

| Ruta | Metod | Telo / odgovor |
| --- | --- | --- |
| `/api/archive/begin` | POST | mali JSON `{op:'backup'\|'rollover', scope, category, slot, year, photosIncluded, planHash?}` → `{ok, operationId, archiveTempId}`; preflight prostora, lock, temp folder |
| `/api/archive/entry?operationId=&path=` | POST | raw bytes jednog payload entry-ja (JSON), `Content-Length` obavezan (postojeći HTTP server ne podržava chunked); launcher validira `path` allowlist, streamuje u ZIP (SHA-256, size limit), vraća `{ok, path, sha256, size}`; za velike / chunked slanje može se dodati `/api/archive/chunk?operationId=&path=&seq=` (idempotentno/resume); ulazni limit po entry-ju = `MAX_ENTRY_UNCOMPRESSED` |
| `/api/archive/meta?operationId=&name=` | POST | kontrolni JSON koji ne ulazi u arhivu: `name=orders-index` (manifest `orders` summary za annual archive, do 64 MiB) ili buduće meta; launcher ga validira i ugrađuje u manifest |
| `/api/archive/finish` | POST | `{operationId}` → launcher upisuje `archive-manifest.json` (poslednji), zatvara ZIP, stream-validira temp, `Flush(true)`, atomic rename na final, indeks/audit/state → `{ok, fileName, filePath, size, archiveSha256, manifestSha256, counts}` |
| `/api/archive/cancel` | POST | `{operationId}` → cancel flag, cleanup temp, `{ok, canceled:true}` |
| `/api/archive/list` | GET | lista backup/arhiva iz keša/indeksa (kategorija, slot, godina, status active/expired/permanent, veličine, counts, `archiveSha256`) |
| `/api/archive/manifest?fileId=` | GET | manifest JSON za prikaz detalja/pretragu (bez dekompresije payload-a); `fileId` allowlist ID, nikad sirova putanja |
| `/api/archive/verify` | POST/stream | `{fileId}` → streaming full verify sa progresom; `GET /api/archive/operation` daje `{active, op, fileId, phase, processedBytes, totalBytes, percent, cancellable}`; cancel preko `/api/backup/cancel` |
| `/api/archive/restore/begin` | POST | `{fileId, mode:'full-backup'\|'order'\|'merge-archive', orderKey?}` → validira + plan (uključujući konflikte) → `{restoreId, plan, conflicts}` |
| `/api/archive/restore/entry?restoreId=&path=` | GET | streamuje dekompresovan entry (samo entry-ji iz verifikovanog manifesta); app čita i primenjuje |
| `/api/archive/import-file` (opciono) | POST | upload eksternog `.ekpz` fajla (file picker) u launcher temp radi validacije/restore-a; `Content-Length` limit; ili browser-side ZIP reader ako se odabere drugi pristup (D-odluka) |
| `/api/archive/export` / `/api/archive/delete-expired` | POST | izvoz kopije fajla na izabranu lokaciju / eksplicitno brisanje isteklog uz potvrdu i audit |
| `/api/backup/operation` i `/api/backup/cancel` | GET/POST | jedinstveni pregled/cancel aktivne backup/archive/restore/verify operacije za launcher UI i app UI |
| `GET /api/backup/next` (postojeće) | GET | proširiti zahtev poljima `category`, `slot`, `includePhotos`, `container:'ekpz'`, `operationId`; stari `kind` mapirati (`auto`→daily?, vidi migraciju) |

Napomena o realizaciji streaminga kroz postojeći HTTP server: `HttpStaticServer`/handler zahteva `Content-Length` i ne podržava `Transfer-Encoding: chunked`; zato je protokol „jedan entry = jedan POST sa `Content-Length`“ (svaki entry je ≤8 MiB osim retkih velikih photo delova). Ovo zadovoljava bounded-memory bez promene HTTP parsera; po potrebi se dodaje chunk ruta za retry velikih entry-ja.

### 3.3 IndexedDB primena bez dugotrajne transakcije preko `await fetch`

IndexedDB transakcija se automatski commit-uje kada nema pending request-ova; ne sme se držati otvorena preko mrežnog `await fetch`. Zato:
- **Backup/arhiva (čitanje):** app čita IDB u malim zasebnim transakcijama po chunk-u (kv vrednosti iz keša / IDB po potrebi; `fotografije` po record-u ili cursor-om), serijalizuje entry i šalje; ne otvara jednu dugu transakciju.
- **Restore/merge (pisanje):** launcher prvo validira ceo `.ekpz` (verify), pa app preuzima entry-je jedan po jedan; svaki chunk/nalog se upisuje u zasebnoj IDB transakciji uz `arhiva_restore_journal_v1` (faza + obrađeni entry/ključevi). Journal + safety backup garantuju rollback-safe: na prekid se na sledećem startu dovrši primena (idempotentno) ili se vrati safety backup; aktivni podaci nisu vidljivi korisniku dok je restore u toku (UI blokiran). Pojedinačni nalog i svaki merge nalog se primenjuju u jednoj transakciji (atomski po nalogu); full replace backup se primenjuje u batch-evima uz journal (vidi `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md`).
- **Rollover brisanje:** plan i svi podaci su već u memoriji keša / zasebno učitani; primena brisanja je jedna IDB readwrite transakcija (kao `doRestoreTx`), što je izvodljivo jer su svi `delete/put` request-i sinhrono postavljeni unutar jedne transakcije; pre brisanja se u istoj transakciji proverava da li su podaci još isti kao u planu (optimistic concurrency).

### 3.4 Memorijski budžet (ciljne vrednosti)

- Launcher: 64 KiB I/O buffer + Deflate stream state (~256 KiB) + manifest/entry metadata; očekivani peak managed < 256 MB za 10.000 naloga / 16 GiB arhive; zabranjeno `File.ReadAllBytes`/`ReadAllText` nad payload-om/arhivom.
- App: jedan payload chunk/entry + jedna fotografija/record odjednom; za 10.000 naloga bez fotografija chunk ≤8 MiB; sa fotografijama pojedinačna fotografija može biti do ~85 MB base64 (ograničenje kamere 64 MB po JPEG-u; manual unos može veći — limit 256 MiB po entry-ju).
- Benchmark streaming probe (Node, 64 KiB chunk) pokazao je da Deflate stream radi ~137–160 MB/s na repetitivnom JSON-u uz RSS rast ograničen (vidi benchmark doc); stvarni .NET test meriće managed/working set u P1/P2 testovima.

---

## 4. Scheduler i rotacija (sažetak)

Detaljna specifikacija: `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md` sekcija 2.

- **Kategorije (konačno):** `daily` keep 30, metadata-only (`photosIncluded:false`); `weekly` keep 4, sa fotografijama; `monthly` keep 12, sa fotografijama; `annual` backup 1× godišnje, puna kopija baze sa fotografijama, 5 godina/expiry (ne count rotacija); `manual` sa fotografijama, nikad se ne rotira; `safety` (pre restore-a) pun sa fotografijama, nikad se ne rotira.
- **Jedan backup po dospelom slotu, bez backfill-a:** na `app-ready`, tick-u, promeni lokalnog datuma ili promeni podešavanja, za svaku kategoriju čiji je tekući slot različit od `lastSlot` i nema validnog fajla za taj slot, napravi **tačno jedan** backup za tekući slot. Propušteni slotovi dok aplikacija nije radila se ne prave retroaktivno; beleže se u state/audit (`missedSlots`, ograničeno) i prikazuju u statusu.
- **Rotacija tek posle validacije:** novi `.ekpz` mora proći finish+verify i indeks/audit; tek tada se računa lista za brisanje u njegovoj kategoriji (sortirano po slotu/createdAt iz manifesta/state-a, ne po mtime), čuva se `keep` najnovijih uključujući novi. Manual/safety/legacy i druge kategorije se ne diraju. Ako novi backup ne uspe/otkaže se → nema brisanja.
- **Idempotentnost:** ako validan fajl za tekući slot već postoji (npr. prekinut state upis), ne pravi se duplikat; state se dopunjava.
- **Slotovi (D-07):** lokalno vreme launcher mašine; daily `YYYY-MM-DD`; weekly ISO-8601 nedelja (`YYYY-Www`, ponedeljak–nedelja); monthly `YYYY-MM`; annual `YYYY`.
- **Legacy i in-page (D-19, D-22):** `Ekspertiza-auto-*.json`, `-manual-*.json`, `-safety-*.json` se ne diraju, ne ulaze u nove kategorije/keep, prikazuju se kao „legacy v5“; in-page `rezervne_kopije` auto se ne izvršava kada je launcher backup aktivan (offline fallback radi kao ranije), rotira samo `kind:'auto'` (manual/import/safety se ne brišu); „Napravi backup sada“ sa launcher-om = launcher `manual` `.ekpz` sa fotografijama, bez launcher-a legacy in-page `manual` bez fotografija (jasno označen); novi restore engine ne kreira `import-*` kopije, postojeći `saveImportedBackup` API ostaje nepromenjen.

---

## 5. Annual rollover (sažetak)

Detaljno: `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md` sekcija 1.

- **Kandidati:** samo nalozi sa `done === true` (po istoj logici kao `buildOrders`: `fin.length > 0 || nalozi_zatvoreni[key]`), čiji je `orderYear < tekuća lokalna godina`; otvoreni i parcijalni nalozi ostaju aktivni (odluke 3, 4). `cekaPrez` je dozvoljen: `done` nalog sa neevidentiranim preuzimanjem se arhivira, a `preuzimanje[key]`/`prez:null` se čuva u bundle-u (D-03a).
- **Godina naloga:** ako su validni `f_d_prijem` i sufiks `broj` (`YY` → 2000+YY za YY<70, inače 1900+YY) i poklapaju se → ta godina; ako se ne poklapaju → `ambiguous` (ostaje aktivan + upozorenje u preview-u); ako samo jedan postoji → taj; inače `vreme` prvog upisa (lokalni datum). Nalog bez `broj` formata / `#id` → ostaje aktivan.
- **Obuhvat arhive (odluka 8):** za svaki arhivirani ključ: ceo `nalozi[key]`, svi `istorija_ekspertiza` snapshot-i sa `broj === key`, `nalozi_zatvoreni[key]`, `preuzimanje[key]`, ceo `fotografije['nalog:'+key]` (sve fotografije). Ništa od podešavanja/drafta/signature ne ulazi u godišnju arhivu.
- **Prvi rollover:** obavezan preview + korisnička potvrda (Q2). **Kasniji rollover-i:** automatski na prvom `app-ready` u novoj godini uz toast/notifikaciju, audit i journal (D-18); ručna akcija „Arhiviraj godinu“ uvek preview+potvrda. Ako korisnik **odbije** preview/potvrdu: nema arhive, nema brisanja, nema IDB izmena; beleži se `rollover-declined`; isti plan se ne ponavlja automatski u istoj sesiji; za prvi rollover ponuda ostaje do potvrde ili eksplicitnog odustajanja.
- **2-phase:** (1) arhiva se streamuje, validira i atomically finalizuje u `<backupDir>/Archives/<YYYY>/` uz launcher journal/indeks/audit; (2) tek posle potvrđenog `archiveSha256`/manifest-a, app u jednoj IDB transakciji briše arhivirane zapise i upisuje `arhiva_indeks_v1`/journal completed. Prekid u bilo kojoj tački je idempotentno oporavljiv; nijedan aktivni zapis se ne briše pre validirane arhive.
- **Arhiva je immutable (D-20):** ako se za godinu naknadno završi još naloga (npr. stari otvoreni nalog), pravi se novi deo arhive (`-p02.ekpz`, `archivePart:2`) u istom `<backupDir>/Archives/<YYYY>/`; postojeći fajl se ne prepisuje. Nalozi vraćeni iz arhive (`restoredKeys`) izuzimaju se iz automatskog ponovnog arhiviranja i vidljivi su u „Vraćeni iz arhive“; „Arhiviraj ponovo“ je eksplicitna akcija.
- **Putanja (D-01):** `<backupDir>/Archives/<YYYY>/Ekspertiza-archive-<YYYY>[-pNN].ekpz`; `<backupDir>` je postojeći podešeni backup folder (default `%LOCALAPPDATA%\EkspertizaBackups` se ne menja); korisnička oznaka `Ekspertiza-Backups/Archives/YYYY` je logički layout.

---

## 6. Restore i merge (sažetak)

Detaljno: `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md` sekcija 3.

- **Režimi:** (a) legacy v5 JSON full restore; (b) `.ekpz` full-backup restore (daily metadata-only / weekly / monthly / annual / manual / safety); (c) pojedinačni nalog iz annual arhive (bilo kog dela `-pNN`); (d) cela annual arhiva — **MERGE** (jedini režim za annual arhivu u v5.4.0; replace iz arhive se ne nudi).
- **Validacija pre izmena:** streaming verify celog fajla (manifest, SHA-256, limiti, semantika, counts) + plan + lista konflikata; ništa se ne menja dok validacija i potvrda ne prođu.
- **Safety backup prvo:** pre svake destruktivne primene pravi se pun `.ekpz` safety backup trenutnog stanja (sa fotografijama), validira se; ako ne uspe → restore se prekida bez izmena.
- **Bez overwrite-a bez potvrde:** MERGE konflikti se prikazuju sa razlozima; podrazumevano **Preskoči** (aktivni podaci netaknuti); „Zameni aktivni arhivskim“ je dostupno samo uz eksplicitnu potvrdu (po konfliktu; „zameni sve“ uz posebnu potvrdu). Arhiva ostaje nepromenjena posle restore-a (D-05). Pojedinačni restore kada `broj` postoji: default bez izmena + upozorenje; overwrite uz posebnu potvrdu; „uvezi kao novi broj“ se ne nudi (D-06).
- **Rollback-safe:** pojedinačni/merge nalog = jedna IDB transakcija po nalogu (atomski); full-backup restore (zamena cele baze) = batch transakcije uz journal + safety backup (prekid → automatski rollback iz safety-ja; merge prekid → nastavak iz arhive prema recovery tabeli); primena se ne nastavlja ako safety nije validan. `photosIncluded:false` (legacy v5 ili `.ekpz` daily metadata-only): `podaci` se zamenjuju, postojeće `fotografije` ostaju netaknute, uz eksplicitno upozorenje u potvrdi; nema opcije brisanja fotografija u v5.4.0 (D-04).
- **Posle restore-a:** rebuild cache-a, `/api/backup/restored` invalidira dnevni auto backup, audit zapis, UI refresh/reload; arhiva ostaje nepromenjena; restored nalozi se evidentiraju u `arhiva_indeks_v1` (`restoredKeys`/`restoredAt`) i izuzimaju iz auto re-rollover-a (D-20).
- **Progres i cancel:** validacija/safety/primena prikazuju fazu i bytes; cancel pre primene potpuno čist; tokom primene cancel je moguć na granici naloga/batch-a uz jasan izveštaj (merge: već primenjeni nalozi ostaju, safety omogućava vraćanje; full backup: prekid pre batch-a ili rollback iz safety-ja).

---

## 7. Integritet i recovery (sažetak)

Detaljno: `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md` sekcija 4.

- Svaki payload entry: SHA-256 raw bajtova + veličine + metoda u manifestu; manifest: `payloadSha256`, `schema`, `counts`; finalni `.ekpz`: `archiveSha256` i `manifestSha256` u launcher indeksu/audit-u i app `arhiva_indeks_v1`.
- Pisanje: temp + `Flush(true)` + ponovna streaming verifikacija temp-a + atomic `File.Move` bez overwrite-a + indeks/audit; journal pre/posle move-a; stale temp cleanup na startu.
- Recovery tabele za: prekid upload-a/entry-ja, prekid finish/verify, crash posle move-a pre indeksa, crash posle arhive pre IDB brisanja, crash tokom IDB brisanja, crash tokom restore batch-eva, neuspeo safety, cancel, missing/corrupt fajl, EXTERNAL mode.
- Audit: `<stateDir>/archive-audit.jsonl` append-only (create/verify/restore/merge/rollover/export/expired-delete/cancel/error), sanitizovan, bez PII.
- Verifikacija na zahtev: dugme „Proveri“ u ARHIVI (full verify streaming, progress+cancel); lista koristi brzi manifest pregled.

---

## 8. UI (bez redizajna, u postojećem stilu)

Konačno (D-17):

1. **Dashboard (Radni nalozi):**
   - podrazumevani prikaz: **tekuća godina — svi nalozi** + **prethodna godina — samo otvoreni** + grupa **„Raniji otvoreni“** (stariji otvoreni) + grupa **„Vraćeni iz arhive“** (restored nalozi iz `restoredKeys`, dok nisu eksplicitno ponovo arhivirani);
   - chip/filter za godinu i status (postojeći filteri ostaju; „Svi“ i dalje dostupan); zatvoreni iz prethodne i starijih godina su u arhivi;
   - **ARHIVA** dugme jasno vidljivo u headeru/nav-u (pored „Novi nalog“/filtera), sa badge-om za istekle arhive; otvara ARHIVA modalni dijalog;
   - pretraga radi u okviru izabranog opsega uz jasan indikator.
2. **ARHIVA dijalog (modal):**
   - lista godina/delova: status (`Aktivna`/`Istekla`/`Permanentna`), broj naloga/dokumenata/fotografija, veličina na disku, raw veličina i ušteda (compressed vs raw), datum kreiranja, lokacija, `archivePart`;
   - pretraga po arhiviranim nalozima (broj, korisnik, model, serijski, godina) iz manifest `orders` summary-ja (bez dekompresije);
   - detalji naloge/arhive: dokumenti (spisak), broj fotografija, datumi, SHA-256/status;
   - akcije: **Izvezi** (kopija fajla), **Proveri** (verify), **Vrati nalog**, **Vrati celu arhivu (MERGE)**; **Arhiviraj godinu** (ručno, preview+potvrda); za EXPIRED: upozorenje + izvoz + **Obriši isteklih** (samo eksplicitno, uz potvrdu + audit); progres i **Otkaži** za arhiviranje/verify/izvoz/restore.
3. **Settings → Podaci:**
   - zadržati postojeće dugmiće; „Napravi backup sada“ = **manual** (sa launcher-om `.ekpz` sa fotografijama, ne rotira se; bez launcher-a legacy in-page manual bez fotografija, jasno označen); „Preuzmi backup“ = legacy v5 JSON (kompatibilnost); `.ekpz` izvoz/export kada je launcher dostupan;
   - backup summary: realno izmerena veličina aktivne baze u IDB, veličina backup foldera po kategorijama (daily/weekly/monthly/annual/manual/safety + arhive), poslednji/sledeći backup po kategoriji, ukupna ušteda kompresije (raw vs kompresovano), broj/veličina arhiva, EXPIRED upozorenja sa prečicom na ARHIVU; broj/veličina `import-*` zapisa;
   - progres i cancel za in-page operacije (manual/offline backup, restore, export).
4. **Launcher UI:**
   - kartica „Automatski backup“: kategorije odvojeno (daily/weekly/monthly/annual + manual/safety ukupno), poslednji/sledeći, veličina foldera, ušteda, upozorenje za EXPIRED; dugme „Otvori arhive/folder“; progress bar + „Otkaži“ za aktivnu operaciju;
   - `BackupSettingsDialog`: brojevi po kategoriji (30/4/12), `retentionYears`/`permanentRetention`, Folder ostaje postojeći; fotografije su fiksirane odlukama (daily false; weekly/monthly/manual/annual/safety true); validacija/atomsko čuvanje kao sada.
5. **Pristupačnost:** postojeći obrasci (`confirmThen`, `showModalSafe`, `toast`, fokus, aria, keyboard); bez novih eksternih biblioteka i bez mreže.

---

## 9. Merenje prostora i fail-safe (sažetak)

- **Merenja:** launcher meri stvarne `FileInfo.Length` fajlove po kategoriji/folderu + slobodan prostor diska; manifest daje tačne `size`/`compressedSize` po entry-ju i ukupno; app meri realnu veličinu kv/photo zapisa pri izvozu/arhiviranju (dužina JSON-a po zapisu + `d` base64 dužina) i upisuje u `arhiva_indeks_v1`/manifest counts; UI prikazuje „na disku“ (arhive/backup) odvojeno od „u bazi (IDB)“ i uštedu `raw - compressed` (bez tvrdnje o uštedi pre commit-a).
- **Preflight:** pre svakog pisanja/restore-a provera slobodnog prostora (temp + final + rezerva 128 MiB+, konfigurabilno); ako nema mesta → `disk_full`/`insufficient_space` pre bilo kakvog brisanja; IDB kvota pre restore-a/uvećanja → abort pre izmena.
- **Zabranjeno:** brisanje starih backup-a/arhiva da bi se napravio novi; rotacija se dešava jedino posle uspešne validacije novog fajla; EXPIRED i permanent se nikad ne brišu automatski.
- **Projekcija 1/5/10 godina:** `SPACE-PROJECTION-v5.4.0.md` — uključuje finalnu politiku: daily 30 metadata-only, weekly 4 sa fotografijama, monthly 12 sa fotografijama, `annual` backup (sa fotografijama, 5 godina/expiry) i annual archive (5 godina/expiry); manual/safety van redovnog totala (svaki ≈ godišnja arhiva).

---

## 10. Kompatibilnost, migracija, release

1. **v5 JSON:** ostaje čitljiv/restore-ovan; legacy izvoz ostaje; `.ekpz` je novi format koji v5.3.1 ne čita (dokumentovati u UI/README). Legacy `.json` fajlovi se ne diraju dok ih korisnik svesno ne konvertuje/ukloni.
2. **IndexedDB:** `ekspertiza-v5` v1, 3 store-a, bez version bump-a; novi kv ključevi `arhiva_*` aditivni; `ui/migration.js`/`MigrationService.cs`/`importMigrationStores` ostaju kompatibilni; arhivski fajlovi su na disku van IDB.
3. **Settings/state:** postojeći `backup-settings.json`/`backup-state.json` ostaju čitljivi; nova polja se dodaju sa defaultima; staro `keep`/`includePhotos` se mapira na daily/weekly prema migraciji; nepoznata polja se ne brišu bez potrebe; backup folder i legacy fajlovi se ne menjaju automatski.
4. **Prvi start v5.4.0:** nema automatskog brisanja/prepravke ni IDB ni fajlova; novi `.ekpz` backup-i počinju po scheduler-u; prvi rollover (ako ima kandidata) ide kroz preview+potvrdu (Q2); kasniji automatski uz notifikaciju (D-18).
5. **Rollback na v5.3.1:** stari klijent ne vidi arhivirane naloge (arhive su `.ekpz`); launcher rollback vraća samo app fajlove, ne korisničke podatke; aktivni podaci ostaju u IDB ono što nije arhivirano. Zato release/rollback politika mora biti svesna ovoga.
6. **sw.js / release allowlista:** dodati nove `storage/archives.js`/`ui/archives.js` u `sw.js` ASSETS i bumpovati cache; `release-lib.mjs` `APP_DIRS` automatski uključuje `ui/`, `storage/`; launcher C# fajl dodati u build; dokumenti iz `docs/` nisu deo app paketa. Verzija/commit/tag/release tek u odobrenoj release fazi iz `-release` po `RELEASE-POLICY.md`.
7. **Golden/testovi:** postojeći 113 testova + 16/16 golden + fixture determinizam moraju ostati zeleni; `HIST_MAX` promena (D-11) testira se odvojeno; novi testovi u `tests/phase5/*` sa sintetikom.
8. **In-page vs launcher konkurencija (D-19):** kad je launcher backup servis aktivan (token + appReady + backupAvailable), in-page automatski `autoBackup` se ne izvršava; launcher je jedini scheduled mehanizam (ako je automatski backup u launcher-u isključen, nema automatskog backup-a; ručni radi); in-page `rezervne_kopije` ostaje za legacy/offline i ne rotira manual/import/safety; u external/browser režimu in-page auto radi kao offline fallback.

---

## 11. Rizici (sažeto; detaljno u decisions dokumentu)

| ID | Rizik | Ublažavanje |
| --- | --- | --- |
| R-01 | Gubitak podataka pri rollover-u (brisanje pre validne arhive) | 2-phase, journal, `planHash`, validacija temp-a pre move-a, brisanje u jednoj IDB tx, recovery/IDB abort testovi |
| R-02 | Neuspeo / polupani restore ili prekid usred primene | safety backup pre svake destrukcije, restore journal, batch tx/rollback, blokirajući recovery ekran |
| R-03 | MERGE konflikti slučajno pregaze aktivne podatke | default Preskoči, overwrite samo uz eksplicitnu potvrdu, safety, testovi |
| R-04 | Restored nalog ponovo arhiviran / duplirani delovi | `restoredKeys` izuzeti iz auto re-rollover-a, immutable delovi `-p02`, eksplicitno „Arhiviraj ponovo“ |
| R-05 | Zip bomba / path traversal / malformed ZIP | limiti (entry 256 MiB, ukupno 16 GiB, 50k entry-ja, ratio guard), allowlist, streaming validacija, zlonamerni test vektori |
| R-06 | Memorija prekoračena (10k naloga, velike fotografije, >50k istorija) | chunking 8 MiB, photo delovi, hard limit, streaming, .NET/JS bounded-memory testovi; napomena: jedan kv zapis `istorija_ekspertiza` i dalje u memoriji app-a |
| R-07 | Disk full / IndexedDB kvota | preflight pre izmena (uključujući rezervu 128 MiB+), fail-closed bez brisanja starih backup-a, journal/rollback |
| R-08 | Rast prostora (weekly 4 + monthly 12 + annual backup + annual archive + manual/safety bez rotacije) | realna merenja/ušteda u UI, projekcija, preflight, upozorenja; dedup van obima |
| R-09 | Performanse istorije >50.000 (bez tihog trim-a) | upozorenje na 45k/50k, arhiviranje po godini, chunking, 50k+ testovi i merenja; bez automatskog gubitka |
| R-10 | Stari v5.3.1 klijent ne čita `.ekpz`; rollback na stariju verziju | legacy v5 JSON izvoz/restore ostaje; dokumentacija; release/rollback politika |
| R-11 | Legacy/in-page duplikacija i `import-*` rast prostora | D-19 (in-page auto isključen kada launcher aktivan; rotira samo `auto`), D-22 (novi engine ne kreira import kopije), prikaz veličine u summary-ju |
| R-12 | Arhiva missing/corrupt (spoljno brisanje/kvar diska) | indeks/audit + SHA anchors, status `missing`/`corrupt`, upozorenje; export; nikad ne brisati aktivne podatke bez validne arhive |
| R-13 | Konkurentne operacije (dve kartice, kamera, auto backup) | launcher single-flight, page lease, IDB queue, kamera suspend, journal |
| R-14 | Curenje PII/tajni (manifest, log, audit, testovi) | minimalni manifest summary bez email/telefona/adrese, sanitizacija, audit bez PII, sintetički testovi |
| R-15 | Buduća promena formata / Zstd-Brotli | schema verzionisanje, odbijanje nepoznatih schema/metoda; D-15 fiksiran |
| R-16 | Test flake / launcher single-instance | sekvencijalni launcher testovi, izolovani portovi/temp folderi, sintetički fixture-i |
| R-17 | .NET `ZipArchive` Optimal ≈1,5% veći izlaz od Node zlib-6 na 10k JSON | prihvaćeno kao ekvivalent „Optimal“/≈6 u schema 1; `.NET` benchmark potvrđuje odnose i 100% SHA round-trip |
| R-18 | In-page legacy „Napravi backup sada“ bez fotografija u offline režimu vs odluka 7 | jasno označen legacy/offline (D-19); launcher manual ima fotografije; testovi prate finalnu politiku |

---

## 12. Plan implementacije po fazama (P1–P6; implementacija čeka posebno odobrenje)

| Faza | Obim | Glavni artefakti | Izlazna kapija (gate) |
| --- | --- | --- | --- |
| **P1 — Format & streaming primitive** (oko 6–9 dana) | Implementirati `.ekpz` ZIP writer/reader + manifest schema 1 + limiti + streaming SHA/verify (Deflate Optimal + Store fallback); app streaming iterator (kv chunk / photo batch / order shard); .NET benchmark harness u testovima; test vektori (uključujući zlonamerne ZIP-ove); bez UI/scheduler/rollover-a | `launcher/ArchiveService.cs`, izmene `BackupService.cs` (zajednički lock/journal), `js/storage.js` streaming API, `tests/phase5/ekpz-format.test.mjs`, `tests/phase5/bench` | svi format/limit/roundtrip/bounded-memory testovi; .NET benchmark potvrđuje D-15; postojeći testovi zeleni |
| **P2 — Kompresovani backup-i, kategorije, prostor, UI** (10–14 dana) | `.ekpz` za daily (metadata-only), weekly/monthly/manual/safety/annual (sa fotografijama po D-09); scheduler jedan po slotu bez backfill-a (slotovi D-07); rotacija po kategoriji tek posle validacije; annual backup + expiry; realno merenje/ušteda; preflight prostora; loopback API streaming entry; progress/cancel u app/launcher UI; Settings summary; legacy `.json` netaknut; in-page auto suspenzija kad je launcher aktivan, in-page retention fix (samo `auto`), manual tok (D-19/D-22); `x.bat` disable (D-13) | `BackupService.cs`/`ArchiveService.cs`, `LauncherApp.cs`, `ui/backup-agent.js`, `storage/archives.js`, `storage/backups.js`, `ui/settings.js`, `ui/downloads.js`, `index.html`, `sw.js` | scheduler/rotacija/kompresija/space/cancel/in-page-concurrency testovi; legacy v5 restore i 113 testova + golden zeleni |
| **P3 — Annual archive, rollover, ARHIVA UI** (10–15 dana) | `orderYear`/status pravila (D-03a uključen); plan/planHash; prvi rollover preview+potvrda, kasniji auto + notifikacija, odbijeni rollover bez izmena (Q2/D-18); order shards + photo delovi; 2-phase commit + journal/recovery; immutable `-p02` delovi i restored nalozi (D-20); `HIST_MAX` tihi trim uklonjen + upozorenje 45k/50k (D-11); arhivski indeks/audit; dashboard godišnji filter + „Vraćeni iz arhive“; ARHIVA modal (lista/pretraga/detalji/izvoz/verify/progress/cancel); EXPIRED prikaz (brisanje u P5) | `orders/*` pravila, `storage/archives.js`, `ui/archives.js`, `ui/dashboard.js`, `index.html`, `ux.css`, `ArchiveService.cs`, `LauncherApp.cs` | rollover testovi 0/1/100/1k/10k, prekidi u svakoj tački, idempotentnost, odbijanje, više delova, 50k+ istorija, UI CDP testovi; ostali testovi zeleni |
| **P4 — Restore & merge engine** (8–12 dana) | Legacy v5 JSON streaming i `.ekpz` full restore; single-order restore (konflikt D-06); annual MERGE (default, konflikt lista/eksplicitni overwrite, bez replace-a — D-05); safety backup pre svake destrukcije; restore journal + rollback/recovery; `photosIncluded:false` ostavlja fotografije (D-04); novi engine ne kreira `import-*` (D-22); UI potvrde/progress/cancel | `storage/archives.js`, `storage/backups.js`, `js/storage.js`, `ArchiveService.cs`, `ui/archives.js`, `ui/dashboard.js` | restore/merge/conflict/safety/rollback/crash testovi; API auth/path testovi; 113+golden zeleni |
| **P5 — 5-godišnja politika, EXPIRED, audit** (4–6 dana) | Expiry računanje 1.1.(Y+retentionYears+1), default 5 (D-16); statusi active/expired/permanent (annual archive + annual backup); upozorenja u dashboard/ARHIVA/Settings/launcher; izvoz; eksplicitno brisanje + audit (uključujući permanent samo uz potvrdu); `permanentRetention`; settings UI | `ArchiveService.cs`, `ui/archives.js`, `storage/archives.js`, `LauncherApp.cs`, `index.html` | expiry/audit/no-auto-delete/permanent/export testovi; UI testovi; regresija |
| **P6 — Integracija, dokumentacija, release priprema** (5–8 dana, tek na odobrenje) | Kompletna regresija, performance 10k/50k, dokumentacija, verzija 5.4.0, `sw.js`, README/help, release iz `-release` po `RELEASE-POLICY.md` | svi + `version.json`, `LauncherVersion`, `sw.js`, dokumentacija | 113+novi testovi, golden 16/16, fixture determinizam; odobrenje za commit/tag/release |

Napomena: D-11 (`HIST_MAX`) implementira se u P3 (ili ranije u P2 kao nezavisna popravka); procena ukupno P1–P5 ostaje **~38–56 inženjerskih dana** (uključujući testove/iteracije); nema otvorenih odluka.

---

## 13. Test matrica (sažetak; detaljno u `TEST-MATRIX-v5.4.0.md`)

Obavezne grupe:
1. Format/kontejner: ZIP/manifest schema, roundtrip lossless (JSON/JPEG/PNG/PDF/DOCX/XLSX/Unicode/duplikati/oštećeni/truncated), zip bomb/path traversal/encryption/duplicate names/limits, manifest tamper/missing/hash mismatch, ZIP64, .NET 4.8 ZIP/Deflate round-trip.
2. Streaming/memorija: 10k/50k+ snapshot, velike fotografije, chunking, cancel u svakoj fazi, temp cleanup, bounded memory (.NET/JS).
3. Scheduler/rotacija: daily 30 metadata-only, weekly 4 sa fotografijama, monthly 12 sa fotografijama, annual backup sa fotografijama/5 godina, manual/safety bez rotacije, jedan po slotu, missed slots bez backfill-a, edge keep=1/duplikati/readonly/disk full, legacy netaknut, idempotentnost, in-page/launcher konkurencija.
4. Annual archive/rollover: 0/1/100/1.000/10.000 naloga, `done` vs otvoreni/parcijalni (`revers`, ekspertiza bez zaključka, opravdana bez `od`, ručno zatvoren, konflikt/poništeno, `cekaPrez`, `#id`/bez `broja`), cross-year, ambiguous godina, sve fotografije/bez fotografija/orphan, prekid u svakoj tački + retry/recovery, planHash race, prvi rollover potvrda, kasniji auto, odbijanje rollover-a, više delova arhive (`-p02`), restored izuzet.
5. Restore/merge: legacy v5 (golden), `.ekpz` full backup, daily metadata-only `photosIncluded:false` (fotografije ostaju), single-order (konflikt D-06), full archive MERGE bez/sa konfliktima (default skip/eksplicitni overwrite), safety backup failure→abort, rollback, crash/recovery, dva taba/dupli klik, API auth/path/traversal, bez `import-*` kopija.
6. Prostor/expired: realne veličine/ušteda, preflight disk full bez brisanja, IDB kvota, expiry formula, permanent, EXPIRED upozorenje/izvoz/eksplicitno brisanje+audit, nema auto-brisanja.
7. UI: dashboard godišnji prikaz + „Vraćeni iz arhive“, ARHIVA ulaz/modal/lista/pretraga/detalji/izvoz/verify/restore, Settings summary, launcher kartica/dijalog, progress/cancel, accessibility.
8. Regresija: postojećih 113 testova + golden 16/16 + fixture determinizam + migracija + release/staging.

---

## 14. Status odobrenja i sledeći korak

- Arhitektura i sve odluke su **odobreni i usaglašeni** (Phase 1 završen).
- U ovom koraku nije menjan produkcijski kod; nema commita, taga, push-a, release-a ni instalacije.
- **Sledeći korak:** sačekati posebno odobrenje korisnika za početak implementacije **P1**. Tek nakon tog odobrenja počinje kodiranje; commit/tag/push/Release i dalje zahtevaju posebno odobrenje u skladu sa `RELEASE-POLICY.md`.
