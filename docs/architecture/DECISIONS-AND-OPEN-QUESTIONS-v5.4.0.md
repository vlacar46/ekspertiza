# FINAL DECISIONS — v5.4.0 Phase 1 (usaglašeno)

Datum: 2026-12-26
Prethodni naziv dokumenta: `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md` (fajl zadržava isto ime)
Status: **PHASE 1 SPECIFIKACIJA USAGLAŠENA — sve odluke donesene; implementacija P1 čeka posebno odobrenje**

Povezani dokumenti: `PHASE1-ARCHITECTURE-v5.4.0.md`, `EKPZ-FORMAT-SPEC-v1.md`, `COMPRESSION-BENCHMARK-v5.4.0.md`, `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md`, `SPACE-PROJECTION-v5.4.0.md`, `TEST-MATRIX-v5.4.0.md`, `LONG-TERM-DATA-RETENTION-AUDIT.md`, `net48-compression-benchmark-results-v5.4.0.json`.

> Korisnik je odobrio arhitekturu v5.4.0 i doneo konačne odluke D-01, D-03a, D-04, D-05, D-06, D-07, D-08, D-09, D-11, D-13, D-15, D-16, D-17, D-18, D-19, D-20 i D-22 prema dostavljenim predlozima. Ovaj dokument ih zapisuje kao konačne; nema preostalih otvorenih odluka. Produkcijski kod nije menjan; nema commita, taga, push-a, release-a ni instalacije.

---

## 1. Provera svih 17 odluka iz Phase 0 audita — sve REŠENE

| Audit # | Pitanje | Konačna odluka | Status |
| ---: | --- | --- | --- |
| Q1 | Lokacija arhiva/backup-a | **D-01:** arhivski koren je `<backupDir>/Archives/<YYYY>/`; backup `.ekpz` fajlovi su u `<backupDir>/`; state/journal/audit u `<stateDir>/`. Postojeći podrazumevani folder `%LOCALAPPDATA%\EkspertizaBackups` i korisnički izabrani folder se **ne preimenuju**; korisnička oznaka `Ekspertiza-Backups/Archives/YYYY` je logički layout (efektivno `<backupDir>\Archives\<YYYY>\`). Nema automatske migracije/premeštanja starih fajlova. | **REŠENO** |
| Q2 | Prvi prelazak / prvi rollover | Prvi rollover **obavezno** zahteva preview + korisničku potvrdu; bez potvrde nema arhive ni brisanja. Odnosi se na prvi rollover (uključujući prvi nakon nadogradnje). | **REŠENO** |
| Q3 | Godišnja granica, „otvoren“, `cekaPrez` | Automatski se arhiviraju samo `done` nalozi (`fin.length > 0 \|\| nalozi_zatvoreni[key]`). `cekaPrez` ne blokira arhiviranje: `done` nalog sa neevidentiranim preuzimanjem se arhivira, a `preuzimanje[key]` (ili odsustvo zapisa) se čuva u bundle-u i vraća pri restore-u. Otvoreni, parcijalni i `ambiguous` ostaju aktivni. | **REŠENO** |
| Q4 | Restore sa `photosIncluded:false` | **D-04:** zadržava se v5 ponašanje — fotografije se **ne brišu i ne menjaju** (ostaju kakve jesu), zamenjuje se samo `podaci`; potvrda eksplicitno navodi da fotografije ostaju. Opcija „obriši i fotografije“ se **ne uvodi** u v5.4.0. | **REŠENO** |
| Q5 | Full annual restore (MERGE/replace/konflikti/arhiva) | **D-05:** MERGE je jedini režim za annual arhivu u v5.4.0 (replace iz arhive se ne nudi). Konflikti se prikazuju u listi sa razlozima; podrazumevano **Preskoči** (aktivni podaci se ne menjaju). Po konfliktu je dostupna opcija „Zameni aktivni arhivskim“ samo uz eksplicitnu potvrdu. Arhiva ostaje nepromenjena posle restore-a. Rezultat se beleži u indeks/audit. | **REŠENO** |
| Q6 | Single-order restore kada `broj` već postoji | **D-06:** podrazumevano bez izmena + upozorenje; opcija „Zameni aktivni arhivskim“ uz posebnu potvrdu. „Uvezi kao novi broj“ se ne nudi u v5.4.0. | **REŠENO** |
| Q7 | Scheduler slotovi i backfill | **D-07:** lokalno vreme launcher mašine; daily `YYYY-MM-DD`; weekly ISO-8601 nedelja `YYYY-Www` (ponedeljak–nedelja, ISO week-numbering); monthly `YYYY-MM`; annual `YYYY`. Jedan backup po dospelom slotu; bez backfill-a; prvi run pravi samo tekuće slotove. | **REŠENO** |
| Q8 | Annual backup vs annual archive | **D-08:** dva odvojena artefakta: (1) `annual` backup = puna kopija aktivne baze za godinu (kategorija kao daily/weekly/monthly, ali godišnja, 5 godina/expiry); (2) `annual archive` = arhiva zatvorenih naloga po rollover-u (immutable, `-p02` delovi po potrebi). Oba podležu 5-godišnjoj politici. | **REŠENO** |
| Q9 | Fotografije po kategorijama | **D-09:** daily = metadata-only (`photosIncluded:false`); weekly, monthly, manual = sa fotografijama; annual backup = sa fotografijama; safety backup = uvek sa fotografijama (pun rollback); annual archive = svi podaci i prilozi arhiviranih naloga. In-page legacy ponašanje regulisano D-19. | **REŠENO** |
| Q10 | Deduplikacija | Deduplikacija (intra-archive, cross-archive, refcount/GC) je **van v5.4.0**; arhive su self-contained. | **REŠENO** |
| Q11 | Istorija >50.000 | **D-11:** `HIST_MAX` tihi trim se uklanja; istorija se čuva bez hard limita i bez tihog skraćivanja. UI prikazuje upozorenje na pragu 45.000 i 50.000 zapisa sa predlogom arhiviranja/izvoza; arhiviranje godina smanjuje aktivni broj. Nijedan zapis se ne odbacuje automatski. | **REŠENO** |
| Q12 | Novi IndexedDB object store | Ne uvodi se novi object store; `ekspertiza-v5` v1 ostaje sa 3 store-a; indeks/journal-i su kv ključevi (`arhiva_indeks_v1`, `arhiva_journal_v1`, `arhiva_restore_journal_v1`). | **REŠENO** |
| Q13 | `x.bat`/eksterni režim | **D-13:** backup/arhiva/restore (uključujući `.ekpz` i ARHIVA akcije) ostaju nedostupni u external mode-u (`backupAvailable=false`); legacy in-page v5 JSON izvoz/uvoz radi u browseru; nema browser-side `.ekpz` implementacije u v5.4.0. | **REŠENO** |
| Q14 | Enkripcija | `.ekpz` arhive nisu enkriptovane u v5.4.0; GPBF bit 0 mora biti 0; enkriptovani/zaštićeni ZIP-ovi se odbijaju. | **REŠENO** |
| Q15 | Format posle benchmark-a | **D-15:** ZIP `.ekpz` + Deflate (`CompressionLevel.Optimal`, zlib default/≈nivo 6) + `Store` fallback za nekompresibilne entry-je; schema 1; Zstd/Brotli se ne uvode. Potvrđeno i .NET Framework 4.8 benchmark-om (svi round-trip SHA-256 prolaze). | **REŠENO** |
| Q16 | Expiry formula/default/permanent | **D-16:** arhiva/`annual` backup za godinu `Y` ističe `1.1.(Y + retentionYears + 1)` lokalno (default `retentionYears=5`). `permanentRetention=true` isključuje expiry upozorenja; ručno brisanje permanent arhive je moguće samo eksplicitnom potvrdom + audit. EXPIRED se nikad ne briše automatski; upozorenje + izvoz + eksplicitno brisanje uz audit. | **REŠENO** |
| Q17 | UI obim | **D-17:** bez redizajna; dashboard podrazumevano tekuća godina (svi) + prethodna (samo otvoreni) + „Raniji otvoreni“ + „Vraćeni iz arhive“; godišnji filter; jasno ARHIVA dugme u headeru/nav-u koje otvara ARHIVA dijalog (lista/pretraga/detalji/izvoz/verify/restore/expired/progress/cancel); Settings → Podaci summary sa realnim merenjima/uštedom + legacy v5 izvoz + `.ekpz` manual; launcher kartica prikazuje kategorije odvojeno + merenja + progress/cancel; proširen dijalog podešavanja. | **REŠENO** |

**Zaključak:** svih 17 odluka je rešeno; nijedna nije ostala otvorena niti blokirana.

---

## 2. Konačne odluke D-01 … D-22 (detalji)

### D-01 — Putanje i lokacija **[KONAČNO]**
- Arhive: `<backupDir>/Archives/<YYYY>/Ekspertiza-archive-<YYYY>.ekpz` (prvi deo), dodatni delovi `<backupDir>/Archives/<YYYY>/Ekspertiza-archive-<YYYY>-pNN.ekpz` (`NN = 02, 03, …`).
- Backup-i: `<backupDir>/Ekspertiza-<daily|weekly|monthly|annual|manual|safety>-<slot/stamp>.ekpz`.
- State/journal/audit: `<stateDir>/backup-settings.json`, `backup-state.json`, `archive-index.json`, `archive-audit.jsonl`, `archive-op-journal.json`.
- `backupDir` je postojeće korisničko podešavanje foldera; default ostaje `%LOCALAPPDATA%\EkspertizaBackups` (bez preimenovanja i bez automatskog premeštanja). Korisnička oznaka `Ekspertiza-Backups/Archives/YYYY` mapira se na `<backupDir>\Archives\<YYYY>\`.
- Temp fajlovi u istom folderu/volumes-u kao final: `<finalName>.part` / `.ekspertiza-archive-<opId>.part`; ne diraju se legacy JSON fajlovi.

### D-03a — `cekaPrez` **[KONAČNO]**
- Nalog sa `done` (završen dokument ili ručno zatvoren) i `cekaPrez=true` se arhivira; `preuzimanje[key]` (ako postoji) ide u bundle; ako ne postoji, `prez:null` se čuva. Restore vraća isto stanje (nalog ostaje `cekaPrez` ako tako stoji u arhivi).

### D-04 — Restore sa `photosIncluded:false` **[KONAČNO]**
- Legacy v5 JSON sa `photosIncluded:false` i `.ekpz` daily metadata-only: zamenjuju se `podaci`; `fotografije` se ne menjaju (nijedan postojeći photo record se ne briše niti menja). Potvrda u UI glasi da fotografije ostaju. Nema opcije brisanja fotografija u v5.4.0. (Za restore `.ekpz` full backup-a sa `photosIncluded:true`, `fotografije` se zamenjuju sadržajem backup-a.)

### D-05 — Annual MERGE i konflikti **[KONAČNO]**
- Annual arhiva se vraća isključivo **MERGE** režimom (nema replace cele baze iz arhive u v5.4.0).
- Plan vraća listu `toMerge` (bez konflikta) i `conflicts[]` (razlozi: `nalozi`, `history`, `maps`, `photos`; aktivan vs arhivski summary).
- Konflikti: podrazumevano **Preskoči** (aktivni podaci netaknuti). Za svaki konflikt korisnik može eksplicitno izabrati „Zameni aktivni arhivskim“ uz posebnu potvrdu (po konfliktu; „zameni sve“ zahteva posebnu potvrdu sa potvrđenim razumevanjem). Bez potvrde nema overwrite-a.
- Arhiva ostaje nepromenjena; `arhiva_indeks_v1` beleži `restoredKeys`/`restoredAt` i audit.
- Safety backup (pun `.ekpz` sa svim podacima i fotografijama) i validacija pre svake primene; merge po nalogu u jednoj IDB transakciji; journal `appliedKeys` za idempotentnost/recovery; prekid/cancel prema rollover/restore specu (cancel pre primene = abort bez izmena; cancel tokom primene = zaustavljanje na granici naloga uz izveštaj i safety za vraćanje).
- Full backup restore (`.json`/`.ekpz` full-backup scope) ostaje odvojen režim (zamena `podaci` + `fotografije`, safety prvo, journal/rollback).

### D-06 — Single-order restore konflikt **[KONAČNO]**
- Ako za `key` postoji bilo šta aktivno (`nalozi[key]`, history snapshot sa `broj===key`, `nalozi_zatvoreni[key]`, `preuzimanje[key]`, `fotografije['nalog:'+key]`): prikazuje se upozorenje i podrazumevano **nema izmena**. Opcija „Zameni aktivni arhivskim“ zahteva posebnu potvrdu; tada se u jednoj IDB transakciji brišu aktivni zapisi za `key` i upisuje arhivirani bundle. „Uvezi kao novi broj“ se ne nudi u v5.4.0. Bez konflikta: potvrda + safety backup + jedna IDB transakcija.

### D-07 — Slotovi **[KONAČNO]**
- Lokalno vreme launcher mašine; daily `YYYY-MM-DD`; weekly ISO-8601 `YYYY-Www` (ponedeljak–nedelja, ISO week-numbering, testirati granice godine); monthly `YYYY-MM`; annual `YYYY`.
- `lastSlot` po kategoriji; due ako se tekući slot razlikuje; validan fajl za slot sprečava duplikat; propušteni slotovi se ne prave (samo `missedSlots`/audit); migracija prvog starta: tekući slotovi za uključene kategorije.

### D-08 — Annual backup i annual archive **[KONAČNO]**
- `annual` backup: kategorija punog backup-a (scope `full-backup`), slot `YYYY`, sa fotografijama, retention/expiry 5 godina (kao D-16); jedan fajl po godini, rotacija po expiry politici (nije count rotacija).
- `annual archive`: scope `annual-archive`, godina `Y`, immutable; `-p02` delovi za docnije zatvorene naloge; retention/expiry 5 godina; eksplicitno brisanje + audit.
- Oba se prikazuju odvojeno u ARHIVI/statusu; 5-godišnja politika važi za oba (EXPIRED, bez auto-brisanja).

### D-09 — Fotografije i kategorije **[KONAČNO]**
- daily: `photosIncluded:false` (metadata-only).
- weekly, monthly: `photosIncluded:true`.
- manual (launcher): `photosIncluded:true`; ne rotira se.
- annual backup: `photosIncluded:true`; ne count-rotira se, podleže expiry politici.
- safety backup: `photosIncluded:true`, uvek pun; ne rotira se.
- annual archive: svi podaci i prilozi arhiviranih naloga (fotografije obavezno).
- In-page `rezervne_kopije` je legacy/offline mehanizam, ne kategorija iz ove odluke (vidi D-19).

### D-11 — Istorija bez tihog skraćivanja **[KONAČNO]**
- Uklanja se `l.slice(-HIST_MAX)` iz `Hist.save()`; `istorija_ekspertiza` se upisuje u celini (bez hard limita i bez tihog odbacivanja zapisa).
- UI status/upozorenje: na 45.000 i 50.000 zapisa prikazati upozorenje sa predlogom arhiviranja godine / izvoza; bez automatskog brisanja i bez blokiranja upisa.
- Arhiviranje godina smanjuje broj aktivnih snapshot-a; chunking u `.ekpz` (8 MiB) omogućava bounded-memory izvoz/arhivu i za >50.000.
- Performanse/veličina se mere u P3 testovima (50k/60k sintetičkih zapisa); ako se pojavi regresija, dokumentovati i predložiti meru (ne vraćati tihi trim).

### D-13 — `x.bat`/eksterni režim **[KONAČNO]**
- U external/existing-server režimu: `backupAvailable=false`; backup/arhiva/restore i sve `/api/archive/*` akcije su nedostupne; ARHIVA UI prikazuje jasno „nedostupno u x.bat režimu“ i onemogućava akcije; scheduler ne radi.
- Legacy in-page v5 JSON izvoz (i uvoz/restore u browseru) ostaje dostupan kao ranije; in-page `rezervne_kopije` auto/offline radi prema D-19.
- Nema browser-side `.ekpz` čitaoca/pisca u v5.4.0.

### D-15 — Format kompresije **[KONAČNO]**
- `.ekpz` schema 1: ZIP + Deflate (`CompressionLevel.Optimal`, .NET/zlib default ≈ nivo 6) za JSON/tekst payload; Store fallback kada kompresija ne smanji veličinu; za buduće raw binarne entry-je (van schema 1 payload-a): Store za JPEG/PNG/PDF/DOCX/random, Deflate/probe za XLSX/male tekstualne.
- Zstd/Brotli se ne uvode u schema 1; eventualna schema 2/metoda 93 zahteva novu odluku.
- .NET Framework 4.8 benchmark (`net48-compression-benchmark-results-v5.4.0.json`) potvrđuje iste odnose kao Node benchmark i 100% SHA-256 round-trip (vidi `COMPRESSION-BENCHMARK-v5.4.0.md`).

### D-16 — Expiry i permanent **[KONAČNO]**
- Za `annual archive` i `annual` backup za godinu `Y`: `expiresAt = 1.1.(Y + retentionYears + 1) 00:00` lokalno vreme; default `retentionYears = 5`.
- `permanentRetention = true`: `expiresAt=null`, status `permanent`, nema expiry upozorenja; ručno brisanje je moguće samo eksplicitnom potvrdom (npr. potvrda unosom godine/naziva) + audit.
- `EXPIRED`: fajl ostaje na disku i čitljiv; upozorenje u dashboard/ARHIVA/Settings/launcher; izvoz omogućen; brisanje samo eksplicitnom potvrdom + audit (`expired-delete-requested/confirmed/failed`). Nema automatskog brisanja ni na startu ni pri rotaciji.
- `annual` backup se briše/ističe po istoj formuli (slot `Y`); `daily/weekly/monthly` se rotiraju po `keep` i ne podležu expiry; `manual`/`safety` se ne brišu automatski.

### D-17 — UI obim **[KONAČNO]**
- Bez redizajna; postojeći stil/obrasci.
- **Dashboard:** podrazumevano tekuća godina (svi) + prethodna godina (samo otvoreni) + „Raniji otvoreni“ + „Vraćeni iz arhive“ (restored nalozi); godišnji filter (chipovi); ARHIVA dugme u headeru/nav-u sa badge-om isteklih arhiva.
- **ARHIVA dijalog (modal):** lista godina/delova (status active/expired/permanent, counts, veličina na disku, raw i ušteda, datum, lokacija), pretraga (broj/korisnik/model/serijski/godina) iz manifesta, detalji, Izvezi, Proveri, Vrati nalog, Vrati celu arhivu (MERGE), za EXPIRED upozorenje + izvoz + eksplicitno brisanje; progress + Otkaži.
- **Settings → Podaci:** mereni summary (veličina IDB, backup foldera, ušteda, poslednji/sledeći po kategoriji, EXPIRED), legacy v5 izvoz, manual `.ekpz` (kada je launcher dostupan), progress/cancel; jasno označen legacy.
- **Launcher:** kartica prikazuje kategorije odvojeno (daily/weekly/monthly/annual + manual/safety ukupno), merene veličine/uštedu, EXPIRED upozorenje, progress bar + Otkaži; dijalog podešavanja proširen (keep po kategoriji, retention years/permanent, fotografije fiksirane odlukama 7/D-09).

### D-18 — Prvi i kasniji rollover-i **[KONAČNO]**
- Prvi rollover: uvek preview + potvrda (Q2).
- Kasniji rollover-i (nakon prvog potvrđenog): **automatski** na prvom `app-ready` u novoj godini ako postoje kandidati; uz toast/notifikaciju, audit i journal; bez blokirajućeg modala. Ručna akcija „Arhiviraj godinu“ u ARHIVI uvek prikazuje preview + potvrdu.
- Ako korisnik **odbije** rollover (preview ili potvrda): nema arhive, nema brisanja, nema izmena; beleži se `rollover-declined` (audit/state `lastPromptYear`), isti plan se ne ponavlja automatski u istoj sesiji; može se ponoviti ručno iz ARHIVA dijaloga ili (za automatski tok) na sledećem startu ako je politika automatskog kasnijeg rollover-a; za prvi rollover ponuda ostaje dok korisnik ne potvrdi ili eksplicitno ne odustane. Ako automatski rollover padne (greška), aktivni podaci ostaju; retry na sledećem app-ready-u ili ručno; bez gubitka.

### D-19 — Legacy fajlovi i in-page `rezervne_kopije` **[KONAČNO]**
- Legacy `.json` fajlovi u backup folderu (`Ekspertiza-auto-*.json`, `-manual-*.json`, `-safety-*.json`): **ne diraju se**, ne broje se u nove kategorije/keep, prikazuju se odvojeno kao „legacy v5“; opciona ručna konverzija u `.ekpz` bez automatskog brisanja originala.
- In-page `rezervne_kopije`:
  - retencija rotira **samo `kind:'auto'`** zapise (max 12 auto zapisa); `manual`, `safety`, `import` se ne brišu automatski;
  - kada je launcher backup aktivan (token + appReady + `backupAvailable`, bez obzira na `enabled`: ako je automatski backup u launcher-u isključen, ni in-page auto se ne izvršava): in-page **automatski** `autoBackup` se ne izvršava (da nema dupliranja sa launcher daily/weekly/monthly/annual `.ekpz`); in-page `rezervne_kopije` ostaje za prikaz/restore postojećih legacy zapisa i offline fallback;
  - kada launcher nije dostupan (browser-only / `x.bat` external): in-page `autoBackup` radi kao ranije (metadata-only, throttle 1h/24h, 12 auto zapisa) kao offline sigurnosna kopija;
  - „Napravi backup sada“: kada je launcher aktivan → launcher `manual` `.ekpz` sa fotografijama (ne ulazi u rotaciju); kada launcher nije aktivan → legacy in-page `kind:'manual'` zapis (bez fotografija, jasno označen kao legacy/offline; ne rotira se; „Preuzmi backup sa fotografijama“ ostaje za ručni izvoz sa fotografijama);
  - `import-*` zapisi: ostaju sačuvani (ne brišu se automatski) i ne ulaze u auto rotaciju; novi restore engine ih ne kreira (vidi D-22); korisniku se u summary-ju prikazuje njihov broj/veličina radi svesnog čišćenja.
- Legacy `Ekspertiza-auto-*.json` i in-page legacy ostaju čitljivi/restore-ovani.

### D-20 — Immutable arhiva, `-p02` delovi i restored nalozi **[KONAČNO]**
- Annual arhiva je **immutable**: postojeći `.ekpz` za godinu se ne prepisuje. Ako se pojave novi `done` nalozi za godinu koja već ima arhivu (npr. stari otvoreni nalog naknadno zatvoren), pravi se novi deo `Ekspertiza-archive-<YYYY>-pNN.ekpz` (`archivePart: NN`) u istom `<backupDir>/Archives/<YYYY>/`; indeks vodi sve delove; MERGE čita sve delove; single-order restore bira deo u kome je ključ.
- Nalozi vraćeni iz arhive MERGE/single restore dobijaju zapis u `arhiva_indeks_v1` (`restoredKeys` sa `restoredAt`, `archiveId`); **izuzimaju se iz automatskog ponovnog arhiviranja** (ne „bounce“-uju odmah nazad u arhivu). Vidljivi su u dashboard grupi „Vraćeni iz arhive“ i u svom godišnjem filteru.
- Eksplicitna akcija „Arhiviraj ponovo“ (ručno) vraća takav nalog u novi deo arhive (`-p02`), uz preview/potvrdu i audit; ako nalog nije menjan, može se ponovo upisati u novi deo (ili indeks označi kao već arhiviran — implementaciona optimizacija uz test); originalni deo se ne menja.
- Restore pojedinačnog naloga/arhive ne briše niti menja arhivski fajl.

### D-21 — (ukinuto; objedinjeno u D-01)
Nema zasebne odluke; pitanje naziva foldera rešeno je u D-01 (postojeći default `EkspertizaBackups` ostaje, arhivski koren je `<backupDir>/Archives/<YYYY>/`).

### D-22 — `saveImportedBackup` i import snapshot **[KONAČNO]**
- Postojeći `EkspertizaDB.saveImportedBackup`/`restoreSnapshot` API i njegovo ponašanje (upis `import-<ts>` snapshot-a u `rezervne_kopije`) ostaju **nepromenjeni** za direktne pozive i postojeće testove/kompatibilnost.
- Novi restore engine (UI za legacy v5 i `.ekpz`, single/merge) **ne kreira** `import-*` snapshot kopiju u `rezervne_kopije`; time se sprečava rast IDB; postojeći `import-*` zapisi iz ranijih verzija ostaju (D-19) dok ih korisnik svesno ne ukloni/ne odluči drugačije.

---

## 3. Provera konzistentnosti i tehničkih prepreka

Izvršena je unakrsna provera svih Phase 1 specifikacija posle ugrađivanja odluka:

| Provera | Rezultat | Napomena |
| --- | --- | --- |
| Prvi vs kasniji rollover | **Konzistentno** | Prvi: preview+potvrda; kasniji: automatski na prvom `app-ready` u novoj godini + notifikacija/audit; ručna akcija uvek preview; odbijanje = bez izmena, `rollover-declined`; nema duplog brisanja/arhive |
| Odbijen rollover | **Konzistentno** | Nema arhive, nema brisanja, nema IDB izmena; `arhiva_journal_v1` se ne kreira (ili se briše); ponuda/retry prema D-18; prvi rollover ostaje na čekanju do potvrde/odustajanja |
| In-page vs launcher backup konkurencija | **Konzistentno** | Launcher aktivan → in-page auto se ne izvršava; launcher nedostupan → in-page auto radi kao offline fallback; launcher single-flight + page lease; in-page manual = launcher manual `.ekpz` sa fotografijama, offline fallback legacy bez fotografija (jasno označen); nema duplih daily backup-a |
| Restore fotografija iz metadata-only backup-a | **Konzistentno** | D-04: `podaci` se zamenjuju, `fotografije` ostaju netaknute; potvrda eksplicitna; važi za legacy i `.ekpz` daily; nema opcije brisanja u v5.4.0 |
| Immutable arhiva i `-p02` delovi | **Konzistentno** | Postojeći deo se nikad ne prepisuje; docniji `done` nalozi idu u novi `-p02` deo; indeks/MERGE/single-order podržavaju više delova; restored nalozi izuzeti iz auto re-rollover-a; arhiva ostaje posle restore-a |
| Istorija >50.000 | **Konzistentno (uz napomenu o performansama)** | Tihi trim uklonjen; bez hard limita; upozorenje 45k/50k; chunking u `.ekpz`; `istorija_ekspertiza` je i dalje jedan kv zapis koji app drži u memoriji (postojeća arhitektura) — za 50k+ zapisa memorija/upis mogu biti veći, ali to nije blokada; testovi 50k/60k u P3 i praćenje u izveštaju |
| Legacy JSON kompatibilnost | **Konzistentno** | v5 JSON ostaje čitljiv/restore-ovan; legacy `.json` fajlovi se ne diraju; legacy izvoz ostaje; v5.3.1 klijent ne čita `.ekpz` (dokumentovano); golden 16/16 ostaje |
| Expiry i permanent | **Konzistentno** | Formula 1.1.(Y+retentionYears+1), default 5; permanent bez expiry upozorenja; EXPIRED bez auto-brisanja; eksplicitno brisanje + audit; godišnje arhive i annual backup podležu istoj politici; daily/weekly/monthly se rotiraju po keep; manual/safety se ne brišu automatski |
| Format/limiti vs .NET Framework 4.8 | **Konzistentno** | `System.IO.Compression.ZipArchive` + Deflate Optimal radi u .NET 4.8; ZIP64 potvrđen upisom/čitanjem entry-ja od 4,3 GB (>4 GiB) bez greške; .NET benchmark svi round-trip SHA-256 prolaze; `ZipArchive` Optimal ≈ zlib default (≈ nivo 6), ne Fastest |
| IndexedDB bez novog store-a | **Konzistentno** | 3 store-a, version 1; novi kv ključevi aditivni; migracija kompatibilna |
| Dedup van obima | **Konzistentno** | Nema dedup/refcount/GC-a; svaka arhiva je self-contained |
| `photosIncluded:false` + D-09 | **Konzistentno** | daily metadata-only; D-04 restore ostavlja foto; weekly/monthly/manual/annual/safety imaju fotografije |

**Tehničke prepreke:** nema blokirajućih prepreka koje bi sprečile bezbednu implementaciju u okviru definisanih limita i faza. Identifikovane su samo inženjerske napomene/rizici (sekcija 4): najveći su prostor zbog weekly/monthly/annual/manual/safety kopija sa fotografijama, performanse velike istorije >50k i složenost recovery-ja (rešava se journal-om i testovima prekida u svakoj tački).

**Sukobi odluka:** nema nerazrešenih sukoba. Jedina terminološka napomena je da se odluka 7 („ručni sadrži fotografije“) odnosi na launcher-managed kategorije; in-page legacy `rezervne_kopije` je zaseban legacy/offline mehanizam regulisan D-19 (bez fotografija, osim postojećeg „Preuzmi backup sa fotografijama“), što je dokumentovano i ne menja kategorije iz odluke 7.

---

## 4. Preostali rizici (posle konačnih odluka)

| ID | Rizik | Uticaj | Ublažavanje |
| --- | --- | --- | --- |
| R-01 | Gubitak podataka pri rollover-u (brisanje pre validne arhive) | kritičan | 2-phase, journal, `planHash`, validacija temp-a pre move-a, brisanje u jednoj IDB tx, recovery testovi |
| R-02 | Neuspeo/ „polupani“ restore ili prekid usred primene | kritičan | safety backup pre svake destrukcije, restore journal, batch tx/rollback, blokirajući recovery ekran |
| R-03 | MERGE konflikti slučajno pregaze aktivne podatke | visok | default Preskoči, overwrite samo uz eksplicitnu potvrdu, safety, testovi |
| R-04 | Restored nalog ponovo arhiviran / duplirani delovi | srednji | `restoredKeys` izuzeti iz auto re-rollover-a, immutable delovi `-p02`, eksplicitno „Arhiviraj ponovo“ |
| R-05 | Zip bomba / path traversal / malformed ZIP | visok | limiti (entry 256 MiB, ukupno 16 GiB, 50k entry-ja, ratio guard), allowlist, streaming validacija, zlonamerni test vektori |
| R-06 | Memorija prekoračena (10k naloga, velike fotografije, >50k istorija) | srednji/visok | chunking 8 MiB, photo delovi, hard limit, streaming, .NET/JS bounded-memory testovi; napomena: jedan kv zapis `istorija_ekspertiza` i dalje u memoriji app-a |
| R-07 | Disk full / IndexedDB kvota | visok | preflight pre izmena (uključujući 128 MiB+ rezervu), fail-closed bez brisanja starih backup-a, journal/rollback |
| R-08 | Rast prostora (weekly 4 + monthly 12 + annual backup + annual archive + manual/safety bez rotacije) | visok | merenje/ušteda u UI, projekcija, preflight, upozorenja; politike keep/expiry prema odlukama; dedup van obima |
| R-09 | Performanse istorije >50.000 (bez tihog trim-a) | srednji | upozorenje na 45k/50k, arhiviranje po godini, chunking, 50k+ testovi i merenja; bez automatskog gubitka |
| R-10 | Stari v5.3.1 klijent ne čita `.ekpz`; rollback na stariju verziju | srednji | legacy v5 JSON izvoz/restore ostaje; dokumentacija; release/rollback politika |
| R-11 | Legacy/in-page duplikacija i `import-*` rast prostora | srednji | D-19 (in-page auto isključen kada launcher aktivan; rotira samo `auto`), D-22 (novi engine ne kreira import kopije), prikaz veličine u summary-ju |
| R-12 | Arhiva missing/corrupt (spoljno brisanje/kvar diska) | visok | indeks/audit + SHA anchors, status `missing`/`corrupt`, upozorenje; export; nikad ne brisati aktivne podatke bez validne arhive |
| R-13 | Konkurentne operacije (dve kartice, camera, auto backup) | srednji | launcher single-flight, page lease, IDB queue, camera suspend, journal |
| R-14 | Curenje PII/tajni (manifest, log, audit, testovi) | visok | minimalni manifest summary bez email/telefona/adrese, sanitizacija, audit bez PII, sintetički testovi |
| R-15 | Buduća promena formata / Zstd-Brotli | nizak | schema verzionisanje, odbijanje nepoznatih schema/metoda; D-15 fiksiran |
| R-16 | Test flake / launcher single-instance | nizak | sekvencijalni launcher testovi, izolovani portovi/temp folderi, sintetički fixture-i |
| R-17 | `.NET ZipArchive CompressionLevel.Optimal` nije identičan zlib level 6 (≈1.5% veći izlaz na 10k JSON od Node -6) | nizak | prihvaćeno kao ekvivalent „Optimal“/≈6 u schema 1; manifest beleži `deflateLevel:6` kao politiku; .NET benchmark potvrđuje odnose i round-trip; po potrebi kasnije custom deflate writer (nije potrebno) |
| R-18 | In-page legacy „Napravi backup sada“ bez fotografija u offline režimu vs odluka 7 | nizak | jasno označeno kao legacy/offline (D-19); launcher manual ima fotografije; testovi prate finalnu politiku |

---

## 5. Ograničenja izvršenja

- U ovoj fazi nije menjan produkcijski kod; nisu rađeni commit, tag, push, GitHub Release ni instalacija.
- Implementacija P1 počinje tek nakon posebnog odobrenja korisnika.
- Svi testovi/benchmark-i su sintetički i izolovani; stvarni korisnički podaci, instalirana aplikacija i `-release` nisu dirani.
