# Funkcionalni bugovi — Ekspertiza v5.4.0

Dokazi: `EVIDENCE/functional-probe.json` (+ `.mjs`), `EVIDENCE/audit-results.json`, `EVIDENCE/responsive-probe.json`, `EVIDENCE/benchmark-results.*`, izvorni kod i automatizovani testovi. Ovaj izveštaj razdvaja **potvrđene bugove**, **sumnje** i **preporuke**; UI/UX i pristupačnost su detaljnije u svojim izveštajima, a ovde su navedeni samo funkcionalni aspekti.

## 1. Potvrđeni bugovi

### H-01 — „Fire-and-forget“ upisi u IndexedDB: lažan uspeh i tihi gubitak izmena (HIGH)

**Klasa:** integritet podataka / funkcionalni bug
**Status:** potvrđeno reprodukcijom (simuliran `QuotaExceededError` na `IDBObjectStore.put`)

**Pogođeni tokovi (potvrđeno kodom):**
- Podešavanja servisa (`#bSetSave`) — `js/app.js:44-46`; takođe „Sačuvaj“ iz dijaloga preko `F2`/`Ctrl+S` (`ui/ux.js:543-551`).
- Prvi setup (korak 1 „Preskoči“ i „Završi“) — `ui/settings.js:49-54`.
- Aktivni serviser (`setServiser`) — `ui/settings.js:10`.
- Preuzimanje akumulatora (`#op_ok`, `#op_dat`, `#op_nap`) — `ui/dashboard.js:277-282` preko `PREZ.set` (`storage/local-store.js:12`).
- Zatvaranje / ponovno otvaranje naloga (`#ordClose`) — `ui/dashboard.js:294-295`.
- Brisanje dokumenta iz istorije — `ui/history.js:28-35` (`LS.set(Hist.K, toKeep)`).
- Brisanje/čuvanje potpisa i izmene liste servisera — `storage/signatures.js` preko `LS.set`.
- `Hist.save` u `exportDoc` i na toolbar dugmetu „Sačuvaj“ (`#bSnap`) — `documents/exporter.js:25-27`, `js/app.js:40`; za razliku od `F2` puta (`ui/ux.js:573-576`), ovi putevi ne čekaju `Hist.lastSavePromise` i ne prikazuju grešku ako upis istorije kasnije padne.

**Uzrok:**
`EkspertizaDB.setLocal` (`js/storage.js:209-216`) je sinhrona funkcija koja pokrene `setLocals(...)` (async lanac) i odmah vrati `true`; `LS.set` (`storage/local-store.js:3-7`) i `PREZ.set` ne vraćaju obećanje i ne čekaju `EkspertizaDB.flush()`. Optimistički keš se primeni odmah, DOM se re-renderuje sa novim stanjem i poziva se `toast('... sačuvana')`, a ako transakcija padne, `setLocals` uradi rollback keša i zapiše failure u `EkspertizaDB.lastWriteFailure()`, ali se UI ne obaveštava niti vraća.

**Reprodukcija (audit skript):**
1. Otvoriti aplikaciju sa small fixture.
2. Monkey-patch-ovati `IDBObjectStore.prototype.put` da baci `QuotaExceededError` za `v.key === 'ekspertiza_podesavanja_servisa'` (ili `'preuzimanje'`, `'nalozi_zatvoreni'`).
3. Otvoriti Podešavanja, promeniti naziv, kliknuti „Sačuvaj“.
4. Očekivano: poruka o grešci, dijalog ostaje otvoren ili se prikazuje jasno neuspešno stanje, keš i UI ostaju na staroj vrednosti.
5. Stvarno: `toast = "Podešavanja sacuvana."`, dijalog se zatvara, `lastWriteFailure` je popunjen, ali keš i baza posle reload-a imaju stari naziv „SERVIS PRIMER DOO“.
6. Slično za preuzimanje (`11-26`): `toast = "Preuzimanje akumulatora je evidentirano."`, checkbox ostaje štikliran, `#ordS` pokazuje „PREUZETO 23.12.2026“, ali `cachedPickup = null` i posle reload-a red nema preuzimanje.
7. Za `#ordClose` (`7-26`): nema toast-a, `lastWriteFailure` je popunjen, DOM red je `done: true`, ali `closedMap` u kešu/bazi nema novi ključ.

**Dokaz:** `EVIDENCE/functional-probe.json`:
- `settingsFailure.toast = "Podešavanja sacuvana."`, `cachedName = "SERVIS PRIMER DOO"`, `settingsAfterReload = "SERVIS PRIMER DOO"`;
- `pickupFailure.toast = "Preuzimanje akumulatora je evidentirano."`, `checkbox = true`, `ordS` sadrži „PREUZETO 23.12.2026“, `cachedPickup = null`, `pickupAfterReload.rowPrez.ok = false`;
- `closeOrderFailure.toast = ""`, `closedMap` ne sadrži `7-26`.

**Uticaj:** Kad IndexedDB upis ne uspe (kvota, privremena I/O greška, restrikcija profila), korisnik dobija potvrdu da je izmena sačuvana, a ona se gubi nakon reload-a. Kod podešavanja/first-run setup-a to može ostaviti aplikaciju u pogrešnom stanju (npr. setup se ponovo pojavi), kod preuzimanja/roka gubi se evidencija, a kod brisanja dokumenta iz istorije dokument „vaskrsne“. Ovo je najozbiljniji funkcionalni nalaz audita.

**Predlog popravke (root cause jednom):**
- Učiniti `LS.set`/`PREZ.set` da vraćaju `Promise` (ili dodati `setAsync` i koristiti ga u svim navedenim tokovima), sa `await EkspertizaDB.flush()` u pozivajućim handler-ima.
- U `setLocal` ne vraćati `true` pre commit-a; ili zadržati optimistički UI ali na `catch` vratiti prethodno stanje i prikazati grešku (npr. centralni `onStorageFailure` hook koji zove `renderDash()` i toast).
- U `exportDoc` i `#bSnap` sačekati `Hist.lastSavePromise` (kao što `saveCurrent` već radi) i prikazati „nije sačuvano“ ako padne; poželjno je da export ne tvrdi da je sačuvan ako upis nije prošao.
- Za podešavanja: tek nakon uspešnog flush-a zatvoriti dijalog i prikazati „sačuvano“; u slučaju greške ostaviti dijalog otvoren sa porukom.
- Pokriti testovima sa simuliranim `QuotaExceededError` za: `bSetSave`, `PREZ`, `ordClose`, brisanje u `dHist`, `stSkip`/`stDone`, `exportDoc`/`bSnap`.

**Rizik popravke:** Srednji — `LS.set` ima više pozivalaca (uključujući testove i sync tokove); promena potpisa u async može zahtevati `await` u svim pozivima. Preporuka: zadržati sinhroni `LS.set` za nekritične/tranzicione stvari, a za perzistentne podatke uvesti `LS.setAsync` ili vratiti Promise i postepeno migrirati pozivaoce. Obavezno proveriti da optimistički rollback ne obriše novije upise (postojeći `setLocals` već ima rollback po sekvenci — phase2 test „failed atomic write rolls back cache and transaction“ prolazi).

---

### M-03 — Statusna traka pogrešno prikazuje broj naloga (MEDIUM)

**Status:** potvrđeno (kod + screenshot)
**Lokacija:** `storage/backups.js:73-78` (`updateBackupInfo`).
**Reprodukcija:** Otvoriti dashboard sa small fixture (12 naloga, 16 dokumenata/snapshotova). Pogledati statusnu traku.
**Očekivano:** „Arhiva: 12 naloga …“ (broj naloga) ili jasno „16 dokumenata“.
**Stvarno:** „Arhiva: 16 naloga …“ jer se koristi `Hist.peek().length` (broj snapshotova/dokumenata), a ne broj različitih naloga. Isto se vidi na svim screenshotovima (`dashboard-1366x768.png`, `dashboard-1280x720.png`, `dashboard-linear-1366x768.png`, `dashboard-dark-1366x768.png`), gde dashboard prikazuje „Svi 12“, a status „Arhiva: 16 naloga“. U `dialog-dokumenti` se za isti fixture ispravno prikazuje „16 dok.“ i „12 naloga“ u dashboardu.
**Uticaj:** Korisniku se prikazuje netačan broj naloga u stalnoj statusnoj traci; može zbuniti pri proveri da li su svi nalozi u bazi/backup-u.
**Dokaz:** `EVIDENCE/screenshots/dashboard-1366x768.png` (dno: „Arhiva: 16 naloga“), `storage/backups.js:77`.
**Predlog popravke:** Računati broj jedinstvenih naloga (npr. `new Set(Hist.peek().map(x => x.broj).filter(Boolean)).size` ili broj iz `Nal.peekAll()`/`DASH.map.size` uz usklađivanje sa arhiviranim nalozima) ili preimenovati u „dokumenata“ ako je namera bila broj dokumenata; najbolje prikazati oba: `Arhiva: 12 naloga · 16 dokumenata`. Dodati unit test za tekst.
**Rizik popravke:** Nizak — proveriti da li labelu testira neki test/screenshot golden; zameniti jednu liniju i ažurirati test ako postoji.

---

### L-05 — Zatvaranje naloga bez dokumenta deluje bez potvrde i bez povratne informacije (LOW)

Vidi `UI-UX-AUDIT.md` § L-05 i `EVIDENCE/functional-probe.json` (`closeOrderFailure`). Funkcionalno: akcija je reverzibilna, ali nema potvrde, undo-a ni toast-a, a kod neuspelog upisa izostaje i greška (deo H-01).

---

### L-07 — Ograničenja automatske detekcije migracije (LOW)

**Status:** potvrđeno ograničenje koda (ne manifestuje se na podrazumevanoj instalaciji).
**Lokacija:** `launcher/MigrationService.cs:87-124` (`HasLegacyBrowserData`), `launcher/LauncherApp.cs:1207-1212` (`BuildAppUrl`).
**Stvarno:** Detekcija pretražuje samo `Edge`, `Chrome`, `Chromium`, `Brave` `User Data` foldere, profile `Default` i `Profile *`, i origin direktorijume koji sadrže `127.0.0.1_<port>` ili `localhost_<port>` za **konfigurisani** port (podrazumevano 8080). Ako je legacy aplikacija korišćena na drugom portu (npr. izmenjen `x.bat` ili `--port`) ili u drugom Chromium derivatu (Opera/Vivaldi) sa drugačijim imenom profila, automatska migracija se neće ponuditi. Dodatno, prvo pokretanje bez detekcije poziva `MarkCompletedAutomatically("no-legacy-browser-data")` i trajno upisuje `completed.json`; ako se legacy podaci pojave kasnije (drugi profil/port, stari backup), launcher ih više neće automatski ponuditi. Na ovoj mašini postoji Brave legacy profil na 127.0.0.1:8080 i detekcija bi ga prepoznala (profil nije otvaran u auditu).
**Dokaz:** kod naveden; `tests/phase3/launcher.test.mjs` test „fresh start auto-skips migration when no legacy browser data exists“ (prošao u audit prolazu).
**Uticaj:** Ograničen scenario; korisnici sa podrazumevanim `x.bat`/8080/Brave/Chrome/Edge su pokriveni, ali promena porta ili drugi browser može značiti da stari podaci ostanu neotkriveni i da korisnik misli da su izgubljeni (iako su u starom profilu).
**Predlog:** (1) Ne upisivati trajno `completed.json` na prvom startu bez detekcije, ili omogućiti ručnu opciju „Prenesi podatke iz starog pregledača“ u launcheru/UI; (2) detektovati i druge poznate portove iz `x.bat`-a ili skenirati `*_8080`/`*_8081` obrasce; (3) dokumentovati da se migracija odnosi na Chromium profile i podrazumevani port.
**Rizik:** Nizak/srednji — promena auto-skip semantike može uticati na postojeće testove i na korisnike koji žele da preskoče migraciju (zadržati `--skip-migration` i dugme „Preskoči“).

---

### C-01 — Naslov „BATTERY SERVIS“ i mešana dijakritika (COSMETIC)

Vidi `UI-UX-AUDIT.md` § C-01.

## 2. Sumnje (nisu potvrđeni defekti)

### S-01 — Fotografije: originalni base64 bez limita veličine (SUSPICION)

- **Kod:** `ui/photos.js:37-46` — komentar eksplicitno kaže da se čuvaju originalni bajtovi i rezolucija bez canvas downscale/recompress; `loadPhoto` koristi `FileReader.readAsDataURL` (base64, ~+33% veličine) i `EkspertizaDB.updatePhotos` upisuje ceo niz u jedan record. Nema provere veličine fajla ni ukupnog broja fotografija pre upisa.
- **Rizik:** 12 MP JPEG ~4–6 MB → ~5,3–8 MB base64 po slici; 10–20 slika po nalogu lako pređe 50–150 MB u jednom `fotografije` zapisu; `getPhotos`/`PDF` generisanje drže sve u memoriji. Kvota IndexedDB-a nije unapred proverena; ako upis padne, korisnik dobija toast (to je dobro — `persistPhotos`/`addPhotos` hvataju grešku), ali fotografija se neće sačuvati. Kamera funkcionalnost namerno čuva originale (testirano u phase4, nije dirano u ovom auditu).
- **Status:** nije reproduciran stvarni `QuotaExceededError` velikim slikama u ovom auditu; procena na osnovu koda i veličina. **NIJE TESTIRANO** sa realnim velikim fotografijama.
- **Preporuka:** Pre upisa upozoriti/odbijati fajlove iznad dogovorenog limita (npr. 15–20 MB po slici) ili ponuditi eksplicitnu opciju „sačuvaj original“ vs „kompresuj za PDF“; pratiti `navigator.storage.estimate()` i prikazati zauzeće pre dodavanja; po potrebi prebaciti fotografije u OPFS/IndexedDB blob umesto base64 (veći refaktor). Ne menjati ponašanje kamere bez saglasnosti.

## 3. Preporuke (nije bug)

1. **Konzistentne potvrde i prečice** — vidi L-03/L-04 u `UI-UX-AUDIT.md`.
2. **Istinitost poruka o izvozu** — pored H-01, poruka `toast('PDF je napravljen.')` za DOCX (kada `noSave=true`) je poznato postojeće ponašanje (`tests/docs/MANUAL-CHECKS.md:28`); vredi je uskladiti sa tipom izvoza („Word je napravljen.“).
3. **Dijalog `dOrder`** — „Zatvori nalog bez dokumenta“ dodati potvrdu/undo (L-05).
4. **Dijalog `dOrder`** — `#ordSame` („Novi nalog za istog korisnika“) kopira samo identifikacione podatke kupca, ne i vozilo/akumulator; to je dokumentovano ponašanje, ali nije očigledno iz labela; razmotriti tooltip.
5. **Sinhronizacija `lastWriteFailure` u UI** — centralno prikazivati neuspeh upisa (npr. u status bar) ako se već beleži u `EkspertizaDB.lastWriteFailure()`; sada ga koristi samo dijagnostika/testovi.
6. **Dijalog za izmenu servisera** — nakon `commit()` se ne poziva `loadSettings()` niti se ažurira prikaz izvan `s_sig` labele? `s_serviseri_list` se ažurira, ali `s_sig` se re-renderuje preko `again()`; potvrditi da `active-serviser` ostaje usklađen ako je preimenovan aktivni serviser (u kodu `m_serviser` select se ne reconstruiše u `sigList`, već tek na save/loadSettings; može biti manja nekonzistentnost dok je dijalog otvoren — proveriti u sledećem ciklusu, nije reproducirano kao bug).

## 4. Šta je provereno i radi ispravno

- `saveNalog` (`ui/dashboard.js:198-247`): validacija, duplikat broja, `await Promise.all(pending)` + `flush()`, rollback/poruka o grešci i vraćanje na formu ako snimanje padne — phase2 test „failed atomic write… UI save reports error only“ prošao; `functional-probe` nije našao lažni uspeh na ovom putu.
- Brisanje naloga (`#ordDel`): čeka `Nal.remove` i prikazuje grešku ako padne; koristi custom potvrdu (kada `window.confirm` nije override-ovan).
- Draft NALOG-a i dokumenata: autosave/restore testovi prolaze; zaštita napuštanja prljave NALOG forme (`dLeave` 3 opcije) radi; UX test „truthful NALOG status, F2 save/stay, three-way leave…“ prošao.
- Validacija dokumenata: obavezna polja po tipu, datumi `ddmmgg`, odluka za OPRAVDANA; `validate()` i `exportDoc` odbijaju neispravne slučajeve — characterization 04 prošao.
- Izvoz: DOCX/DOCX download, print HTML za PDF, XLSX, batch PDF (14/14 u benchmark sample, ZIP preuzet) — characterization/benchmark prošli; vidi `PERFORMANCE-AUDIT.md`.
- Backup/restore/arhiva: atomični upisi, safety backup, journal recovery, `.ekpz` i legacy JSON, konflikti pri merge-u — phase5 p3/p4 i phase2 prošli; vidi `DATA-INTEGRITY-AUDIT.md`.
- Offline: vendor biblioteke lokalne, SW keš kompletan; vidi `OFFLINE-MIGRATION-AUDIT.md`.
- Nema pronađenih CRITICAL funkcionalnih bugova u normalnim uslovima rada.
