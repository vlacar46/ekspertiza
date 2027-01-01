# H-01 - Integritet lokalnih upisa (P0)

Status: **Resolved** (sistemski, svi pogođeni upisi + regresioni testovi).
Dokazi: `EVIDENCE/h01-probe.json`, `EVIDENCE/h01-probe.mjs`, `EVIDENCE/test-core-after.txt`, `EVIDENCE/test-rerun-after.txt`.

## 1. Problem u auditu

`LS.set`, `PREZ.set`, `setServiser`, `sig`, setup, `bSetSave`, `ordClose`, brisanje u istoriji i sl. su bili fire-and-forget: keš se menjao sinhrono, ali UI nije čekao Promise transakcije niti proveravao `EkspertizaDB.lastWriteFailure()`. Na simulirani `QuotaExceededError` keš/baza su se rollback-ovali, ali je UI ostajao u novom stanju i prikazivao uspeh; posle reload-a izmena je bila izgubljena. `exportDoc` i `#bSnap` nisu čekali `Hist.lastSavePromise`. `LS`/`PREZ` nisu imali način da pozivalac dobije stvarni ishod upisa.

## 2. Sistemska popravka

### 2.1 Storage sloj (`js/storage.js`)
- `txDone(tx, getFallback)` rešava Promise tek na `tx.oncomplete`; na `tx.onerror`/`tx.onabort` odbija sa `tx.error` ili uzrokom iz request-a, bez gubljenja `name` (`QuotaExceededError`, `AbortError`).
- `trackReq(req, state)` hvata grešku request-a čak i ako je request `success` a transakcija kasnije abort-ovana.
- `setLocal(k,v)` i `setLocalOwned(k,v)` delegiraju na `setLocals` i vraćaju Promise. `optimisticApply` menja keš odmah (zbog legacy sinhronih čitalaca), a `rollbackOptimistic` ga vraća na prethodno stanje na svaku grešku, uključujući clone grešku pre upisa.
- `setLocals` čuva redosled kroz `enqueue`; greška jednog upisa ne blokira sledeći jer UI posle hvatanja zove `flush().catch(()=>{})`.
- `savePhotos`/`deletePhotos`: `dirty`/`changeSeq` se menjaju tek posle commit-a.
- `autoBackup`, `doRestoreTx`, `importMigrationStores`, `deleteLocals`: request greške se hvataju kroz `trackReq` i transakcija se odbija bez lažnog uspeha.

### 2.2 Lokalni adapter i domen (`storage/local-store.js`, `storage/signatures.js`, `customers/sellers.js`)
- `LS.set(k,v)` i `LS.setOwned(k,v)` vraćaju Promise; `PREZ.set` vraća Promise; `Sig.set` vraća Promise.
- `storageErrorMessage(e)`, `describeStorageError(e)` i `reportStorageError(e, prefix)` daju korisniku razumljivu poruku:
  - `QuotaExceededError` -> „nema dovoljno lokalnog prostora (kvota)”,
  - `AbortError` -> „upis je prekinut”,
  - ostalo -> poruka greške.
- `archiveEntityCounts()` centralizuje M-03 brojanje (vidi `UI-UX-FIXES.md`).

### 2.3 UI tokovi (svaki čeka commit i ima retry/rollback)

| Tok | Fajl | Ponašanje na neuspeh | Ponovni pokušaj |
|---|---|---|---|
| Podešavanja (`bSetSave`) | `ui/settings.js` | Dijalog ostaje otvoren, vrednosti u poljima ostaju, keš/baza stari, toast greške; zaštita od duplog klika | Ponovni klik upisuje jednom i tek tada zatvara dijalog |
| Prvi setup (`stSkip`/`stDone`) | `js/app.js` | Setup ostaje otvoren; `setManyOwned` je atomican (settings + `setup_done`) | Ponovni klik ili Skip tekstualno javlja grešku |
| Preuzimanje (`#op_ok`) | `ui/dashboard.js` | Optimistični checkbox/badge se rollback-uju na potvrđeno stanje; toast greške; sekvenca sprečava stariji odgovor da pregazi noviji | Ponovni toggle upisuje i potvrđuje |
| Zatvaranje/otvaranje naloga (`ordClose`) | `ui/dashboard.js` | Dijalog ostaje otvoren; `nalozi_zatvoreni` i red nisu promenjeni; toast greške | Ponovni klik + potvrda uspeva; uspešan toast tek posle commit-a |
| Brisanje dokumenta iz istorije | `ui/history.js` | Dokument ostaje u DOM-u, kešu i bazi; dugme se re-enable-uje; toast greške | Ponovni klik + potvrda briše; brisanje poslednjeg dokumenta prijavljuje i grešku brisanja fotografija |
| Serviseri/potpisi | `ui/settings.js` | Upload/rename/delete potpisa ne menja keš ni bazu; lista ostaje; toast greške | Ponovni pokušaj uspeva; rename atomski menja mapu potpisa |
| Prodavci | `customers/sellers.js` | `PV.added/removed` i lista ostaju nepromenjeni; unos ostaje u polju za retry; toast greške | Ponovni klik uspeva |
| Čuvanje naloga (`saveNalog`) | `ui/dashboard.js` | Forma ostaje; prethodni `flush` ne truje novi pokušaj | Ponovni klik uspeva |
| Draft/sablon | `ui/form.js` | Greška se hvata i prijavljuje, ne prikazuje lažni uspeh | Ponovni pokušaj |
| `exportDoc` | `documents/exporter.js` | Istorija se upisuje i čeka pre izvoza; ako padne - `exportDoc` vraća `false`, nema print-a, nema lažnog toast-a | Ponovni poziv izvozi i čuva |
| `#bSnap` | `js/app.js` | Čeka `Hist.lastSavePromise`; greška -> toast greške, bez „Sačuvano u istoriji.” | Ponovni klik |
| Konflikt odluka | `orders/order-rules.js` | `confirmConflictAsync` čeka custom potvrdu pre upisa | - |
| Arhiva/backup/restore | `storage/backups.js`, `storage/restore.js`, `storage/annual.js`, `ui/archives.js`, `settings/settings-transfer.js` | Destruktivne akcije imaju custom potvrdu; neuspeh vraćanja/čuvanja prijavljuje grešku, keš se reload-uje samo posle uspeha; neuspeh čišćenja/journal-a se loguje | Ponovni pokušaj |

## 3. Merenje posle popravke (`EVIDENCE/h01-probe.json`)

- `settingsFailure`: toast „Podešavanja nisu sačuvana: nema dovoljno lokalnog prostora (kvota).”, dijalog otvoren, keš i sirova baza `SERVIS PRIMER DOO` (stara vrednost).
- `settingsRetry`: toast „Podešavanja sačuvana.”, keš i baza `PROBE PROMENA`.
- `pickupFailure`: checkbox `false`, `ordS` bez „PREUZETO”, keš i baza `null`.
- `pickupRetry`: checkbox `true`, `ordS` sadrži `PREUZETO`, keš = baza.
- `closeFailure`: dijalog otvoren, keš i baza `null`.
- `closeRetry`: dijalog zatvoren, keš = baza = timestamp.
- `historyDeleteFailure`: `Hist` 16, DOM dugme i dalje postoji, sirova baza 16.
- `historyDeleteRetry`: `Hist` 15, dugme uklonjeno, sirova baza 15.
- `exportFailure`: `result=false`, toast „Dokument nije sačuvan u istoriji: ... kvota”, `printCount=0`, baza bez izmene.
- `exportRetry`: `result=true`, toast „Dokument je izvezen i sačuvan u istoriji.”, `printCount=1`, baza sadrži izmenu.
- `settingsAbort` (request success pa `tx.abort()`): toast „upis je prekinut”, dijalog otvoren, keš i baza ostaju na prethodnoj vrednosti.
- `pageExceptions`: `[]`.

## 4. Regresioni testovi

`tests/v541/h01-data-integrity.test.mjs` - 10/10 PASS:
1. Storage sloj: Promise semantika, keš, `QuotaExceededError`, `AbortError`, clone greška.
2. Podešavanja: quota/abort, dupli klik = jedan upis, retry + reload.
3. Preuzimanje: rollback i retry.
4. Zatvaranje/otvaranje naloga: poruka potvrde sa brojem naloga, rollback i retry.
5. Brisanje istorije: rollback i retry.
6. Setup: skip/done atomicnost i retry.
7. Potpisi/serviseri: upload/rename/delete rollback i retry.
8. Prodavci: add rollback i retry.
9. `exportDoc`/`#bSnap`: istorija pre izvoza, neuspeh bez print-a, uspeh posle retry-ja.
10. `saveNalog`: retry posle kvote bez zagađenja `flush`-a.

Postojeći `tests/phase2/storage-integrity.test.mjs` (5/5), `tests/characterization/01/03/05` i svi ostali core testovi prolaze (48/48 u `test-core-after.txt`).

## 5. Ograničenja

- Simulirane su `DOMException('QuotaExceededError')`, `AbortError` i clone greška; stvarni disk-full/kvota na Windows profilu i prekid napajanja usred IDB upisa **NIJE TESTIRANO** (zahteva fizički disk/kvotu).
- Stvarni korisnički podaci nisu korišćeni; sve je na `small` fixture-u i izolovanim profilima.
