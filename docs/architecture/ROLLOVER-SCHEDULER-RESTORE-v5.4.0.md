# ROLLOVER, SCHEDULER, RESTORE & RECOVERY — PHASE 1 SPECIFICATION (v5.4.0)

Status: **USAGLAŠENO — odluke ugrađene; implementacija čeka posebno odobrenje P1**
Datum: 2026-12-26
Povezani dokumenti: `EKPZ-FORMAT-SPEC-v1.md`, `PHASE1-ARCHITECTURE-v5.4.0.md`, `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md`, `SPACE-PROJECTION-v5.4.0.md`, `TEST-MATRIX-v5.4.0.md`.

Sve odluke (Q1–Q17, D-01…D-22) su konačne i ugrađene u ovu specifikaciju. Nema otvorenih politika.

---

## 1. Godišnji rollover (annual archive)

### 1.1 Definicije

- **`C`** = tekuća lokalna kalendarska godina launcher mašine u trenutku pokretanja.
- **`orderYear(order)`** = godina kojoj nalog pripada (deterministička funkcija, vidi 1.2).
- **`done(order)`** = `fin.length > 0 || closed`, gde je `fin` lista završenih dokumenata (`FINISH_DOCS` čiji je `docDone`, nije `ponisteno`, i konfliktne odluke su razrešene u korist novije — ista logika kao `buildOrders()` u `ui/dashboard.js`), a `closed = !!nalozi_zatvoreni[key]`.
- **`parcijalan/otvoren`** = `!done(order)`: revers bez ekspertize, ekspertiza/izveštaj bez zaključka, opravdana bez `od`, konflikt/poništeno bez završnog dokumenta, samo `nalozi` bez dokumenata, ili `#id` history bez `nalozi`.
- **`cekaPrez`** = `done && revers postoji && !preuzimanje[key]?.ok` (u `buildOrders` polje `cekaPrez`). Nalog je `done`; po D-03a `cekaPrez` **ne blokira** arhiviranje: `preuzimanje[key]` se arhivira zajedno sa nalogom (ili `prez:null` ako zapis ne postoji), a restore vraća isto stanje.
- **Arhivirani ključ** = `key` naloga (`broj`) koji ulazi u godišnju arhivu.

### 1.2 `orderYear` algoritam (deterministički)

Ulazi: `broj`, `f_d_prijem`, `vreme` (order/nalog), po potrebi prvi history snapshot za taj `broj` (ako `nalozi[key]` ne postoji).

1. Parsiraj `f_d_prijem` strogo kao `dd.mm.yyyy.`; ako je validan datum sa godinom u `[1990, 2100]`, kandidat `Yprijem`.
2. Parsiraj sufiks `broj` po regexu `^(\d+)-(\d{2})$`; kandidat `Ybroj`: za `YY < 70` → `2000 + YY`, inače `1900 + YY` (npr. `-24` → 2024, `-26` → 2026; `-99` → 1999).
3. Kandidat `Yvreme`: lokalna godina iz `vreme` (ISO UTC konvertovan u lokalno vreme) za `nalozi[key].vreme`, inače iz prvog history snapshot-a.
4. Pravila:
   - ako `Yprijem` i `Ybroj` postoje i jednaki → `orderYear = Yprijem`;
   - ako oba postoje i različiti → **ambiguous** (nalog se NE arhivira automatski; prikazuje se u preview-u sa oba kandidata);
   - ako postoji samo `Yprijem` → `Yprijem`;
   - ako postoji samo `Ybroj` → `Ybroj`;
   - ako nijedan ne postoji → `Yvreme`;
   - ako je `key` bez `-YY` formata (`#id`, prazan, neobičan) → **ambiguous / ne arhivira se**.
5. Ako je nalog iz `istorija_ekspertiza` bez `nalozi[key]` zapisa: koristi `f.f_d_prijem` iz najnovijeg snapshot-a za `f_d_prijem` i `vreme`; ako su kandidati konzistentni i `done` po toj istoriji, sme biti kandidat; ako nije moguće pouzdano utvrditi → ambiguous, ostaje aktivan.

> Napomena: pravilo za `YY` (pivot 70) je konačno za v5.4.0. Testirati granične slučajeve (`1-24`, `1-99`, `1-00`, `-69`/`-70`, prelaz veka).

### 1.3 Ko se arhivira

Kandidat za arhiviranje u godini `Y` (pri rollover-u koji se izvršava u godini `C > Y`):

- nalog je `done` po 1.1 (odluka 3);
- `orderYear(order) === Y` i `Y < C` (dakle zatvoreni nalozi iz prethodnih godina; otvoreni/parcijalni i ambiguous ostaju aktivni — odluka 4);
- ključ naloga zadovoljava `^\d+-\d{2}$`.

**Obuhvat po arhiviranom ključu (odluka 8):**
1. `nalozi[key]` — ceo objekat (ili `null` ako ne postoji);
2. svi elementi `istorija_ekspertiza` sa `broj === key` — svi snapshot-i, u originalnom redosledu, uključujući starije verzije, `ponisteno` zapise i dokumente koji nisu `done`;
3. `nalozi_zatvoreni[key]` (ako postoji);
4. `preuzimanje[key]` (ako postoji);
5. `fotografije['nalog:' + key]` — ceo record sa svim `Photo` objektima (ako postoji; prazan niz se čuva ako record postoji).

**Ne arhivira se (ostaje u aktivnim podacima):**
- svi otvoreni/parcijalni nalazi (uključujući starije od prethodne godine) i `ambiguous`;
- `istorija_ekspertiza` snapshot-i koji nemaju `broj` ili imaju `#id`/ključ koji nije kandidat;
- `fotografije['nacrt']` i svi photo record-i čiji ključ nije `nalog:<arhiviraniKey>`;
- orphan mape (`nalozi_zatvoreni`/`preuzimanje` ključevi koji nisu arhivirani);
- `draft_v3`, `doc`, podesavanja (`ekspertiza_podesavanja_servisa`), `potpisi`, `custom_templates`, `tpl_use`, `aktivni_serviser`, `prodavci_*`, `setup_done`, `zadnji_br`, `zadnji_br_god`, `v5_last_auto_backup`;
- `rezervne_kopije` (backup store se nikada ne arhivira).

Ako za godinu `Y` nema kandidata: **ne pravi se prazna arhiva**; u indeks/audit se može zabeležiti da je godina pregledana (`checkedEmptyYears`), bez kreiranja fajla. Test 0 naloga mora potvrditi.

Ako arhiva za `Y` već postoji (validna):
- arhiva je immutable; za nove `done` naloge te godine pravi se **novi deo** `Ekspertiza-archive-YYYY-pNN.ekpz` (`archivePart: 2, 3, …`) u istom folderu (D-20);
- ako su svi kandidati već prisutni u postojećim delovima (isti `key` i isti sadržaj-hash), ne pravi se novi deo; eventualno se dovrši brisanje iz aktivnih podataka ako je prethodni rollover bio prekinut.
- Nalozi evidentirani kao `restoredKeys` u `arhiva_indeks_v1` (vraćeni iz arhive) **ne ulaze u automatsko ponovno arhiviranje**; mogu se arhivirati samo eksplicitnom akcijom „Arhiviraj ponovo“ (novi deo `-pNN`, uz preview/potvrdu i audit); originalni deo se ne menja.

### 1.4 Trigger i potvrda

- **Prvi rollover:** obavezan **preview + korisnička potvrda** (Q2). Pokreće se na prvom `app-ready` u novoj godini ako je `arhiva_indeks_v1`/politika još bez potvrđenog rollover-a (`lastConfirmedRolloverYear` nedefinisan), ili na eksplicitnu akciju „Arhiviraj godinu“.
- **Kasniji rollover-i (D-18):** na prvom `app-ready` u novoj godini **automatski** se pokreće plan i izvršenje za `done` naloge starijih godina, uz toast/notifikaciju, `rollover-started`/`rollover-completed` audit i journal (bez blokirajućeg modala).
- **Ručna akcija:** „Arhiviraj godinu“ u ARHIVA dijalogu uvek prikazuje preview (za izabranu godinu ili sve zatvorene starije godine) i traži potvrdu, bez obzira na automatski tok.
- **Odbijen rollover:** ako korisnik odbije preview ili potvrdu (dugme „Otkaži“/Esc/„Ne“):
  - ne pravi se arhiva, ne briše se ništa iz IDB-a, ne upisuje se `arhiva_journal_v1` (ili se uklanja eventualni pripremljeni plan);
  - beleži se `rollover-declined` u audit/state (`lastPromptYear = Y`, `declinedAt`) i UI vraća prethodno stanje bez greške;
  - automatski tok ne ponavlja isti plan u istoj sesiji; za **prvi** rollover ponuda ostaje dostupna do potvrde ili eksplicitnog odustajanja (npr. „Ne sada“ u ARHIVI); za **kasniji** automatski rollover, odbijanje se beleži, a ponovni automatski pokušaj sledi na sledećem startu/novoj sesiji ili ručnom akcijom — bez prisilnog ponavljanja u istoj sesiji;
  - ako automatski rollover padne zbog tehničke greške (ne korisničkog odbijanja), aktivni podaci ostaju netaknuti; audit `rollover-failed`; retry na sledećem `app-ready` ili ručno.
- Preview modal MORA prikazati:
  - godine/naloge koji će biti arhivirani (broj naloga, dokumenata, fotografija, procenjena raw veličina iz plana; tačna veličina arhive posle kompresije se vidi u rezultatu);
  - naloge koji ostaju aktivni: otvoreni/parcijalni (broj), raniji otvoreni, ambiguous (lista ključeva + razlog), restored (`restoredKeys` — izuzeti);
  - odredišnu putanju (`<backupDir>/Archives/<YYYY>/`), upozorenje da se arhivirani podaci uklanjaju iz aktivne baze tek posle validacije arhive;
  - dugmad „Potvrdi arhiviranje“ i „Otkaži“; ako nema kandidata → informacija i dugme „U redu“.
- Preview/plan se računa bez izmena podataka; potvrda se pamti za taj `planHash` (journal `confirmed:true`), da recovery posle crash-a može dovršiti započeti potvrđeni rollover.

### 1.5 Plan i `planHash`

Plan (u app-u, snimljen u kv `arhiva_journal_v1`):

```json
{
  "schema": 1,
  "phase": "planned",
  "year": 2025,
  "planHash": "sha256hex",
  "confirmed": true,
  "createdAt": "2026-01-01T00:05:00.000Z",
  "orders": [
    { "key": "12-25", "orderYear": 2025, "orderPresent": true, "closed": false,
      "historyIds": [3410000000123, 3410000000456], "historyCount": 2,
      "prez": true, "photoKey": "nalog:12-25", "photoRecordPresent": true, "photoCount": 1 }
  ],
  "leftActive": { "open": 3, "ambiguous": ["40-25"], "olderOpen": ["7-24"] },
  "counts": { "orders": 1, "historySnapshots": 2, "photos": 1, "photoRecords": 1 },
  "rawBytesEstimate": 123456
}
```

- `planHash = SHA-256(canonical JSON od {year, orders: [... sortirano po key sa historyIds sortirano po id, photoKey, photoCount, ...]})`. Kanonski JSON: fiksni redosled polja, bez whitespace-a, UTF-8.
- Plan se računa iz istih podataka koje će app streamovati u arhivu. Pre primene brisanja (faza 2) app ponovo računa `planHash` iz trenutnih podataka; ako nije jednak → abort bez brisanja, poruka „Podaci su izmenjeni u međuvremenu; pokrenite arhiviranje ponovo“.
- `rawBytesEstimate` = suma dužina JSON stringova arhiviranih zapisa (za preview/pregled); tačan `raw` i `compressed` dolaze iz manifesta/launchera.

### 1.6 Redosled izvršenja (2-phase)

Učesnici: **App** (IDB podaci, plan, brisanje), **Launcher** (fajl, ZIP, validacija, indeks/audit, journal), **UI** (progress/cancel).

**Faza 0 — priprema**
1. UI blokira druge backup/restore/rollover operacije; launcher single-flight lock; kamera suspend (`EkspertizaCamera.suspend('rollover')`) i release target-a; `EkspertizaDB.flush()` (svi pending upisi završeni); provera da nema aktivnog upload-a.
2. App računa plan (1.5); ako nema kandidata → kraj sa info porukom (bez fajla).
3. Preview + potvrda (1.4); ako otkazano → kraj bez izmena.
4. Upis kv `arhiva_journal_v1` = `{schema:1, phase:'planned', confirmed:true, year, planHash, orders, counts, createdAt}` (atomic `setLocals`).
5. Launcher `POST /api/archive/begin`: `{op:'rollover', scope:'annual-archive', category:'annual-archive', year, planHash, counts}`.
   - Launcher proverava lock, folder (`<backupDir>/Archives/<YYYY>/`), kreira ga ako treba, preflight slobodnog prostora (procena: rawBytesEstimate × faktor + rezerva; ako nema mesta → `disk_full` pre bilo kakvog upisa/brisanja), kreira temp fajl i launcher journal (`archive-op-journal.json`) sa `{operationId, op:'rollover', year, planHash, tempPath, finalName, phase:'writing'}`.
   - Odgovor `{operationId, finalName}`.

**Faza 1 — kreiranje i validacija arhive**
6. App streamuje entry-je preko `POST /api/archive/entry` (svaki sa `Content-Length`, raw JSON):
   - `payload/format.json` (`scope:"annual-archive"`, `year`, `photosIncluded:true`);
   - order shard-ovi `payload/orders/NNNN.json` (po pravilima iz EKPZ spec 3.3; 250 naloga ili 8 MiB po shard-u; fotografije inline ako staju, inače eksterni `payload/photos/NNNN.json` po potvrdi);
   - eksterni photo delovi po potrebi;
   - kontrolni `POST /api/archive/meta?name=orders-index` sa manifest `orders` summary listom (bez PII polja iznad minimuma).
   - Launcher za svaki entry: validira path allowlist, streamuje u ZIP (Deflate/Store), računa SHA-256 i veličine, proverava limite, upisuje u launcher journal listu entry-ja;cancel provera u svakom 64 KiB.
7. `POST /api/archive/finish` `{operationId}`:
   - launcher generiše `archive-manifest.json` (schema 1, counts iz manifesta/entry-ja, retention, `entries` sortirane, `integrity.payloadSha256`), upisuje ga kao poslednji entry;
   - zatvara ZIP; `Flush(true)`;
   - **streaming verifikacija temp fajla**: ponovo otvara temp, proverava manifest/limite/sve SHA-256/veličine/metode + semantiku (order shard ↔ orders-index ↔ counts ↔ photo delovi), bez upisa u IDB;
   - ako verifikacija ne prođe → briše temp, journal cleanup, vraća `invalid_archive`/`verify_failed`; app briše `arhiva_journal_v1`, aktivni podaci netaknuti;
   - ako prođe → `File.Move(temp, final)` bez overwrite-a (ako final već postoji → greška/`exists`; ne prepisivati);
   - računa `archiveSha256` i `manifestSha256`;
   - upisuje launcher `archive-index.json` (zapis arhive: year, part, file, relativePath, size, archiveSha256, manifestSha256, createdAt, planHash, counts, retention, status, ordersSummary? — summary je u manifestu, indeks može sadržati counts + putanju), `backup-state.json` (`lastRollover`/category state), `archive-audit.jsonl` (`event:'archive-created'`, bez PII), briše/označava launcher journal `committed`;
   - odgovor `{ok:true, archiveId, fileName, relativePath, size, archiveSha256, manifestSha256, counts}`.
8. Ako bilo koji korak 6–7 ne uspe ili je otkazan: launcher briše temp, čisti launcher journal; app briše `arhiva_journal_v1` (ili upisuje `failed` audit? journal cleanup); aktivni podaci netaknuti; UI prikazuje grešku/otkazano. Retry kreće od faze 0 (novi operationId).

**Faza 2 — primena brisanja u IndexedDB (tek posle potvrde arhive)**
9. App proverava da su `receipt.counts` i `planHash` saglasni sa planom; upisuje `arhiva_journal_v1.phase = 'archive_committed'` i `receipt` (uključujući `archiveId`, `fileName`, `size`, `archiveSha256`, `manifestSha256`).
10. App otvara **jednu** IDB readwrite transakciju nad `podaci` + `fotografije`:
    - učitava potrebne kv zapise i photo record-e u okviru transakcije i ponovo računa/upoređuje `planHash` (svi arhivirani zapisi moraju biti identični planu; ako nisu → abort transakcije, journal ostaje `archive_committed`, ali se NE briše; UI prikazuje „podaci izmenjeni“ i nudi ponovni plan — arhiva ostaje validna);
    - briše iz `nalozi` sve ključeve iz plana;
    - briše iz `istorija_ekspertiza` sve snapshot-e iz plana (po `id`/identitetu; preostali zadržavaju redosled);
    - briše iz `nalozi_zatvoreni` i `preuzimanje` ključeve iz plana;
    - briše iz `fotografije` ključeve `nalog:<key>` za arhivirane naloge (ako postoje);
    - upisuje `arhiva_indeks_v1` (dodaje zapis arhive: `year`, `part`, `fileName`, `relativePath`, `archiveId`, `planHash`, `archiveSha256`, `manifestSha256`, `size`, `createdAt`, `counts`, `retention`, `status`, `restoredKeys:[]`);
    - upisuje `arhiva_journal_v1.phase = 'completed'` u istoj transakciji (`completedAt`); cleanup (brisanje ključa) u koraku 12;
    - commit transakcije (`txDone`).
11. Posle commit-a: rebuild in-memory kv cache-a i photo cache-a na isti način kao `doRestoreTx` (uključujući optimistic write-ove koji su eventualno stigli — tokom rollover-a UI je blokiran pa ne bi trebalo da ih bude; pravilo ipak primeniti), `dirty=true`, `changeSeq++`, `EkspertizaDB.flush()`.
12. Obriši `arhiva_journal_v1` (kv delete) i launcher obaveštenje/cleanup (`/api/archive/rollover-complete` ili sl.); audit `rollover-completed` u launcher-u; UI refresh (dashboard filter, ARHIVA lista, summary) i toast „Arhiva YYYY je napravljena (N naloga, M fotografija)“; kamera resume.

### 1.7 Journal stanja i recovery

**Lokacije:**
- app kv `arhiva_journal_v1` (faze: `planned`, `archive_committed`, `completed`);
- launcher `<stateDir>/archive-op-journal.json` (aktivna operacija pisanja: `{operationId, op, scope, year, planHash, tempPath, finalPath, finalName, phase:'writing'|'verifying'|'committed', entries:[...], createdAt}`) — zamenjuje/upotpunjuje postojeći upload journal; mora biti atomic (`WriteAllTextAtomic`);
- launcher `archive-index.json` + `archive-audit.jsonl` (autoritativni registar);
- temp fajlovi: `<finalPath>.part` (ili `.ekspertiza-archive-<operationId>.part` u istom folderu) + eventualni `.ekpz-tmp-<operationId>` folder; cleanup na startu i posle greške.

**Recovery na startu (app init pre render-a / pre scheduler-a):**

| Stanje | Šta je moguće | Postupak |
| --- | --- | --- |
| Nema journal-a, launcher ima `writing` temp | prekinuto pisanje pre finish | launcher na startu briše temp + launcher journal (`phase:'writing'`), audit `operation-abandoned`; nema uticaja na podatke |
| Launcher journal `committed` postoji, final validan, app journal `planned` | arhiva je napravljena, receipt nije stigao do app-a (pad posle finish pre koraka 9) | app preko API-ja traži arhivu po `year`/`planHash`; ako final prolazi verify i `planHash` odgovara → tretira kao `archive_committed` sa receipt-om i nastavlja od koraka 10 (samo ako je `confirmed:true` u journal-u; inače čeka korisnika) |
| Launcher journal `committed`/nema ga, ali app journal `planned` i nema arhive | prekid pre finish-a | app briše journal; aktivni podaci ostaju; retry moguć |
| App journal `archive_committed`, arhiva postoji i validna | pad pre/tokom IDB brisanja | pokreni korak 10 ponovo (idempotentno: ako su zapisi već obrisani, transakcija samo dopuni indeks/journal; provera `planHash` treba da prepozna „već primenjeno“: ako su svi arhivirani zapisi odsutni i indeks već sadrži arhivu → samo cleanup) |
| App journal `archive_committed`, arhiva nedostaje/nevalidna | teoretski nemoguće u normalnom radu (brisanje ide tek posle validacije); spoljno brisanje/korupcija | NE brisati ništa; prikazati blokirajuće upozorenje „Arhiva za YYYY nedostaje/nevalidna — podaci nisu obrisani“; ako su podaci već delimično obrisani (ne bi trebalo), ponuditi ručni oporavak iz drugog backup-a; audit error |
| App journal `completed` | cleanup nije završen | obriši journal, osigurati indeks zapis, audit; bez ponovnog brisanja |
| Launcher journal `committed` ali final nevalidan | korupcija posle move-a pre indeksa? (move je posle verify, ali disk može pokvariti) | final preimenovati u `.invalid-<stamp>` ili obrisati (temp fajl nije registrovan kao validna arhiva), audit error, cleanup journal; app journal ako postoji `planned` se briše; ako `archive_committed` → ne brisati podatke, prijaviti |
| Final postoji, nema launcher journal-a, nema indeks zapisa | pad posle move-a pre upisa indeksa (journal je trebalo da bude `committed` pre move-a? vidi invarijante) | launcher na startu skenira `Archives/**` i ako nađe validan `.ekpz` van indeksa → stream-verify; ako validan → upiše u indeks/audit (`recovered`); ako nevalidan → preimenuje u `.invalid-<stamp>`; ne briše aktivne podatke |
| Cancel u toku pisanja | app/launcher cancel | launcher briše temp/journal; app briše app journal; ništa se ne briše iz IDB-a; arhiva ne nastaje |

**Invarijante redosleda (nikad prekršiti):**
1. Nijedan aktivni zapis se ne briše dok finalna arhiva nije atomically finalizovana **i** prošla punu streaming verifikaciju.
2. Launcher journal prelazi u `committed` pre ili odmah posle `File.Move`; final nikada ne nastaje `File.Move`-om pre `Flush(true)` temp-a.
3. App upisuje `archive_committed` sa receipt-om pre otvaranja transakcije brisanja.
4. Brisanje u IDB-u je jedna transakcija; ako `planHash` ne odgovara, transakcija se abortuje bez izmena.
5. Ako `archive_committed` postoji, podaci se nikada ne brišu bez validne arhive; ako arhiva nedostaje, prikazuje se greška i čuva postojeće stanje.

### 1.8 Edge slučajevi rollover-a

- **0 kandidata:** nema fajla; zabeleži `checkedEmptyYears`/audit; ne prikazuj grešku.
- **Samo otvoreni/parcijalni u starijim godinama:** nema arhive; prikazani u „Raniji otvoreni“ i u preview upozorenju; korisnik može zatvoriti/arhivirati kasnije.
- **Ambiguous godina:** nalog ostaje aktivan; prikazuje se u preview-u i u posebnom upozorenju u ARHIVI/dashboard-u; korisnik može ispraviti `broj`/`f_d_prijem` pa ponoviti.
- **History-only nalog bez `nalozi`:** ako `done` i konzistentna godina → kandidat (order=null, history snapshot-i se arhiviraju); ako nije → ostaje aktivan.
- **Konflikt odluka (`ponisteno`):** ako nakon razrešenja konflikta postoji `fin` → `done` i arhivira se (svi snapshot-i uključeni); ako nema `done` → otvoren.
- **Nedostajuće fotografije:** `fotografije['nalog:key']` ne postoji → bundle `photos:null`, photoEntries:[]; ako postoji record sa praznim nizom → čuva se prazan record; orphan photo record za ključ koji se arhivira se uključuje.
- **Nalog bez `broj`/`#id`, `nacrt` fotografije:** ostaju aktivni.
- **Naknadno završeni stari nalog:** pri sledećem rollover-u (ili ručnoj akciji „Arhiviraj ponovo“ za restored nalog) ulazi u novi deo arhive za svoju godinu (`-p02`, `archivePart:2+`) u istom folderu; postojeći deo se nikad ne prepisuje (D-20).
- **Arhiva već postoji za godinu:** ne prepisuje se; novi deo ili skip (1.3).
- **Race između plana i brisanja:** `planHash` mismatch → abort bez brisanja; korisnik ponavlja.
- **Disk full u fazi 0/1:** `disk_full` pre bilo kakvog brisanja; aktivni podaci netaknuti.
- **Odbijen rollover:** nema arhive, nema IDB izmena; `rollover-declined` u audit/state; ponuda ostaje za prvi rollover, odnosno sledeća sesija/ručna akcija za automatski (vidi 1.4).
- **Launcher nedostupan (`x.bat`/external mode):** rollover/backup/arhiva/restore API nisu dostupni (`backupAvailable=false`, D-13); rollover se ne pokreće; aktivni podaci ostaju; legacy in-page v5 JSON funkcije rade u browseru; nema browser-side `.ekpz`.
- **Dve kartice / dupli klik:** launcher single-flight lock + app UI blokada + page lease; drugi zahtev dobija `busy`.
- **Prekid u svakoj tački (test hookovi):** pre begin, posle prvog entry-ja, posle finish-a pre move-a, posle move-a pre indeksa, posle indeksa pre app receipt-a, posle receipt-a pre IDB tx, tokom IDB tx (abort), posle IDB commit-a pre journal cleanup-a → svi slučajevi pokriveni recovery tabelom.

---

## 2. Scheduler, kategorije i rotacija

### 2.1 Kategorije (konačne vrednosti)

| Kategorija | `category` | Slot | `photosIncluded` | `keep` / retention | Fajl |
| --- | --- | --- | --- | --- | --- |
| Dnevni | `daily` | `YYYY-MM-DD` (lokalno) | **false** (metadata-only, bez fotografija) | 30 | `Ekspertiza-daily-YYYY-MM-DD.ekpz` |
| Nedeljni | `weekly` | `YYYY-Www` (ISO nedelja) | **true** | 4 | `Ekspertiza-weekly-YYYY-Www.ekpz` |
| Mesečni | `monthly` | `YYYY-MM` (kalendarski mesec) | **true** | 12 | `Ekspertiza-monthly-YYYY-MM.ekpz` |
| Godišnji backup | `annual` | `YYYY` | **true** (puna kopija baze sa fotografijama) | 5 godina / expiry politika (ne count rotacija) | `Ekspertiza-annual-YYYY.ekpz` |
| Ručni | `manual` | nema (timestamp) | **true** | neograničeno; rotacija ga NIKADA ne briše | `Ekspertiza-manual-YYYY-MM-DD_HHmmss.ekpz` |
| Safety | `safety` | nema (timestamp) | **true** (pun DB pre restore-a) | neograničeno; nikad se ne rotira automatski | `Ekspertiza-safety-YYYY-MM-DD_HHmmss.ekpz` |
| Annual archive | `annual-archive` | `YYYY` | **true** (svi podaci i prilozi arhiviranih naloga) | 5 godina / expiry politika; eksplicitno brisanje | `<backupDir>/Archives/YYYY/Ekspertiza-archive-YYYY[-pNN].ekpz` |

Konačne napomene:
- **Daily metadata-only** (`photosIncluded:false`): nema `payload/photos/*`; restore takvog fajla **ne briše i ne menja postojeće fotografije** (D-04), što je eksplicitno navedeno u potvrdi.
- **Annual backup vs annual archive (D-08):** odvojeni artefakti. `annual` backup je puna kopija aktivne baze jedne godine (kao daily/weekly/monthly, ali godišnji slot i 5-godišnja politika/expiry), sa fotografijama; `annual archive` je arhiva zatvorenih naloga po rollover-u. Oba se prikazuju odvojeno i podležu D-16.
- **Manual u launcher-u** = `category:'manual'` sa fotografijama, nikad se ne rotira. In-page „Napravi backup sada“ ponašanje je konačno regulisano D-19: kada je launcher aktivan → launcher `manual` `.ekpz` sa fotografijama; kada nije → legacy in-page `manual` bez fotografija (jasno označen kao legacy/offline).
- **Safety backup** se pravi pre restore/merge-a (3.2), uvek pun sa fotografijama, ne rotira se.
- **In-page vs launcher konkurencija (D-19):** kada je launcher backup servis aktivan (token + appReady + `backupAvailable`; bez obzira na `enabled` — ako je automatski backup isključen u launcher-u, ni in-page auto se ne izvršava), in-page automatski `autoBackup` se **ne izvršava** (launcher je jedini scheduled mehanizam); in-page `rezervne_kopije` ostaje za legacy prikaz/restore i offline fallback. Kada launcher nije dostupan (`x.bat`/browser-only), in-page `autoBackup` radi kao ranije (metadata-only; throttle 1h/24h; max 12 `kind:'auto'` zapisa), a retencija rotira **samo `kind:'auto'`** — `manual`, `safety`, `import` se ne brišu automatski. Novi restore engine ne kreira `import-*` zapise (D-22).

### 2.2 Slotovi i vreme

- Sve vreme slotova je **lokalno vreme launcher mašine** (Windows timezone); `createdAt` u manifestu je UTC.
- **Daily:** lokalni datum `YYYY-MM-DD`.
- **Weekly:** ISO-8601 nedelja (`YYYY-Www`), ponedeljak–nedelja; nedelja koja sadrži 1. januar može pripadati prethodnoj/tekućoj ISO godini (npr. 2026-01-01 je u 2026-W01; 2025-12-29 je u 2026-W01). Implementirati ISO week-numbering (Thursday rule) i testirati granične datume (29.12., 31.12., 1.1., prestupna godina). **Konačno (D-07): ISO nedelja od ponedeljka.**
- **Monthly:** kalendarski mesec `YYYY-MM`.
- **Annual:** kalendarska godina `YYYY` (za `annual` backup i `annual-archive`).
- Slot se računa iz lokalnog `DateTime.Now` (launcher) i šalje u `begin`/manifest; app ne računa slot nezavisno (osim za prikaz).

### 2.3 Kada je slot „due“ i šta je odrađeno

- Launcher čuva `backup-state.json` → `categories.<cat> = { lastSlot, lastSuccessAtUtc, lastFileName, lastArchiveSha256, missedSlots: string[] }` (samo poslednjih N=100 missed slotova).
- Na događaje: `SchedulerTick` (postojeći timer), `/api/backup/ready` (app spreman), promena lokalnog datuma (tick detektuje), promena settings-a (enable/disable, dir), ručni zahtev; ali **samo ako je** `settings.enabled` (globalno; plus po kategoriji `enabled` default true), `backupAvailable` (nije external mode), `appReady` (sesija aktivna), `!running` (single-flight) i nije u toku restore/rollover.
- `currentSlot(cat)` iz lokalnog vremena. Ako je `state.categories[cat].lastSlot === currentSlot` → ništa. Ako postoji validan `.ekpz` fajl za taj slot u folderu/indeksu (npr. prethodno napravljen, state nije upisan) → upiši `lastSlot=currentSlot` i ne pravi novi (idempotentno).
- **Inicijalno stanje (nema `lastSlot`):** smatra se da je tekući slot due za sve uključene kategorije (daily + weekly + monthly + annual; ne pravi se retroaktivno za prošle slotove). Prvi run u v5.4.0 tako može napraviti po jedan `.ekpz` fajl za svaku due kategoriju — jedan po slotu, u redu daily → weekly → monthly → annual (ako je annual due u tekućoj godini, tj. prvi put u toj godini).
- **Bez backfill-a (odluka 6):** ako je aplikacija bila zatvorena i propustila slotove, na sledećem pokretanju se pravi **najviše jedan backup po kategoriji za tekući slot**; propušteni slotovi se ne prave. Računanje missed slotova (za audit/prikaz):
  - daily: broj dana između `lastSlot` i `currentSlot` minus 1;
  - weekly: broj ISO nedelja između; monthly: broj meseci; annual: broj godina;
  - upisati u `missedSlots` (poslednjih N), audit `event:'slots-missed'` sa brojem (bez PII), prikazati u statusu („propušteno: N dana/nedelja/meseci“).
- **Jedan backup po dospelom slotu:** ako su u istom trenutku due daily i weekly (npr. ponedeljak ujutru), prave se **dva odvojena backup-a** (dva `.ekpz` fajla — daily metadata-only i weekly sa fotografijama), sekvencijalno. Ne spajaju se u jedan fajl, ne preskače se mlađi/kraći ciklus. Svaki ima svoj manifest/validaciju/rotaciju. Ako daily prođe a weekly padne (npr. nestane mesta za fotografije), daily ostaje validan i rotiran; weekly se beleži kao failed i ponavlja prema retry politici dok je slot aktuelan; drugi due backup-i se ne blokiraju zauvek (pokušavaju se po redu, svaki sa svojim ishodom).
- **Retry:** za neuspeo backup u tekućem slotu, ponovni pokušaj na sledećem tick-u/retry intervalu (postojeći `retrySeconds`, default 120 s) dok je slot aktuelan; posle prelaska na novi slot, stari slot se više ne pokušava (beleži se u missed). Ako je uzrok `disk_full`/`directory_error`, UI prikazuje grešku i ne briše ništa; retry može ručno korisnik.
- **Ručni backup:** uvek dostupan (osim kad je druga operacija aktivna ili external mode); ne menja `lastSlot`; pravi `manual` `.ekpz` sa fotografijama; nikad se ne rotira; ako padne, ne rotira ništa.
- **Safety backup:** pokreće ga isključivo restore/merge flow (3.2); ne rotira se; ne utiče na `lastSlot`.
- **Istovremenost / dve kartice:** launcher `running`/single-flight; `/next` claim samo jednoj page sesiji; druga dobija `busy`.

### 2.4 Produkcija fajla (zajedničko za sve kategorije osim annual archive)

Koristi isti streaming protokol kao `full-backup` (EKPZ spec 3.2):
- app čita IDB po chunk-ovima i šalje `payload/format.json`, `payload/kv/*` (8 MiB chunkovi; `array`/`object` po tipu), po potrebi `payload/photos/*` (batch/part; samo ako `photosIncluded:true`);
- launcher piše ZIP temp, manifest (poslednji), verify temp, `Flush(true)`, atomic move u `<backupDir>/Ekspertiza-<category>-<slot>.ekpz` (bez overwrite-a), indeks/audit/state;
- `FinishActiveSuccess` ekvivalent: tek posle validacije i upisa indeksa radi rotacija kategorije (2.6) i tek onda javlja app-u uspeh; ako rotacija delimično ne uspe (npr. fajl zaključan), novi backup je i dalje sačuvan; greške brisanja se loguju/audituju i ponavljaju pri sledećoj rotaciji.

### 2.5 Rotacija

Funkcija `RotateCategory(state, category, newEntry)`:
1. Ulazi: kategorija (daily/weekly/monthly; za `annual`/`annual-archive` važi expiry politika, ne count rotacija), `keep` iz settings-a (validirati 1..1000; default 30/4/12), lista indeksiranih fajlova te kategorije u tekućem backup folderu (samo `.ekpz`, `kind:'backup'`, `category===category`, validni/neprepoznati? — samo oni sa indeks zapisom; fajlovi bez indeksa se ne brišu, samo prijavljuju).
2. Sortiraj silazno po `(slot, createdAt, fileName)` — **ne po mtime** (F-18); novi backup je uvek uključen u `keep`.
3. Ako validnih fajlova > `keep`, kandidati za brisanje = svi osim prvih `keep` (najstariji slotovi/createdAt).
4. Nikad ne briši: `manual`, `safety`, `annual-archive`, legacy `.json`, niti fajl druge kategorije; nikad ne briši fajl koji je u istoj transakciji upravo napravljen; ako je fajl već nestao, preskoči.
5. Svako brisanje: pokušaj `File.Delete`; na uspeh ukloni iz indeksa + audit `event:'backup-rotated-out'`; na grešku zadrži u indeksu, audit `rotation-delete-failed`, nastavi sa ostalima; ne blokiraj nov backup.
6. Rotacija se poziva **samo posle** uspešne validacije novog fajla; ako je novi backup pao/otkazan/prekinut, rotacija se ne poziva.

**Rotacija i expiry:**
- `daily/weekly/monthly` fajlovi se rotiraju po `keep`; ne podležu 5-godišnjem expiry politici (kratkoročni su).
- `annual` backup i `annual-archive` podležu expiry politici (5 godina default, D-16) — ne brišu se count rotacijom.
  - **Expiry (D-16):** za godinu `Y`: `expiresAt = 1.1.(Y + retentionYears + 1)` lokalno (default `retentionYears = 5`, npr. Y=2020 → 1.1.2026). `permanentRetention=true` → `expiresAt=null`, status `permanent`, bez expiry upozorenja; ručno brisanje permanent arhive/backup-a moguće je samo eksplicitnom potvrdom + audit. `EXPIRED` fajl ostaje na disku i čitljiv (upozorenje + izvoz u UI); **nikada se ne briše automatski**; brisanje je samo eksplicitna akcija sa potvrdom i auditom (`expired-delete-requested/confirmed/failed`). Vreme se računa u lokalnoj zoni launcher mašine; granica je 1. januar 00:00.
- `manual`/`safety` se ne brišu automatski (samo eksplicitno korisničko brisanje uz potvrdu, ako to korisnik zatraži).

### 2.6 Produkcija i rotacija — edge slučajevi (testovi)

- `keep=1`: novi ostaje, svi stari iz kategorije se brišu (osim manual/safety/legacy).
- manje od `keep`: ništa se ne briše; tačno `keep`: ništa; `keep+1`: briše se najstariji.
- validan fajl za tekući slot već postoji (npr. restart posle uspeha pre state upisa): ne pravi se duplikat, `lastSlot` se dopunjava; ako je fajl nevalidan (corrupt) → ne računa se kao odrađen; pravi se novi sa sufiksom (npr. `-2`), a nevalidan se ne briše automatski (ostaje za dijagnostiku/ručno).
- fajl u folderu sa budućim/nenormalnim slotom: sortira se po slotu; ako je budući slot → najnoviji, ostaje; ne utiče na due logiku (due se gleda preko state lastSlot i validnog fajla za tačan slot).
- promena foldera u settings: stari fajlovi u starom folderu se ne diraju; nova rotacija radi u novom folderu; index treba da čuva `relativePath`/folder ili da se rebuild-uje skeniranjem; arhive u starom folderu ostaju dostupne preko indeksa/putanje (ili se preporuči ručni prenos).
- disable/enable: disable zaustavlja scheduler (nema novih backup-a), ne briše postojeće; enable ponovo procenjuje due slotove (tekući slot).
- disk full: preflight u begin/finish vraća `disk_full` pre rotacije; nijedan stari fajl nije obrisan.
- fajl zaključan/readonly pri rotaciji: delete ne uspe → log/audit, ostali kandidati se brišu, stanje konzistentno; broj može privremeno premašiti `keep`.
- legacy `Ekspertiza-auto-*.json`/`-manual-*.json`/`-safety-*.json` u folderu: netaknuti, ne ulaze u obračun `keep`, prikazani odvojeno („legacy v5“), opciona ručna konverzija bez automatskog brisanja (D-19).
- in-page `rezervne_kopije`: legacy/offline mehanizam; rotira samo `kind:'auto'` (max 12), `manual`/`safety`/`import` se ne brišu; in-page auto se ne izvršava kada je launcher backup aktivan (D-19).
- in-page vs launcher konkurencija: kada je launcher aktivan (token + appReady + `backupAvailable`), launcher scheduler je jedini scheduled mehanizam; in-page auto se preskače; ako launcher nije dostupan (`x.bat`/browser), in-page auto radi kao offline fallback (bez dupliranja jer launcher tada ne radi).
- 10.000 fajlova u folderu: listanje/indeksiranje asinhrono i keširano (kao postojeći `RequestFilesRefresh`), ne blokira UI; rotacija koristi indeks, ne skenira sve fajlove po svakom upisu.

### 2.7 State/settings šema (konačno)

`backup-settings.json` (aditivno, stari ključevi ostaju čitljivi):
```json
{
  "enabled": true,
  "directory": "C:\\...\\EkspertizaBackups",
  "categories": {
    "daily": { "enabled": true, "keep": 30, "includePhotos": false },
    "weekly": { "enabled": true, "keep": 4, "includePhotos": true },
    "monthly": { "enabled": true, "keep": 12, "includePhotos": true },
    "annual": { "enabled": true, "keepYears": 5, "includePhotos": true }
  },
  "retention": { "years": 5, "permanent": false },
  "legacy": { "keep": 30, "includePhotos": true, "autoRotate": true }
}
```
- Stari `keep`/`includePhotos`/`autoRotate` se mapiraju: `keep` → `categories.daily.keep` (ako `categories` ne postoji), `includePhotos` ostaje za legacy potrebe; `enabled` je globalno.
- `includePhotos` je fiksiran: daily `false`; weekly/monthly/annual/manual/safety `true` (D-09); nije korisnički toggle.
- `retention.years` default 5, `retention.permanent` default false (D-16); `annual` backup i `annual-archive` koriste istu expiry politiku (slot `Y`, `expiresAt = 1.1.(Y + years + 1)` lokalno).

`backup-state.json` (aditivno):
```json
{
  "...postojeća polja...": "",
  "categories": {
    "daily": { "lastSlot": "2026-12-26", "lastSuccessAtUtc": "...", "lastFileName": "...", "lastArchiveSha256": "...", "missedSlots": [] },
    "weekly": { "lastSlot": "2026-W52", "...": "..." },
    "monthly": { "lastSlot": "2026-12", "...": "..." }
  },
  "rollover": { "lastPreviewedYear": 2025, "lastCompletedYear": 2024 }
}
```
- `archive-index.json` (launcher, atomically rewritten): `{schema:1, updatedAt, archives:[{archiveId, year, part, file, relativePath, kind:'annual-archive', size, archiveSha256, manifestSha256, createdAt, planHash, counts, retention:{years,permanent,expiresAt}, status:'active'|'expired'|'permanent'|'missing'|'corrupt', restoredKeys:[]}], backups:[{file, relativePath, category, slot, createdAt, size, archiveSha256, manifestSha256, counts, retention, status}]}` — može biti velik za mnogo backup-a; alternativa je lančani/odvojeni fajl po folderu, ali za 30+4+12+arhive ~50 zapisa je malo; za 10 godina ~100 zapisa; u redu.
- `archive-audit.jsonl`: append-only linije JSON (bez PII).

### 2.8 Istorija (>50.000 zapisa) — D-11

- `Hist.save()` više ne radi `l.slice(-HIST_MAX)`; `istorija_ekspertiza` se upisuje u celini, bez tihog skraćivanja i bez hard limita.
- UI prikazuje upozorenje na pragu **45.000** i **50.000** zapisa („Istorija ima N zapisa — razmotrite arhiviranje godine ili izvoz“), bez automatskog brisanja i bez blokiranja upisa.
- Arhiviranje godina smanjuje broj aktivnih snapshot-a; `.ekpz` chunking (8 MiB) omogućava bounded-memory izvoz/arhivu i za >50.000 zapisa.
- Performanse i veličina kv zapisa mere se u P3 testovima (50k/60k sintetičkih snapshot-a); eventualna mera za performanse zahteva dokumentovanu odluku i ne sme vraćati tihi trim niti gubiti zapise.

---

## 3. Restore i merge mehanizam

### 3.1 Režimi i ulazi

| Režim | Izvor | Cilj | Podrazumevano |
| --- | --- | --- | --- |
| Legacy v5 JSON restore | `.json` (file picker; launcher-managed legacy fajl) | cela aktivna baza (`podaci`+`fotografije`) | zamena svega uz potvrdu; safety backup prvo |
| `.ekpz` full backup restore | daily/weekly/monthly/manual/safety/annual backup | cela aktivna baza | zamena svega uz potvrdu; safety backup prvo |
| Pojedinačni nalog iz annual arhive | `<backupDir>/Archives/<YYYY>/*.ekpz` (bilo koji deo `-pNN`) + `key` | jedan nalog u aktivnu bazu | merge tog naloga; konflikt (D-06) = bez izmena po defaultu, overwrite uz posebnu potvrdu; bez „novi broj“ |
| Cela annual arhiva | `<backupDir>/Archives/<YYYY>/*.ekpz` (svi delovi) | arhivirani nalozi u aktivnu bazu | **MERGE** (jedini režim; D-05) + konflikt lista (default Preskoči) |

Ulazni fajlovi:
- launcher-managed fajlovi (backup folder + `Archives/**`) dostupni preko `fileId` allowlist-e; nikad ne prihvatati sirovu putanju kroz API.
- eksterni fajl iz file picker-a: za `.json` legacy browser-side streaming parser+validacija; za `.ekpz` upload do launcher temp-a preko `/api/archive/import-file` (streamovano, `Content-Length`, limiti; launcher je jedini ZIP čitač), pa isti verify/plan/restore tok. Nema browser-side `.ekpz` čitača u v5.4.0 (D-13).

### 3.2 Zajednički preflight, validacija i safety backup

Za svaki restore/merge:
1. **Lock/blokada:** launcher single-flight lock; app blokira mutacije UI/forme i auto backup, `EkspertizaDB.flush()`, kamera `suspend('restore')` + release target-a.
2. **Validacija izvora (bez izmena):**
   - legacy v5 JSON: streaming validacija v5 pravila (kao `SnapshotStreamValidator`: format/version 5/photosIncluded/kv/photos/duplikati/limiti) + strukturne provere; odbijanje nevalidnog bez ikakvih izmena;
   - `.ekpz`: puna streaming verifikacija po EKPZ spec (manifest schema, allowlist, limiti, SHA-256 svih entry-ja, semantika, counts); ako je dostupan spoljni `archiveSha256`/`manifestSha256` u indeksu, uporediti; ako fajl nije u indeksu (eksterni) → verifikacija manifest/payload-a i prikaz `archiveSha256` korisniku.
   - Rezultat: `validation = {ok, errors[], warnings[], counts, photosIncluded, createdAt, category, year, sourcePath}`; ako `!ok` → prikaz greške, kraj, nema izmena.
3. **Plan i preview:**
   - full backup: prikaz created/kind/counts/veličina, upozorenje da se menjaju svi podaci/istorija/podešavanja/fotografije; ako je `photosIncluded:false`, eksplicitno piše da postojeće fotografije ostaju netaknute (D-04);
   - annual merge: plan = lista naloga za merge + lista konflikata (3.5);
   - single order: postoji/ne postoji konflikt.
4. **Potvrda korisnika:** eksplicitna potvrda (modal sa tačnim obimom). Bez potvrde nema izmena. Za konflikte vidi 3.4/3.5.
5. **Safety backup (obavezan, pre bilo kakve izmene):**
   - pravi se pun `.ekpz` backup trenutnog stanja (`category:'safety'`, `photosIncluded:true`, svi kv + photos) preko istog streaming protokola; fajl u backup folderu `Ekspertiza-safety-<stamp>.ekpz`;
   - mora proći finish verifikaciju i dobiti `archiveSha256`/`manifestSha256`; ako ne uspe (nema mesta, greška, cancel) → restore se **prekida**, nijedan podatak nije menjan;
   - safety se ne rotira i ne briše automatski; upisan u indeks/audit (`event:'safety-created'`).
   - uvek se pravi novi safety backup (nema preskakanja); ako safety ne uspe → abort bez izmena.
6. **Restore journal:** pre primene upisati `arhiva_restore_journal_v1` u kv: `{schema:1, phase:'prepared', mode, source:{fileId|fileName, archiveSha256, manifestSha256, year, counts}, safety:{fileName, archiveSha256, manifestSha256}, conflictResolutions:[...], progress:{...}, startedAt}`; zatim `phase:'applying'` i po batch-evima `progress`.
7. **Primena** prema režimu (3.3–3.5), sa kancelacijom/progresom; po završetku `phase:'completed'` → cleanup journal → rebuild cache → `notifyRestored` → audit → UI refresh/reload.

### 3.3 Full backup restore (legacy v5 JSON ili `.ekpz` full-backup)

- **Semantika zamene:** `podaci` i `fotografije` se zamenjuju sadržajem backup-a.
  - `photosIncluded:true`: `fotografije.clear()` pa upis svih photo record-a; `podaci.clear()` pa upis svih kv zapisa.
  - `photosIncluded:false` (daily metadata-only ili legacy bez fotografija) — **konačno D-04:** `podaci` se zamenjuju; `fotografije` se **NE brišu i ne menjaju** (postojeće fotografije ostaju); potvrda to eksplicitno navodi. Nema opcije brisanja fotografija u v5.4.0.
- **IndexedDB primena:** pošto podaci mogu biti veliki, primena ide u batch transakcijama (npr. do 8 MiB po batch-u) uz journal `progress` (lista obrađenih chunk-ova/ključeva). Redosled:
  1. `podaci`: `clear` + upis kv chunk-ova (svaki chunk iz `.ekpz` ili iz streaming parsera v5 JSON-a), po batch-u; journal beleži završene chunk-ove;
  2. `fotografije`: ako `photosIncluded:true`, `clear` + upis photo batch/part record-a (spajati partove u jedan record pre `put`), po batch-u; ako `false` — `fotografije` se ne dira (D-04);
  3. na kraju provera counts (broj kv ključeva, photo record-a/fotografija) i upis `arhiva_indeks_v1`/journal completed.
  - Pre `clear` prvi batch mora biti spreman; ako validacija/priprema padne pre prvog `clear`-a → nema izmena. Ako padne u toku primene → journal `applying`; na sledećem startu recovery:
    - **Rollback putem safety-ja (konačno):** restore engine učita safety `.ekpz` (validira ga) i primeni ga kao full restore (zamena `podaci`+`fotografije`, `photosIncluded:true`) uz poseban `recovery` journal; ako i to padne, app ulazi u blokirajući „Recovery“ režim sa uputstvom (ne dozvoljava normalan rad sa polupodacima);
    - **Resume iz arhive:** ako je izvor i dalje dostupan i validan, korisniku se u recovery UI nudi i „Nastavi restore“ (idempotentno od nezavršenog batch-a), ali automatski recovery izvršava rollback iz safety-ja;
  - Cancel: dozvoljen tokom validacije/safety pripreme (potpuni abort bez izmena); tokom primene cancel zaustavlja primenu na granici batch-a i pokreće rollback iz safety-ja (UI prikazuje „Otkažite i vratite prethodno stanje“); ako rollback ne uspe → recovery režim na startu.
- **Brzina/memorija:** batch 8 MiB; ne učitavati sve kv/photo zapise odjednom; JSON parser za legacy v5 streamuje `kv` i `photos` elemente.
- **Posle uspeha:** rebuild cache (`cache.clear()`, učitaj sve kv iz IDB; photo cache se učitava po potrebi), `dirty=true; changeSeq++`, `flush()`, `/api/backup/restored` (invalidira dnevni auto backup), audit `restore-completed`, UI „Backup je vraćen“ + reload (kao postojeće ponašanje).

### 3.4 Restore pojedinačnog naloga iz annual arhive

1. **Validacija:** ulaz `{fileId, orderKey}`; proveriti archive manifest + (bar entry za taj shard) SHA/semantiku; proveriti da `orderKey` postoji u `manifest.orders`; učitati shard (streaming), izdvojiti bundle; ako ima `photoEntries`, učitati/spojiti photo delove; validirati `history` (svi `broj===key`), tipove, da je `order`/`history`/`photos` validan; proveriti `key` format.
2. **Konflikt:** definicija konflikta = u aktivnoj bazi postoji bilo šta od:
   - `nalozi[key]`;
   - bilo koji `istorija_ekspertiza` snapshot sa `broj === key`;
   - `nalozi_zatvoreni[key]` ili `preuzimanje[key]`;
   - `fotografije['nalog:'+key]` (čak i prazan record).
3. **Ponašanje:**
   - **nema konflikta:** prikaži preview (order/customer/model, broj dokumenata/fotografija, datum) i potvrdi „Vrati nalog u aktivne podatke“; safety backup; jedna IDB transakcija (3.4.1); uspeh.
   - **konflikt (konačno D-06):** prikaži upozorenje „Nalog <key> već postoji u aktivnim podacima“ + detalje (aktivno vs arhiva); podrazumevano **bez izmena** (dugme „Otkaži“); opcija „Zameni aktivni arhivskim“ dostupna je samo uz posebnu potvrdu (checkbox/upis) — u jednoj IDB transakciji obriši aktivne zapise za `key` (nalog, svi history snapshot-i sa `broj===key`, mape za key, photo record `nalog:<key>`) pa upiši arhivirani bundle. Opcija „Uvezi kao novi broj“ se **ne nudi** u v5.4.0 (rizik duplih dokumenata/brojeva).
4. **Primena (jedna IDB readwrite transakcija `podaci`+`fotografije`):**
   - ako overwrite: obriši postojeće zapise za `key` (kao gore);
   - ako `order != null`: `nalozi[key] = order` (ili spoji/upiši ceo objekat 1:1);
   - `istorija_ekspertiza`: dodaj/ponovo izgradi zapise iz `history` na kraj niza (bez konflikta nema postojećih za taj `broj`); pri overwrite-i svi postojeći za `key` su obrisani;
   - `nalozi_zatvoreni[key] = closed` ako nije null (inače obriši postojeći za key u overwrite slučaju);
   - `preuzimanje[key] = prez` ako nije null (inače obriši);
   - `fotografije['nalog:'+key] = photosRecord` ako nije null (inače obriši);
   - `arhiva_indeks_v1`: upiši `restoredKeys` sa `restoredAt` i `archiveId` za vraćeni nalog (D-20; izuzet iz automatskog ponovnog arhiviranja);
   - commit; rebuild cache (bez reload-a kao `doRestoreTx`, uz refresh dashboard-a; ako UI ne može bezbedno da se osveži, reload).
5. **Posle:** safety ostaje; arhiva ostaje nepromenjena; audit `order-restored`; vraćeni nalog se prikazuje u dashboard grupi „Vraćeni iz arhive“ i u svom godišnjem filteru; auto re-rollover ga preskače; eksplicitno „Arhiviraj ponovo“ ga šalje u novi deo arhive (`-pNN`) uz preview/potvrdu i audit.
6. **Race/planHash:** pre transakcije proveriti da konflikt stanje nije promenjeno od preview-a (uporedi hash relevantnih zapisa); ako jeste → ponovi preview.

**3.4.1 Ako nalog nema `order` (history-only):** upisuju se history snapshot-i (+ mape/photos); `Nal.ensureView()` će rekonstruisati `nalozi[key]` po potrebi; validirati da `history` nije prazan.

### 3.5 Full annual archive MERGE (podrazumevano, odluka 5)

1. **Validacija arhive:** pun verify `.ekpz` (svi delovi za godinu? Ako godina ima više delova `-p01`, `-p02`, MERGE treba da obuhvati sve validne delove te godine; UI prikazuje delove; pojedinačni restore bira deo; full merge godine spaja sve delove). Ako je bilo koji deo nevalidan → odbijanje.
2. **Konflikt lista:** za svaki arhivirani `key` iz svih delova proveri konflikt (3.4 definicija). Plan:
   ```json
   {
     "year": 2025,
     "toMerge": ["2-25", "5-25"],
     "conflicts": [
       { "key": "12-25", "reasons": ["nalozi", "history", "photos"],
         "active": { "documents": 2, "photos": 1, "orderSummary": "..." },
         "archived": { "documents": 3, "photos": 2, "summary": "..." } }
     ],
     "parts": ["Ekspertiza-archive-2025.ekpz"],
     "counts": { "orders": 3, "conflicts": 1 }
   }
   ```
   UI prikazuje: X naloga će biti vraćeno (bez konflikta), Y konflikata.
3. **Politika konflikata (konačno D-05):**
   - konflikti se podrazumevano **preskaču** (aktivni podaci se ne menjaju za te ključeve);
   - po konfliktu korisnik može eksplicitno izabrati „Zameni aktivni arhivskim“ uz posebnu potvrdu; „Zameni sve“ je moguće samo uz posebnu potvrdu (checkbox „Razumem da će aktivni podaci za ove naloge biti zamenjeni“);
   - nema automatskog overwrite-a niti brisanja bez izbora; bez potvrde nema izmena;
   - **replace cele baze iz arhive se ne nudi u v5.4.0** (MERGE je jedini režim za annual arhivu); full backup restore (scope `full-backup`) je odvojen režim.
4. **Potvrda:** modal sa rezimeom (merge X, preskočeno Y, zamenjeno Z kroz potvrdu) + upozorenje da se arhiva ne menja.
5. **Safety backup:** obavezan pre primene (kao 3.2.5); validiran.
6. **Primena MERGE:** za svaki `key` iz `toMerge` (i izabrane `overwrite` konflikte), jedan po jedan u zasebnoj IDB readwrite transakciji (`podaci`+`fotografije`) — atomski po nalogu:
   - (ako overwrite) obriši aktivne zapise za `key` (nalog, history snapshot-i sa `broj===key`, mape, photo record);
   - upiši arhivirani bundle: `nalozi[key]` ako nije null; history snapshot-e dodaj u `istorija_ekspertiza` (bez dupliranja po `id`; ako bi `id` kolidirao sa postojećim aktivnim snapshot-om druge godine? `id` je globalni broj; ako već postoji snapshot sa istim `id` a nije za `key` — ne bi trebalo; proveriti i odbiti/prijaviti); mape `nalozi_zatvoreni[key]`/`preuzimanje[key]`; photo record `fotografije['nalog:'+key]`;
   - journal `progress.appliedKeys.push(key)` u istoj transakciji (`podaci` kv) — čini primenu idempotentnom;
   - nakon tx: `flush`/cache update po potrebi.
   - Redosled: po `key` rastuće (deterministički), ili onako kako su u arhivi; bitno je da je deterministički za testove.
7. **Prekid/cancel tokom merge-a (konačno):**
   - cancel pre primene (validacija/safety) → sve se čisti, nema izmena;
   - cancel tokom primene: zaustavlja se na granici sledećeg naloga (tekući nalog se dovršava atomski); već primenjeni nalozi ostaju; UI prikazuje „Prekinuto: vraćeno X/Y naloga; safety kopija sačuvana“; ponovni MERGE preskače već primenjene (`appliedKeys`/idempotentno) ili korisnik može vratiti safety ručno; ponuda „Vrati safety“ (full restore) i „Nastavi“;
   - pad u toku: journal `applying` + `appliedKeys`; recovery na startu: ako je izvor arhive validan → automatski **nastavi merge** preskačući `appliedKeys` (jer je `confirmed:true` u journal-u); ako izvor nedostaje/nevalidan → **rollback iz safety-ja**; ako nijedno nije moguće → blokirajući recovery ekran.
8. **Posle uspeha:** journal completed → cleanup; rebuild cache; `notifyRestored` (invalidira dnevni auto); audit `archive-merged` (brojevi, bez PII); UI: arhiva ostaje nepromenjena; vraćeni nalozi vidljivi u dashboard grupi „Vraćeni iz arhive“ i u svom godišnjem filteru; upisani u `restoredKeys` (D-20) i izuzeti iz auto re-rollover-a; reload/refresh.
9. **Replace iz arhive:** nije deo v5.4.0 (D-05).

### 3.6 Progress i cancel

- Faze u UI/statusu: `validating`, `awaiting_confirmation`, `creating_safety`, `applying`, `rolling_back`, `completed`, `failed`, `canceled`.
- `GET /api/backup/operation` (ili `/api/archive/operation`) vraća `{active, operationId, op, mode, phase, processedBytes, totalBytes, percent, cancellable, message}`; app/launcher UI prikazuje progress bar i dugme „Otkaži“ kada je `cancellable:true`.
- Cancel pre `applying` = potpuni abort bez izmena; tokom `applying`: za merge/single-order na granici naloga; za full backup restore na granici batch-a + rollback iz safety-ja (ili prekid pre prvog batch-a); nikad ne ostavljati nedefinisano stanje.
- Otkazivanje ne sme obrisati safety backup niti validnu arhivu.

### 3.7 Posle restore-a (sva tri režima)

- `arhiva_indeks_v1` i launcher indeks/audit ažurirani (restore događaj, bez PII).
- `EkspertizaBackupAgent.notifyRestored()` → `/api/backup/restored` (postojeće ponašanje: invalidira dnevni auto backup i `autoInvalidatedBeforeUtc`).
- Cache/UI refresh; ako je rađen reload, init ne sme ponovo pokrenuti isti restore iz journal-a (journal completed/obrisan pre reload-a).
- Kamera resume.

---

## 4. Integritet i recovery

### 4.1 Hash anchors i provere

| Objekat | Hash | Gde se čuva | Kada se proverava |
| --- | --- | --- | --- |
| payload entry (raw JSON) | SHA-256 | `manifest.entries[].sha256` | pri verify, pre atomic rename, pri restore |
| manifest | SHA-256 | launcher `archive-index.json`, `archive-audit.jsonl`, app `arhiva_indeks_v1` (`manifestSha256`) | pri verify/restore ako je dostupan; upis pri kreiranju |
| ceo `.ekpz` fajl | SHA-256 | launcher indeks/audit, app indeks (`archiveSha256`) | pri verify/export/restore, posle kreiranja |
| manifest sadržaj | `integrity.payloadSha256` | manifest | pri svakom verify |
| ZIP CRC | CRC32 | ZIP central directory | čita se/validira po potrebi (Deflate stream + SHA-256 su primarni) |
| safety backup | isto | indeks/audit + journal | pre početka primene restore-a |

### 4.2 Fajlovi i journal-i

- `<backupDir>/Ekspertiza-<category>-<slot>.ekpz` — backup-i (root backup foldera);
- `<backupDir>/Archives/<YYYY>/Ekspertiza-archive-<YYYY>[-pNN].ekpz` — annual arhive (D-01: `<backupDir>` je izabrani backup folder; default ostaje `%LOCALAPPDATA%\EkspertizaBackups`);
- `<stateDir>/backup-settings.json`, `backup-state.json`, `archive-op-journal.json`, `archive-index.json`, `archive-audit.jsonl`, postojeći `backup-journal.json` za legacy upload;
- temp: `<finalPath>.part` / `.ekspertiza-archive-<operationId>.part` u istom folderu; `<stateDir>/tmp/restore-<id>/` ako se koristi staging (nije obavezan za entry-streaming);
- IDB journal-i: `arhiva_journal_v1` (rollover), `arhiva_restore_journal_v1` (restore/merge), `arhiva_indeks_v1` (indeks/keš).

### 4.3 Recovery matrica (sve operacije)

| Operacija | Prekid u tački | Stanje na disku/IDB | Recovery |
| --- | --- | --- | --- |
| Backup/Archive create | pre begin / tokom entry / pre finish | temp `.part`, launcher journal `writing` | start: obriši temp + journal; nema finala; ništa u IDB |
| Backup/Archive create | posle finish verify, pre move | temp validan, final ne postoji | start: temp nije final → obriši ga i evidentiraj `operation-abandoned` (za sve vrste bezbednije ponoviti nego nastaviti move); nema rotacije |
| Backup/Archive create | posle move, pre indeks/audit | final postoji, journal `committed`, indeks nema zapis | start: verify final; ako validan → upiši indeks/audit (`recovered`); ako nevalidan → `.invalid-<stamp>`, audit; rotacija tek nakon indeksa |
| Backup create | posle indeksa pre state upisa | final + indeks | start: uskladi state iz indeksa (`lastSlot`, lastSuccess), ne pravi duplikat za isti slot |
| Rollover | vidi 1.7 | app `arhiva_journal_v1` + launcher indeks/journal | vidi 1.7 tabelu |
| Rollover IDB delete | pre tx / abort tx | zapisi još aktivni, arhiva validna | ponovi planHash proveru i brisanje; ili ostavi duplikat i prijavi (ako se ne može proveriti) |
| Rollover IDB delete | posle tx commit pre journal cleanup | zapisi obrisani, indeks upisan, journal `completed` | obriši journal, audit `rollover-completed`, UI refresh |
| Restore full backup | pre safety / tokom safety | nema izmena; eventualno nepotpun safety temp | obriši temp safety; nema izmena; restore nije počeo |
| Restore full backup | tokom primene (batch tx) | journal `applying` + `appliedBatches`; safety validan | start: automatski rollback iz safety-ja (validirati safety, primeniti kao full restore); ako safety nedostupan/nevalidan → blokirajući recovery ekran. Ručno „Nastavi restore“ može biti ponuđeno, ali nije automatski default. |
| Restore full backup | posle primene pre cleanup/ažuriranja | svi podaci zamenjeni; journal `completed?` | dovrši indeks/cleanup, `/restored` invalidacija, audit, refresh |
| Merge | tokom primene | `appliedKeys` + safety + arhiva | start: ako je arhiva validna → automatski nastavi preostale ključeve (preskačući `appliedKeys`); ako izvor nedostaje/nevalidan → rollback iz safety-ja; ako ni to ne uspe → blokirajući recovery |
| Merge | posle svih ključeva pre cleanup | svi ključevi upisani, journal `applying` sa svim keys | proveri sve `appliedKeys` pokrivaju plan → completed cleanup, audit |
| Single order | tokom tx | tx atomska: ili ništa ili ceo nalog | ponovi proveru konflikta i (ako je potvrđeno) primeni ponovo; idempotentno po `key` |
| Safety backup | neuspeh | nema safety fajla | restore se ne startuje; audit error |
| Expired delete | pre delete / posle delete pre audit | fajl postoji/ne postoji | audit intent pre delete; na startu reconcile indeks (missing file → status missing) i dovrši audit `expired-delete-confirmed` ako je fajl nestao a intent postojao |
| Cancel bilo gde | — | temp uklonjen, journal po fazi | kao odgovarajući red gore; nijedan aktivni podatak nije dira ako cancel pre primene |

### 4.4 Audit log (`archive-audit.jsonl`)

- Putanja: `<stateDir>/archive-audit.jsonl`; append-only, UTF-8, jedna JSON linija po događaju; `FileStream` append + flush; sanitizovano (bez tokena, bez email/telefon/adrese, bez sadržaja dokumenata).
- Obavezni događaji (minimum): `archive-created`, `archive-create-failed`, `archive-canceled`, `archive-verified`, `archive-verify-failed`, `archive-exported`, `rollover-planned`, `rollover-completed`, `rollover-recovered`, `slots-missed`, `backup-rotated-out`, `rotation-delete-failed`, `safety-created`, `restore-started`, `restore-completed`, `restore-failed`, `restore-canceled`, `merge-completed`, `merge-partial`, `rollback-completed`, `rollback-failed`, `expired-warning`, `expired-delete-requested`, `expired-delete-confirmed`, `expired-delete-failed`, `archive-missing`, `archive-corrupt`.
- Linija primera:
  ```json
  {"atUtc":"2026-12-26T12:00:00.000Z","event":"archive-created","year":2025,"part":1,"fileName":"Ekspertiza-archive-2025.ekpz","size":123456789,"archiveSha256":"…","manifestSha256":"…","counts":{"orders":842,"historySnapshots":1031,"photos":780},"retention":{"years":5,"permanent":false,"expiresAt":"2031-01-01T00:00:00.000Z"}}
  ```
- Rotacija/audit fajla: audit fajl se rotira po veličini (npr. pri prelasku 10 MB → `archive-audit-<stamp>.jsonl`, nastavlja se novi `archive-audit.jsonl`); stari audit fajlovi se arhiviraju i ne brišu automatski.

### 4.5 Verifikacija (verify)

- **Puna verifikacija** (dugme „Proveri“, pre restore-a, pre exporta): streaming kroz sve entry-je + semantika (5.1 EKPZ spec) + upoređivanje `manifestSha256`/`archiveSha256` sa indeksom (ako zapis postoji); rezultat `{ok, errors[], warnings[], counts, sizes}`; trajanje/progres/cancel.
- **Brzi pregled liste** (ARHIVA lista): čita manifest (i proverava `schema`/osnovne hash-eve/spoljni `manifestSha256` ako je u indeksu) bez dekompresije payload-a; status `missing`/`corrupt` ako fajl nedostaje ili manifest ne prolazi; periodična/asinhrona provera na startu ne blokira UI.
- **Export:** pre kopiranja fajla izvršiti (ili bar ponuditi) verify; kopirati streaming (`File.Copy`), proveriti da kopija ima isti SHA-256; audit; original se ne menja/briše.

### 4.6 Cancellation i cleanup invarijante

- Svaka operacija dobija `operationId`; cancel API postavlja flag; sve petlje (čitanje request body-ja, kompresija, verifikacija, dekompresija/restore, kopiranje/export) proveravaju flag najmanje svakih 64 KiB i bacaju `OperationCanceled`/`canceled` status.
- `finally` cleanup uvek briše temp fajl/folder i zatvara stream-ove; launcher journal se čisti; app journal se čisti ili prelazi u `failed/canceled` (prema fazi).
- Na startu: `CleanupStaleTemp()` briše `.ekspertiza-*.part`, `.ekpz-*.part`, stare `tmp/restore-*` starije od TTL-a (npr. 24 h) koji nisu vezani za aktivan journal.
- Cancel nikada ne briše finalni validan `.ekpz`, safety backup, ni aktivne podatke; ako je operacija stigla do faze primene, cancel sledi pravila iz 3.6.

---

## 5. Merenje prostora i fail-safe (operativno)

- Launcher meri realne veličine fajlova (`FileInfo.Length`) po backup folderu/kategorijama i `DriveInfo.AvailableFreeSpace`; manifest daje raw/compressed po entry-ju; UI prikazuje `archiveSize` (na disku), `rawBytes` (suma `entries[].size`), `savedBytes = rawBytes - sum(compressedSize)` i `%`; app meri realne IDB veličine pri izvozu (dužine JSON zapisa + `d` base64 dužina) i beleži u `arhiva_indeks_v1`/manifest counts.
- **Preflight pre pisanja:** procena potrebnog prostora = `rawBytesEstimate × safetyFactor` (u praksi za JSON ~0.15–1.05× zavisno od fotografija; konzervativno `rawBytesEstimate + 16 MiB` ili stvarni `raw` poznat pri streamovanju) + `reserve` (usvojeno za arhive/restore 128 MiB ili konfigurabilno; legacy upload 8 MiB) → ako slobodno < potrebno: `disk_full` pre bilo kakvog upisa/brisanja. Ako se procena pokaže nedovoljnom u toku, upis puca, temp se briše, nema rotacije.
- **Restore preflight:** slobodno ≥ safety backup veličina (poznata iz trenutnog indeksa ili procene) + temp/reserve + IDB kvota (procena `navigator.storage.estimate` + realni counts) → inače abort pre safety-ja.
- **Zabranjeno:** brisati stare backup-e/arhive da bi se oslobodio prostor za novi; rotacija samo posle validacije; EXPIRED se ne briše automatski.
- Detaljna projekcija: `SPACE-PROJECTION-v5.4.0.md`.
