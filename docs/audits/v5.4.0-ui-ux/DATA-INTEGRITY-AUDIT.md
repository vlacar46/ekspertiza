# Data integrity audit — Ekspertiza v5.4.0

Dokazi: `EVIDENCE/functional-probe.json`, `EVIDENCE/scale-*-probe.json`, `EVIDENCE/audit-results.json`, kod `js/storage.js`, `storage/local-store.js`, `orders/order-store.js`, `storage/backups.js`, `storage/restore.js`, `storage/archives.js`, `storage/annual.js`, `ui/photos.js`, `ui/history.js`, `ui/settings.js`, i testovi `tests/phase2/*`, `tests/phase5/p3-rollover.test.mjs`, `tests/phase5/p4-restore.test.mjs`, `tests/characterization/05-backup-storage.test.mjs`.

Svi testovi korišćeni u ovom auditu su rađeni na izolovanim profilima i sintetičkim podacima (`small`/`1000`/`10000` fiksturi i audit-generisani sintetički zapisi). Stvarni korisnički podaci i postojeći Brave profil nisu dirani. Pravi restore/preuzimanje na korisničkim podacima **NIJE TESTIRANO**.

## 1. Arhitektura čuvanja podataka (kratko)

- IndexedDB baza `ekspertiza-v5`, object store-ovi: `podaci` (kv), `fotografije` (photos po ključu `nalog:<broj>` / `nacrt`), `rezervne_kopije` (backup metadata/snapshots). Shema se validira pri otvaranju (`missingStores`, `js/storage.js`).
- `EkspertizaDB` drži keš (`cache`) i red upisa (`enqueue`). `setLocals` radi **optimistički** upis u keš, pa redni async upis u IndexedDB sa rollback-om na grešku; `flush()` čeka red i baca `StorageWriteError` ako je bilo neuspeha; `lastWriteFailure()` vraća poslednji failure.
- `LS` (`storage/local-store.js`) je sinhroni adapter: `LS.set` poziva `EkspertizaDB.setLocal`, vraća `true` odmah; `PREZ.set` isto za `preuzimanje`.
- `Hist` (`orders/order-store.js`) čuva istoriju kao jedan niz `istorija_ekspertiza` (bez hard cap-a; UI upozorava na 45k/50k); `Hist.save(force)` gradi snapshot, ažurira `istorija_ekspertiza` + `nalozi` + `zadnji_br` kroz `setManyOwned` i čuva `lastSavePromise`.
- `Nal` (`nalozi`) je izvor osnovnih podataka naloga; dokumenti u istoriji čuvaju `f` snapshot; `Nal.ensureView()` dopunjava `naloge` iz istorije za starije zapise.
- Backup slojevi:
  - legacy/idb: `EkspertizaDB.autoBackup()` (najviše 12 auto kopija, bez fotografija, throttle 1 h dirty / 24 h clean), ručni `saveImportedBackup`, `restoreSnapshot`;
  - launcher v5.4: `.ekpz` arhive po kategorijama (dnevni metadata-only, nedeljni/mesečni/godišnji sa fotografijama, ručni/safety bez rotacije), streaming, SHA-256, manifest;
  - restore engine (`storage/restore.js`): full restore iz `.ekpz`/legacy JSON, merge godišnje arhive, single-order restore, konflikti, safety backup pre primene, restore journal i recovery, bez `import-*` zapisa za v5.4.
- Migracija (`MigrationService` + `ui/migration.js`): source čita staru bazu read-only; upload tokenom; target validira format, prazan profil, SHA-256 kanonskog zapisa i brojače, rollback na mismatch.

## 2. Potvrđeni nalaz

### H-01 — Neusklađeni (fire-and-forget) upisi uz lažni uspeh (HIGH)

Detaljno u `FUNCTIONAL-BUGS.md` § H-01. Za integritet podataka najvažnije:

- **Optimistički sloj je ispravan kada se pravilno čeka** (`saveNalog`, `Nal.remove`, `Nal.rename`, `restore`), ali **`LS.set`/`PREZ.set`/`setServiser`/`setup`/`dSetSave`/`ordClose`/`history delete` ga zaobilaze** tako što ne čekaju obećanje i ne proveravaju `lastWriteFailure()`.
- Na simulirani `QuotaExceededError`: keš i baza se rollback-uju (to je dobro), ali UI ostaje u novom stanju i prikazuje uspeh; posle reload-a izmena je izgubljena (`functional-probe.json`).
- `exportDoc` i toolbar „Sačuvaj“ (`#bSnap`) ne čekaju `Hist.lastSavePromise`; mogu prijaviti „sačuvano u istoriji“ iako je async upis istorije pao. `F2`/`Ctrl+S` put (`ui/ux.js:573-576`) to ispravno hvata.
- **Posledica:** tiho gubljenje podešavanja, evidencije preuzimanja, ručnog zatvaranja naloga, brisanja dokumenta iz istorije, setup podešavanja, aktivnog servisera/potpisa pri kvota/I/O grešci. Nema korupcije postojeće baze — stari podaci ostaju sačuvani.
- **Popravka i rizik:** vidi `FUNCTIONAL-BUGS.md` H-01. Preporuka je centralni async put sa `await flush()` i rollback UI-ja; dodati testove za svaki tok.

## 3. Sumnja / rizik

### S-01 — Fotografije bez limita veličine (SUSPICION)

- `ui/photos.js:37-46`: ručni upload čuva originalne bajtove i rezoluciju kao base64 data URL bez kompresije i bez provere veličine. `EkspertizaDB.updatePhotos(key, fn)` upisuje ceo niz fotografija jednog naloga kao jedan record.
- **Rizik:** velike/telefonske slike (12 MP = 4–6 MB, base64 +33%) i više desetina slika mogu dostići kvotu IndexedDB-a (posebno ako je disk pun ili u profilu sa malom kvotom); tada `addPhotos` hvata grešku i prikazuje toast „Fotografije nisu trajno sačuvane…“ (dobar deo), ali korisnik može ostati bez sačuvanih fotografija, a `saveNalog`/backup mogu biti usporeni. Takođe `backupSnapshot(withPhotos=true)` i PDF generisanje drže sve base64 slike u memoriji.
- **Status:** nije reproducirano kvotom u ovom auditu; procena iz koda i veličina. Kamera (van obima, nije dirana) namerno čuva originale i ima SHA-256 proveru.
- **Preporuka:** politika veličine (npr. upozorenje/odbijanje >20 MB po slici ili ukupno >X MB po nalogu), prikaz `navigator.storage.estimate()` pre dodavanja, opcija kompresije za ručne slike (ne dirati kamera tok bez saglasnosti), i test sa realnim velikim slikama.

## 4. Provereno i ispravno (dokazi)

### 4.1 Osnovni upisi i red
- `tests/phase2/storage-integrity.test.mjs` (5/5 prošlo): golden backup restore; atomični multi-key upisi i redosled; **simulirani neuspeh atomičnog upisa** (rollback keša i transakcije, `lastWriteFailure`, UI greška samo za `saveNalog`); fotografije i potpisi preživljavaju export/restore; `validateSnapshot` odbija malformirane backup-e bez diranja podataka; `storageStatus`/backup metadata cache konzistentni.
- `tests/phase2/migrations.test.mjs` (3/3 prošlo): sveža instalacija kompletna shema i setup mode; neuspešna legacy photo migracija se bezbedno oporavlja (stara baza sačuvana, nema gubitka); delimični backup se restaurira i aplikacija se diže sa default-ima.
- `tests/characterization/05-backup-storage.test.mjs` (6/6 prošlo): shema i snapshot sa/bez fotografija; `restoreSnapshot` validacija i replacement; `autoBackup` throttle i retention (max 12); `Nal.remove` briše nalog, istoriju, closed marker, pickup i fotografije; settings export/import; legacy localStorage/photo migracija čuva IDB precedence i ne dira nelegacy ključeve.
- `tests/characterization/01-orders-numbering.test.mjs` (5/5): `saveNalog` odbija nepotpune/duplikate bez promene baze; `editNalog` rename kroz sve strukture i fotografije; draft autosave/restore.
- `tests/characterization/06-phase1-architecture.test.mjs` (2/2): bazni tekstovi ostaju imutabilni; cancel podešavanja vraća live preview i hint-ove.

### 4.2 Backup i restore
- `tests/phase5/p4-restore.test.mjs` (4/4 prošlo): full `.ekpz` restore sa safety backup-om, podacima/fotografijama, bez `import-*` zapisa, journal cleared, external import-file; metadata-only restore čuva postojeće fotografije; annual MERGE + single-order (conflicts default skip, overwrite only eksplicitno, idempotentno, restoredKeys); legacy v5 JSON restore, safety failure abort, cancel, recovery iz journal-a.
- `tests/phase5/p3-rollover.test.mjs` (2/2 prošlo): arhiviranje godina (preview, decline, confirm, IDB deletions), planHash race abort, dashboard year filter/returned filter, history bez trim-a i 45k/50k upozorenje.
- `EkspertizaDB.autoBackup` legacy: max 12 automatskih kopija, bez fotografija (dokumentovano u UI tekstu); launcher `.ekpz` je glavni backup put u v5.4.
- Raniji phase4/phase5 testovi (nisu svi ponavljani u ovom audit prolazu, ali postoje u suite-u): scheduler, rotacija, crash recovery, upload prekidi, validacija manifesta, put traversal/zip bomb/tamper, disk full preflight, E2E launcher backup.

### 4.3 Fotografije i sinhronizacija
- `camera.js` / camera testovi (nisu dirani u ovom auditu): atomski `updatePhotos`/`appendCameraPhoto` sa SHA-256 i ACK posle commit-a; `target_changed` guard. Ručne fotografije idu kroz `updatePhotos`, sa undo toastom i čuvanjem originala (UX test „photos… real upload trigger, original manual bytes“ prošao).
- Označeni rizik: `savePhotos`/`deletePhotos` u `Nal.rename`/`Nal.remove` se pozivaju posle kv commit-a; ako brisanje fotografija padne, ostaje orphan zapis (nema gubitka podataka, ali zauzima prostor). Kod `history.js` brisanja `deletePhotos(...).catch(()=>{})` je tiho; preporuka da se orphan po mogućstvu počisti ili prijavi.

### 4.4 Arhiva i podešavanja
- `storage/archives.js` ima limite (MAX_ENTRY_UNCOMPRESSED 256 MB, MAX_TOTAL 16 GB), chunking KV/foto zapisa i SHA-256 proveru; `tests/phase5/p5` (nije ponovljen u ovom prolazu) pokriva expiry/permanent/export/delete i UI upozorenja.
- Podešavanja se čuvaju pod `ekspertiza_podesavanja_servisa`; izvoz/uvoz podešavanja (`settings-transfer.js`/char. 05) poštuje golden i ne dira nepoznate ključeve; cancel dijaloga vraća theme/look/fx (char. 06 prošao).
- `lastSavePromise` i rollback keša u `setLocals` sprečavaju da neuspeli upis ostavi keš u lažnom stanju; problem je što UI sloj ne čita rezultat (H-01).

## 5. Rizici po prioritetu

1. **P0 — H-01:** svaki od pogođenih tokova može tiho izgubiti izmenu; popraviti i pokriti testovima.
2. **P2 — S-01:** politika veličine/kompresije fotografija i praćenje kvote; dokumentovati kapacitet.
3. **Hardening:** čistiti orphan fotografije posle neuspelog brisanja; prikazati `EkspertizaDB.lastWriteFailure()` kao vidljivo upozorenje u statusnoj traci; razmotriti inkrementalni upis istorije radi performanse i veličine transakcije.

## 6. Šta nije testirano

- Stvarni disk full / realna browser kvota (simuliran je samo `put` exception).
- Restore stvarnih korisničkih podataka i podataka iz postojećeg Brave profila (**NIJE TESTIRANO**; profil nije diran).
- Prekid napajanja/ubistvo procesa usred realnog IndexedDB upisa (postojeći crash/journal testovi pokrivaju launcher restore/arhivu na sintetičkim podacima).
- Migracija celog starog profila kroz `ui/migration.html` (SHA-256 transfer) — **NIJE TESTIRANO** end-to-end kroz pravi browser profil.
