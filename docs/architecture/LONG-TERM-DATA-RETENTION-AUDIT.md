# LONG-TERM DATA RETENTION, ANNUAL ARCHIVING & COMPRESSED BACKUP — PHASE 0 AUDIT

Datum: 2026-12-26  
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`  
Baseline: branch `main`, HEAD/tag `v5.3.1` (`b75c70530f78d4f791a5a0f431abff31572761b4`), `version.json` = `5.3.1` / `2026.12.26-milestone-abc`  
Faza: **Phase 0 — read-only audit i predlog arhitekture za v5.4.0 (istorijski zapis; odluke su konačno rešene u Phase 1)**  
Status: **AUDIT COMPLETE — sve 17 odluka iz sekcije 12 su rešene u Phase 1; finalni tekst odluka je u `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md`, arhitektura u `PHASE1-ARCHITECTURE-v5.4.0.md`**

> Ova faza ne menja produkcijski kod, ne pravi commit/tag/push i ne dira instaliranu aplikaciju, produkcijski Camera Bridge, korisnicke podatke, backup foldere ni `-release` radni prostor.
> Jedini novi artefakt je ovaj dokument (`docs/architecture/LONG-TERM-DATA-RETENTION-AUDIT.md`).
> Svi brojevi i primeri u dokumentu dolaze iz izvornog koda i izolovanih/sintetickih test fixture-a; nema stvarnih korisnickih podataka.

---

## 1. Izvrsni rezime

Sistem trenutno ima **dva nezavisna, potpuno samostalna (full-snapshot) backup mehanizma**:

1. **In-page IndexedDB backup** (`js/storage.js`, `storage/backups.js`, `js/app.js`):
   - automatski `EkspertizaDB.autoBackup()` pravi snapshot **bez fotografija** u `rezervne_kopije` store (throttle 1h kada je baza menjana, inace 24h), cuva najnovijih **12 zapisa ukupno** (ne samo auto);
   - dugme „Napravi backup sada“ (`createManualBackup()`) poziva `autoBackup(true)` i upisuje zapis sa `kind: 'auto'`, pa ga rotacija tretira kao automatski;
   - „Preuzmi backup“ pravi v5 JSON fajl (sa ili bez fotografija) i skida ga kroz browser download;
   - „Vrati backup“ ucitava ceo `.json` fajl u memoriju (`file.text()` + `JSON.parse`), radi plitku validaciju, bez safety kopije, i jednom IndexedDB transakcijom zamenjuje `podaci` + `fotografije`, a originalni snapshot zauvek cuva kao `import-<ts>` zapis u `rezervne_kopije`.

2. **Launcher backup** (`launcher/BackupService.cs`, `launcher/LauncherApp.cs`, `ui/backup-agent.js`):
   - launcher poseduje folder, scheduler, settings/state/journal fajlove i loopback API (`/api/backup/*`);
   - aplikaciona stranica preko `#backup=<token>` agenta salje **ceo snapshot kao jedan JSON body** (`JSON.stringify(snapshot)`), opciono sa fotografijama;
   - launcher pise `.part`, racuna SHA-256, stream-validira v5 format, pise crash journal, atomically rename-uje fajl, cuva state i rotira **samo** `Ekspertiza-auto-*.json` (podrazumevano 30); rucni/safety/existing fajlovi se ne brisu;
   - forma/velicine su iskljucivo **nekompresovani JSON** (`ekspertiza-backup` v5), nema manifesta, nema kategorija daily/weekly/monthly/annual, nema godisnjih arhiva, nema deduplikacije, nema merenja ustede, nema restore-a iz launcher fajla (restore ide kroz istu in-page formu).

**Kljucni nalazi (detalji u sekciji 6):**

| ID | Nalaz | Rizik za v5.4.0 |
| --- | --- | --- |
| F-01 | `istorija_ekspertiza` se tiho sece na `HIST_MAX = 50000` zapisa (`orders/order-store.js`), iako UI kaze „bez ogranicenja“ | Dugorocno cuvanje podataka nije moguce bez arhive/izvora istine |
| F-02 | Godina naloga nije eksplicitno polje: izvodi se iz `broj` sufiksa (`-yy`), slobodno unetog `f_d_prijem` i `vreme` prvog upisa | Automatski rollover moze pogresno klasifikovati nalog; potrebna deterministicna pravila + perzistentni indeks |
| F-03 | „Zatvoren“ status postoji samo kao rucni map `nalozi_zatvoreni`; „zavrsen“ se izvodi iz dokumenata (`FINISH_DOCS` + `docDone`) | Granica arhiviranja mora biti jasno definisana za sve kombinacije dokumenata/reversa/preuzimanja |
| F-04 | Svaki backup je puna kopija; fotografije su base64 data URL-ovi u svakom backup-u koji ih ukljucuje | Linearno dupliranje velikih podataka; kompresija sama ne resava dupliranje |
| F-05 | In-page `autoBackup` cuva 12 zapisa ukupno (ukljucujuci `import`), a „manual“ dugme pravi `kind:'auto'` | Manual/import kopije mogu biti rotirane; suprotno zahtevu „manual backups never deleted by rotation“ |
| F-06 | Launcher rucni backup fajlovi se nikada ne rotiraju; import snapshot se cuva u IDB bez ogranicenja | Nekontrolisan rast diska/IDB kvote |
| F-07 | In-page restore ucita ceo fajl u memoriju, ne pravi safety backup, ne proverava semantiku dubinski, `version` razlicit od 5 je samo warning | Nije bounded-memory, nije rollback-safe na nivou podataka, nema potvrde bezbedne kopije |
| F-08 | Launcher agent salje ceo JSON string preko `fetch` body-ja; launcher `MaxUploadBytes = 512 MB`, zahteva `Content-Length`, ne podrzava chunked | Veliki snapshot sa fotografijama trosi visestruko memorije u WebView2 |
| F-09 | Nema kompresije, manifesta, integritetnog sidecar-a, ni mera ustede; status prikazuje samo broj fajlova i grubi `navigator.storage.estimate()` | Ne ispunjava compression/manifest/space-monitoring zahteve |
| F-10 | Nema kategorija weekly/monthly/annual, nema catch-up-a propustenih slotova osim „danas“ logike; nema annual arhive ni 5-godisnje politike | Zahteva nov scheduler/state/retention model |
| F-11 | `NAL.remove`/`Nal.rename`/history brisanje rukuju fotografijama asinhrono posle kv commita; moguci orphan zapisi | Arhiviranje/restore mora imati eksplicitnu konzistentnost i reconciliation |
| F-12 | `rezervne_kopije` i `fotografije` su odvojeni store-ovi bez referencijalnog integriteta; `photoKey = 'nalog:'+broj` ili `'nacrt'` | Potrebno definisati sta pripada nalogu/arhivi i sta je orphan |

**Preporuceni pravac (detalji u sekciji 7–11):**
- Zadrzati **v5 JSON format kao citljiv i uvozan** (legacy kompatibilnost) i kao eksplicitni „legacy izvoz“.
- Uvesti **jedan novi kontejnerski format** `.ekpz` (ZIP + manifest `archive-manifest.json`, `schema: 1`), sa streaming C# writer/reader-om u launcher-u i streaming validacijom; kompresija **lossless** (Deflate za JSON/tekst; `STORE` za vec kompresovane formate), izbor formata potvrditi benchmark-om u Phase 1.
- **Launcher ostaje vlasnik fajlova, foldera, scheduling-a, rotacije, prostora, manifesta i crash journal-a**; aplikacija ostaje vlasnik IndexedDB podataka, semantike naloga/godina, UI-ja i primene restore-a u jednoj IDB transakciji.
- **Annual rollover**: pripremi i verificiraj arhivu (temp → validacija → fsync/atomic rename → indeks/audit), pa tek onda u jednoj IDB transakciji ukloni arhivirane zapise iz aktivnih store-ova; idempotentan crash journal i retry.
- **Dedup se ne uvodi u prvoj v5.4.0 isporuci** (osim eventualno intra-archive dedup u kasnijoj fazi sa dokazanim uslovima). Razlog: single-file self-contained arhiva je jednostavnija za verifikaciju/restore/GC; globalni content-addressed store sa refcounting-om nosi rizik gubitka podataka i nije neophodan za osnovne zahteve.
- **5-godisnja politika**: arhive starije od N godina (default 5, podesivo, `permanent` opcija) dobijaju status `EXPIRED`, korisnik dobija upozorenje i mogucnost izvoza; **nema automatskog brisanja** — brisanje samo na eksplicitnu potvrdu uz audit zapis.

---

## 2. Trenutna arhitektura i tok podataka

### 2.1 Topologija

- **Web aplikacija** se servira sa `http://127.0.0.1:8080/` (launcher loopback HTTP server) ili preko `x.bat` eksternog servera. Origin je isti za WebView2 profile.
- **IndexedDB `ekspertiza-v5` (version 1)** je primarni i jedini izvor istine za korisnicke podatke u WebView2/pretrazivacu.
- **Launcher (`EkspertizaLauncher.exe`, .NET Framework 4.8 WinForms + WebView2)** poseduje:
  - loopback HTTP server (`launcher/HttpStaticServer.cs`, handleri: `MigrationService`, `CameraIntegrationService`, `BackupService`);
  - backup folder (default `%LOCALAPPDATA%\EkspertizaBackups`), state folder (default `%LOCALAPPDATA%\EkspertizaLauncher`);
  - scheduler timer, session leases, crash journal, rotaciju fajlova;
  - update/rollback za aplikacioni paket (odvojeno od korisnickih backup-a; `UpdateService.cs` backup-a aplikacione fajlove, ne korisnicke podatke).
- **Web stranica je jedini pisac u IndexedDB** (`storage/backups.js`, `js/storage.js`, `ui/*`, `orders/*`). Launcher nikada ne otvara IndexedDB direktno.
- **Camera Bridge / Android aplikacija** rade odvojeno (telefon → Bridge → launcher `/api/camera/*` → stranica `appendCameraPhoto`); njihove interne baze/queue nisu deo `ekspertiza-v5` backup-a.
- **Rezim `x.bat` / postojeci server**: launcher ne pokrece svoj server; `BackupService.MarkExternalServerMode()` postavlja `backupAvailable=false`; backup agent se ne eksponira; UI prikazuje „Backup: nije dostupan (x.bat)“.

### 2.2 Mapa relevantnih fajlova

| Fajl | Uloga |
| --- | --- |
| `js/storage.js` | `window.EkspertizaDB`: otvaranje/migracije IndexedDB, serijalizovana mutaciona queue, `getLocal/peekLocal/setLocal/setLocalOwned/setLocals/flush`, `getPhotos/savePhotos/deletePhotos/updatePhotos/appendCameraPhoto`, `exportSnapshot/MakeSnapshot`, `autoBackup`, `listBackups/getBackup`, `restoreSnapshot/saveImportedBackup/importMigrationStores`, `validateSnapshot`, `stats`, `storageStatus`, `updatePhotos`, `appendCameraPhoto` |
| `storage/backups.js` | UI operacije: `updateBackupInfo`, `exportFullBackup`, `restoreFullBackup`, `createManualBackup` |
| `ui/backup-agent.js` | `window.EkspertizaBackupAgent`: cita `#backup=<token>` i `#restore=1` iz fragmenta, cita `/api/backup/next`, salje snapshot na `/api/backup/upload?id=...`, heartbeat 2s, `pagehide` → `/unavailable`, `notifyRestored` → `/restored`, `openRestore` |
| `js/app.js` | `init()`: `EkspertizaDB.init()`, UI inicijalizacija, prvi `autoBackup()`, interval 1h, `pagehide` → `autoBackup()` |
| `storage/local-store.js` | `LS` adapter (`LS.get/set/setOwned/setMany/setManyOwned`), `PREZ` (preuzimanje akumulatora) |
| `orders/order-store.js` | `HIST_MAX=50000`, `Hist` (istorija dokumenata), `Nal` (nalozi, rename/remove/ensureView) |
| `orders/order-rules.js` | `DOCS`, `FINISH_DOCS`, `NAL_IDS`, `brojKey`, `verdict`, `docDone`, `conflicting`, `requiredDocumentFields` |
| `orders/order-numbering.js` | `nextOrderNumber`, `nextBr`, `rememberBrUpdates`, `rememberBr` (`zadnji_br`, `zadnji_br_god`) |
| `core/dates.js` | `fd`, `pd`, `fbr`, `yy`, `today`, `dfmt`, `dnum` (parsiranje/formiranje datuma) |
| `ui/dashboard.js` | `buildOrders`, `orderBy`, `renderDash`, `openOrder`, `saveNalog`, `newNalog`, `editNalog`, `closedMap`, `openChooser`, `deleteOrderFlow` |
| `ui/photos.js` | `photoKey()` (`nalog:<broj>` ili `nacrt`), `loadPhoto`, `addPhotos`, `removePhotoAt`, `persistPhotos`, `renderPhotos` |
| `ui/history.js` | render/PDF/import/delete istorijskih dokumenata; brisanje poslednjeg dokumenta moze obrisati `nalog:<broj>` fotografije |
| `ui/form.js` | `newDoc`, `saveDraft`, `refresh`, `newNalog`, validacija polja, `draft_v3` |
| `ui/camera.js` | `appendCameraPhoto('nalog:'+orderNo, photoRec, guard, meta)`; photo record `{d,w,h,sha256,sourceId,source:'camera',addedAt}` |
| `ui/migration.js`, `launcher/MigrationService.cs` | jednokratna migracija browser → WebView2 IndexedDB (`podaci`, `fotografije`, `rezervne_kopije`), atomic `importMigrationStores` |
| `launcher/BackupService.cs` | cela launcher backup logika: settings/state/journal, API, scheduler, upload/validacija/finalizacija, rotacija, journal recovery, status, UI modeli |
| `launcher/LauncherApp.cs` | launcher UI: backup kartica (`RefreshBackupUi`), `RunManualBackupAsync`, `OpenBackupFolder`, `ShowBackupSettings`, `RestoreFromBackupEntry`, `BackupSettingsDialog` |
| `launcher/LauncherCore.cs` | `FileUtil.WriteAllTextAtomic/Sha256File/SafeDeleteDirectory`, `Logger`, `LogSanitizer`, `LauncherInfo.LauncherVersion = "5.3.1"`, `LauncherIpc`, `HttpUtil` |
| `launcher/Models.cs` | `LauncherConfig` (ukljucuje `BackupDirectory`, `AutoBackup`, `BackupKeep`, `BackupIncludePhotos`, `BackupAutoRotate`) |
| `launcher/Program.cs` | CLI/hook-ovi (`--backup-*`, `--serve`, `--rollback`, `--status`), `ResolveStateDir` |
| `index.html` | Settings → Podaci backup dugmad (`#bkNow`, `#bkDownload`, `#bkDownloadPh`, `#bkRestore`, `#bkRestoreFile`, `#bkInfo`), dashboard/nav |
| `settings/settings-transfer.js` | legacy izvoz/uvoz podesavanja (`Ekspertiza-podesavanja` v3; opciono istorija i `nalozi`) |
| `sw.js` | PWA cache lista; `/api/*` nije kesiran |
| `launcher/release-lib.mjs` | release allowlista (`APP_ROOT_FILES`, `APP_DIRS`), ZIP builder bezbednosne provere; novi produkcijski fajlovi moraju biti u allowlisti |
| `tests/phase4/launcher-backup.test.mjs`, `launcher-hardening.test.mjs`, `launcher-hotfix.test.mjs`, `launcher-milestone-c.test.mjs` | postojeci backup/restore/session/crash testovi |
| `tests/phase2/storage-integrity.test.mjs`, `tests/characterization/05-backup-storage.test.mjs`, `tests/phase2/migrations.test.mjs`, `tests/phase2/large-dataset.test.mjs` | IndexedDB/backup/restore/migration/6k-10k karakterizacija |
| `tests/golden/outputs/small/Ekspertiza-v5-backup-*.json` | sinteticki golden v5 snapshot primeri (17 kv kljuceva, 2 fotografije) |

### 2.3 IndexedDB model (`ekspertiza-v5`, version 1)

Object stores i keyPath-ovi (nepromenjeni od Phase 1 / v5):

| Store | keyPath | Sadrzaj |
| --- | --- | --- |
| `podaci` | `key` | `{key: string, value: any}` — svi kv zapisi |
| `fotografije` | `key` | `{key: string, photos: Photo[], updated?: number}` |
| `rezervne_kopije` | `id` | `{id: string, createdAt: ISO, kind: string, snapshot: SnapshotV5}` |

**Poznati kv kljucevi** (iz golden v5 backup-a, 17 stavki; svi su deo backup-a):

| Kljuc | Tip / sadrzaj | Bezbednosno/retention znacenje |
| --- | --- | --- |
| `nalozi` | objekat `{ [broj]: {broj, vreme, f} }`; `f` ima `NAL_IDS` polja (18) | osnovni podaci naloga; `vreme` je prvo vreme upisa; nema eksplicitno polje godine/statusa |
| `istorija_ekspertiza` | niz snapshot dokumenata (max 50.000): `{doc, broj, korisnik, model, zakljucak, vreme, f, c, id, zav?, ponisteno?}`; `doc` ∈ `REVERS`, `EKSPERTIZA`, `SERVISNI IZVEŠTAJ`, `OPRAVDANA` | glavni dugorocni sadrzaj dokumenata; **tise se trimuje na 50k** |
| `nalozi_zatvoreni` | objekat `{ [broj]: ISO }` | rucno zatvoreni nalozi bez dokumenta |
| `preuzimanje` | objekat `{ [broj]: {dat, nap} }` | evidentirano preuzimanje akumulatora |
| `potpisi` | niz/mapa potpisa servisera | deo podesavanja; licni podaci |
| `ekspertiza_podesavanja_servisa` | objekat podesavanja (tema, naziv servisa, adresa, telefon, email, logoData, tekstovi, granice, `reversRok`, ...) | sadrzi PII servisa i logo (base64) |
| `custom_templates`, `tpl_use` | korisnicki sabloni/upotreba | deo podesavanja |
| `aktivni_serviser`, `prodavci_dodati`, `prodavci_uklonjeni`, `setup_done` | pomocni podaci | nije PII osim imena prodavaca/servisera |
| `doc` | poslednji aktivni tip dokumenta (string) | UI stanje, veoma malo |
| `draft_v3` | `{...Hist.snap(), base}` — tekuci nesacuvani obrazac | moze sadrzati PII kupca; backup ga ukljucuje |
| `v5_last_auto_backup` | epoch ms poslednjeg in-page auto backup-a | interni throttle marker |
| `zadnji_br`, `zadnji_br_god` | poslednji dodeljeni broj i njegova godina (`yy`) | brojcanje naloga |

Napomena: `ekp_backup_meta_v1` (localStorage) i `recent_orders_ui` (localStorage), kao i theme/accent hintovi u localStorage, **nisu** deo IndexedDB backup-a; `ekp_backup_meta_v1` je samo kes metadata liste backup-a (validira se poredjenjem broja zapisa u store-u).

**Zapis fotografije (`fotografije`):**

- kljuc: `nalog:<broj>` (npr. `nalog:12-26`) ili `nacrt` (za nesacuvan obrazac);
- `photos`: niz objekata `{ d: "data:image/...;base64,...", w, h, sha256?, sourceId?, source?, addedAt?, original? }`;
- manual dodavanje cuva originalne bajtove (`FileReader.readAsDataURL`, bez downscale/rekompresije), `source:'manual'`, `original:true`;
- kamera cuva original JPEG do `MAX_JPEG_BYTES = 64 MB`, `source:'camera'`, `sha256`, `sourceId`, `addedAt`; dedup unutar naloga po `sourceId` ili `sha256`;
- nema posebnog store-a za priloge/dokumente/fajlove; dokumenti se generisu iz kv podataka (Word/PDF/Excel/mail), a „prilozi“ u UI tekstu se odnose na fotografije.

### 2.4 Model v5 backup snapshot-a

Format (`js/storage.js` `makeSnapshot` / tests):

```json
{
  "format": "ekspertiza-backup",
  "version": 5,
  "createdAt": "2026-12-23T...Z",
  "photosIncluded": true,
  "kv": [ { "key": "nalozi", "value": { } }, ... ],
  "photos": [ { "key": "nalog:12-26", "photos": [ { "d": "data:image/png;base64,...", "w": 1, "h": 1 } ], "updated": 1798... } ]
}
```

- `exportSnapshot(withPhotos=true)` cita `podaci` (+ `fotografije` ako su ukljucene) u jednoj readonly transakciji; ne ukljucuje `rezervne_kopije` store (backup-i se ne rekurzivno pakuju).
- `validateSnapshot(s)` (JS, za UI): proverava `format`, `version` (≠5 je **samo warning**), `photosIncluded` tip, `kv`/`photos` nizove, broji validne zapise i duplikate kljuceva (duplikat je warning); ne validira dubinsku strukturu `value`/`photos` elemenata.
- Launcher `ValidateSnapshotFile` / `SnapshotStreamValidator` (C#, streaming): zahteva `format === "ekspertiza-backup"`, `version === 5`, `photosIncluded` bool (i da odgovara `includePhotos` zahtevu), `kv`/`photos` nizove, svaki kv zapis sa ne-praznim string kljucem i prisutnom vrednoscu, svaki photo zapis sa kljucem i nizom `photos`, svaku fotku kao objekat sa ne-praznim string `d`; racuna `kvEntries`, `photoRecords`, `photoCount`; dijagnostika gresaka je ocuvana kroz Phase 4.5 testove.
- Golden primeri: `Ekspertiza-v5-backup-2026-12-23.json` = 26.422 B (17 kv, 1 photo record, 2 sinteticke PNG fotografije); bez fotografija = 26.097 B.

### 2.5 Trenutni tokovi

#### A. In-page automatski backup (IndexedDB)

`js/app.js init()` → `EkspertizaDB.autoBackup()` → `runAutoBackup(false)`:

1. `last = getLocal('v5_last_auto_backup', 0)`; `dirty ? 1h : 24h` throttle;
2. `makeSnapshot(false)` (bez fotografija), `changeSeq`, `now`;
3. `ensureBackupMeta()` čita/kesira listu `{id, createdAt, kind}` iz `localStorage['ekp_backup_meta_v1']` (ako se poklapa broj zapisa sa store-om) ili skenira `rezervne_kopije`;
4. novi id `auto-<now>` eventualno `-<n>`; `nextMetaList` dodaje u listu; sortira po `createdAt` opadajuce; `keep = prvih 12 po createdAt`; `deleteIds = svi ostali` (bez obzira na `kind`!);
5. u jednoj readwrite transakciji nad `rezervne_kopije` + `podaci`: upisuje novi snapshot (`kind:'auto'`), brise `deleteIds`, azurira `v5_last_auto_backup`;
6. azurira in-memory meta kes i `dirty = changeSeq !== seq`.

Poziva se na init, svakih sat vremena, i na `pagehide`; `createManualBackup()` eksplicitno zove `autoBackup(true)` sto zaobilazi throttle ali je i dalje `kind:'auto'` i ulazi u istu 12-slot rotaciju.

#### B. In-page izvoz fajla / restore

- `exportFullBackup(withPhotos)`: `exportSnapshot` → `JSON.stringify(snap)` → `saveBlob('Ekspertiza-v5-backup[-bez-fotografija]-<YYYY-MM-DD>.json', Blob)` (ceo objekat u memoriji).
- `restoreFullBackup(file)`:
  1. `JSON.parse(await file.text())` (ceo fajl u memoriji);
  2. `validateSnapshot(snap)` (plitka provera); ako `!ok` → toast i prekid;
  3. `confirm('Vracanje backup-a zamenjuje sve trenutne podatke i fotografije. Nastaviti?')`;
  4. `EkspertizaCamera.suspend('restore')`;
  5. `EkspertizaDB.saveImportedBackup(snap)`:
     - `backupRec = {id:'import-'+Date.now(), createdAt, kind:'import', snapshot: s}` (puna kopija snapshot-a se trajno upisuje u `rezervne_kopije`!);
     - `doRestoreTx`: jedna readwrite transakcija `podaci` + `fotografije` (+ `rezervne_kopije` za import zapis): `kv.clear()`, ako `photosIncluded !== false` `fotografije.clear()`, upis snapshot kv zapisa i svih photo zapisa (i rec bez `photos` niza!), upis import zapisa; posle commit-a rebuild in-memory cache + eventualno re-aplikovanje optimistic write-ova koji su stigli posle pocetka restore-a;
  6. `EkspertizaBackupAgent.notifyRestored()` → launcher `/api/backup/restored` (invalidira dnevni auto state i `autoInvalidatedBeforeUtc`); zatim `toast` i `setTimeout(() => location.reload(), 700)`.
- Nema safety backup-a pre restore-a; nema dry-run provere IDB kvote; `photosIncluded:false` ne brise postojece fotografije (samo preskace `clear` i `photos` je prazan) — sto znaci da „restore bez fotografija“ zadrzava stare fotografije u bazi; to je postojece ponasanje i vazno za kompatibilnost.

#### C. Launcher dnevni automatski backup

`BackupService` konstruktor: ucita config/defaults → `backup-settings.json` → CLI override → normalizacija → `backup-state.json` → `RecoverUploadJournal()` (ako postoji) → `CleanupStaleParts()` → `RequestFilesRefresh(true)` → timer `SchedulerTick` (default 10s).

`SchedulerTick`:
- azurira sesije (stale page leases), detektuje promenu lokalnog datuma (`lastObservedDate`, resetuje retry), preskace ako je external mode / disabled / `!appReady` / `running`, preskace ako je `lastAutoSuccessDate == today` (osim na promeni datuma), preskace ako retry nije dospeo; inace `QueueCheck(trigger)` → `CheckDailyIfDueAsync(trigger)`.

`CheckDailyIfDueAsync`:
- trazi `settings.Enabled`, `appReady`, `!running`;
- ako je `lastAutoSuccessDate == today` → `already_today`;
- `FindValidAutoBackupForDate(dir, today)`: trazi `Ekspertiza-auto-<YYYY-MM-DD>_*.json`, preskace prazne i one starije od `autoInvalidatedBeforeUtc`, sortira po mtime, stream-validira kandidata; ako nadje validan, upisuje recovery success state i vraca `already_today`;
- inace `RequestBackupAsync("auto", trigger, s.IncludePhotos)`.

`RequestBackupAsync(kind, trigger, includePhotos)`:
- normalizuje kind (`auto|manual|safety`, ostalo → `manual`);
- odbija external mode, `running`, `!appReady`;
- proverava `EnsureWritableDirectory(dir)` i slobodan prostor (`free < freeReserveBytes` → `disk_full`);
- postavlja `running=true`, `pending`, `activeTcs`, upisuje `lastAttemptStatus='running'` u state (atomic); ceka da agent preuzme zahtev kroz `/api/backup/next` (poll 700ms), salje `{id, kind, trigger, includePhotos, requestedAtUtc}`;
- nadgleda: upload timeout (apsolutni deadline), session stale → `DeferActiveIfCurrent` (`app_unavailable`), ukupni timeout (`timeoutMs`, default 180s) → `FailActiveIfCurrent("timeout")`.

Agent (`ui/backup-agent.js`) `poll()` → `GET /api/backup/next` → ako dobije request: `EkspertizaDB.exportSnapshot(includePhotos)` → `JSON.stringify(snap)` → `POST /api/backup/upload?id=<id>` (`Content-Type: application/json`, `X-Backup-Token`, `X-Backup-Page`); greska → `POST /api/backup/error`.

`HandleUpload` (launcher):
- validira sesiju/request id, `uploadInProgress=false`, `AppReadyLocked()`;
- postavlja `uploadInProgress=true`, `uploadDeadlineUtc = now + uploadTimeoutMs` (default 180s);
- zahteva `Content-Type: application/json`, odbija `Transfer-Encoding`, `Content-Length` mora postojati, `length <= 512 MB`;
- `EnsureWritableDirectory`, `CleanupStaleParts`, free space: `free < reserve || length > free - reserve` → `disk_full` (507);
- temp fajl `<dir>/.ekspertiza-backup-<requestId>.part` (`FileMode.CreateNew`), stream citanje u 64 KB bufferima uz SHA-256 i periodican `CheckUploadActive` (provera deadline/otkazivanja); `fs.Flush(true)`;
- cleanup ostalih stale `.part` (osim aktivnog);
- `ValidateSnapshotFile(tmp, requestIncludePhotos, out counts, cancel callback)` (streaming JSON parser);
- `WriteJournalLocked(...)` pre rename-a: `{id, finalName, finalPath, kind, trigger, includePhotos, sha256, kvEntries, photoRecords, photoCount, size, createdAtUtc, localDate}` u `backup-journal.json` atomic;
- `finalName = UniqueBackupName(dir, KindPrefix(kind), now)` → `Ekspertiza-<auto|manual|safety>-<yyyy-MM-dd_HHmmss>[-N].json`;
- `FoundationMove(tmp, finalPath)` (File.Move, bez overwrite);
- (test hook `--backup-crash-after-move` → `Environment.Exit(86)`);
- `FinishActiveSuccessLocked`: upisuje success result i state (`lastSuccess*`, `lastAutoSuccess*` za auto, poslednji attempt, record), **ako je kind auto i settings.AutoRotate → `RotateAutoLocked(dir, finalPath, settings.Keep)`**, brise journal, refresh liste, oslobada `running`;
- odgovor JSON sa `BackupRunResult` (`ok, code, message, id, kind, trigger, fileName, filePath, size, sha256, createdAtUtc, kvEntries, photoRecords, photoCount, photosIncluded`).

Cleanup na gresku/abort: brise `.part`, ako final nije „handed off“ brise i final, brise journal; odgovarajuce fail/defer stanje; ogranicen `DrainRequestBody`.

#### D. Launcher crash journal recovery

`RecoverUploadJournal()` na startu:
- nevalidan/necitljiv journal → `backup-journal.json.invalid-<stamp>` (ne brise dokaz);
- proverava `finalPath`/`finalName` (mora `Ekspertiza-*.json` u folderu), da final postoji, da nije vec zabelezen kao success, da nije stariji od novijeg state success-a (ako jeste → obrise necommit-ovan final ako nije `lastSuccessPath` i arhivira journal);
- ponovo stream-validira final, proverava SHA-256, upisuje success state (uz rollback state-a ako save pukne; tada journal ostaje za retry), brise journal.

#### E. Launcher rotacija

`RotateAutoLocked(dir, currentPath, keep)`:
- uzima samo `Ekspertiza-auto-*.json` u root folderu, izbacuje `currentPath`, sortira po `LastWriteTimeUtc` opadajuce (pa naziv), zadrzava `keep - 1` najnovijih + trenutni; ostale brise (`fi.Delete()`), loguje svaku gresku brisanja i nastavlja;
- ne dira `manual`, `safety`, `existing`, niti bilo koji drugi fajl/folder.

#### F. Launcher settings/state/status/UI

- **Settings** (`backup-settings.json`): `enabled`, `directory`, `keep` (1–1000, default 30), `includePhotos`, `autoRotate`. `LauncherConfig` ih mapira iz `launcher.config.json` (`BackupDirectory`, `AutoBackup`, `BackupKeep`, `BackupIncludePhotos`, `BackupAutoRotate`). `UpdateSettings` atomic cuva; ako je enable, proverava folder writable; ako je disable, dozvoljava i nedostupan folder; na gresku cuvanja rollback in-memory; `POST /api/backup/settings` podrzava i alias `folder`, `maxBackups`.
- **State** (`backup-state.json`): `lastSuccess*`, `lastAutoSuccess*`, `lastAttempt*`, `lastError`, `lastAttemptSize`, `nextAutoRetryAtUtc`, `autoInvalidatedBeforeUtc`, `records` (poslednjih 200 status zapisa). `lastAttemptStatus='running'` na startu se pretvara u prekinut failure i zakazuje retry.
- **Status API** (`GET /api/backup/status` i `GET /api/backup/settings`): vraca `BackupUiStatus` + `files` listu (filename/kind/size/mtime) iz background cache-a (`RequestFilesRefresh` + `WaitForFilesRefresh`).
- **Launcher UI** (`LauncherApp.cs`): kartica „Automatski backup“ sa status pill-om, folderom, zadnjim backup-om/velicinom/brojem, sledecim ocekivanim, poslednjim pokusajem/greskom, dugmadima „Napravi backup sada“ (`RequestBackupAsync("manual","manual", includePhotos)`), „Otvori folder backup-a“, „Podesi backup.“ (`BackupSettingsDialog`), „Vrati iz backup-a.“ (samo otvara in-page Settings → Podaci → Vrati backup uz upozorenje; ne cita launcher fajl direktno). Nema progress bara niti dugmeta za otkazivanje aktivne operacije.
- **External/x.bat mode**: `MarkExternalServerMode` + UI onemogucava dugmad; `backupAvailable=false`; API ne izdaje token u URL-u.

#### G. In-page prikaz backup statusa

`updateBackupInfo()` cita `EkspertizaDB.stats()` + `listBackups()` + `navigator.storage.estimate()` i prikazuje u `#bkInfo`: `Arhiva: N naloga · M fotografija · K automatskih kopija (bez fotografija) · zauzeto X MB [· poslednji backup: ...]`. Ovo je jedini prikaz velicine i prilicno je grub/nepouzdan (`estimate` ukljucuje ceo origin, ne samo bazu; ne prikazuje kompresiju ni ustede).

### 2.6 Godina, broj naloga, „otvoren/zatvoren/zavrsen“

- **Broj naloga**: format `<redni>-<yy>`, regex `^(\d+)-(\d+)$` (`brojKey`). `nextBr()` racuna iz `zadnji_br`/`zadnji_br_god` i svih `broj` vrednosti u `istorija_ekspertiza` + kljucevima `nalozi`. `fbr(v)` dodaje `-yy()` ako unos nema `-` ili `/`, gde je `yy()` = poslednje dve cifre **trenutne sistemske lokalne godine**.
- **Godina naloga nije eksplicitno polje.** Kandidati za izvodjenje godine:
  1. sufiks `broj` (`-24` → 2024; dvocifreni, nema veka);
  2. `f_d_prijem` (string `dd.mm.yyyy.`, korisnik ga unosi; `fd()` za kratke unose koristi **trenutnu** godinu);
  3. `vreme` (ISO timestamp prvog upisa naloga/dokumenta; `Nal.putUpdates` cuva postojece `vreme` pri kasnijim izmenama);
  4. `f_d_prodaja` (datum prodaje, cesto stariji).
  Ova polja mogu biti medjusobno nekonzistentna (rucna izmena broja/datuma, kopiranje naloga, uvoz starijeg backup-a u novoj godini).
- **`nalozi`** nastaje kada se sacuva NALOG; `Hist.save()` cuva snapshot dokumenta u `istorija_ekspertiza` i istovremeno `Nal.putUpdates()` osvezava `nalozi` (spaja `NAL_IDS` polja). Stariji zapisi bez `nalozi` (samo istorija) se u `Nal.ensureView()` rekonstruisu iz najnovijeg dokumenta za svaki `broj` (u memoriji + upis). Dokumenti u istoriji bez `nalozi` zapisa (npr. `broj` prazan ili obrisan nalog) dobijaju kljuc `#<id>`.
- **`buildOrders()`** (dashboard) formira order objekte spajanjem `Nal.ensureView()` i svih `Hist.peek()` snapshota po `broj` (ili `#id`). Za svaki order:
  - `docs[doc]` = najnoviji snapshot po `vreme` za taj tip dokumenta;
  - `fin` = `FINISH_DOCS` (`EKSPERTIZA`, `SERVISNI IZVEŠTAJ`, `OPRAVDANA`) dokumenti koji su `docDone()` i nisu `ponisteno`; konfliktne odluke (opravdana vs neopravdana) se razresavaju u korist novijeg, stariji se filtriraju iz `fin`;
  - `docDone(x)`: `OPRAVDANA` → `!!x.f?.od`; `REVERS` → `false`; ostali → ne-prazan `zakljucak`; `ponisteno` → `false`;
  - `closed = !!closedMap()[key]` (`nalozi_zatvoreni`);
  - `done = fin.length > 0 || closed` (zavrsen dokument ili rucno zatvoren);
  - `opr = fin.some(d => verdict(docs[d]) === true)` (opravdana reklamacija);
  - `cekaPrez = !!(prez && !prez.ok && done)` — revers postoji, preuzimanje nije evidentirano, a nalog je zavrsen/zatvoren;
  - `prijem` = `pd(fd(nf.f_d_prijem))` ili iz istorije ili fallback na datum iz `vreme`;
  - `zavrsetak` = najnoviji `zav`/`vreme` iz `fin` ili ISO timestamp iz `nalozi_zatvoreni`;
  - `rok` = `prijem + T().revers.rokDana` (default 8 dana).
- **Kljucni slozeni slucajevi** koje rollover mora pokriti: revers bez ekspertize (otvoren); ekspertiza bez zakljucka (u izradi, nije `done`); opravdana bez `od` (nije `done`); rucno zatvoren nalog bez dokumenta (`closed`); konflikt opravdana/neopravdana (jedan `ponisteno`); nalog sa dokumentima ali bez `Nal` zapisa (samo `#id`); istorija bez `broj`; `cekaPrez` na zavrsenom/closed nalogu; nalog sa `broj` u formatu koji ne odgovara `^\d+-\d+$`; `Nal.rename`/`Nal.remove` koji menjaju/brisu kljuceve i fotografije.
- **Brisanje/izmena**: `Nal.remove(broj)` jednom kv transakcijom brise `nalozi[broj]`, `preuzimanje[broj]`, sve `istorija_ekspertiza` zapise sa tim `broj`, `nalozi_zatvoreni[broj]`; tek posle commit-a asinhrono `EkspertizaDB.deletePhotos('nalog:'+broj)` (ako padne, ostaje orphan fotografija). `Nal.rename(a,b)` azurira sve kv mape + istoriju, zatim kopira fotografije na novi kljuc i brise stari (greska moze ostaviti duplikat/orphan). `ui/history.js` brisanje poslednjeg dokumenta naloga (kada vise nema snapshot-a sa tim `broj`) brise i fotografije `nalog:<broj>` ako nalog nije trenutno otvoren u formi.
- `draft_v3` moze biti jedini nosilac nesacuvanog rada; nije vezan za `naloge`.

---

## 3. Odgovori na eksplicitna audit pitanja

1. **Da li su backup-i full snapshot ili referenciraju druge backup-e?**  
   Svi postojeci backup-i su **potpuno samostalni full snapshot-i**. Ni in-page `rezervne_kopije` ni launcher fajlovi ne sadrze reference na druge backup-e, niti dedup. Svaki launcher backup sadrzi kompletan set kv zapisa (+ opciono sve fotografije). In-page auto backup je takodje pun snapshot svih kv zapisa, bez fotografija.

2. **Da li se fotografije dupliraju?**  
   **Da, visestruko.** (a) Ishodiste: svaka fotografija postoji jednom u `fotografije` store-u. (b) Svaki in-page download/launcher backup koji ukljuci fotografije embeds base64 string u JSON (base64 je ~33% veci od binarnog sadrzaja). (c) In-page `saveImportedBackup` cuva jos jednu punu kopiju celog snapshot-a (ukljucujuci sve fotografije) u `rezervne_kopije` za svaki import. (d) Launcher dnevni backup sa fotografijama pravi novi fajl svaki dan; rotacija cuva `Keep` (default 30) auto fajlova, sto znaci do 30 kopija svih fotografija. Nema cross-backup dedup-a.

3. **Da li postoji deduplikacija ili cross-backup reference?**  
   Ne. Jedina dedup logika je unutar jednog naloga pri `appendCameraPhoto` (isti `sourceId` ili `sha256` se ne dodaje ponovo). Nema content-addressed store-a, nema refcounting-a, nema GC-a.

4. **Gde se podaci fizicki cuvaju?**  
   Korisnicki podaci: IndexedDB `ekspertiza-v5` u WebView2 User Data Folder-u (launcher state folder `WebView2`), odnosno browser profilu kada se koristi external browser. Launcher backup fajlovi: u izabranom backup folderu (default `%LOCALAPPDATA%\EkspertizaBackups`). Launcher settings/state/journal: `%LOCALAPPDATA%\EkspertizaLauncher` (ili `--state`/`StateDir`). In-page backup zapisi: u IndexedDB `rezervne_kopije`. Legacy browser podaci: odvojen browser profil, migriraju se jednokratno kroz `ui/migration.html` (samo `podaci`, `fotografije`, `rezervne_kopije`).

5. **Sta je „parcijalan nalog“ / kako se prepoznaje?**  
   U modelu ne postoji formalno polje „parcijalan“. Nalog moze biti: (a) samo u `nalozi` (sacuvan NALOG, bez dokumenata) — `buildOrders` ga prikazuje kao otvoren; (b) sa reversom (otvoren, `docDone(REVERS) === false`); (c) sa ekspertizom/izvestajem bez zakljucka (dokument u izradi, `done=false`); (d) sa opravdanom bez `od` (u izradi); (e) sa zavrsenim dokumentom (`done=true`) ali jos bez preuzimanja (`cekaPrez=true`); (f) rucno zatvoren (`nalozi_zatvoreni`) — `done=true` bez dokumenta; (g) konfliktne odluke (jedan dokument `ponisteno`); (h) istorijski snapshot bez `Nal` zapisa (`#id`); (i) nesacuvan `draft_v3`. Arhiviranje mora odluciti da li se „parcijalan“ nalog sme arhivirati: predlog — samo `done` (zavrsen dokument ili rucno zatvoren) se arhivira automatski; sve ostalo ostaje aktivno i vidljivo.

6. **Kako se pouzdano odredjuje otvoren/zatvoren?**  
   Trenutno: `closed` iskljucivo iz `nalozi_zatvoreni[key]`; `done = fin.length > 0 || closed`. To je **izvedeno stanje** koje zavisi od istorije dokumenata (i `ponisteno`/konflikata) i rucnog map-a. Za v5.4 rollover: koristiti istu definiciju (`done`), ali je zamrznuti u planu arhive (`planHash`, snapshot vremena) i u manifestu; nikada ne arhivirati nalog koji je u trenutku commita `!done`. Rucno zatvoren nalog (`closed`) je zatvoren; nalog sa samo reversom je otvoren; nalog sa ekspertizom bez zakljucka je otvoren.

7. **Sta je „istorija naloga“ i kako je vezana za nalog?**  
   `istorija_ekspertiza` je niz snapshota dokumenata; vezuje se za nalog preko polja `broj` (string). Jedan nalog moze imati vise dokumenata istog tipa kroz vreme (istorija izmena) i vise razlicitih tipova; `buildOrders` uzima najnoviji po tipu za prikaz, ali arhiva mora sacuvati **sve** snapshote tog `broj` da bi restore bio potpun. `zav` je prisutan samo za zavrsene dokumente; `ponisteno` za odluke ponistene konfliktom. Snapshot-i bez `broj` nisu vezani za nalog (`#id`) i moraju ostati aktivni ili biti eksplicitno obradjeni.

8. **Mogu li vise naloga deliti fotografije?**  
   Ne po strukturi: kljuc je `nalog:<broj>` (jedan nalog) ili `nacrt` (jedan aktivan draft). Ali: `Nal.rename` kopira fotografije na novi kljuc; brisanje poslednjeg dokumenta naloga brise `nalog:<broj>`; ako vise istorijskih zapisa ima isti `broj` dele isti photo kljuc; stari/orphan `nalog:<old>` posle rucnih intervencija/uvoza moze postojati bez naloga. Nema internog dedup-a izmedju razlicitih naloga cak i ako je ista slika dodata u dva naloga (osim sto `appendCameraPhoto` dedupira samo unutar istog kljuca). Zato arhiva mora cuvati photo zapis po kljucu i ne sme pretpostaviti deljenje.

9. **Sta restore trenutno zahteva / od cega zavisi?**  
   In-page restore zahteva ceo v5 JSON u memoriji, plitku validaciju i potvrdu; zamenjuje `podaci` i `fotografije` (osim `photosIncluded:false` gde fotografije ostaju), cuva import snapshot u `rezervne_kopije` (povecava IDB), suspenduje kameru, obavestava launcher (`/restored`) i reload-uje stranicu. Ne postoji restore pojedinog naloga, restore iz godisnje arhive, restore iz launcher fajla bez browser file picker-a, niti automatski safety backup. Launcher `RestoreFromBackupEntry` samo otvara in-page sekciju; ne cita backup fajl. Restore zahteva da launcher/session bude dostupan za `/restored` (ako nije, samo preskoci notifikaciju; app se i dalje reload-uje).

10. **Da li je bezbedno uvesti godisnje arhiviranje bez rizika po postojece podatke?**  
    Moze biti bezbedno samo ako se strogo postuju invarijante: (a) arhiva se prvo napravi, kompletno validira (svi entry SHA-256, manifest, brojevi zapisa, streaming round-trip proba) i atomically finalizuje; (b) tek posle toga se u jednoj IDB transakciji uklanjaju arhivirani zapisi; (c) postoji crash journal za obe faze i idempotentan recovery; (d) nikad se ne brise izvor pre potvrdjene arhive; (e) pre restore-a arhive/rollover-a pravi se safety kopija; (f) svi postojeci v5 JSON backup-i ostaju citljivi; (g) arhiva je self-contained (ukljucuje `nalozi`, sve istorijske snapshote, `nalozi_zatvoreni`, `preuzimanje` i `fotografije` za arhivirane kljuceve); (h) nema dedup-a/refcount-a u prvoj verziji. Uz ove uslove rizik je kontrolisan, ali zahteva pazljivu implementaciju i testove prekida u svakoj tacki.

---

## 4. Zahtevi v5.4.0 vs trenutno stanje (gap analiza)

| Zahtev v5.4.0 | Trenutno stanje | Gap / posledica |
| --- | --- | --- |
| Organizacija po godinama: tekuce sve, prethodna otvorena, starije zatvorene u arhivi | Dashboard prikazuje sve naloge bez godisnjeg filtera; nema arhive | Potreban godisnji filter + ARHIVA UI + indeks godina |
| Automatski rollover sa validacijom pre uklanjanja aktivnih zapisa; idempotentno/crash-safe | Ne postoji | Novi plan/validacija/journal/2-phase commit/retry |
| Kompresija svih tipova backup-a (daily/weekly/monthly/manual/annual) | Samo nekompresovani JSON (auto/manual/safety) | Novi `.ekpz` kontejner + streaming writer/reader |
| Ocuvanje v5 kompatibilnosti i restore starih formata | Postoji v5 JSON citac i restore | Zadrzati v5 read/restore i legacy izvoz; novi citac pored |
| Manifest `archive-manifest.json` (verzionisan) | Ne postoji | Definisati schemu `schema:1` + verifikaciju |
| Compression benchmark pre izbora formata | Nije radjen | Phase 1 benchmark gate (vidi 8.3) |
| Streaming, bounded-memory kompresija/validacija; nikad ceo DB/foto/arhiva u memoriji | Launcher validacija je streaming, ali agent salje ceo JSON string; in-page restore cita ceo fajl; export JSON.stringify svega | Potreban streaming protokol page↔launcher i streaming reader/writer |
| Otkazivo i bezbedno ciscenje | Upload timeout/abort cisti `.part`/journal/final; nema UI cancel dugmeta; nema cancel za in-page/rollover | Proširiti na arhivu/restore/rollover + UI cancel/progress |
| Dedup samo ako dokazano pouzdan; refcount/GC nikad ne brise referencirane objekte | Nema dedup-a | Preporuka: bez dedup-a u v5.4.0; eventualno intra-archive u kasnijoj fazi uz stroge testove |
| Rotacione kategorije: daily 30, weekly 4, monthly 12, annual 5 god; nezavisni restore points; propusteni slotovi na sledecem pokretanju; rotacija tek posle validacije novog backup-a; manual se nikad ne brise | Samo auto dnevni (30), rotacija auto fajlova po mtime; propusteni dani se ne nadoknadjuju; manual/safety se ne brisu (osim in-page `kind:'auto'`/import bug) | Nov scheduler/state po kategoriji; slot/tag metadata; catch-up pravilo; zadrzati manual/safety izvan rotacije |
| 5-godisnja politika: starije od 5 god `EXPIRED`, upozorenje, izvoz, nema automatskog brisanja bez potvrde + audit | Ne postoji | Status/retention racunanje, UI upozorenja, export, potvrda brisanja + audit log; podesivo/permanent |
| Merenje prostora stvarnim velicinama i ustedama; fail-safe kod nedostatka prostora (ne brisati stare pre uspeha) | Launcher ima free-space preflight za upload i rotaciju posle success-a; in-page ima grubi `estimate()`; nema mera ustede po arhivi | Merenje raw/compressed/IDB, prikaz, preflight za arhivu/restore, fail-closed |
| Restore: legacy v5, novi kompresovani, daily/weekly/monthly/annual arhive, pojedinacni nalog iz godisnje arhive, cela arhiva; transakciono/rollback-safe; bez overwrite bez potvrde; safety backup prvo | Postoji samo full v5 JSON restore bez safety kopije; nema pojedinacnog/arhivskog restore-a | Novi restore engine sa safety kopijom, dry-run validacijom, konflikt pravilima i rollback-om |
| UI: glavni prikaz tekuce + prethodna otvorena, jasno ARHIVA, lista/pretraga/detalji/izvoz/provera/restore, backup summary sa merenim velicinama/ustedama/statusom, progress i cancel | Nema arhive; backup info je grub; launcher nema progress/cancel | UI izmene u postojecem stilu (bez redizajna) + launcher proširenja |
| Bezbednost: path traversal, zip bomb, limiti, atomic writes, temp, journal, cleanup, cancellation, bez tajni/PII u testovima | Postoji dobra osnova (atomic state, `.part`, journal, sanitizacija logova, Host/Origin/token, limit 512MB, streaming validacija); nema ZIP/limit pravila | Definisati zip/container limite i testove; nastaviti sanitizaciju i izolovane testove |

---

## 5. Ogranicenja i pretpostavke

- **Bez redizajna UI**: dodaju se elementi (ARHIVA ulaz, godisnji filter, dijalog arhive, progress/cancel) u postojece tokove i stil (`ux.css`/`style.css`), ne menja se osnovni izgled.
- **Bez promene generatora, semantike dokumenata, golden izlaza i IndexedDB formata** osim ako je eksplicitno odobreno. Novi kv kljucevi su aditivni (`arhiva_*`), stari klijenti ih ignorisu.
- **v5 JSON backup ostaje podrzan za citanje i restore**; novi `.ekpz` je dodatan format. v5.3.1 klijent ne moze citati `.ekpz`, pa se nudi i „Legacy v5 izvoz“.
- **Sve testiranje** iskljucivo sa sintetickim podacima i izolovanim temp folderima; bez stvarnih korisnickih podataka/tajni/kljuceva.
- **Nema oblaka/mreze**: sve lokalno (loopback), kao i do sada.
- **Rezim `x.bat`/eksterni server**: backup i arhiva nisu dostupni (kao postojece ponasanje); potvrditi da v5.4 zadrzava isto (open question).

---

## 6. Registar rizika i tehnickih nalaza

| ID | Oblast | Nalaz | Posledica | Predlog |
| --- | --- | --- | --- | --- |
| F-01 | Istorija | `HIST_MAX = 50000`; `Hist.save()` radi `l.slice(-HIST_MAX)` | Tihi gubitak najstarijih dokumenata pri dugom radu; suprotno UI tekstu | Odluka: podici/ukloniti limit ili arhivirati po godini pre dostizanja limita; testirati 50k+ |
| F-02 | Godina naloga | Nema polja godine; `broj`/`f_d_prijem`/`vreme` mogu da se razilaze; `fd()` za kratke datume koristi tekuci datum | Automatski rollover moze pogresno svrstati nalog | Deterministicni `orderYear` + perzistentni indeks (`arhiva_indeks_v1`) uz pravila prioriteta i audit; rollover plan se prikazuje/preview-uje |
| F-03 | Status | `done` izvedeno iz istorije + rucnog map-a; revers/ekspertiza bez zakljucka/opravdana bez od | Arhiviranje „parcijalnog“ naloga moze ukloniti aktivan rad | Arhivirati samo `done === true`; ostalo aktivno + upozorenje; plan zamrznut pre commita |
| F-04 | Dupliranje | Svaki backup pun snapshot; base64 fotografije u svakom; launcher default `IncludePhotos=true` | Brz rast prostora; spori upload-i | Kompresija + `STORE` za medije; screenshot/photo politika po kategoriji (npr. daily bez fotografija? odluka); dedup kasnije |
| F-05 | In-page retention | 12 zapisa ukupno (ukljucujuci import); „manual“ je `kind:'auto'` | Manual/import moze nestati rotacijom | Razdvojiti `manual`/`safety` od auto retention-a; in-page manual cuvati kao `manual` i ne brisati; ili ukloniti dupliranje sa launcher backup-om |
| F-06 | Nekontrolisan rast | Launcher manual/safety se ne rotiraju; IDB import zapisi se nikad ne brisu | Popunjenje diska/IDB kvote | Prikaz merenih velicina, upozorenje, eksplicitno ciscenje starih import-a (uz potvrdu); manual se ne brise automatski |
| F-07 | Restore | Ceo fajl u memoriji; plitka validacija; `version≠5` samo warning; nema safety kopije; `photosIncluded:false` cuva stare fotografije | Rizik od pogresnog/pokvarenog restore-a, OOM | Novi streaming restore engine, safety backup prvo, semanticka validacija, dry-run, jasna potvrda |
| F-08 | Memorija | Agent `JSON.stringify` celog snapshot-a; `fetch` body; launcher limit 512MB | Visestruka memorija u WebView2/launcher-u | Streaming chunked protokol po zapisu/segmentu; validacija i kompresija u toku |
| F-09 | Format | Nema kompresije, manifesta, perzistentnog integriteta (samo SHA u state recordu) | Ne ispunjava zahteve; nema verifikacije arhive | `.ekpz` + `archive-manifest.json` + entry SHA-256 + verify API |
| F-10 | Scheduling | Samo dnevni auto; nema weekly/monthly/annual; nema catch-up-a za propustene dane | Ne ispunjava rotacione kategorije | Nov state/scheduler po kategorijama sa slotovima i pravilom catch-up-a |
| F-11 | Konzistentnost | `Nal.rename/remove` i history brisanje rade fotografije posle kv commita; orphan moguc | Arhiva/restore moze imati visak/manjak fotografija | Reconciliation korak u planu arhive; orphan politika (arhivirati uz kljuc ili prijaviti) |
| F-12 | DB semantika | Nema foreign key-eva; photo kljuc `nalog:<broj>`/`nacrt`; istorija bez `nalozi` (`#id`) | Arhiva moze propustiti zapis | Plan pokriva sve izvore: `nalozi`, `istorija` po `broj`, `zatvoreni`, `preuzimanje`, `fotografije`; orphan izvestaj |
| F-13 | IDB kes | `ekp_backup_meta_v1` validira samo broj zapisa, ne id-jeve/createdAt | Retka nekonzistentnost liste backup-a | Validirati i hash/ids ili ukloniti kes; arhivski indeks uvek proveravati |
| F-14 | Migracija | `importMigrationStores`/`ui/migration.js` poznaju tacno 3 store-a; `rezervne_kopije` snapshot-i se prenose u celini (veliki payload) | Novi store/kljucevi mogu biti nepreneti ili preveliki | Ne uvoditi novi object store bez odobrenja; arhivski indeks drzati u kv + launcher state; ako se doda store, azurirati migraciju i testove |
| F-15 | Version/API | API rute nemaju rate limit/velicinu za sve (mali body limiti postoje); file identifikatori u novim rutama moraju biti bezbedni | Path traversal ako se prihvati sirova putanja | ID-based allowlist unutar backup foldera; nikad ne prihvatati `..`, apsolutne puteve, druge drajvove |
| F-16 | Logovi/privatnost | Manifest i arhiva sadrze PII (kupci, servis, potpisi, logo); log sanitizacija postoji za tajne | Curenje u logove/testove | Nikad ne logovati sadrzaj/manifest; bez tajni u arhivi/manifestu; test fixture sinteticki |
| F-17 | ZIP bezbednost (novo) | Nema ZIP citaca/writera u produkciji (samo release-lib ZIP builder za paket) | Zip slip/bomb rizik pri uvozu/verifikaciji | Definisati limite i validaciju (sekcija 9) pre implementacije |
| F-18 | Rotacija i mtime | Rotacija se oslanja na `LastWriteTimeUtc`; kopiranje/restore fajlova menja mtime | Pogresan redosled/rotacija | U manifestu/state koristiti `createdAt`/slot umesto mtime za nove arhive; mtime samo fallback za legacy |

---

## 7. Predlozena arhitektura v5.4.0

### 7.1 Principi

1. **Lossless i self-contained**: svaka arhiva/backup je potpuna, nezavisna, bez spoljnih referenci; kompresija ne sme izgubiti nijedan bajt (nema lossy rekompresije JPEG-a; mediji se cuvaju u originalnim bajtovima).
2. **Fail-safe redosled**: prvo pripremi → validiraj → atomically commit-uj novi fajl → pa tek onda rotiraj/brisi/uklanjaj aktivne zapise. Nikad obrnuto.
3. **Streaming svuda**: nijedan sloj (agent, launcher, IDB, restore) ne ucitava celu bazu/arhivu/fotografiju u jedan veliki string/buffer osim pojedinacnog zapisa u granicama (npr. jedna fotografija).
4. **Backward compatibility**: v5 JSON ostaje citljiv/restore-ovan; legacy launcher fajlovi (`Ekspertiza-auto-*.json` itd.) ostaju vidljivi i netaknuti; stari kv kljucevi se ne menjaju; novi kljucevi su aditivni.
5. **Jedan pisac po domenu**: stranica = IndexedDB podaci i semantika naloga; launcher = fajlovi, folder, scheduling, retention, prostor, manifest, integritet.
6. **Bez automatskog brisanja korisnickih/potrosenih arhiva**: EXPIRED samo informise; brisanje je eksplicitna korisnicka akcija + audit.

### 7.2 Kontejner `.ekpz` (predlog; finalno potvrditi benchmark-om)

- **Fizički format**: ZIP (PKWARE APPNOTE), UTF-8 nazivi (flag bit 11), bez enkripcije, bez symlink/atributa specijalnih fajlova, bez data descriptor-a ako nije nuzno; metode: `8` (Deflate) za JSON/tekst, `0` (Store) za JPEG/PNG/PDF/DOCX/XLSX i druge vec kompresovane binare (politika se odredjuje po tipu/entropiji; po potrebi probna kompresija malog uzorka).
- **Ime fajla**:
  - backup: `Ekspertiza-<daily|weekly|monthly|annual|manual|safety>-<slot-stamp>.ekpz`;
  - godisnja arhiva: `Ekspertiza-archive-<YYYY>.ekpz`;
  - legacy: `Ekspertiza-<auto|manual|safety>-<stamp>.json` (ostaje, ne preimenuje se).
- **Struktura godisnje arhive** (primer):
  ```
  archive-manifest.json
  payload/format.json
  payload/orders/<orderKey>.json
  payload/history/<snapshotId>.json
  payload/maps/nalozi_zatvoreni.json
  payload/maps/preuzimanje.json
  payload/photos/<photoKey>.json
  ```
  Svaki entry je samostalan JSON dokument (originalne vrednosti; canonical UTF-8 JSON bez ASCII escaping-a za Unicode, ili po potrebi originalni JSON bytes za byte-identican round-trip). `payload/format.json` nosi `{ "format": "ekspertiza-archive-payload", "schema": 1, "source": { "backupFormat": "ekspertiza-backup", "backupVersion": 5 }, ... }`.
- **Struktura backup fajla (daily/weekly/monthly/annual/manual/safety)**:
  ```
  archive-manifest.json
  payload/snapshot.json        (v5 snapshot, opciono sa/bez fotografija po podesavanju)
  ```
  (ili split po sekcijama radi streaming validacije; `payload/snapshot.json` je jednostavniji za backwards-compatible restore; konacna odluka u Phase 1).
- **`archive-manifest.json` (schema 1)** — obavezan, UTF-8 JSON, bez tajni:
  ```json
  {
    "format": "ekspertiza-archive",
    "schema": 1,
    "kind": "annual-archive | backup",
    "category": "annual | daily | weekly | monthly | manual | safety",
    "createdAt": "2026-12-31T23:00:00.000Z",
    "appVersion": "5.4.0",
    "launcherVersion": "5.4.0",
    "year": 2025,
    "slot": "2026-W01 | 2026-01 | 2026 | null",
    "source": { "snapshotFormat": "ekspertiza-backup", "snapshotVersion": 5, "photosIncluded": false },
    "retention": { "years": 5, "permanent": false, "expiresAt": "2031-01-01T00:00:00.000Z" },
    "compression": { "container": "zip", "json": "deflate", "media": "store", "level": 6 },
    "counts": { "orders": 0, "historySnapshots": 0, "kvEntries": 0, "photoRecords": 0, "photos": 0, "entries": 0 },
    "orders": [
      { "key": "1-24", "year": 2024, "status": "closed", "prijem": "2024-03-14",
        "korisnik": "MARKO TESTIC", "model": "VARTA ...", "serijski": "...", "documents": 3, "photos": 1 }
    ],
    "entries": [
      { "path": "payload/orders/1-24.json", "type": "order", "size": 0, "compressedSize": 0, "method": "deflate", "sha256": "..." }
    ],
    "payloadSha256": "...",
    "manifestSha256": "..." 
  }
  ```
  Napomena: `orders` summary sluzi za listu/pretragu/detalje bez dekompresije payload-a; sadrzi samo prikazna polja (ne email/telefon/adresu); pun PII je ionako u payload-u. `manifestSha256` se racuna kanonski i cuva u launcher state/audit; unutar samog manifesta se ne moze pouzdano samopotvrditi, pa verifikacija racuna hash celog manifesta bez tog polja i uporedjuje sa zabelezenim hash-em u state-u (ili manifest ne sadrzi sopstveni hash, vec se hash cuva spolja + u audit logu).
- **Verifikacija**: streaming citanje ZIP central directory + svakog entry-ja; provera dozvoljenih naziva (bez `..`, bez `/` na pocetku, bez `\`, bez `:`/drajvova, normalizovana duzina), broja entry-ja, ukupnog i po-entry uncompressed size, kompresionog odnosa (zip bomb), CRC/SHA-256, semanticke validacije payload-a (v5 pravila za snapshot; za annual: svi `nalozi` kljucevi odgovaraju manifestu, svaki order ima pripadajuce history/photos zapise, mape konzistentne, `counts` odgovaraju). Rezultat verifikacije: `{ok, errors[], warnings[], counts, sizes}`; bez upisa u aktivne store-ove.

### 7.3 Godina, status i pravila arhiviranja

Predlog deterministicnih pravila (potvrditi u Phase 1):

- **`orderYear(order)`**:
  1. eksplicitni metapodatak `_arhiva_godina` ako postoji u indeksu (`arhiva_indeks_v1`) — najjaci;
  2. godina iz `f_d_prijem` ako je validan datum (parsiran `fd`/`pd`, proveriti da nije „slucajno“ tekuci datum za kratke unose? Za `f_d_prijem` stalno 8-cifreni unos; ako nije, tretirati kao nepoznato);
  3. sufiks `broj` (`-YY`): tumaciti kao 2000+YY za YY<70, 1900+YY inace (ili pravilo dogovoreno; trenutno `brojKey` samo sortira); proveriti da se poklapa sa `f_d_prijem` ako je poznat;
  4. `vreme` prvog upisa (lokalni datum);
  5. ako se kandidati razlikuju → `ambiguous` (nalog ostaje aktivan, upozorenje u rollover preview-u, korisnik bira u preview-u ili se koristi prioritet).
- **`isClosed(order)`** = `done` po `buildOrders` logici u trenutku plana (`fin.length > 0 || closedMap[key]`). `done` se racuna iz zamrznutog skupa istorije; `ponisteno` se ne racuna; rucni `closed` se racuna.
- **Sta se arhivira u godisnju arhivu `Y`** (na rollover-u na `Y+1`, kada je tekuce godina `Y+1`):
  - svi `done` nalozi sa `orderYear <= Y` (ukljucujuci prethodne zaostale zatvorene);
  - svi `istorija_ekspertiza` snapshot-i ciji `broj` pripada arhiviranim nalozima (ukljucujuci i dokumente u izradi/ponistene za taj broj — cuvaju se svi);
  - `nalozi_zatvoreni[broj]` i `preuzimanje[broj]` za arhivirane naloge;
  - `fotografije['nalog:'+broj]` za arhivirane naloge (i orphan photo zapisi za te kljuceve ako postoje);
  - snapshot-i sa `broj` bez `nalozi` zapisa: ako `done` nije moguce utvrditi → ostaju aktivni + upozorenje; ako je `doc` zavrsen i zakljucak postoji (`docDone`), moze se tretirati kao zatvoren kandidat uz pravilo (odluka).
- **Sta ostaje aktivno**:
  - svi nalozi tekuce godine `Y+1` (otvoreni i zatvoreni);
  - svi **otvoreni** nalozi iz starijih godina (ukljucujuci prethodnu godinu) — vidljivi u glavnom prikazu sa upozorenjem „stariji otvoren nalog“;
  - `draft_v3`, podesavanja, potpisi, sabloni, `zadnji_br*`, `v5_last_auto_backup`, aktivni `nacrt` photos i orphan `nacrt` zapisi.
- **Glavni prikaz**: podrazumevano `tekuća godina (svi) + prethodna godina (samo otvoreni)`; stariji otvoreni u posebnoj grupi „Raniji otvoreni“ (da ne nestanu); zauvek dostupni preko ARHIVA dijaloga. Filter godina u dashboard-u (chipovi) i pretraga.
- **Kada se pokrece rollover**:
  - na prvom `app-ready`/init u novoj godini, i na eksplicitnu korisnicku akciju „Arhiviraj godinu“ (preview + potvrda);
  - pre kreiranja arhive proveriti da li za tu godinu vec postoji validna arhiva (`archiveId = year + planHash`), radi idempotentnosti;
  - ako ima otvorenih/ambiguous naloga iz starijih godina: prikazati upozorenje i izbor „Arhiviraj samo zatvorene“ (default) ili „Prekini“; nikad ne arhivirati otvorene;
  - ako nema kandidata (0 naloga) → zabeleziti da je godina „prazna“ u indeksu (bez praznog fajla ili sa praznom arhivom? odluka: ne praviti fajl, upisati audit; test 0 orders).

### 7.4 Rollover transakcija (2-phase + journal)

Predlog sekvence (sve u launcher + app koordinaciji):

1. **Plan (app)**: `buildOrders` + istorija + photo keys → `plan = {year, planHash, orders[], historyIds[], photoKeys[], maps, counts}`; snimi `arhiva_journal_v1` u kv (`phase: 'planned'`). Prikazi preview/potvrdu po politici.
2. **Preflight (launcher)**: lock (single-flight sa backup/restore), provera foldera, slobodnog prostora (temp+final+rezerva), dozvola; vrati `archiveId`.
3. **Streaming upis (app→launcher)**: po entry-ju (order/history/photo) salji bajtove (chunkovano, uz `Content-Length` ili chunk API — vidi 7.7) u launcher temp; launcher racuna SHA-256, kompresuje (Deflate/Store) u ZIP temp i prati limite; app ne drzi vise od jednog zapisa/fotografije u memoriji.
4. **Manifest + finish (launcher)**: upise `archive-manifest.json`, zatvori ZIP, procita ga streaming radi validacije (CRC/SHA/limiti/JSON semantika), izracuna `payloadSha256`/`size`; `fs.Flush(true)` na temp fajlu; atomic rename na final `Ekspertiza-archive-<Y>.ekpz`; upise audit/index i journal `phase: 'archive_committed'` sa `{file, sha256, size, planHash}`; vrati potvrdu app-u.
5. **Primena brisanja (app)**: u **jednoj** IndexedDB readwrite transakciji: ponovo proveri `planHash`/da su svi arhivirani zapisi jos isti (optimistic concurrency; ako nije → abort bez brisanja i prijavi „podaci su izmenjeni, pokreni rollover ponovo“); obrisi `nalozi[broj]`, history snapshot-e iz plana, `nalozi_zatvoreni[broj]`, `preuzimanje[broj]`, `fotografije['nalog:'+broj]`; upisi `arhiva_indeks_v1[Y] = {archiveId, file, sha256, size, createdAt, status:'active', counts, ...}`; snimi journal `phase: 'completed'` (ili obrisi journal); rebuild in-memory cache (kao `doRestoreTx`), `flush()`.
6. **Recovery** (na init-u):
   - journal `planned`: nema commita → obrisi temp/plan, ostavi aktivne podatke;
   - journal `archive_committed` (postoji final + validan SHA/manifest, a brisanje nije primenjeno): ponovo pokreni korak 5 (idempotentno; proveri da li su zapisi vec uklonjeni → samo dopuni indeks/ocisti journal);
   - journal `deleting`/`completed`: dovrsi cleanup; ako final nije validan → nikad ne brisi aktivne zapise; prijavi gresku i sacuvaj temp/arhivu za dijagnostiku;
   - sve operacije moraju biti bezbedne ako se prekinu u bilo kojoj tacki (ukljucujuci `Environment.Exit` test hook).
7. **Rollback**: ako korak 5 pukne pre commit-a IDB transakcije, nista nije obrisano (transakcija atomična); ako je arhiva vec commit-ovana a brisanje pukne, recovery ponavlja brisanje, a arhiva ostaje vazeća (nema duplog gubitka; privremeno podaci postoje i aktivno i u arhivi — bezbedno stanje). Nikada ne brisati final arhivu ako su aktivni podaci vec uklonjeni.

### 7.5 Backup kategorije, scheduling i retention

- **Kategorije i default brojevi** (podesivo, cuva se u launcher `backup-settings.json` i UI):
  | Kategorija | Default keep | Slot (lokalno vreme) | Fajl |
  | --- | --- | --- | --- |
  | daily | 30 | svaki dan (`YYYY-MM-DD`) | `Ekspertiza-daily-<date>_<time>.ekpz` |
  | weekly | 4 | ISO nedelja (`YYYY-Www`, ponedeljak) | `Ekspertiza-weekly-<YYYY-Www>.ekpz` |
  | monthly | 12 | kalendarski mesec (`YYYY-MM`) | `Ekspertiza-monthly-<YYYY-MM>.ekpz` |
  | annual | 5 godina (politika isteka) | kalendarska godina (`YYYY`) | `Ekspertiza-annual-<YYYY>.ekpz` |
  | manual | neograniceno (ne rotira se) | po zahtevu | `Ekspertiza-manual-<stamp>.ekpz` |
  | safety | neograniceno (ne rotira se automatski) | pre restore-a/rollover-a | `Ekspertiza-safety-<stamp>.ekpz` |
- **Nezavisni restore points**: svaka kategorija ima svoj slot fajl i svoj brojac; rotacija jedne kategorije ne dira druge. (Ako je prostor kritican, dupliranje istog snapshot-a izmedju kategorija moze se optimizovati kasnije intra-archive dedup-om; u v5.4.0 prioritet je pouzdanost.)
- **Kada je slot due**: `daily` = tekući lokalni datum; `weekly` = tekuća ISO nedelja; `monthly` = tekući mesec; `annual` = tekuća godina; due ako `state.lastSlot[cat] !== currentSlot` i nema validnog fajla za taj slot. Na `app-ready` / tick / promena datuma → `QueueCheck` za sve kategorije (jedan po jedan, single-flight; ili jedan snapshot koji se upisuje u sve due kategorije — odluka, vidi open questions).
- **Propusteni slotovi** (aplikacija bila zatvorena): na sledećem pokretanju, kada je app ready, napravi se **jedan backup po due kategoriji za tekuci slot** (ne desetine zaostalih), a propusteni slotovi se upisu u audit (`missedSlots`, `satisfiedBy`) i prikazu u statusu; bez retroaktivnog pravljenja svih propustenih dana/nedelja (izbegava storm i dupliranje). Ako korisnik zeli backfill, opcija u settings (open question).
- **Semantika „rotacija tek posle validacije“**: novi backup se prvo finalizuje i validira (ukljucujuci manifest/verify); tek u `FinishActiveSuccess`-u (ili ekvivalentu) se racuna lista za brisanje po kategoriji, sortirano po `slot`/`createdAt` iz manifesta/state (ne mtime), i brise najstarije iznad `keep`; manual/safety se nikad ne uklapaju u broj niti brisu. Ako validacija/finalizacija ne uspe → nema brisanja.
- **Legacy fajlovi**: `Ekspertiza-auto-*.json` ostaju netaknuti i prikazani kao „legacy v5“; ne uklapaju se u novu `daily` rotaciju bez eksplicitne odluke (predlog: ne dirati ih automatski; ako korisnik zeli, posebna akcija „Konvertuj legacy“). `manual/safety` JSON ostaju.
- **In-page backup uskladjivanje**: in-page `rezervne_kopije` zadrzati za v5 kompatibilnost i offline/export, ali:
  - `autoBackup` retention odvojiti: rotirati samo `kind:'auto'` zapise, ne dirati `manual`/`import`/`safety`;
  - „Napravi backup sada“ u Settings → Podaci praviti `kind:'manual'` (ili eksplicitno obeleziti kao legacy in-page) i ne rotirati ga;
  - po mogucstvu ne duplirati launcher backup u IDB (izbegavati `import-*` cuvanje celog snapshot-a u IDB; cuvati samo mali metadata/audit ili import kao opcioni bez fotografija) — odluka zbog kompatibilnosti starih testova/golden-a.

### 7.6 Kompresija i benchmark

**Kandidati**:
- **ZIP + Deflate (zlib/DEFLATE raw)** — dostupan u .NET Framework 4.8 (`System.IO.Compression.ZipArchive`, `DeflateStream`) i u Node (`zlib`), bez novih native zavisnosti; standardni alat za pregled/verifikaciju. Ogranicenje: Deflate je slabiji od Zstd/Brotli na velikim JSON/tekstovima.
- **ZIP + Zstandard** — bolji odnos kompresije/brzine, ali zahteva native biblioteku (npr. `libzstd`/NuGet paket) koja nije deo .NET Framework-a; povecava release/packaging/bezbednosnu povrsinu i mora biti u allowlisti/instalateru. Moguce u buducnosti bez promene kontejnera (ZIP method ID 93) ako se doda pouzdan streaming provider.
- **Brotli/GZip** — GZip = Deflate + header, nista bolji; Brotli nije ugradjen u .NET Framework 4.8 (zahteva paket).
- **Bez kompresije / Store** — za vec kompresovane medije (JPEG/PNG/PDF/DOCX/XLSX).

**Preliminarni (indikativni) probe** — Node `zlib.deflateRawSync` level 6/9 nad postojecim sintetickim test artefaktima i sintetickim uzorcima (read-only, Phase 0; nije finalni benchmark):

| Uzorak | Raw (B) | Deflate-6 | Odnos | Deflate-9 | Vreme (6) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `Ekspertiza-v5-backup-2026-12-23.json` (sinteticki, 2 male PNG) | 26.422 | 4.559 | 17,3% | 17,1% | 0,5 ms |
| isti bez fotografija | 26.097 | 4.372 | 16,8% | 16,6% | 0,4 ms |
| `Nalozi-2026-12-23.xlsx` (vec ZIP) | 37.436 | 7.705 | 20,6% | 20,4% | 0,6 ms |
| `Servisni izvestaj...docx` (vec ZIP) | 167.352 | 165.988 | 99,2% | 99,2% | 4,1 ms |
| `Servisni izvestaj...print.html` | 222.378 | 159.163 | 71,6% | 71,6% | 5,6 ms |
| `PDF-izvoz-2026-12-23.zip` (PDF paket) | 2.850.604 | 2.771.810 | 97,2% | 97,2% | 75,8 ms |
| sinteticki nekompresibilni 1 MB | 1.048.576 | 1.048.901 | 100,0% | 100,0% | 26,2 ms |
| sinteticki PNG-like (deflate raw 512×512×3) | 786.683 | 786.928 | 100,0% | 100,0% | 19,6 ms |
| sinteticki Unicode tekst (~271 KB) | 270.950 | 19.673 | 7,3% | 7,3% | 1,8 ms |

Zakljucak probe: **JSON/tekst se odlicno kompresuje (uglavnom 15–25% originala; Unicode tekst ~7%)**, dok su **DOCX/XLSX/PDF/JPEG/PNG vec kompresovani** i ponovna Deflate kompresija ne donosi ustede (90–100%). Zato politika **`STORE` za medije/vec kompresovane formate i Deflate za JSON/tekst** u startu, bez dvostruke kompresije. Za realne backup-e gde dominiraju JPEG fotografije, ukupna usteda dolazi prvenstveno od JSON/metapodataka, a ne od slika.

**Finalni benchmark (Phase 1 gate, pre zakljucavanja formata)** — obavezan, na sintetickom korpusu (bez PII):
- JSON: snapshot sa 0/1/100/1.000/10.000 naloga, sa/bez fotografija, razliciti Unicode sadrzaji (srpska slova, emoji, dugi tekstovi), duplirani stringovi;
- mediji: sinteticki JPEG (razne velicine/kvaliteta), PNG, PDF, DOCX, XLSX; duplikati (isti bajtovi vise puta); osteceni/truncated fajlovi;
- metrike: raw size, compressed size, odnos, vreme kompresije/dekompresije, peak radna memorija (bounded proveriti), CPU, SHA-256 round-trip (byte-identical), velicina manifesta, uticaj nivoa kompresije (1/6/9);
- formati: Deflate (ZIP), po potrebi Zstd/Brotli kroz istu harness ako se razmatraju; odluka se dokumentuje u `docs/architecture/COMPRESSION-BENCHMARK-v5.4.0.md` + JSON rezultatima;
- kriterijumi prihvatanja: lossless round-trip 100%, streaming peak memory nezavisan od velicine ulaza, nema regresa u vremenu za 10k, Deflate JSON odnos i brzina zadovoljavaju cilj; ako ne, opravdati alternativu i njene zavisnosti.

### 7.7 Streaming protokol i memorijski model

Problem danas: `EkspertizaDB.exportSnapshot()` vraca ceo JS objekat, `JSON.stringify` pravi ogroman string, `fetch` body ga duplira, launcher gura kroz HTTP u `.part`. Sa fotografijama (base64) i 10k naloga to je visestruko memorije.

Predlog:
- **Snimak se ne pravi kao jedan JS objekat.** Novi streaming izvor u app-u (`Iterable`/async generator po zapisu) cita iz IndexedDB u malim transakcijama/batch-evima:
  - `format` header;
  - kv zapisi jedan po jedan (veliki kljucevi kao `istorija_ekspertiza`/`nalozi` mogu se dalje deliti po zapisu: npr. `nalozi` split po orderu, `istorija` split po snapshotu; ili slati kao jedan entry u chunkovima bez drzanja celog stringa — za vrlo veliku istoriju split je bolji);
  - photo zapisi pojedinacno (svaka fotografija je i dalje base64 string u postojecem formatu; za `.ekpz` payload cuva originalni JSON zapis ili ga kodira isto kao v5 da restore bude 1:1; dekodiranje base64 u binarne bajtove bi smanjilo ~25% i dozvolilo `contentSha256`, ali menja payload format pa zahteva novi schema i pažljiv round-trip — odluka u Phase 1; predlog: za v5 snapshot payload cuvati originalni JSON oblik, a `.ekpz` kompresuje JSON; kasnije opcija binarne fotografije u novom payload schema-i).
- **Transport page→launcher** (loopback, isti Host/Origin/token, isti session lease):
  - `POST /api/archive/begin` (JSON mali: plan/kind/category/slot) → `archiveId`;
  - `POST /api/archive/entry?archiveId=...` — telo je jedan entry (JSON ili binarni), `Content-Length` obavezan (postojeci server ne podrzava chunked), maksimalna velicina po entry-ju (npr. 64 MB + overhead, odvojena od ukupnog limita); launcher streamuje u temp i odmah kompresuje/racuna SHA; za entry veci od limita klijent ga deli na chunkove kroz `POST /api/archive/chunk?...&seq` (redosledno, idempotentno po `archiveId+entry+seq`).
  - `POST /api/archive/finish` → manifest, ZIP central directory, validacija, fsync, atomic rename, state/journal; vraca `{ok, fileName, sha256, size, manifestSha256, counts}`;
  - `POST /api/archive/cancel` → brise temp, oslobada lock;
  - `GET /api/backup/operation` → `{active, op, kind, phase, processedBytes, totalBytes, percent, cancellable}`;
  - `POST /api/backup/cancel` → postavlja cancel flag koji svi slojevi proveravaju (kao `CheckUploadActive`).
  - Ogranicenja: jedan aktivni backup/archive/rollover/restore posao u launcher-u (single-flight lock), jedan po page-u; mali JSON body limiti za kontrolne rute; sve rute proveravaju `Host`/`Origin`/token/session i nikad ne primaju sirove putanje (samo `archiveId`/allowlist).
- **Launcher→page restore**: `POST /api/archive/restore/begin` (validira arhivu, vraca plan/manifest), zatim app cita entry-je jedan po jedan preko `GET /api/archive/restore/entry?restoreId=...&index=...` (launcher streamuje dekompresovane bajtove; ne drzi celu arhivu u memoriji). Alternativa za browser-only: koristiti `File.stream()` + streaming ZIP reader u JS-u (slozenije; koristiti kad launcher nije dostupan za legacy JSON ili kao fallback). Za v5 JSON restore i dalje vazi postojeci file picker, ali sa streaming `File.stream()` parserom umesto `file.text()` gde je moguce (JSON parser u JS-u nad stream-om; za 512MB fajl to je bounded memorija).
- **IDB upisi u restore-u**: IndexedDB transakcija mora biti otvorena u toku `put` poziva; ako podaci stizu asinhrono kroz HTTP, drzanje jedne transakcije otvorene preko `await fetch` je nepouzdano (auto-commit). Resenje: prvo preuzeti/validirati ceo sadrzaj u **staging** (npr. temp fajl u launcher-u ili OPFS/temp u browseru? WebView2 Origin Private File System postoji; ili launcher radi staging i drzi temp fajl), pa tek onda jednom sinhronom/brzom serijom `put`-ova u jednoj IDB transakciji (entry po entry iz lokalnog staging fajla/stream-a; transakcija moze biti u vise batch-eva uz journal/rollback? IndexedDB transakcija traje dok traju request-i; velika kolicina podataka moze trajati, ali je atomicna). Praktican predlog: launcher pripremi staging (dekompresovane entry-je u temp folderu) → validira → app ucita u IDB u jednoj transakciji (ili u vise transakcija sa `arhiva_restore_journal` markerima za crash-safe resume; potpuna atomičnost preko jedne transakcije je moguca ako se svi `put` request-i salju sinhrono u petlji iz vec pripremljenih malih objekata; memorija je i dalje po zapisu ako se objekti ucitavaju u petlji uz event loop? IDB transakcija se prekida ako se izmedju request-a ceka async fetch; zato staging pa lokalno citanje). Ovo je kljucna implementaciona odluka koju treba potvrditi kroz prototip/test u Phase 1.
- **V5 legacy export**: „Preuzmi backup“ moze i dalje koristiti postojeci put za male baze, ali za velike treba streaming kroz launcher ili OPFS; u najmanju ruku zadrzati kompatibilnost i testirati 512MB limit.

### 7.8 Merenje prostora i fail-safe

- **Stvarne velicine**:
  - launcher: `FileInfo.Length` po fajlu (postojeci `ListBackupsFromDirectory`), ukupno po kategoriji/folderu, slobodno na disku (`DriveInfo.AvailableFreeSpace`), velicina temp-a u toku operacije;
  - arhiva: `manifest.entries[].size/compressedSize` + `payload`/`manifest` velicine, `size` finalnog fajla (real bytes on disk); usteda = `sum(rawEntryBytes) - fileSize` (ili odnos po tipu), prikazano u B/KB/MB i procentu;
  - IndexedDB: `navigator.storage.estimate()` (usage/quota) kao grubi ukupni, plus **stvarno merenje** pri izvozu/arhiviranju: `byteLength(JSON.stringify(record))` po zapisu (streaming, bez cuvanja celog stringa) za kv i photo `d` duzinu (base64) — upisuje se u `arhiva_indeks_v1`/manifest counts kao „aktivna velicina pre arhiviranja“ i „oslobodjeno“ posle commit-a; prikaz jasno razdvaja „na disku (arhive/backup-i)“ od „u bazi (IDB)“.
- **Preflight pre svake operacije**:
  - slobodan prostor ≥ procenjeni temp + final + rezerva (default `DefaultFreeReserveBytes` 8 MB za upload; za arhivu/restore veci reserve, npr. 64–256 MB konfigurabilno) → ako nije, `disk_full`/`insufficient_space` **pre** bilo kakvog brisanja/rotacije;
  - IDB kvota pre restore-a/uvećanja: `navigator.storage.estimate()` + procena; ako nema mesta → abort pre izmena (safety backup takodje moze puknuti → abort);
  - **zabranjeno**: brisanje starih backup-a/arhiva da bi se napravio novi. Ako nema mesta, operacija pada, stari podaci ostaju; UI prikazuje poruku i predlog korisniku (izvoz/oslobodi prostor).
- **Nakon uspeha**: tek tada rotacija po kategorijama (ako je ukljucena) i prikaz novih merenja; brisanje se loguje (audit) i azurira indeks.

### 7.9 Restore arhitektura

Jedan restore engine sa jasnim režimima:

| Režim | Ulaz | Ponasanje |
| --- | --- | --- |
| Legacy v5 JSON (ceo backup) | `.json` fajl (file picker ili launcher fajl) | Streaming validacija v5; potvrda sa upozorenjem; **safety backup prvo**; zamena `podaci` + `fotografije` (uz `photosIncluded:false` semantiku: fotografije ostaju — dokumentovati); bez automatskog upisa celog import snapshot-a u IDB (ili opciono); reload/refresh bez gubitka |
| Novi `.ekpz` backup (daily/weekly/monthly/annual/manual/safety) | `.ekpz` | Isto kao legacy, ali sa manifest validacijom i dekompresijom; podrzana je i starija v5 JSON i nova arhiva; `archive` (godisnja) nije isto sto i full backup |
| Pojedinacni nalog iz godisnje arhive | `archiveId` + `orderKey` | Validacija entry-ja; provera konflikta sa aktivnim podacima (ako `broj` vec postoji → **bez overwrite-a bez eksplicitne potvrde**; opcije: odustani (default), vrati kao kopiju? — odluka; predlog: odustani + predlog „arhiva ostaje, otvori detalje“); safety backup pre izmene; u jednoj IDB transakciji upis `nalozi[broj]`, svih history snapshot-a, `nalozi_zatvoreni[broj]`/`preuzimanje[broj]` ako postoje, `fotografije['nalog:'+broj]`; arhiva ostaje netaknuta (restore = kopija iz arhive u aktivno); audit zapis; refresh UI |
| Cela godisnja arhiva | `archiveId` | Dva jasno odvojena podrezima (potvrditi sa korisnikom): (a) **Vrati u aktivne podatke (merge)**: za svaki arhivirani nalog proveri konflikt; ako nema konflikta upisi; ako ima → prikazi listu i trazi odluku po nalogu (preskoci/overwrite uz potvrdu); arhiva ostaje; (b) **Potpuni restore (replace)**: safety backup trenutne baze → potvrdi da se svi aktivni podaci zamenjuju podacima arhive (ili godinom) → jednom transakcijom zameni `podaci`/`fotografije` (ili samo arhivirane kljuceve?) — jasno definisati; predlog default = merge sa konfliktima, replace samo uz drugu potvrdu |
| Safety/rollback | IDB `rezervne_kopije` safety zapis ili launcher safety fajl | Automatski ponudjen kod neuspeha; isti engine |

**Safety backup pre svake destruktivne izmene** (restore, full-archive replace, rollover brisanje, expired delete nije destructive po aktivnim podacima ali se auditira):
- napravi se kompletna kopija trenutnog stanja (bar `podaci` + `fotografije`, po mogucstvu `.ekpz` u backup folderu preko launcher-a; ako launcher nije dostupan → IDB safety record bez rotacije, ili abort ako nema mesta);
- safety fajl se validira (manifest/SHA) pre nego sto se nastavi;
- ako safety backup ne uspe → restore se **prekida** bez izmena.

**Rollback bezbednost**:
- primena u jednoj IDB readwrite transakciji (sve `clear`/`put`/`delete` u istoj transakciji; na `onerror/onabort` transakcija se ponistava i podaci ostaju kao pre);
- pre primene: staging + dry-run validacija (svi entry SHA, JSON semantika, IDB kvota);
- posle commit-a: rebuild in-memory cache-a na isti nacin kao `doRestoreTx` (ukljucujuci optimistic write-ove koji su stigli u medjuvremenu — ili blokirati sve UI mutacije/operacije tokom restore-a);
- suspendovati kameru (`EkspertizaCamera.suspend('restore')`), release target pre izmene; blokirati backup/archive operacije (single-flight);
- na neuspeh posle commit-a (npr. reload ne uspe) → podaci su validno zamenjeni; recovery ne sme ponovo primenjivati; koristi `restore_journal` da se zna faza;
- launcher `/api/backup/restored` invalidira dnevni auto backup (postojece).

**Pristup bezbednosti pri restore-u**:
- nikad ne verovati manifestu/arhivi: proveriti sve putanje, limite, SHA, semantiku; odbiti duple entry nazive, nepoznate metode, enkripciju, symlink/atribute, prevelike fajlove/odnose, nevalidan JSON, pogresne tipove;
- potvrde u UI moraju navesti tacan obim (koje godine/nalozi, koliko fotografija, da li se menjaju podesavanja/istorija) i zahtevati eksplicitnu potvrdu; nikada ne overwrite-ovati postojeci nalog bez potvrde.

### 7.10 Retencija / 5-godisnja politika

- **Podesavanja** (launcher `backup-settings.json` + UI; default): `retentionYears = 5`, `permanentRetention = false`, `dailyKeep = 30`, `weeklyKeep = 4`, `monthlyKeep = 12`, `annualKeepYears` (default = retentionYears, ili 5), `checkExpired = true`.
- **Racunanje isteka**: za godisnju arhivu/backup za godinu `Y`: `expiresAt = local Jan 1 (Y + retentionYears + 1) 00:00` (tj. arhiva za 2020. sa 5 godina postaje EXPIRED od 1.1.2026 — „starije od 5 godina“). Ako `permanentRetention = true` → `expiresAt = null`, status `PERMANENT`. (Tacan datum potvrditi u Phase 1.)
- **Status**: `active` / `expired` / `permanent`; racuna se pri listanju/startu, cuva u indeksu/audit-u.
- **Ponasanje za EXPIRED**:
  - fajl ostaje na disku i u arhivi; nista se ne brise automatski;
  - UI: vidljivo upozorenje (dashboard baner/nav badge, ARHIVA lista, launcher status/backup kartica, Settings summary) — „Arhiva za Y je istekla (starija od 5 godina). Izvezite ili potvrdite brisanje.“;
  - omogucen izvoz (kopija `.ekpz` na izabranu lokaciju) i verifikacija;
  - brisanje: eksplicitna akcija „Obrisi isteklih arhivu“ sa potvrdom (po mogucstvu ukucavanje godine/broja), zatim atomic/controlled delete fajla + audit zapis `{atUtc, action:'expired-delete', file, year, sha256, size, retentionYears, confirmation:'explicit'}` u `archive-audit.jsonl` i state; ako delete pukne → audit failure, fajl ostaje;
  - nema automatskog brisanja ni na startu ni pri rotaciji; rotacija se odnosi samo na backup kategorije i nikad ne brise annual arhive (one imaju expiry politiku);
  - `permanentRetention` iskljucuje expiry upozorenja i brisanje (osim rucnog eksplicitnog brisanja? odluka; predlog: permanent = ne istice, ali rucno brisanje uz potvrdu je i dalje moguce).
- **Audit log**: `archive-audit.jsonl` (launcher backup folder/state) — append-only, bez tajni; beleži create/verify/restore/rollover/expired-warning-shown?/expired-delete/export; sanitizovano.

### 7.11 UI plan (bez redizajna)

- **Glavni ekran (dashboard)**:
  - podrazumevani prikaz: tekuća godina svi + prethodna godina otvoreni (+ raniji otvoreni u jasno oznacenoj grupi); chip/filteri za godinu i status; „Svi“ i dalje dostupan kao filter ako korisnik zeli; pretraga radi u okviru izabranog opsega (ili globalno uz jasan indikator);
  - **ARHIVA** dugme/ulaz jasno vidljivo u dashboard headeru/navigaciji (npr. pored filtera/„Novi nalog“), sa badge-om za istekle arhive i brojem arhiviranih godina; otvara dijalog/stranicu „Arhiva“.
- **Arhiva dijalog**:
  - lista godina/arhiva: godina, status (`Aktivna`, `Istekla`, `Permanentna`), broj naloga/dokumenata/fotografija, velicina na disku, raw velicina i usteda (%), datum kreiranja, lokacija fajla;
  - pretraga po arhiviranim nalozima (broj, korisnik, model, serijski, godina) i filter po godini/statusu; pretraga koristi manifest `orders` summary (bez dekompresije) ili indeks; prikaz „nema rezultata“;
  - detalji arhive/naloga: lista dokumenata, broj fotografija, datumi, SHA-256/manifest status; dugmad: **Izvezi** (kopija fajla), **Proveri** (verify streaming, progress + cancel), **Vrati nalog**, **Vrati celu arhivu**, za expired **Obrisi isteklih** (samo eksplicitno);
  - **Progres i otkazivanje**: za arhiviranje, verify, restore, izvoz i brisanje — determinisani progress (faza, bytes processed/total, %) i dugme „Otkaži“ koje salje cancel; UI onemogucava duple operacije i jasno prikazuje ishod (uspeh/neuspeh/otkazano) i greske.
- **Settings → Podaci (backup summary)**:
  - zadrzati postojece dugmace + dodati mereni summary: velicina aktivnih podataka (IDB, realno izmereno), velicina backup foldera po kategorijama, poslednji/next backup po kategoriji, ukupna usteda kompresije (raw vs kompresovano), broj/velicina arhiva, EXPIRED upozorenja sa linkom na ARHIVA;
  - „Napravi backup sada“ = **manual** (ne ulazi u auto retention); „Preuzmi backup“ legacy v5 JSON (opciono) i/ili novi `.ekpz` download; jasno oznaciti sta je legacy;
  - progress/cancel za in-page operacije (auto/rucni backup, restore, export).
- **Launcher UI**:
  - kartica „Automatski backup“ proširiti: status po kategorijama (daily/weekly/monthly/annual), poslednji/next, velicina foldera, usteda, EXPIRED upozorenje; dugme „Arhive“/otvori folder; progress bar + „Otkaži“ za aktivnu operaciju (backup/verify/restore/rollback);
  - `BackupSettingsDialog`: pored postojecih polja dodati kategorije/brojeve, retentionYears/permanent, opcije fotografija po kategoriji (ako se usvoji), folder za arhive (ako se odvoji); zadrzati fail-closed validaciju i atomic cuvanje.
- **Pristupacnost/UX**: postojeci obrasci (`ux.css`, `confirmThen`, `toast`, `showModalSafe`), bez novih eksternih biblioteka, bez mreze; sve poruke na srpskom kao postojece.

### 7.12 API i odgovornosti (pregledno)

| Domen | Vlasnik | Gde | Napomena |
| --- | --- | --- | --- |
| Aktivni podaci (`podaci`, `fotografije`, `rezervne_kopije`) | App (stranica) | IndexedDB | jedini pisac; jedina transakciona granica za restore/rollover brisanje |
| Plan arhive, `orderYear`, status | App | JS (`orders/`, `storage/`) | deterministicno; planHash; preview |
| Fajlovi backup/arhiva, ZIP writer/reader, manifest | Launcher | `launcher/BackupService.cs` ili novi `ArchiveService.cs` | streaming, atomic, limiti, SHA, journal |
| Scheduling/rotacija/retention/expiry | Launcher | state/settings/audit | kategorije nezavisne; manual/safety izuzeti |
| Arhivski indeks (brzi prikaz) | Launcher state + manifest; opciono kes u app kv `arhiva_indeks_v1` | `backup-state.json` / `archives-index.json`; app kv | indeks se moze rebuild-ovati skeniranjem manifesta |
| Restore primena | App | IndexedDB transakcija + `restore_journal` | launcher priprema/staging/validira i streamuje |
| Audit | Launcher | `archive-audit.jsonl` | append-only, bez tajni |

**Nove API rute (predlog, imena uskladiti sa postojecim stilom)**: `/api/archive/plan|begin|entry|chunk|finish|cancel|verify|list|manifest|restore/begin|restore/entry|delete-expired`, `/api/backup/operation|cancel`. Sve zahteva `Host`/`Origin` + `X-Backup-Token` + page lease; nikad ne primaju sirove putanje (samo allowlist ID/kljuc + validacija). Postojece `/api/backup/*` rute zadrzati kompatibilne (mogu se prosiriti poljima `category`, `slot`, `container`, `manifest`, `operationId`).

---

## 8. Kompatibilnost, migracija i verzionisanje

### 8.1 Matrica kompatibilnosti

| Izvor / klijent | v5.3.1 (stari) | v5.4.0 (novi) |
| --- | --- | --- |
| v5 `.json` snapshot (postojeci backup-i, ukljucujuci golden) | cita/restore-uje | cita/restore-uje (legacy put) |
| `Ekspertiza-auto-*.json`, `manual`, `safety` u folderu | lista, rotira auto | lista kao legacy; ne brise bez odluke; moze ponuditi konverziju |
| Novi `.ekpz` (daily/weekly/monthly/annual/manual/safety/archive) | ne prepoznaje / ne cita | cita/validira/restore-uje |
| IndexedDB `ekspertiza-v5` v1 (3 store-a) | otvara | otvara (bez obaveznog bump-a verzije) |
| Novi kv kljucevi (`arhiva_*`) | ignorise (LS radi nad generic kv) | koristi |
| Novi object store (ako bi se dodao) | ne vidi; migracija ne prenosi | zahteva DB version bump + izmene `importMigrationStores`/`ui/migration.js`/testova — **izbegavati u v5.4.0** |
| In-page backup `rezervne_kopije` | cita/restore | cita/restore + odvojen retention |

### 8.2 Pravila migracije

- **Nema automatskog brisanja/prepravke postojecih backup fajlova ni IDB zapisa** pri nadogradnji na v5.4.0. Postojeci v5 JSON fajlovi ostaju netaknuti.
- **Prvi start v5.4.0**:
  - IndexedDB init ostaje kompatibilan; novi kv kljucevi se kreiraju lazy (kada zatrebaju), bez migracije podataka;
  - `backup-settings.json`/`backup-state.json`: novi fajlovi/sekcije se dodaju sa default vrednostima; nepoznata polja se cuvaju ili ignorisu bezbedno; stara `backup-settings.json` (enabled/directory/keep/includePhotos/autoRotate) se cita kao `daily`/legacy osnova;
  - **Rollover starijih godina pri prvom startu**: ako baza sadrzi zatvorene naloge iz godina < tekuce, a nema arhive za njih, pokrenuti preview/plan; predlog: **auto rollover samo za prethodnu godinu** po zahtevu, a starije godine arhivirati kroz isti plan u jednoj arhivi po godini ili prikazati predlog korisniku; zbog bezbednosti prvi put uvek napraviti safety backup + prikazati preview (ili auto sa journal-om i upozorenjem — odluka korisnika u open questions).
- **`sw.js` cache**: bumpovati cache ime pri dodavanju novih UI/storage fajlova (npr. `storage/archives.js`, `ui/archives.js`) i dodati ih u `ASSETS`; `/api/*` ostaje van cache-a.
- **`launcher/release-lib.mjs` allowlista**: novi produkcijski JS fajlovi u `ui/`, `storage/` su automatski obuhvaceni `APP_DIRS`; novi launcher C# fajlovi se kompajliraju kroz `launcher/build.ps1` (proveriti csproj/compile listu); novi dokumenti u `docs/` nisu deo app paketa (release allowlista iskljucuje docs); ne dodavati test fajlove/backup podatke u release.
- **`version.json` + `LauncherVersion`**: tekuxa verzija ostaje 5.3.1 u Phase 0; bump na 5.4.0 i releaseId datuma radi se tek u release fazi po `RELEASE-POLICY.md`, iz `-release`, uz novo odobrenje. Ne dirati `-release` sada.
- **Golden outputs**: ne menjadi postojece golden fajlove u Phase 1+ bez potrebe; ako izmene `autoBackup`/metadata uticu na golden backup izlaz, napraviti novi fixture/verziju i dokumentovati; cuvati 16/16 golden verify.
- **Postojeci testovi**: 113 testova (48 + 26 + 28 + 11) + golden 16/16 mora ostati zeleno; novi testovi u odvojenim fajlovima (`tests/phase5/*.test.mjs` ili `tests/phase4/*`) koriste izolovane temp direktorijume i sintetiku; launcher testovi se pokrecu sekvencijalno zbog single-instance mutex-a (`--test-concurrency=1`).

### 8.3 Ogranicenja kompatibilnosti koje treba eksplicitno prihvatiti

1. Stari v5.3.1 klijent **ne moze** da ucita/restore-uje `.ekpz`; zato v5.4.0 mora nuditi legacy v5 JSON izvoz i dokumentovati to u README/UI.
2. Ako v5.4.0 arhivira naloge i ukloni ih iz aktivne IDB, stari v5.3.1 klijent (ako se vrati rollback-om aplikacije na stariju verziju) nece ih videti u aktivnim podacima; arhive ostaju u backup folderu ali ih stari klijent ne cita. Zato release/rollback politika mora biti svesna ove promene (i zato `Rollback` launcher backup cuva samo app fajlove, ne podatke; korisnicki podaci se ne vracaju automatski).
3. `photosIncluded:false` restore u v5.3.1 ostavlja postojece fotografije; novi engine treba da zadrzi istu semantiku za v5 kompatibilnost (ili jasno dokumentuje promenu kroz opciju).
4. `.ekpz` nije criptovana/lozinkom zasticena; isto kao sada (lokalni fajlovi). Ako korisnik trazi enkripciju, to je nova tema (nije u zahtevu).

---

## 9. Bezbednosni zahtevi i kontrole (v5.4.0)

1. **Pristup**: sve nove rute loopback-only, provera `Host == 127.0.0.1:<port>`, `Origin` (ako postoji) == baseUrl, `X-Backup-Token` konstantno-vremenska provera, per-page sesija (`X-Backup-Page`/body `pageId`, stale/lease), single-flight lock. Nema tokena u logovima/URL-ovima (postojeci `LogSanitizer`, `#backup` fragment se brise iz URL-a).
2. **Putanje**: nikad ne prihvatati sirovo ime fajla/putanju od klijenta; koristiti allowlist/ID → interni path u backup folderu. Za ZIP entry nazive: odbiti apsolutne puteve, `..` segmente, `\`, `:` (drajv), NUL, kontrolne karaktere, nazive preko limita, duple nazive (case-insensitive na Windows-u), ne-UTF8/nepoznate zastavice, enkripciju, symlink/attribute bite. Ekstrakcija/validacija nikad ne pise van temp foldera; temp folder unutar backup/state foldera sa jedinstvenim imenom.
3. **Zip bomba / limiti**:
   - max broj entry-ja (npr. 250.000? definisati prema 10k naloga: ~10k order + ~40k history + ~10k photos = ~60k; postaviti npr. 200.000),
   - max po-entry uncompressed size (npr. 128 MB; pojedinacna fotografija do 64 MB base64 ~86 MB + JSON overhead → npr. 128–192 MB),
   - max ukupni uncompressed size (npr. 2 GB ili konfigurabilno; 512 MB upload limit je za JSON; za arhive odvojiti),
   - max kompresioni odnos (npr. > 200:1 za entry ili ukupno → sumnjivo/odbij; JSON moze biti 10–30:1; unicode tekst 14:1; zaštititi od bombi; paziti da ogroman niz nula moze biti >1000:1 → odbiti uz jasan limit),
   - max dubina JSON-a (postojeci 256), max duzina broja/stringa kljuca u stream parseru; max kv/photo zapisa,
   - ZIP64 podrska ako se predje 4 GB / 65k entry-ja (odluka: ograniciti ispod ZIP64 ili implementirati ZIP64; .NET ZipArchive podrzava ZIP64),
   - vremenski limit/cancel provere u svakoj petlji (kao `SnapshotStreamValidator`), ne drzati lock bez prekida.
4. **Validacija sadrzaja**: SHA-256 po entry-ju + manifest; semanticka validacija v5 shape-a; za annual: `orders`/history/photos/maps konzistentni sa manifestom; ne verovati `counts`; odbiti duple kljuceve/ID-jeve; proveriti da photo kljuc odgovara `nalog:<key>` za arhivirane naloge; odbiti nepoznate tipove/verzije (semver/schema gate).
5. **Atomski upisi i crash safety**: temp fajl u istom folderu (isti volume), `Flush(true)`, `File.Move` bez overwrite-a, journal pre commit-a, atomic JSON state/settings (`FileUtil.WriteAllTextAtomic`), cleanup temp/`.part` na startu i posle greske/otkazivanja, nikad ne ostavljati polovičan final.
6. **Otkazivanje**: cancel flag proveravan u svim fazama (stream citanje, kompresija, validacija, finalizacija, restore staging); cancel nikad ne ostavlja final niti brise postojece podatke; UI dobija status `canceled`; temp se cisti.
7. **Konkurentnost**: jedna aktivna operacija u launcher-u; u app-u mutacije kroz `EkspertizaDB` queue; tokom restore-a/rollover-a blokirati forme/auto backup/camera zapise (suspend kamere, queue drain, optimistic write pravilo kao u `doRestoreTx`); spreciti dve kartice da istovremeno pokrenu restore/rollover (lock kroz launcher single-flight + page lease).
8. **Tajne i privatnost**: nikad ne upisivati tokene/kljuceve u manifest/arhivu/log; log sanitizacija; test fixture sinteticki (`MARKO TESTIC`, `example.invalid`); ne kopirati stvarne podatke; manifest ne sadrzi email/telefon/adresu (samo prikazni minimum); audit bez PII).
9. **Integritet izvora**: release/build iz `-release` po `RELEASE-POLICY.md`; ne koristiti `-work` za release; privatni kljucevi van repoa; bez `git commit/tag/push/release` bez odobrenja.

---

## 10. Plan testiranja (obavezna matrica)

Svi testovi: sinteticki podaci, izolovani temp folderi/portovi, bez mreze (osim loopback), bez stvarnih podataka/tajni; launcher testovi `--test-concurrency=1` zbog mutex-a; golden 16/16 i postojecih 113 testova mora ostati PASS.

### 10.1 Annual archiving
- 0 naloga (prazna godina): rollover ne pravi fajl ili pravi eksplicitno prazan po odluci; nema gubitka; idempotentno.
- 1, 100, 1.000 i 10.000 naloga: kreira arhivu, tacan broj order/history/photo/map zapisa, verify prolazi; aktivni store posle brisanja sadrzi samo ono sto treba; vreme i peak memorija u granicama (streaming; npr. peak ne raste linearno sa velicinom fajla).
- Otvoreni/zatvoreni: revers-only (otvoren), ekspertiza u izradi (otvoren), ekspertiza zavrsena (zatvoren), izvestaj zavrsen, opravdana bez `od` (otvoren), opravdana sa `od` (zatvoren), rucno zatvoren bez dokumenta (zatvoren), konflikt opravdana/neopravdana (`ponisteno`), `cekaPrez` na zavrsenom.
- Cross-year: nalog iz prethodne godine otvoren ostaje aktivan i vidljiv; zatvoren prethodne godine ide u arhivu; stariji zaostali zatvoreni idu u svoju arhivu; tekuća godina netaknuta; nalog cija se polja `broj`/`f_d_prijem`/`vreme` razilaze (ambiguous) ostaje aktivan + upozorenje; nalog `#id` bez `nalozi`; history bez `broj`.
- Nedostajuci prilozi/fotografije: nalog bez fotografija, photo record prazan niz, orphan `fotografije/nalog:<key>` za nepostojeci nalog, `nacrt` fotografije ostaju aktivne; arhiva konzistentna.
- Prekid/retry: prekid u svakoj tacki (pre begin, tokom entry upload-a, pre finish, posle archive commit pre IDB brisanja, tokom IDB brisanja, posle brisanja pre indeksa, pri ponovnom startu) → nema gubitka; recovery dovrsi ili odustane bezbedno; ponovni poziv idempotentan; cancel cisti temp i ne brise nista; race sa izmenom naloga izmedju plana i commit-a → abort bez brisanja.
- Manifest/indeks: tacan sadrzaj, `planHash`, `archiveId`, rebuild indeksa skeniranjem, `orders` summary bez PII polja, verifikacija detektuje izmenu.

### 10.2 Kompresija i kontejner
- Formati/fixtures: JSON (v5 snapshot sa/bez fotografija, 0/1/100/1k/10k naloga, Unicode srpski/emoji, duplirani stringovi), JPEG (sinteticki, razne velicine/kvaliteta), PNG, PDF, DOCX, XLSX, cist Unicode tekst, duplikati bajtova, osteceni/truncated fajlovi, nekompresibilni bajtovi.
- Lossless round-trip: **byte-identical** za svaki payload (SHA-256 ulaz == izlaz, za ZIP entry i za rekonstruisan snapshot); JSON semanticki round-trip + originalni format gde je obećano.
- Politika medija: JPEG/PNG/PDF/DOCX/XLSX se cuvaju `STORE` (bez lossy rekompresije, bajtovi identicni); JSON/tekst `Deflate`; benchmark zapisuje odnos/vreme/memoriju; odluka o formatu dokumentovana pre zakljucavanja.
- Limiti/zip bomba: entry sa ogromnim odnosom, previse entry-ja, preveliki entry, preveliki ukupni, dupli nazivi, enkripcija, nepoznata metoda, directory entry, symlink/attrs, predugacki nazivi, `../`, apsolutni putevi, `\`, `C:`, NUL — sve odbijeno bez upisa van temp-a i bez ostecenja postojech podataka.
- Manifest: nedostaje, nevalidan JSON, pogresan schema, pogresan SHA, `counts` laz, nepoznata polja, Unicode nazivi; deterministicki/kanonski JSON; hash provere.
- Memorija: test/probe pokazuje da kompresija i validacija velikog fajla ne drze ceo sadrzaj u memoriji (npr. merenje peak working set-a ili alociranog buffera u C# testu; u JS testu chunk broj/velicina); cancel u toku kompresije/validacije cisti temp.

### 10.3 Rotacija i scheduling
- Nezavisne kategorije: daily 30, weekly 4, monthly 12, annual 5 godina; kreiranje due slotova; rotacija samo svoje kategorije; manual/safety nikad ne brisani; nov backup se validira pre rotacije; neuspeo/otkazan nov backup ne rotira nista.
- Edge slucajevi: `keep=1`, manje od `keep`, tacno `keep`, vise od `keep`, fajl sa buducim/nenormalnim datumom, duplikat slot-a (idempotentno → skip/postojeci validan), legacy fajlovi u folderu netaknuti, mtime promena (koristi slot/createdAt), fajl zakljucan/readonly (delete fail → log, ostali rotirani, stanje konzistentno), promena foldera/podesavanja, disable/enable, disk full preflight (nema brisanja), velika lista (10k fajlova?) performanse.
- Propusteni slotovi: aplikacija zatvorena vise dana/nedelja/meseci → na startu jedan backup po due kategoriji za tekuci slot, audit `missedSlots`, bez dupliranja/storm-a; promena lokalnog datuma u toku rada; prelazak godine (annual + rollover).
- In-page retention: auto 12 samo auto (ne import/manual), manual ne rotira, import politika, `autoInvalidatedBeforeUtc` posle restore-a, `v5_last_auto_backup` throttle dirty/clean/force.

### 10.4 Restore
- Legacy v5 JSON (golden `Ekspertiza-v5-backup-2026-12-23.json` i bez fotografija): restore tacan, `photosIncluded:false` semantika sacuvana, validacija odbija neispravan oblik bez izmena, veliki fajl streaming.
- Novi `.ekpz` backup (svih kategorija): validan restore; ostecen/manifest greska/truncated/zip bomba/neovlascen pristup odbijeni bez izmena.
- Annual arhiva — pojedinacni nalog: vraca order + sve history snapshote + mape + fotografije; postojeci isti `broj` → bez potvrde nema overwrite-a (default odustani), sa potvrdom kontrolisan merge/override; arhiva ostaje netaknuta; safety backup napravljen i validan pre izmene; audit zapis; nalog se pojavljuje u dashboard-u; ponovni restore je idempotentan/predvidiv.
- Annual arhiva — cela: merge bez konflikata, merge sa konfliktima (lista + odluka), replace (druga potvrda); safety backup prvo; rollback na neuspeh u bilo kojoj tacki (IDB tx abort, kvota, greska u sredini) ostavlja bazu kao pre; reload/restart posle restore-a radi; camera suspend/release; launcher `/restored` invalidira auto.
- Safety backup: pravi se pre svake destruktivne akcije; ako safety ne uspe (nema mesta/greska) → restore se ne izvrsava; safety se moze vratiti istim engine-om.
- Konkurentnost: dve kartice/dupli klik tokom restore-a; auto backup u toku; camera zapis u toku — sve blokirano/serijalizovano bez korupcije.
- API zloupotreba: pogresan token/Host/Origin, nepostojeci ID, path traversal u parametrima, previse zahteva/simultano otvaranje restore-a → 403/400/409 bez uticaja na podatke.

### 10.5 Dedup (ako se odobri u kasnijoj fazi)
- Ako se ne uvodi: testirati da nema dedup logike koja brise deljene objekte; svaka arhiva/backup je self-contained (restore bez drugih fajlova).
- Ako se odobri (intra-archive ili store): referenciranje istog objekta iz vise zapisa/arhiva; brisanje jednog backup-a ne sme obrisati objekat koji referencira drugi; GC/recovery posle crash-a; refcount mismatch detekcija; dupli/corrupt objekti; test „obrisi sve osim jednog backup-a → restore tog backup-a radi“; nema GC-a bez eksplicitne mark faze i verifikacije.

### 10.6 UI, prostor, regresija
- UI CDP testovi: dashboard godisnji prikaz (tekuća svi + prethodna otvoreni + raniji otvoreni), ARHIVA ulaz vidljiv, lista/pretraga/detalji/izvoz/provera/restore/expired upozorenje, progress i cancel; Settings backup summary merene vrednosti; launcher kartica/dijalog/progress/cancel; pristupacnost (focus, aria, keyboard, potvrde).
- Prostor: free-space preflight (disk full → nema brisanja), merenje realnih velicina i ustede (uporedi sa manifestom/ FileInfo), IDB kvota/StorageWriteError → rollback/poruka, prikaz nakon success-a.
- Regresija: postojecih 113 testova + golden 16/16 + fixture determinizam; migracija (browser→WebView2) sa i bez arhivskih kljuceva; legacy backup-i citljivi; release allowlista/staging testovi azurirani za nove fajlove.

### 10.7 Performanse / bounded memory
- 10.000 naloga: arhiviranje/verify/restore u dogovorenom vremenskom budzetu (definisati nakon benchmark-a, npr. arhiva bez fotografija < 60 s na referentnoj masini, verify < 30 s), peak memorija ogranicena (npr. < 256 MB managed/working set u launcher-u za streaming; app chunk ogranicen).
- Uporediti sa postojecom Phase 2 bazom (`tests/phase2/large-dataset.test.mjs`, 6k/10k dataset fiksture) i cuvati rezultate u `tests/docs/`.

---

## 11. Faze implementacije i procena slozenosti

| Faza | Sadrzaj | Glavni fajlovi | Slozenost / procena |
| --- | --- | --- | --- |
| P1 — Format, manifest, benchmark, streaming primitive | Spec `.ekpz` + manifest schema; C# streaming ZIP writer/reader + limiti + verify; JS streaming iterator/export; benchmark harness + izvestaj; test vektori; bez UI/rollover-a | `launcher/ArchiveService.cs` (nov), `launcher/BackupService.cs`, `js/storage.js`, `storage/backups.js`, `tests/phase5/*`, `tests/phase5/bench/*` | **L** (~6–9 dana) |
| P2 — Kompresovani backup-i + kategorije + prostor + UI progress | `.ekpz` za sve tipove; daily/weekly/monthly/annual scheduler + missed slots; retention po kategoriji; realno merenje/usteda; upload streaming kroz novi protokol; cancel API/UI; launcher UI + Settings summary; in-page retention fix; legacy kompatibilnost | `BackupService.cs`, `LauncherApp.cs`, `ui/backup-agent.js`, `js/storage.js`, `storage/backups.js`, `ui/settings.js`/`ui/downloads.js`, `index.html`, `sw.js` | **L/XL** (~10–14 dana) |
| P3 — Annual archive + rollover + ARHIVA UI | `orderYear`/status pravila, plan/planHash, annual arhiva streaming, 2-phase commit + journal/recovery, indeks/audit, dashboard godisnji prikaz, ARHIVA dijalog (lista/pretraga/detalji/izvoz/verify) | `storage/archives.js` (nov), `ui/archives.js` (nov), `orders/*`, `ui/dashboard.js`, `ui/history.js`, `BackupService.cs`/`ArchiveService.cs`, `index.html`, `ux.css`, `sw.js` | **XL** (~10–15 dana) |
| P4 — Restore engine | Legacy + `.ekpz` + single-order + full archive restore, safety backup, staging/dry-run, single IDB tx, konflikt pravila, rollback, UI potvrde/progress/cancel, API | `storage/backups.js`, `storage/archives.js`, `js/storage.js`, `BackupService.cs`/`ArchiveService.cs`, `ui/archives.js`, `launcher/LauncherApp.cs` | **L/XL** (~8–12 dana) |
| P5 — 5-godisnja politika, EXPIRED, audit, permanent | Retention racunanje, status/expiry, upozorenja u svim UI-jevima, export, eksplicitno brisanje + audit, permanent opcija, settings UI | `BackupService.cs`, `ui/archives.js`, `storage/archives.js`, `LauncherApp.cs`, `index.html` | **M** (~4–6 dana) |
| P6 — Dedup (opciono/kasnije, odvojeno odobrenje) | Samo ako benchmark/odluka opravda; intra-archive ili store sa refcount/GC invarijantama i posebnim testovima | zavisno od dizajna | **L** (~6–12 dana, rizik) + odvojeno odobrenje |
| Integracija/verifikacija/release priprema (odvojeno od Phase 0) | Kompletna regresija, golden, performance, dokumentacija, verzija 5.4.0, release iz `-release` tek uz eksplicitno odobrenje | svi | **L** (~5–8 dana) |

Ukupna procena za P1–P5 (bez dedup-a): **~38–56 inzenjerskih dana** (ukljucujuci testove i iteracije); sa dedup-om P6 dodatno. Procena je gruba i zavisi od odluka u sekciji 12 (posebno streaming protokola, da li se koristi launcher-only ili i browser streaming, i koliko UI-ja).

---

## 12. Otvorena pitanja i odluke potrebne pre Phase 1 (istorijski snimak Phase 0)

> **STATUS POSLE PHASE 1 USAGLAŠAVANJA:** sve 17 odluka (Q1–Q17) i dodatne odluke (D-01, D-03a, D-04–D-09, D-11, D-13, D-15–D-20, D-22) su **konačno rešene i odobrene**. Tekst ispod je istorijski snimak Phase 0 pitanja/predloga i ne predstavlja otvorene stavke; konačne odluke su u `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md`, a ugrađene su u sve Phase 1 specifikacije.

1. **Lokacija arhiva/backup-a**: da li sve `.ekpz` arhive idu u podfolder backup foldera (npr. `<backupDir>\archives\`), dok backup fajlovi ostaju u rootu? Predlog: da (`archives\<YYYY>\Ekspertiza-archive-YYYY.ekpz` ili `<backupDir>\archives\`), plus `archive-audit.jsonl` u state folderu; folder ostaje korisnicki izabran.
2. **Prvi prelazak (legacy baza)**: da li pri prvom startu v5.4.0 automatski arhivirati postojece zatvorene naloge iz starijih godina (uz safety backup + journal + preview/upozorenje), ili samo od tekuce godine nadalje, a starije godine na eksplicitni zahtev? Predlog: preview + korisnicka potvrda za prvi put (bez automatskog brisanja).
3. **Godisnja granica i „otvoren“**: potvrditi pravilo da se automatski arhiviraju samo `done` nalozi (`fin.length > 0 || nalozi_zatvoreni`), a svi otvoreni (ukljucujuci starije od prethodne godine) ostaju u glavnom prikazu sa upozorenjem. Da li se nalog sa zavrsenim dokumentom ali `cekaPrez` smatra zatvorenim za arhivu (predlog: da, `done` je odlucujuci; preuzimanje se arhivira zajedno sa nalogom)?
4. **Semantika `photosIncluded:false` restore-a**: zadrzati postojece ponasanje (fotografije se ne brisu) za v5 kompatibilnost ili uvesti opciju „obrisi i fotografije“? Predlog: zadrzati za legacy, jasno prikazati u potvrdi.
5. **Full annual archive restore**: predlog default = merge u aktivne podatke sa konflikt listom; replace cele baze samo kao posebna opcija sa drugom potvrdom. Potvrditi da li se posle restore-a arhiva brise/pomera ili ostaje (predlog: ostaje; brisanje je odvojeno).
6. **Restore pojedinacnog naloga kada `broj` vec postoji**: predlog default = bez izmene (prikazi upozorenje), opciono „zameni postojeci“ uz posebnu potvrdu. Potvrditi da li je potreban „uvezi kao novi broj“.
7. **Scheduler**: weekly = ISO nedelja (ponedeljak), monthly = kalendarski mesec, annual = kalendarska godina; sve po lokalnom vremenu. Potvrditi. Za propustene slotove: predlog jedan backup po due kategoriji za tekuci slot + audit `missedSlots` (bez backfill-a); alternativno backfill svih propustenih slotova (vise fajlova). Potvrditi.
8. **Annual backup vs annual archive**: predlog su dva odvojena artefakta — `annual` backup je full-DB backup kategorija (5 godina), a `annual archive` je arhiva zatvorenih naloga godine po rollover-u; oba podlezu 5-godisnjoj politici. Da li je to prihvatljivo ili se annual backup i annual archive objedinjuju?
9. **Fotografije u backup kategorijama**: launcher trenutno podrazumeva `IncludePhotos=true`; sa 30 dnevnih + 4 nedeljne + 12 mesecnih + 5 godisnjih kopija sa fotografijama prostor eksplodira. Predlog: daily bez fotografija (kao in-page auto), weekly/monthly/annual sa fotografijama (ili podesivo po kategoriji; default weekly/monthly/annual sa, daily bez); potvrditi politiku. Alternativa: sve sa fotografijama uz kompresiju (slab efekat na JPEG) — skupo.
10. **Dedup**: potvrditi da se dedup **ne** uvodi u v5.4.0 osnovni obim (self-contained arhive), i da li se intra-archive dedup (isti bajtovi unutar jedne arhive) zeli odmah ili kasnije. Cross-archive content-addressed store nije preporucen bez posebnog odobrenja.
11. **`HIST_MAX = 50000`**: da li v5.4.0 treba da podigne/ukine limit (i time menja ponasanje/ucinak) ili da arhiviranje po godini resava problem pre dostizanja limita? Predlog: zadrzati limit uz jasno upozorenje + arhivu po godini, ili ga povecati nakon procene; odluka utice na potreban opseg testova (50k+).
12. **IndexedDB**: potvrditi da se ne dodaje novi object store (arhivski indeks u kv + launcher state), cime se izbegava DB version bump i rizik po migraciju/backward kompatibilnost. Ako se zeli store, moraju se azurirati `ui/migration.js`, `MigrationService.cs`, `importMigrationStores` i testovi.
13. **x.bat/eksterni rezim**: potvrditi da backup/arhiva/restore ostaju nedostupni u tom rezimu kao danas (samo legacy in-page JSON export/import radi u browseru).
14. **Enkripcija/lozinka za arhive**: nije u zahtevu; potvrditi da ostaju neenkriptovani lokalni fajlovi kao sada.
15. **Format posle benchmark-a**: potvrditi ZIP + Deflate za JSON/tekst i `STORE` za medije kao baseline, uz obavezan benchmark izvestaj u Phase 1 pre zakljucavanja (ako Zstd bude razmatran, odluka o native zavisnosti i release/instalater uticaju).
16. **Expired datum**: potvrditi formulu (arhiva za godinu Y istice 1.1.(Y + retentionYears + 1)); default 5; `permanent` opcija.
17. **UI obim**: potvrditi da ARHIVA dobija svoj dijalog/sekciju i godisnji filter na dashboard-u bez redizajna, i da li launcher UI treba da prikazuje kategorije odvojeno ili sumarno.

---

## 13. Zakljucak Phase 0

- Audit je zavrsen citanjem postojeceg koda i sintetickih fixture-a; **nijedan produkcijski fajl nije menjan**.
- Sistem je dobra osnova za v5.4.0 (atomika, serijalizovana queue, streaming launcher validacija, crash journal, sesije, sanitizacija), ali trenutno **ne ispunjava** zahteve za kompresiju, manifest, kategorije rotacije, godisnje arhive, 5-godisnju politiku, bounded-memory streaming kroz ceo lanac, prostorne mere i novi restore.
- Predlozena arhitektura cuva v5 kompatibilnost, uvodi `.ekpz` + manifest, razdvaja odgovornosti app/launcher, i definise fail-safe 2-phase rollover i restore sa safety kopijom.
- **Sledeci korak**: korisnicko odobrenje Phase 0 audita i odluke iz sekcije 12 pre pocetka Phase 1 (format/benchmark i streaming primitives). Implementacija, commit/tag/push i release zahtevaju posebno eksplicitno odobrenje; release se radi iskljucivo iz `-release` po `RELEASE-POLICY.md`.
