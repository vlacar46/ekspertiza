# LAUNCHER-BACKUP-FINAL-AUDIT — Ekspertiza v5.2.0

Datum: 2026-12-25
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`
Vrsta pregleda: **nezavisni, read-only statički audit izvornog koda i testova**. U ovom auditu nisu pokretani produkcioni procesi, produkcijski Camera Bridge, build, installer, release, niti su menjani izvorni fajlovi, baza, korisnički podaci, backup arhive ili konfiguracija. Jedini novo-upisani fajl je ovaj izveštaj. Testovi nisu ponovo izvršavani; pregledani su njihov sadržaj i prethodno evidentirani rezultati u `LAUNCHER-BACKUP-IMPLEMENTATION-REPORT.md`, ali se oni **ne uzimaju kao dokaz ispravnosti** bez provere koda.

## 0. Konačna ocena

**OCENA: FAIL**

**Preporuka: implementacija još nije spremna za završno testiranje.**

Osnovni tok upisa backup-a (IDB snapshot → `.part` → validacija → atomično preimenovanje → state → rotacija), loopback autentifikacija, zaštita ručnih/sigurnosnih kopija i očuvanje postojećih launcher/update/migracija/Camera tokova su uglavnom dobro projektovani i kod njih nije nađen dokazan gubitak ili korupcija postojećih arhiva u normalnom toku. Međutim, postoje **blokirajući High nalazi** koji krše eksplicitne zahteve:

1. **Tokeni se upisuju u `launcher.log`** kroz WebView2 URL-ove (uključujući novi backup token, camera token i migration token).
2. **Backup ne radi kao pozadinska usluga kada aplikacija nije otvorena**, a zatvaranje WebView2 prozora ne obaveštava `BackupService`; `appReady` ostaje `true`, pa scheduler kasnije pokušava backup bez aplikacije i završava timeout-om/greškama.
3. **Postoji race u upload toku**: ako se aktivni zahtev prekine/obriše (`StopServer`/update/rollback, `/api/backup/error`) dok upload handler još validira ili premešta fajl, handler može ostaviti finalni „orphan“ backup fajl i/ili ga pogrešno klasifikovati.

Zbog prvog i drugog nalaza ocena ne može biti PASS ni PASS WITH WARNINGS: radi se o direktnom kršenju bezbednosnog zahteva (tajni tokeni u logu) i funkcionalnog zahteva (dnevni backup kada app nije otvorena / tačan lifecycle).

---

## 1. Potvrđeni tok backupa od pokretanja launchera do završetka

### 1.1 Pokretanje launchera i kreiranje servisa

- `Program.Main` (`launcher/Program.cs:20-190`) parsira opcije, učita `LauncherConfig`, otvara `Logger(stateDir)` (`launcher/LauncherCore.cs:24-56`, log fajl `<state>\logs\launcher.log`), i u GUI režimu zove `RunGuiMode`.
- `RunGuiMode` (`LauncherApp.cs` / `Program.cs:434-462`) drži globalni mutex `Local\EkspertizaLauncher.Phase3` i kreira `LauncherForm`.
- `LauncherForm` konstruktor (`LauncherApp.cs:71-126`) kreira `UpdateService` i **`BackupService`**. `BackupService` konstruktor (`BackupService.cs:173-236`) učitava `backup-settings.json` i `backup-state.json`, normalizuje podešavanja, i odmah pokreće `System.Threading.Timer` (`scheduler = new Timer(SchedulerTick, ..., 1000, tickMs)`). Ako nije test/dijagnostički režim, poziva `CleanupStaleParts(EffectiveDirectory())`, koja briše `.ekspertiza-backup-*.part` fajlove iz efektivnog backup foldera.
- `LauncherForm.OnShownAsync` (`LauncherApp.cs:925-957`): prikazuje/preuzima UI, pokreće startup update proveru, zatim `StartServerIfNeeded(false)`, `EnsureApiServices()`, periodičnu update proveru i na kraju **`StartAppUi()`**.

### 1.2 Kako se poziva `EkspertizaDB.exportSnapshot()`

- `StartAppUi()` (`LauncherApp.cs:1060-1092`) automatski pokreće WebView2 (osim `--external-browser` test opcije ili fallback-a). URL se pravi u `BuildAppUrl()` (`LauncherApp.cs:801-817`):
  - ako migracija nije završena: `ui/migration.html#target=<migration>&camera=<camera>&backup=<backup>`;
  - inače: `#camera=<camera>&backup=<backup>` (i `&restore=1` za restore).
- Token za backup se generiše u `BackupService` konstruktoru (`BackupService.cs:182-183`): `--backup-token` ako je zadat (test/dijagnostika), inače `MigrationService.GenerateToken()` (32 kripto-random bajta). Token nije u config fajlu i ne čuva se na disk.
- WebView2 učitava `index.html`. Na kraju `init()` u `js/app.js:55-59`, posle `EkspertizaDB.init()`, `EkspertizaDB.autoBackup()` (postojeći IndexedDB backup bez fotografija) i `updateBackupInfo()`, emituje se `window.EkspertizaAppReady = true` i event `ekspertiza-ready`.
- `ui/backup-agent.js` (učitan pre `js/app.js` u `index.html`):
  - parsira hash `backup`/`restore`, uklanja ih iz URL-a preko `history.replaceState` i backup token upisuje u `sessionStorage` (`backup-agent.js:19-57`);
  - na `ekspertiza-ready` (ili fallback-u za starije app stranice) zove `ready()` → `POST /api/backup/ready`, pa počinje poll `/api/backup/next` na ~700 ms (`backup-agent.js:65-163`);
  - kada dobije zahtev `{id, includePhotos}`, poziva **postojeći** `EkspertizaDB.exportSnapshot(r.includePhotos !== false)` (`backup-agent.js:80`; implementacija `js/storage.js:295-309`, `exportSnapshot: makeSnapshot` u `js/storage.js:546`), serijalizuje `JSON.stringify(snap)` i šalje ga na `POST /api/backup/upload?id=<id>` (`backup-agent.js:80-89`);
  - u slučaju greške zove `POST /api/backup/error` sa id-em i porukom (`backup-agent.js:90-98`).

### 1.3 Serverski deo i završetak operacije

- `BackupService` je `ILocalHttpHandler` u `CompositeLocalHttpHandler` (`LauncherApp.cs:1036-1046` za GUI, `Program.cs:398-402` za `--serve`). `HttpStaticServer` sluša isključivo `IPAddress.Loopback` (`HttpStaticServer.cs:48`), a `/api/` rute prosleđuje handleru (`HttpStaticServer.cs:139-155`).
- `TryHandle` (`BackupService.cs:1124-1149`) proverava `Host`, `Origin` (ako postoji) i `X-Backup-Token` pre routiranja. Rute: `ready`, `next`, `upload`, `error`, `status`, `settings` (GET/POST), `request` (POST).
- `RequestBackupAsync(kind, trigger, includePhotos)` (`BackupService.cs:877-961`):
  - pod `lock(gate)` odbija ako `running` ili `!appReady`; proverava/writable folder i slobodan prostor prema `freeReserveBytes`; ako je u redu, postavlja `running=true`, `pending`, `activeTcs`, `lastAttemptStatus="running"`, upisuje `backup-state.json`, obaveštava UI i čeka `TaskCompletionSource<BackupRunResult>` sa timeout-om (osim dok je `uploadInProgress`).
  - `SchedulerTick` (`BackupService.cs:732-765`) svakih `tickMs` (default 10 s) proverava promenu lokalnog datuma, `enabled`, `appReady`, `running`, `lastAutoSuccessDate`, `nextAutoRetryUtc`; po potrebi zove `QueueCheck`.
  - `CheckDailyIfDueAsync` (`BackupService.cs:778-833`): ako je danas već `lastAutoSuccessDate`, preskače; traži validan postojeći `Ekspertiza-auto-<date>_*.json` (`FindValidAutoBackupForDate`, `BackupService.cs:835-865`); inače traži automatski zahtev.
  - `HandleReady` i `HandleNext` (`BackupService.cs:1179-1218`) postavljaju `appReady=true` (i `HandleNext` **uvek** ako nije bio true) i pozivaju `QueueCheck("app-ready")`.
- `HandleUpload` (`BackupService.cs:1327-1482`):
  - proverava aktivni `id`, `uploadInProgress`, `appReady`, `Content-Type: application/json`, odsustvo `Transfer-Encoding`, `Content-Length` > 0 i ≤ 512 MB;
  - proverava slobodan prostor, upisuje tok u `.ekspertiza-backup-<serverId>.part`, računa SHA-256, `fs.Flush(true)`;
  - `ValidateSnapshotFile` (`BackupService.cs:1563-1623`) validira ceo fajl pre preimenovanja;
  - tek posle validacije `FoundationMove(tmp, finalPath)` (`BackupService.cs:1511-1515`, `1419`) premešta fajl u konačno ime; zatim pod lock-om `FinishActiveSuccessLocked` (`BackupService.cs:1022-1083`) upisuje state/poslednji uspeh, a za `auto` i `AutoRotate` zove `RotateAutoLocked` (`BackupService.cs:1085-1120`);
  - `HandleError` / timeout / `MarkAppUnavailable` obeležavaju neuspeh (`FailActiveIfCurrent`, `BackupService.cs:988-1020`).

### 1.4 Odgovori na konkretna arhitektonska pitanja

#### Da li backup radi kada aplikacija nije otvorena?

**Ne u pozadinskom smislu.** Nema režima u kome launcher pokreće skriveni WebView2 radi izvoza. U normalnom GUI startu launcher **automatski otvara vidljiv WebView2 prozor** (`StartAppUi` → `ShowWebView2Window` → `f.Show(); f.Activate()`, `LauncherApp.cs:1060-1129`). Export može da se izvrši samo dok je ta aplikacijska stranica učitana i dok `backup-agent.js` radi (`appReady=true`).

Ako korisnik zatvori WebView2 prozor:

- `WebView2Form.OnFormClosing` uredno zaustavlja/dispose-uje `CoreWebView2`/`webView` (`WebView2Form.cs:326-341`), ali `LauncherForm.ShowWebView2Window` `FormClosed` handler (`LauncherApp.cs:1113-1125`) samo postavlja `appForm=null`, `appStarted=false` i osvežava UI — **ne poziva `backup.MarkAppUnavailable(...)`**.
- `ui/backup-agent.js` nema `pagehide`/`beforeunload`/`visibilitychange` beacon ka `/api/backup/error` ili slično; `BackupService.appReady` jedini put vraća na `false` u `MarkAppUnavailable` (`BackupService.cs:244-255`), a ta metoda se u kodu zove samo iz `LauncherForm.StopServer` (`LauncherApp.cs:912-918`).
- Zato posle zatvaranja app prozora `appReady` ostaje `true`. Scheduler na promenu datuma (ili retry) i dalje smatra aplikaciju spremnom i kreira zahtev `running=true`, `pending`, koji nema ko da preuzme; zahtev čeka `timeoutMs` (default 180 s) i tek onda pada sa `timeout`. Ručni backup iz launchera u tom stanju takođe visi do timeout-a umesto da odmah prijavi „aplikacija nije spremna“.
- Pošto launcher nakon zatvaranja app prozora ostaje otvoren (to je nova UX izmena), scenario „launcher radi, aplikacija zatvorena, pređe ponoć“ je realan i **automatski backup se tada ne izvršava**, a status je netačan.
- Ako launcher nije radio, sledeći start launchera ponovo otvara vidljivi WebView2 i tada se dnevni backup može izvršiti; dakle nema trajnog gubitka mogućnosti, ali nema ni pozadinskog izvršenja dok je app zatvorena.

#### Da li se WebView pokreće u pozadini i da li se pravilno zatvara?

- **Ne pokreće se u pozadini.** `ShowWebView2Window` uvek kreira vidljiv `Form` (`ShowInTaskbar = true`, `f.Show()`, `f.Activate()`; `LauncherApp.cs:1126-1129`). Nema opcije za skriveni/headless export WebView2.
- **Resursno zatvaranje WebView2 je ispravno**: `OnFormClosing` zaustavlja `CoreWebView2.Stop()`, dispose-uje `webView`, ikonicu (`WebView2Form.cs:326-341`). Launcher `OnClosing` zatvara `appForm` i gasi server/backup timer (`LauncherApp.cs:1490-1507`).
- **Lifecycle veza aplikacija → backup servis nije ispravna** (vidi gore): zatvaranje WebView2 ne obaveštava `BackupService`. Takođe, ako je aplikacija otvorena u eksternom pregledaču (`--external-browser` ili WebView2 fallback), nema načina da launcher zna kada je taj tab zatvoren; `appReady` ostaje `true` zauvek do restarta launchera.

#### Da li postoji mogućnost nepotpunog ili nekonzistentnog snapshot-a?

- Sam `EkspertizaDB.exportSnapshot(withPhotos)` (`js/storage.js:295-309`) prvo `await flush()` (čeka sve queued IndexedDB upise i odbija ako je neki prethodni write pao), a zatim u **jednoj readonly IndexedDB transakciji** čita `podaci` (kv) i, ako je `withPhotos=true`, `fotografije` (`getAll()`). To daje konzistentan point-in-time presek obe store-ove u okviru IndexedDB transakcije; nema mešanja polovičnih redova između dva poziva. `ValidateSnapshotFile` posle toga validira strukturu celog fajla.
- Ograničenja koja treba znati:
  - snapshot sadrži samo `podaci` i `fotografije` (kao i postojeći format), **ne** `rezervne_kopije` (in-IndexedDB backup zapisi); to je kompatibilno sa postojećim formatom, ne greška, ali „svi podaci“ treba tumačiti kao svi podaci koje postojeći format pokriva;
  - to je presek **perzistiranog** IndexedDB stanja; nesnimljeni DOM unos/debounce draft (npr. `draft_v3` se upisuje sa 500 ms debounce u `ui/form.js:212`) može biti izostavljen ako backup krene u tom kratkom prozoru; to je isto ponašanje kao kod ručnog izvoza, ali nije „snapshot ono što korisnik trenutno vidi u formi“;
  - veliki snapshot se u `backup-agent.js` pretvara u jedan ogroman JS string (`JSON.stringify`) i šalje kroz WebView2/Chromium; to može potrošiti mnogo memorije (vidi rizik M4);
  - validacija je strogo posle celog upload-a, tako da ne postoji mogućnost da `.part` bude prihvaćen kao finalni backup; ako JSON nije kompletan, baca se greška i `.part` se briše.

---

## 2. Integritet podataka

### 2.1 Šta se čuva

- `EkspertizaDB.exportSnapshot(true/false)` čita **sve zapise** iz object store-a `podaci` (`kv` — nalozi, istorija, podešavanja, šabloni, potpisi, prodavci, nacrti, pickup i ostali ključevi koje app koristi) i, za `true`, sve zapise iz `fotografije` (fotografije/prilozi vezani za naloge). `validateSnapshotFile` zahteva bar jedan kv zapis, ispravne `key`/`value`, i `photos` niz; za `includePhotos=false` zahteva da `photosIncluded` nije `true`.
- Fotografije iz Camera toka idu u isti `fotografije` store (`EkspertizaDB.appendCameraPhoto`) i stoga ulaze u snapshot; postoji i postojeći regression test za 12MP original bytes u backup snapshot-u.
- **Nema posebnog store-a za priloge van `podaci`/`fotografije`**; u testu velikih podataka prilozi su simulirani kv ključem `dodatni_prilozi`. Ako aplikacija u budućnosti dobije novi object store, postojeći format/`makeSnapshot` ga neće obuhvatiti — to je granica formata, ne regresija ove izmene.

### 2.2 Validacija pre atomskog preimenovanja

- Redosled u `HandleUpload` je ispravan u normalnom toku: upis u `.part` → `Flush(true)` → SHA-256 → `ValidateSnapshotFile(tmp, requestIncludePhotos)` → `File.Move(tmp, finalPath)` → `FinishActiveSuccessLocked` → rotacija (`BackupService.cs:1369-1434`, `1412-1420`).
- `ValidateSnapshotFile` (`BackupService.cs:1563-1623`) proverava:
  - `format == "ekspertiza-backup"`;
  - `version` postoji i `== 5`;
  - `photosIncluded` ako postoji mora biti bool i mora odgovarati zahtevu (`true` za includePhotos, ne `true` za false);
  - `kv` je neprazan niz objekata sa ne-praznim string `key` i prisutnim `value`;
  - `photos` je niz objekata sa ne-praznim string `key` i nizom `photos`, gde svaka stavka ima ne-prazan string `d`.
- **Nedostaci validacije (M4)**:
  - ne proverava tipove `w`/`h`, `updated`, `createdAt`, duple ključeve, niti da li je `d` stvarno validan data URL/base64 slika; npr. fotografija sa `d: "x"` prolazi;
  - `File.ReadAllText` + `MiniJson.Parse` učitava ceo fajl i gradi kompletan DOM; pri dozvoljenih 512 MB to može potrošiti višestruko više RAM-a i izazvati OOM sporog/velikog backup-a u launcher procesu (vidi M4).

### 2.3 Kompatibilnost sa postojećim v5 arhivama

- Novi backup fajlovi koriste isti `ekspertiza-backup` v5 format i ista polja; nema novog formata niti migracije.
- Postojeći `EkspertizaDB.validateSnapshot` (app) i `restoreFullBackup` (`storage/backups.js:6-11`) nisu menjani; launcher restore ulaz samo otvara postojeću sekciju.
- Launcher validator zahteva prisutan `version: 5`; app-ov `validateSnapshot` je tolerantniji (prihvata nedostajući `version` uz warning). Praktično svi postojeći v5 exporti imaju `version: 5` (golden potvrđuje), ali stariji/ručno očišćeni fajl bez `version` launcher ne bi prihvatio kao današnji auto backup niti kao upload; app restore bi ga možda pokušao. Ovo je nizak/kompatibilnosni rizik, ne gubitak podataka.
- Postojeći fajlovi u folderu se ne prepisuju; `FindValidAutoBackupForDate` ih validira i priznaje kao današnji auto backup. Ako je današnji auto fajl nevalidan, launcher ga ne briše, ali nastavlja dalje i pravi nov validan fajl (stari nevalidni ostaje u listi).

### 2.4 Originalna arhiva kada nova operacija ne uspe

- U normalnom toku neuspeh pre `File.Move` briše samo `.part` (`BackupService.cs:1436-1439`, `TryDelete`), ne dira postojeće `.json` arhive; rotacija se zove tek posle uspešnog `FinishActiveSuccessLocked`.
- **Race izuzetak (H3)**: ako se aktivni zahtev obeleži kao prekinut (`MarkAppUnavailable` iz `StopServer`/update/rollback, ili `/api/backup/error`) već posle `FoundationMove` a pre `FinishActiveSuccessLocked`, ili ako novi zahtev krene dok stari handler još validira/premešta, može nastati finalni fajl koji nije evidentiran kao uspeh (ili je pogrešno klasifikovan zbog `currentKind` koji se čita van lock-a na `BackupService.cs:1417`). Originalne stare arhive se tada ne brišu, ali nastaje „orphan“ fajl i nekonzistentan status/dnevni state. Detalji u H3.

---

## 3. Rotacija i zaštita kopija

### 3.1 Šta je potvrđeno u kodu

- Rotacija se poziva **samo** u `FinishActiveSuccessLocked` za `currentKind == "auto"` i `settings.AutoRotate == true` (`BackupService.cs:1075-1076`), tj. posle validacije, `File.Move` i upisa state-a.
- `RotateAutoLocked` (`BackupService.cs:1085-1120`) pretražuje samo `Ekspertiza-auto-*.json`. Ručni (`Ekspertiza-manual-*`), safety (`Ekspertiza-safety-*`) i svi drugi (`existing`, `unrelated` itd.) nisu u tom globu i ne brišu se. Test `rotation keeps 30...` to potvrđuje za 35 starih auto + manual/safety/existing fajlove.
- Tekući backup se eksplicitno izuzima iz liste za brisanje:
  - `if (!string.Equals(fi.FullName, currentPath, ...)) autos.Add(fi)` (`BackupService.cs:1096`);
  - `allowedOthers = Math.Max(0, keep - 1)` i `kept = 1` (`BackupService.cs:1105-1106`), pa je tekući fajl uvek zaštićen bez obzira na broj starih fajlova (`keep=1` briše sve ostale auto fajlove, ali ne i tekući).
- Ako brisanje starog fajla ne uspe (`fi.Delete()` exception), catch loguje warning i nastavlja sa ostalim fajlovima (`BackupService.cs:1114-1115`); backup je već uspešan, tekući fajl ostaje, stari fajl se ne briše. Nema tvrdnje da je folder tačno na `keep` posle delimičnog neuspeha — broj može ostati veći do sledeće rotacije.
- Ako je `AutoRotate=false`, rotacija se ne poziva; `keep` se ignoriše za brisanje (test `autoRotate=false` sa 5 starih + 1 novi zadržava svih 6).
- Promena lokacije: `UpdateSettings` menja `settings.Directory` u `backup-settings.json`; stari folder se ne dira; budući backup-i idu u novi folder. Dnevni state `lastAutoSuccessDate` je globalan, pa isti dan posle promene foldera nema duplikata (test to pokriva za isti dan).
- Nedostatak prostora: pre zahteva se proverava `free < freeReserveBytes` (`BackupService.cs:890-896`), a u upload-u `free < freeReserveBytes || length > free - freeReserveBytes` (`BackupService.cs:1370-1374`). U testu sa ogromnom rezervom nema `.part` ni finalnog fajla, a manual request dobija `507 disk_full`.
- Nedostupan disk/folder: u `RequestBackupAsync` rani catch beleži `directory_error`/`disk_full` i ne pokreće write; u upload-u `Directory.CreateDirectory`/`FileStream` greške idu u catch, brišu `.part` ako je nastao i vraćaju `backup_failed` ili `disk_full` zavisno od HResult/poruke. Originalne arhive se ne brišu.

### 3.2 Ograničenja i rizici rotacije

- **Nema automatskog testa za neuspešno brisanje starog fajla** (npr. fajl zaključan drugim procesom/read-only), niti za delimično uspešnu rotaciju; ponašanje je potvrđeno samo čitanjem koda (M8).
- **Klasifikacija po imenu, ne po sadržaju**: svaki fajl koji se zove `Ekspertiza-auto-*.json` smatra se automatskim i podleže rotaciji, čak i ako ga je korisnik ručno kopirao/tako nazvao. To je ugovor namespace-a, ali može iznenaditi; treba dokumentovati.
- **Mtime sortiranje**: rotacija čuva `keep-1` fajlova sa najnovijim `LastWriteTimeUtc`; fajl sa pogrešnim/budućim mtime-om može uticati na to koji se stari auto fajl briše. Tekući backup je ipak uvek zaštićen.
- **Power-loss / directory flush**: nakon `File.Move` i brisanja starih fajlova nema eksplicitnog flush-a direktorijuma (Windows nema jednostavan fsync direktorijuma); teorijski nestanak struje u uskom prozoru može ostaviti nekonzistentno stanje na disku. Nizak/teorijski rizik.
- **Race iz H3** može ostaviti finalni auto fajl i pored neuspešnog zahteva; pošto ime odgovara današnjem auto fajlu, sledeći `CheckDailyIfDueAsync`/restart može ga priznati kao današnji auto backup (`FindValidAutoBackupForDate`) iako je zahtev u state-u zabeležen kao neuspeh. To nije gubitak arhive, ali je nekonzistentno evidentiranje i može blokirati novi dnevni auto backup.

---

## 4. Bezbednost

### 4.1 Šta je dobro

- **Loopback bind**: `new TcpListener(IPAddress.Loopback, RequestedPort)` (`HttpStaticServer.cs:48`), nema spoljnog interfejsa.
- **Autentifikacija**: sve `/api/backup/*` rute zahtevaju:
  - `Host` tačno `127.0.0.1:<port>`;
  - ako postoji `Origin`, tačno `http://127.0.0.1:<port>`;
  - header `X-Backup-Token` koji se poredi u konstantnom vremenu (`FixedTimeEquals`, `BackupService.cs:1162-1177`).
  Neautorizovani zahtevi dobijaju `403 forbidden-host`/`forbidden-token` pre routiranja (`BackupService.cs:1129-1130`); nema CORS `Access-Control-Allow-Origin` header-a; odgovori imaju `Cache-Control: no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`.
- **Token generisanje**: default token je 32 bajta iz `RNGCryptoServiceProvider` (`MigrationService.GenerateToken`), nije u config-u i ne zapisuje se u `backup-settings.json`/`backup-state.json`. `--backup-token` je test/dijagnostički override.
- **Path handling**: upload koristi server-side `activeDir` i server-generisani GUID `id` za `.part` ime; `id` iz query-ja se poredi sa aktivnim ID-jem pre bilo kakvog korišćenja (`BackupService.cs:1329-1344`). Nema korisničkog path-a u upload ruti; `HostAllowed` i fiksne rute sprečavaju path traversal preko API-ja. Static server ima proveru root putanje i odbija `\`/NUL (`HttpStaticServer.cs:135-168`).
- **Ograničenje veličine**: `MaxUploadBytes = 512 MB`; mali JSON body za ostale rute ≤ 64 KB; `Content-Length` se proverava. `Transfer-Encoding` (chunked) se odbija za upload.
- **Sprečavanje paralelnih/ponovljenih zahteva**: `running`, `pending`, `activeTcs`, `uploadInProgress` pod `lock(gate)`; duplikat `/request` → 409 `busy`; pogrešan upload id → 409 `wrong-request`; ponovljen upload posle uspeha → 409 `no-active-request`; dupli `/ready` ne pravi novi backup (dnevni state). Testovi to pokrivaju za sekvencijalne/duple pozive.

### 4.2 High — Tokeni se zapisuju u `launcher.log` (H1)

Ovo je direktno kršenje zahteva „tokeni i poverljivi podaci se ne zapisuju u logove“. Log fajl je `<state>\logs\launcher.log` (`LauncherCore.cs:33`). U njemu se nalaze tajni tokeni iz URL hash-a:

- `WebView2Form.cs:157`:
  `log.Info("WebView2 initialized; opening " + startUrl);`
  `startUrl` dolazi iz `BuildAppUrl` i sadrži `#camera=<token>&backup=<token>` (ili `#target=<migration-token>&camera=...&backup=...`).
- `WebView2Form.cs:113`:
  `log.Info("WebView2 navigation requested: " + url);`
  Restore URL koji `RestoreFromBackupEntry` prosleđuje sadrži `#camera=<token>&backup=<token>&restore=1`.
- `WebView2Form.cs:274`:
  `log.Info("WebView2 navigation completed: " + current);`
  `current = webView.CoreWebView2.Source`. Na migration stranici `ui/migration.js` ne uklanja hash (`migration.js` ga čita ali ne radi `replaceState`; `appUrl()` ga prenosi dalje), pa se na migration navigaciji u log upisuju `target`, `camera` i `backup` tokeni. Čak i na `index.html`, ako skripte ne stignu da uklone hash pre `NavigationCompleted`, token može biti zalogovan.
- Slično, `webview2-probe` fajl u test režimu (`WebView2Form.cs:275-286`) upisuje `current` URL sa hash-om; `browser-probe` (`LauncherApp.cs:824-833`) upisuje ceo URL sa tokenima; to su test hookovi, ali ukazuje na isti problem.
- `MigrationService` token i Camera token su i ranije bili na ovim URL-ovima; novi backup token je dodat u isti mehanizam, pa je log izloženost proširena.

**Uticaj**: svako ko može da pročita korisnički `launcher.log` (dijagnostika, support bundle, drugi proces pod istim nalogom, backup/log kolektor) dobija važeće session tokene za `/api/camera/*` i `/api/backup/*` dok launcher radi. To omogućava čitanje statusa, pokretanje backup-a, menjanje backup foldera/settingsa i pristup camera target/delivery API-ju bez UI-ja. Token se menja na sledećem pokretanju, ali je za života sesije validan.

### 4.3 Ostali bezbednosni rizici

- **M5 — nema apsolutnog timeout-a za upload**: `RequestBackupAsync` resetuje `waited=0` svaki put kada je `uploadInProgress=true` (`BackupService.cs:950-952`), a `HandleUpload` postavlja `ReadTimeout=60000` po pojedinačnom `Read` (`BackupService.cs:1381`). Klijent sa tokenom koji šalje bajt na 59 s može držati `uploadInProgress=true` i `running=true` praktično neograničeno; `/next` neće davati nove zahteve (`!uploadInProgress` uslov), scheduler neće pokretati backup. Token je tajna, ali je ovo i robustness problem pri mrežnom zastoju/WebView2 smrzavanju.
- **M6 — log injection**: `HandleError` prima `message` od klijenta i `FailActiveIfCurrent` ga loguje u `"Backup failed ...: " + res.Message` (`BackupService.cs:1016`) bez uklanjanja CR/LF; autentifikovani klijent može ubaciti lažne linije u log. Nizak uticaj (zahteva token), ali vredi sanitizovati.
- **Token u `sessionStorage`**: `backup-agent.js:49` čuva token u `sessionStorage` na origin-u aplikacije. To je bolje od `localStorage` i preživljava reload, ali svaki skript učitavan na istoj stranici (uključujući eksterne CDN biblioteke) može mu pristupiti; postojeći app već učitava eksterne skripte. Nizak/prihvaćen rizik, ali treba biti svestan.
- **Token u URL hash-u**: hash se ne šalje u HTTP `Referer` header, što je dobro; ali ostaje u adresnoj traci dok `camera.js`/`backup-agent.js` ne uklone hash, i u migration stranici se ne uklanja. Uz H1 to je glavni izvor curenja.
- **Backup fajlovi nisu enkriptovani**: `ekspertiza-backup` JSON sadrži sve podatke i fotografije u čistom tekstu u `%LOCALAPPDATA%\EkspertizaBackups` (ili izabranom folderu). To je nasleđeno ponašanje formata i lokalnog backup-a, ali je važno za klasifikaciju poverljivosti (korisnički podaci na disku).
- **Settings API menja folder bez dodatne potvrde**: svaki poziv sa važećim tokenom može poslati `POST /api/backup/settings` i promeniti folder/enabled/keep; token je sesijski i loopback, ali kompromitovan token može preusmeriti buduće backup-e u drugi folder. Ovo je posledica dizajna autentifikacije; treba dokumentovati.

---

## 5. Launcher i postojeće funkcije

### 5.1 Očuvane funkcije

- **Update**: `UpdateService` i `LauncherForm` logika za startup update, `CheckUpdatesAsync`, `InstallUpdatesAsync`, staged instalaciju, postpone, rollback, health check i recovery su zadržani (`LauncherApp.cs:978-1367`). Redosled logova i ponašanje u testovima phase3 su isti; `StartupHealthCheck` i `InstallUpdatesAsync` proveravaju `index.html`/`version.json`.
- **Rollback**: `service.HasBackupForApp()` i `RollbackLatest` tok su zadržani; `StopServer`/`StartServerIfNeeded` i greške su očuvani.
- **Shortcut**: `DesktopShortcut.EnsureCreated` u `Program.Main` je nepromenjen; `launcher/bin/EkspertizaLauncher.exe` je rebuild-ovan u dev prostoru.
- **Migracija**: `MigrationService` API/rute ostali su nepromenjeni; `ui/migration.js` samo dodaje `backup` parametar u `appUrl()` pored postojećeg `camera` parametra.
- **Camera**: `CameraIntegrationService` je dobio samo `QueryUiStatus`/`BuildStatusDictionary` za UI status; postojeći `/api/camera/*` handleri i `ui/camera.js` protokol nisu menjani; E2E testovi sa real Windows Bridge-om su evidentirani kao prolazni u prethodnom izveštaju.
- **WebView2**: bezbednosne postavke (`AreDevToolsEnabled=false`, external navigation blokada, permission deny, download dir test hook) su zadržane; dodata je samo `NavigateTo` metoda za restore.

### 5.2 Netačni/nepouzdani statusi i lifecycle problemi

1. **Stale `appReady` posle zatvaranja app prozora (H2)** — UI može prikazivati „Backup: uključen“ ili „Backup: danas sačuvan“ iako app nije otvoren; dnevni scheduler misli da može backup-ovati i pravi zahteve koji timeout-uju; ručni backup visi 180 s umesto da odmah kaže „aplikacija nije spremna“. To je direktna posledica `FormClosed` handlera bez `backup.MarkAppUnavailable` (`LauncherApp.cs:1113-1125`) i odsustva unload signala u `backup-agent.js`.
2. **Postojeći eksterni server (`x.bat`) režim**: ako je port 8080 zauzet postojećim app serverom, `StartServerIfNeeded` postavlja `existingServerDetected=true` (`LauncherApp.cs:898-904`), ali launcher ne pokreće sopstveni server i `EnsureApiServices()` odmah izlazi jer je `server == null` (`LauncherApp.cs:1036-1046`). Ipak, `BuildAppUrl` dodaje `backup=<token>` u URL ako `backup.AgentTokenExposed` (`LauncherApp.cs:810-816`). `backup-agent.js` tada šalje `/api/backup/ready`/`next` na x.bat server koji ih ne opslužuje; backup se nikada ne izvršava, a UI pokazuje „Backup: čeka aplikaciju“ bez objašnjenja da API nije dostupan. Ovo je funkcionalni regres za postojeći „x.bat“ način rada.
3. **Restore ulaz reload-uje WebView2 pre izbora fajla**: `RestoreFromBackupEntry` za otvoren `appForm` zove `appForm.NavigateTo(url)` (`LauncherApp.cs:1458-1463`), gde je `url` novi `index.html#...&restore=1`. Navigacija na isti URL sa hash-om u WebView2-u predstavlja novi document load (ne samo hashchange) i reload-uje aplikaciju pre nego što korisnik izabere backup fajl. `ui/ux.js:1303-1310` štiti samo prljav NALOG kroz `beforeunload`, ne i sve ostale forme/draft debounce stanje; može doći do gubitka neposlatih izmena ili barem neželjenog resetovanja UI-ja. Postojeći `restoreFullBackup` i sam reload-uje posle stvarne restore operacije, što je očekivano; problem je preuranjeni reload pri samom otvaranju restore sekcije.
4. **Posle restore-a dnevni automatski backup je zastareo**: ako je launcher već napravio današnji auto backup pre restore-a (npr. na startu sa `restore=1`), restore učitava stariju arhivu i aplikacija se reload-uje. Novi `backup-agent` vidi `lastAutoSuccessDate == danas` i ne pravi novi auto backup; dnevni auto fajl i dalje sadrži stanje **pre** restore-a dok je aktivna baza **posle** restore-a. Korisnik može ručno da napravi backup, ali automatski dnevni backup je do sledećeg dana neusklađen. Ovo je značajan operativni rizik za pouzdanost backup-a.
5. **Backup UI pill „Backup: isključen“** odnosi se samo na automatski backup; ručni backup i dalje radi, ali tekst može zbuniti. Nisko.
6. **Stale `lastError`/`manualNotice`**: `UpdateSettings` ne briše `lastError`; ako je raniji manual/auto pokušaj pao, posle uspešne promene podešavanja UI može i dalje prikazivati grešku do sledećeg uspešnog backup-a. `manualNotice` se ne briše kada kasnije auto backup padne ili uspe, pa kartica može istovremeno prikazivati staru ručnu poruku i novu grešku. Nisko/kozmetički, ali status nije uvek tačan.
7. **UI `ListBackups()` na UI threadu**: `RefreshBackupUi` se zove na svakom 1 s UI tick-u i poziva `backup.GetUiStatus()` → `ListBackups()` → `Directory.GetFiles` (`BackupService.cs:510-544`). Ako je izabran nedostupan mrežni/uklonjivi disk ili folder sa ogromnim brojem fajlova, UI može da se blokira; nema timeout-a niti async enumeracije. Srednji rizik za „nedostupan disk“ scenario.
8. **Promena foldera/settingsa u toku backup-a**: UI dezabiliše dugme „Podesi backup…“ dok je `u.Running`, ali API `POST /settings` to ne zabranjuje; `UpdateSettings` menja `settings` dok aktivni upload koristi stari `activeDir`. Sam upload ostaje u starom folderu (očekivano), ali UI/API mogu prikazati novi folder dok je u toku stari backup; rotacija koristi novi `settings.Keep`/`AutoRotate` na starom `activeDir`. Nizak/robustnost.
9. **Podešavanja nisu atomično perzistirana** (vidi M1/M2): `SaveSettingsLocked` i `SaveStateLocked` gutaju greške (`BackupService.cs:358-368`, `419-446`), pa `UpdateSettings` može vratiti uspeh iako fajl nije upisan; `FileUtil.WriteAllTextAtomic` kod zamene briše postojeći fajl pre `File.Move` (`LauncherCore.cs:103-110`), pa prekid tačno u tom trenutku može izgubiti `backup-settings.json`/`backup-state.json` (vraća se na config/default). To utiče na perzistenciju, ne na same backup arhive.
10. **Start/restart**: `OnShownAsync` pokreće `uiTimer` pre servera; ako `StartServerIfNeeded` padne, UI i dalje radi, backup scheduler ostaje sa `appReady=false`; nema daljeg automatskog pokušaja servera. Kod ponovnog otvaranja app posle zatvaranja, `OpenAppFromLauncher` kreira novi WebView2 sa novim tokenom (isti URL) — stari `appReady` je već true; ako je novi prozor otvoren, novi agent radi `ready`/`next` i normalno nastavlja. Ako je stari zahtev bio pending u trenutku zatvaranja, novi prozor može ga preuzeti preko `/next` (isti token) i dovršiti; ako se ne otvori do timeout-a, pada. Ovo je nedeterministično bez lifecycle signala.

---

## 6. Pregled testova — šta stvarno proveravaju i šta ne

### 6.1 Novi test fajl `tests/phase4/launcher-backup.test.mjs`

Sedam test blokova (imena prema fajlu):

1. `first start creates one daily full v5 file; same-day restart skips; next day creates new; manual backup works` — real Chromium + real app root (`PROJECT_ROOT`), `--serve` launcher sa temp state/backup dir/bridge port 9; proverava auto fajl, format v5, kv i 2 fotografije, hash prisustvo, status, bez `.part`; restart isti dan bez novog fajla; simulacija sledećeg dana ručnim preimenovanjem fajla i prepravkom `backup-state.json` (ne stvarnim prelaskom ponoći); manual request kroz API (browser agent izvršava export) i SHA fajla.
2. `failed upload is rejected and retried automatically; duplicate request/upload...` — direktni API bez browsera: `/ready`, `/next`, nevalidan/truncated upload → 400 bez fajla/`.part`, status failure + retry, automatski retry za ~1 s, duplikat manual wait/async 409, pogrešan upload id 409, validan upload golden fajla bajt-identičan i SHA, duplikat upload/ready bez novog fajla, auth 403 (bez/pogrešan token, tuđi Origin).
3. `low disk reserve fails...; settings change folder/disable auto/options and persist` — `--backup-free-reserve-mb 1000000000` rani `disk_full` bez fajla/`.part` i 507 za manual; settings POST disable + novi folder/keep/includePhotos/autoRotate, provera `backup-settings.json`, `/ready` bez requesta, ponovno uključenje sa novim folderom i `includePhotos=false`, upload no-photos golden, restart i provera perzistencije i bez duplikata.
4. `killed process mid-upload...` — stvarni `taskkill /T /F` launcher-a dok je raw TCP upload poslao pola tela; provera `.part` postoji, nema finalnog fajla, postojeći manual fajl netaknut; restart briše `.part`, čuva manual, novi veliki validan upload uspeva.
5. `real app with large photos/attachments...` — preko DevTools ubacuje 7×~1.2 MB lažnih `d` stringova i 2 priloga u kv, učitava real app, proverava >8 MB fajl, format, kv prilog, 7 foto zapisa, `EkspertizaDB.validateSnapshot`, status size/error, bez `.part`. Napomena: `d` stringovi su `'C'.repeat(...)`, nisu realni JPEG/base64 podaci; testira veličinu/serijalizaciju/stream, ne validnost slike.
6. `rotation keeps 30...; autoRotate=false and compatibility...` — 35 starih auto golden kopija sa mtime-ovima + manual/safety/existing/unrelated; posle novog auto tačno 30 auto (29 najnovijih + tekući), 6 najstarijih uklonjeno, ostali fajlovi sačuvani; 33 ukupno u statusu; `autoRotate=false` sa keep=3 čuva svih 6 auto; compatibility: validan današnji auto golden + noviji nevalidan decoy → nema novog auto requesta, status priznaje današnji; manual i dalje radi.
7. `restore entry opens existing Settings restore section with warning; launcher-created backup restores...` — real Chromium sa `#backup=<token>&restore=1`, provera da je hash očišćen, `dSet` otvoren na tabu `podaci`, `bkRestore` fokusiran, toast upozorenje; čita launcher auto fajl, menja naziv servisa i dodaje marker, zove postojeći `restoreFullBackup` (uz `window.confirm=true`), čeka reload i proverava vraćene podatke/12 naloga/2 fotografije.

### 6.2 Šta testovi ne pokrivaju (potvrđeno čitanjem testova)

- **Nema GUI/WebView2 testa za backup**: svi backup testovi koriste `spawnServe` (`--serve`, bez WebView2 prozora) i eksterni Chromium; ne testiraju `StartAppUi`, `ShowWebView2Window`, `BuildAppUrl`, WebView2 `NavigateTo`, GUI zatvaranje app prozora, `MarkAppUnavailable`, ni ponašanje pri prelasku datuma dok launcher radi.
- **Nema testa za curenje tokena u logove**; nijedan test ne skenira `launcher.log` na tokene.
- **Nema testa za backup kada app nije otvorena/zatvorena** niti za ponovno otvaranje app prozora posle zatvaranja sa aktivnim/pending zahtevom.
- **Nema testa za postojeći `x.bat` server režim** u kombinaciji sa backup API-jem/statusom.
- **Nema testa za rotaciju kada brisanje starog fajla ne uspe** (locked/read-only), niti za `keep=1` edge, niti za neuspeh upisa state/settings fajla (read-only state folder, disk full pri `SaveSettingsLocked`/`SaveStateLocked`), niti za nevalidan/corrupt `backup-settings.json`/`backup-state.json`.
- **Nema testa za `enabled=false` kada je stari folder nedostupan/nije upisiv** (H/M2 scenario).
- **Nema testa za upload race**: `StopServer`/`MarkAppUnavailable`/`/api/backup/error` u toku validacije/premeštanja, niti za istovremeni upload/dva upload handlera, niti za `upload-in-progress` (testira se samo sekvencijalni duplikat posle uspeha).
- **Nema testa za timeout** (180 s / kratak timeout opcija), ni za spori/trickle upload, ni za `/error` iz stvarne app greške (npr. `exportSnapshot` odbija zbog neuspelog IndexedDB write-a).
- **Nema testa za stvarni prelazak datuma kroz scheduler** (test menja fajl/state i restartuje proces); nema testa za `lastObservedDate`/`dateChanged` dok launcher radi ili za backup koji počne pre ponoći i završi posle.
- **Nema testa za `includePhotos=true` sa nevalidnim/ekstremnim fotografijama**, za semantički nevalidan ali strukturno prihvatljiv snapshot (npr. `d:"x"`, pogrešan `w/h`, dupli ključevi), ni za 512 MB granicu/OOM.
- **Nema testa za restore kroz stvarni WebView2 prozor** (`appForm.NavigateTo`); restore test koristi Chromium `#backup=...&restore=1` i direktno zove `restoreFullBackup`, ne launcher dugme/MessageBox.
- **Nema testa za posle-restore ponašanje dnevnog auto backup-a** (stale pre-restore auto fajl).
- **Nema testa za legacy app stranicu bez `ekspertiza-ready` događaja** (fallback u `backup-agent.js:170-181`), niti za `backup-agent` mrežni timeout/hang.
- **Nema testa za lokalizaciju na srpskom/UI dijalog podešavanja** u automatizovanom suite-u (dijalog je proveravan ručno u prethodnoj implementaciji, ali ne testom).
- **Nema testa za promenu foldera na sledeći dan** (test menja folder pre prvog auto backupa; posebno ne testira da stari folder ostaje netaknut pri rotaciji u novom folderu nakon prelaska dana).
- **Nema testa za istovremeni rad sa više tabova/agenta** i duplo `/next` preuzimanje istog zahteva.

### 6.3 Izolacija testova

- Novi `launcher-backup.test.mjs` je dobro izolovan: temp `state`, temp `backupDir`, `BridgeUrl http://127.0.0.1:9` + temp bridge data dir, `--no-desktop-shortcut`, `--no-startup-update`, `--backup-token` testni, browser `BrowserSession` sa temp user-data dir-om. Ne koristi produkcijski Bridge ni default backup folder.
- Ograničenje: svi testovi dele fiksni port `8080` i globalni launcher mutex, pa moraju da se izvršavaju sekvencijalno; paralelni `node --test` bi bili flaky/konfliktni.
- **Manja izolaciona napomena za postojeće testove**: `BackupService` konstruktor poziva `CleanupStaleParts(EffectiveDirectory())` za svaki non-legacy režim, čak i kada je `AutoBackup=false` ili u testu nema backup foldera (osim ako su legacy hookovi). To znači da neki postojeći `--serve` testovi bez `BackupDirectory` mogu pročitati/obrisati `.ekspertiza-backup-*.part` u realnom `%LOCALAPPDATA%\EkspertizaBackups` ako takav folder postoji na mašini; novi testovi to izbegavaju jer eksplicitno zadaju temp folder, ali stari testovi nisu potpuno izolovani u tom pogledu. Preporuka: cleanup vezati za eksplicitno uključen backup i/ili u testovima uvek zadati temp backup folder.

### 6.4 Napomena o prethodno evidentiranim rezultatima

Prethodni `LAUNCHER-BACKUP-IMPLEMENTATION-REPORT.md` navodi da su svi testovi prošli (7/7 backup, 42/42 characterization/phase2/UX/shortcuts, 26/26 phase3, 10/10 phase4 Camera/Bridge, 16/16 golden). Ti rezultati pokazuju da su osnovni scenariji implementirani i da regresije nisu uočene u tim okvirima, ali **ne pokrivaju** gore navedene lifecycle/security/test-gap stavke; posebno ne dokazuju H1–H3. U ovom auditu testovi nisu ponovo izvršavani zbog read-only ograničenja.

---

## 7. Lista nalaza po ozbiljnosti

### Kritični (Critical)

- **Nema potvrđenog Critical nalaza koji dokazuje gubitak ili korupciju postojeće backup arhive u normalnom, single-request toku.** Osnovni `write → validate → atomic move → rotate` lanac je u normalnom toku ispravan. Ipak, zbog H1–H3 ocena je FAIL.

### Visoki (High)

- **H1 — Tajni tokeni se zapisuju u `launcher.log`** (`WebView2Form.cs:113,157,274`; migration URL zadržava hash; restore `NavigateTo` URL). Direktno krši zahtev da se tokeni ne loguju. Potrebno je logovati samo bezbedne delove URL-a ili redaktovati hash/query i ukloniti hash iz migration stranice; dodati test koji skenira log.
- **H2 — Backup ne funkcioniše kao pozadinska usluga kada je aplikacija zatvorena i `appReady` je zastareo posle zatvaranja WebView2** (`LauncherApp.cs:1113-1125` bez `MarkAppUnavailable`; `backup-agent.js` bez unload signala; `BackupService.MarkAppUnavailable` samo u `StopServer` `LauncherApp.cs:914`; vidljivi WebView2 `ShowWebView2Window` `f.Show()`). Posledice: dnevni scheduler pravi zahteve bez aplikacije i timeout-uje; ručni backup visi; UI lažno prikazuje spremnost. Potrebno je jasno razdvojiti lifecycle (heartbeat/unload/FormClosed→MarkAppUnavailable) i odlučiti/implementirati podržani background režim ako je zahtev da backup radi bez otvorene aplikacije.
- **H3 — Race u `HandleUpload` sa prekidom zahteva posle validacije/premeštanja** (`BackupService.cs:1412-1434`; `FinishActiveSuccessLocked` `1022-1083`; `MarkAppUnavailable` `244-255`; `FailActiveIfCurrent` `988-1020`; `currentKind` se čita van lock-a na `1417`). Ako `/api/backup/error` ili `StopServer`/update/rollback obeleži aktivni zahtev kao prekinut dok upload handler još radi, handler može prebaciti `.part` u finalni fajl, dobiti `result == null` i ostaviti validan „orphan“ fajl/nekonzistentan kind/state. Potrebno je validirati pod lock-om da je isti zahtev još aktivan pre `File.Move`, čitati `currentKind` pod lock-om, i u slučaju otkazivanja ukloniti već premešteni finalni fajl ili sprečiti premeštanje.

### Srednji (Medium)

- **M1 — Neuspeh upisa podešavanja/state-a se guta**: `SaveSettingsLocked` (`BackupService.cs:358-368`) i `SaveStateLocked` (`419-446`) hvataju exception i samo loguju; `UpdateSettings` vraća uspeh i UI zatvara dijalog iako promena nije perzistirana. `FileUtil.WriteAllTextAtomic` (`LauncherCore.cs:103-110`) briše stari fajl pre `File.Move` (nije atomična zamena). Posledica: lažno „sačuvano“, gubitak podešavanja/state-a pri restartu ili prekidu.
- **M2 — Automatski backup se ne može isključiti ako je stari folder nedostupan/nije upisiv**: `UpdateSettings` uvek zove `EnsureWritableDirectory(updated.Directory)` (`BackupService.cs:690-691`) i za `Enabled=false`; dijalog i API `POST /settings` tada vraćaju grešku, pa korisnik ne može da sačuva `enabled:false` dok ne popravi/pronađe upisiv folder. Za „nedostupan disk“ scenario ovo je bitno.
- **M3 — Postojeći `x.bat`/eksterni server režim nema backup API**: `StartServerIfNeeded` samo detektuje postojeći server (`LauncherApp.cs:898-904`), `EnsureApiServices` ne kreira handler bez sopstvenog servera, ali `BuildAppUrl` i dalje dodaje backup token; backup se nikad ne izvršava, UI poruka je „čeka aplikaciju“ bez objašnjenja. Potrebno je ili pokrenuti API deo na istom origin-u (ako je bezbedno) ili jasno prikazati da backup nije dostupan u tom režimu i ne slati token.
- **M4 — Validacija velikih snapshot-a je memory-heavy i semantički nepotpuna**: `ValidateSnapshotFile` čita ceo fajl + gradi ceo `MiniJson` objekat (`BackupService.cs:1571-1572`), što pri dozvoljenih 512 MB može potrošiti višestruko RAM-a; ne proverava validnost slike/w/h/duplih ključeva. Rizik OOM/DoS i propuštanje oštećenih fotografija kroz launcher validaciju.
- **M5 — Nema apsolutnog timeout-a dok je upload u toku**: `RequestBackupAsync` resetuje `waited=0` kad je `uploadInProgress` (`BackupService.cs:950-952`); spor/trickle upload može zauvek držati `running=true` i blokirati backup scheduler; `HttpStaticServer`/`ReadTimeout` je samo per-read.
- **M6 — Restore ulaz reload-uje WebView2 pre izbora fajla**: `NavigateTo(BuildAppUrl(true))` (`LauncherApp.cs:1458-1463`) izaziva novi load aplikacije; `beforeunload` u `ui/ux.js` štiti samo prljav NALOG, ne sve forme/draft debounce. Moguć gubitak nesnimljenih izmena ili reset UI-ja pre same restore akcije.
- **M7 — Posle restore-a dnevni auto backup ostaje pre-restore**: pošto `restoreFullBackup` reload-uje a launcher state već ima `lastAutoSuccessDate=danas` (ako je backup urađen na startu sa `restore=1`), auto fajl dana ne odražava restaurirane podatke do sutrašnjeg dana/ručnog backup-a. Treba nakon restore-a obeležiti dnevni auto backup kao zastareo ili odmah napraviti novi bezbednosni/manual backup.
- **M8 — `ListBackups()` se izvršava na UI threadu svake sekunde**: `OnUiTick` → `RefreshBackupUi` → `GetUiStatus` → `ListBackups` → `Directory.GetFiles` (`LauncherApp.cs:693-710, 787-796`; `BackupService.cs:510-544`). Nedostupan mrežni/uklonjivi disk može blokirati UI nit; nema async/timeout.

### Niski (Low)

- **L1 — Hardkodovano `photosIncluded: true` pri recovery-ju postojećeg auto fajla** (`BackupService.cs:820`): ako je današnji validan auto fajl napravljen sa `includePhotos=false`, recovery zapis u `records` i `lastSuccess` metadata ga pogrešno predstavlja kao foto backup (sadržaj fajla ostaje ispravan).
- **L2 — Rotacija po imenu i mtime**: `Ekspertiza-auto-*.json` se rotira bez provere sadržaja; korisnički fajl sa takvim imenom se tretira kao auto; `mtime` budućnost može uticati na izbor starijih kopija (tekući je zaštićen). Dokumentovati.
- **L3 — Retry/date edge**: backup započet pre ponoći i završen posle ponoći upisuje se kao današnji (novi datum), a `QueueCheck` može biti odbačen ako je `checkInFlight=1` u trenutku promene datuma; retry se nastavlja tek posle timeout-a/backoff-a.
- **L4 — Stale UI detalji**: `lastError` se ne čisti u `UpdateSettings`; `manualNotice` ostaje posle kasnijih auto događaja; pill „Backup: isključen“ iako je ručni backup dostupan; `tileLast.ValueColor` ima tautološki izraz (`BackupService`/`LauncherApp.cs:721`).
- **L5 — Token u `sessionStorage` i u test probe fajlovima**: `backup-agent.js:49`; test-only `browser-probe`/`webview2-probe` upisuju URL sa hash-om (`LauncherApp.cs:824-833`, `WebView2Form.cs:275-286`). U produkciji probe nema, ali test/dijagnostika mogu ostaviti token na disku.
- **L6 — Kompatibilnost starijih backup-a bez `version` polja**: launcher validator zahteva `version:5` (`BackupService.cs:1575-1576`); app restore bi ga možda prihvatio uz warning. Za postojeće v5 izvoze nije problem.
- **L7 — Log injection preko `/api/backup/error` poruke** (`BackupService.cs:1319-1323`, `FailActiveIfCurrent` log `1016`); sanitizovati CR/LF.
- **L8 — Neuspeh brisanja `.part`**: `TryDelete`/catch u cleanup-u tiho ostavlja `.part`; sledeći start ga čisti; nizak.
- **L9 — Neuspeh kreiranja write-probe fajla** može ostaviti `.ekspertiza-write-test-*` ako proces padne pre `finally`; nije opasan po podatke.
- **L10 — Neuspeh `SaveStateLocked`** ne utiče na već upisan validan fajl, ali recovery zavisi od skeniranja foldera; u kombinaciji sa promenom foldera može dozvoliti duplikat/drugu evidenciju; nizak.
- **L11 — Post-restore `autoBackup` state** i `v5_last_auto_backup` u kv-u: snapshot uključuje interni ključ, kao i postojeći format; nije greška, ali ga treba smatrati internim podatkom.

---

## 8. Konkretne preporuke za ispravke (prioritetno)

### Obavezno pre završnog testiranja (blokirajuće)

1. **Redaktovati logovanje URL-ova/tokena (H1)**
   - U `WebView2Form.InitializeAsync` i `NavigateTo` logovati samo `scheme://host:port/path` bez `#hash` (ili maskirati parametre `camera`, `backup`, `target`, `restore`).
   - U `OnNavigationCompleted` logovati bezbedan URL bez fragmenta/query parametara; u `ui/migration.js` odmah nakon parsiranja ukloniti osetljive parametre iz hash-a preko `history.replaceState` (ili ih čuvati samo u memoriji) i ne logovati ih u probe izvan test režima.
   - Dodati test koji pokreće GUI/migration/restore tok i tvrdi da `launcher.log` ne sadrži nijedan token; u testovima po potrebi koristiti probe koji su izolovani i obrisani.

2. **Ispraviti lifecycle aplikacija → backup servis (H2)**
   - U `LauncherForm.ShowWebView2Window` `f.FormClosed` handleru pozvati `backup.MarkAppUnavailable("Aplikacija je zatvorena.")` (i po mogućstvu u `WebView2Form` failure callback-u).
   - U `ui/backup-agent.js` poslati best-effort signal pri `pagehide`/`beforeunload` (npr. `navigator.sendBeacon('/api/backup/error', ...)` ili poseban `/api/backup/unavailable` sa tokenom) i/ili uvesti heartbeat sa kratkim TTL-om u `BackupService` (npr. agent svakih 5 s osvežava `lastSeen`; scheduler tretira `appReady=false` ako je istekao), tako da i eksterni browser/closed tab bude prepoznat.
   - Ako je zahtev da backup radi kada app nije otvorena: implementirati skriveni/headless WebView2 lifecycle (kreiranje samo kada je dnevni backup due, čekanje `ready`, izvoz, zatvaranje) ili eksplicitno dokumentovati da backup zahteva otvorenu aplikaciju i uskladiti UI/zahteve. U svakom slučaju, kada app nije dostupna, scheduler ne sme da ostavlja `running/pending` zahteve niti da prikazuje lažno „u toku“/„uključen“.

3. **Ukloniti upload race / orphan final fajl (H3)**
   - U `HandleUpload` pre `FoundationMove` ući u `lock(gate)` i proveriti da su `running`, `currentRequestId == activeId`, `uploadInProgress`, `appReady` još validni; pročitati `currentKind`/`currentTrigger`/`currentIncludePhotos` pod lock-om; tek onda preimenovati fajl i u istom kritičnom delu uraditi `FinishActiveSuccessLocked` (ili pripremiti finalni fajl pod privremenim imenom i otkazati ga ako zahtev više nije aktivan).
   - Ako je zahtev otkazan posle premeštanja, ukloniti finalni fajl (ili ga sačuvati kao orphan bez uticaja na dnevni auto state) i nikada ne ostavljati fajl koji nije evidentiran kao uspeh.
   - U `MarkAppUnavailable`/`FailActiveIfCurrent` voditi računa o aktivnom upload handleru (event/kancel token) i sprečiti novi `RequestBackupAsync` dok stari handler ne završi cleanup.
   - Dodati test koji u toku validacije/premeštanja pozove `MarkAppUnavailable`/`/error` i proveri da nema finalnog/orphan fajla i da je state konzistentan.

### Preporučeno pre završnog testiranja (visok uticaj)

4. **M1/M2 — Perzistencija i validacija podešavanja**
   - `SaveSettingsLocked`/`SaveStateLocked` treba da vrate grešku; `UpdateSettings` treba da je propagira i ne menja in-memory stanje ako upis nije uspeo; koristiti atomičnu zamenu (write temp + `File.Replace`/`MoveFileEx` sa backup-om, ne delete+move).
   - `UpdateSettings` ne treba da zahteva upisiv folder kada se backup isključuje (`if (updated.Enabled || directoryChanged) EnsureWritableDirectory(...)`) ili bar omogućiti čuvanje `enabled=false` bez validacije foldera; u UI prikazati grešku ako folder nije validan samo kada je enabled true. Dodati test sa read-only/nedostupnim starim folderom.

5. **M3 — x.bat / postojeći server režim**
   - Ako launcher ne pokreće svoj HTTP server, ne dodavati backup token u URL i jasno prikazati „Automatski backup nije dostupan dok launcher ne pokrene lokalni server“; ili pokrenuti API handler na istom origin-u bez duplog static servera (pažljivo zbog konflikta porta). Dodati test.

6. **M4 — Validacija i memorija**
   - Smanjiti memorijski otisak validacije (stream parser ili validacija u više prolaza bez punog DOM-a), razmotriti konfiguracijski limit ispod 512 MB ili validaciju po segmentima; proveravati `w`/`h`/`updated`/`d` format i duple ključeve; dodati testove za nevalidne fotografije i veliki realni snapshot.
   - U `backup-agent` razmotriti export/upload bez dvostrukog velikog stringa (npr. Blob) i proveriti memory na velikim bazama.

7. **M5 — Apsolutni timeout upload-a**: uvesti maksimalno trajanje celog backup zahteva (uključujući `uploadInProgress`) ili idle/absolute deadline sa prekidom socketa i cleanup-om `.part`; testirati spor upload.

8. **M6/M7 — Restore bez preuranjenog reload-a i svež dnevni backup**
   - Otvarati restore sekciju bez reload-a dokumenta (npr. hashchange handler u app-u ili poruka/JS poziv da se otvori `dSet` bez navigacije), ili pre navigacije jasno upozoriti i sačuvati/prvo završiti draft; izbegavati gubitak forme.
   - Posle uspešnog restore-a obeležiti dnevni auto backup kao zastareo (npr. resetovati `lastAutoSuccessDate`/kreirati „post-restore“ safety backup) ili odmah ponuditi/zatražiti novi backup; dodati test da auto fajl posle restore-a odgovara restauriranim podacima.

9. **M8 — Async/ograničeno listanje backup foldera**: `ListBackups` premestiti sa UI threada ili keširati uz TTL/async i ograničiti vreme; UI ne sme da blokira ako je folder na nedostupnom disku.

### Preporučene dodatne ispravke (Low/robustnost)

10. Ukloniti L1 hardkodovano `photosIncluded`, L2 dokumentovati/zaštititi auto namespace, L4 očistiti stale UI greške/poruke, L5 ukloniti tokene iz probe fajlova izvan test režima ili ih čistiti, L7 sanitizovatiCR/LF u error porukama, L8/L9 cleanup ostaviti vidljivim u logu/statusu.
11. U `BackupService`/testovima: `CleanupStaleParts` vezati za eksplicitno uključen backup ili izolovan folder da testovi bez backup konfiguracije ne diraju realan `%LOCALAPPDATA%\EkspertizaBackups`; u svim launcher testovima prosleđivati temp `BackupDirectory`/`--backup-dir` i temp `StateDir`.
12. Proširiti test suite scenarijima iz sekcije 6.2, posebno: GUI WebView2 open/close/date rollover, log token scan, upload cancellation race, rotation delete failure, read-only settings/state, low disk tokom upload-a, x.bat režim, restore preko launcher dugmeta i post-restore backup, keep=1, invalid photo semantics, timeout/trickle, multi-tab `/next`.

---

## 9. Zaključna preporuka

**Ne preporučuje se prelazak na završno testiranje u trenutnom stanju.** Implementacija ima solidan osnovni backup mehanizam (konzistentan IDB snapshot, bezbedan `.part`→validacija→atomično premeštanje, rotacija samo auto kopija, loopback auth i očuvane postojeće launcher funkcije), ali High nalazi H1 (tokeni u logovima), H2 (backup/lifecycle kada aplikacija nije otvorena i stale `appReady`) i H3 (upload race/orphan) moraju biti ispravljeni i pokriveni testovima pre završnog testiranja. Preporučeni redosled: H1 → H2 → H3 → M1/M2 → M3 → M4/M5 → M6/M7 → M8, zatim ponovna kompletna regresija i nezavisni audit.
