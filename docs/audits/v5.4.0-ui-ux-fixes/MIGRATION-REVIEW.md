# L-07 - Migracija iz legacy browser profila

Status: **Resolved** za detekciju, konfiguraciju i ponovnu proveru; pravi legacy profil i pravi prenos podataka: **NIJE TESTIRANO** (nije diran nijedan stvarni profil).
Dokazi: `EVIDENCE/test-core-after.txt`, `EVIDENCE/test-phase3-launcher-after2.txt`, `EVIDENCE/test-rerun-after.txt`, `tests/v541/launcher-h02-migration.test.mjs`.

## 1. Nalaz iz audita

- Detekcija je pretraživala samo `Default`/`Profile*` u 4 standardna Chromium root-a za jedan konfigurisani port.
- Prvo pokretanje bez detekcije je trajno upisivalo `migration/completed.json` (`reason: no-legacy-browser-data`), pa kasnije pojavljivanje legacy baze (ili promena root-a/porta) više nije pokretalo migraciju.
- Nije bilo načina da se za nestandardni profil doda root bez menjanja koda.

## 2. Šta je urađeno

### 2.1 Detekcija (`launcher/MigrationService.cs`)
- `FindLegacyOriginsInRoots(roots, port, out rootsChecked)`:
  - za svaki root proverava i sam root (ako ima `IndexedDB`) i svaki podfolder profila (bilo koje ime, ne samo `Default`/`Profile*`);
  - u svakom profilu traži `IndexedDB/<origin>` čije ime sadrži `127.0.0.1_<port>` ili `localhost_<port>`;
  - read-only je (samo `Directory.Exists`/`GetDirectories`), preskače nepostojeće root-ove, deduplikuje pogotke;
  - vraća broj proverenih root-ova i listu pogodaka.
- `HasLegacyBrowserData()` skenira 4 standardna Chromium root-a (Edge, Chrome, Chromium, Brave) + sve `extraRoots` iz konstruktora; beleži `LastLegacyMatchCount` i `LastRootsChecked`.
- Logovanje: `Legacy browser detection found no origin for port N across M root(s).` ili nastavak migracije; `MigrationService` konstruktor odbija nepostojeće/nevalidne custom root-ove uz warn log.

### 2.2 Konfiguracija
- `launcher/Models.cs`: `MigrationRoots` (lista stringova) u `launcher.config.json`; prazni/unose se trimuju i ignorišu.
- `launcher/Program.cs`: `--migration-root <folder[;folder...]>` dodaje root-ove u config; dokumentovano u usage tekstu.
- `LauncherApp.cs` prosleđuje `cfg.MigrationRoots` u `MigrationService`.
- `ui/migration.html`: dodat hint da se za nestandardni profil pokrene launcher sa `--migration-root <folder>` ili doda `MigrationRoots` u config, uz napomenu da je detekcija read-only.

### 2.3 Ponovna provera auto-skip-a
- `MigrationService.ReopenAutoSkipped()`: ako `completed.json` ima `automatic: true` i `reason: "no-legacy-browser-data"`, briše marker i loguje `Migration auto-skip re-opened to re-check legacy browser data.`
- `LauncherApp.BuildAppUrl()` poziva ovu proveru pre odluke o migraciji. Time se na svakom startu ponovo proverava da li se pojavio legacy profil (npr. korisnik je tek instalirao stariju verziju ili je dodat `MigrationRoots`).
- Ručno završena migracija (`completed.json` bez `automatic: true`), kao i eksplicitni `--skip-migration` (`reason: skip-migration-option`), ostaju kompletirani i ne otvaraju se ponovo.

### 2.4 Dijagnostika
- `--migration-probe <root[;root...]> [--migration-probe-port <n>]`: skenira samo eksplicitno prosleđene root-ove (ili `MigrationRoots` iz configa) i ispisuje `rootsChecked`, `matchCount`, `matches`; ne dira standardne profile.
- `--migration-probe` bez root-ova vraća `rootsChecked=0`, čime je dokazano da probe ne čita stvarne profile.
- Postojeći migration transfer (source upload -> target import, SHA-256, rollback, interruption recovery) nije menjan; svi phase3 migration testovi prolaze (26/26 launcher testova u `test-phase3-launcher-after2.txt`).

## 3. Testovi

`tests/v541/launcher-h02-migration.test.mjs` (4/4 PASS):
1. `--migration-probe` sa root-om koji ima `Default/IndexedDB/http_127.0.0.1_8080...`, `Profile Custom` sa stranim origin-om, root-om bez profila i nepostojećim root-om: `rootsChecked=2`, `matchCount=1`; za port 9090 pronalazi `localhost_9090`; za port 9999 `matchCount=0`; bez root-ova `rootsChecked=0`.
2. `--migration-root` i `config MigrationRoots` daju detekciju bez standardnih profila; kombinacija config + eksplicitni probe root daje 2 pogotka.
3. GUI/WebView2 test: postojeći `completed.json` sa `automatic: true, reason: "no-legacy-browser-data"` se ponovo proverava; kada sintetički `MigrationRoots` sadrži legacy origin, otvara se `ui/migration.html` (ne glavna aplikacija), log sadrži re-open poruku, a `completed.json` je uklonjen.
4. H-02 testovi u istom fajlu (ne odnose se na migraciju).

## 4. Ograničenja i rizici

- **NIJE TESTIRANO**: stvarni Brave/Chrome/Edge/Chromium profil korisnika; pravi prenos kroz `ui/migration.html` iz realnog profila. Svi testovi su na sintetičkim temp folderima.
- Port/origin match je namerno zadržan: detekcija traži origin za konfigurisani port. Ako je stara aplikacija radila na drugom portu, detekcija je neće prepoznati; potrebno je podesiti isti port ili koristiti odgovarajući profil/root uz isti origin. Ovo sprečava uvoz sa pogrešnog lokalnog servera.
- Standardni root-ovi se čitaju read-only pri svakom startu kada postoji auto-skip marker; na sporim/mrežnim profilima to može potrajati, ali je ograničeno na `IndexedDB` direktorijume i ne kopira podatke.
- Ako korisnik eksplicitno preskoči migraciju (`--skip-migration`), marker se ne otvara ponovo (namerna odluka).
