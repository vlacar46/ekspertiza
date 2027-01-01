# Workflow audit — Ekspertiza v5.4.0

Ovaj izveštaj prati stvarne korisničke tokove od početka do kraja, sa očekivanim ishodom, dokazom i statusom. Nalazi su označeni ID-jevima iz `FUNCTIONAL-BUGS.md`, `UI-UX-AUDIT.md`, `DATA-INTEGRITY-AUDIT.md`, `WINDOWS-DPI-STARTUP-AUDIT.md`, `OFFLINE-MIGRATION-AUDIT.md` i `ACCESSIBILITY-AUDIT.md`.

Legenda: **PASS** = provereno i ispravno; **PASS\*** = ispravno u normalnom toku, ali postoji povezani rizik/nalaz; **FAIL** = potvrđen defekt; **NIJE TESTIRANO** = fizički nije izvršeno u ovom auditu.

## 1. Prvo pokretanje i setup

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Launcher start na svežem `stateDir` bez legacy podataka | Server na `127.0.0.1:8080`, WebView2 stranica, migracija se automatski preskače | Test „fresh start auto-skips migration when no legacy browser data exists“ prošao; launcher screenshot iz izolovanog profila | PASS |
| Prvi otvor bez podešavanja | `dSetup` korak 1 (naziv/adresa/mesto/tel/email), korak 2 (serviseri + potpisi), „Preskoči“ ili „Dalje“ | `first-start-setup-1366x768.png`; kod `ui/settings.js:44-54`; `setupOpen=true` u `audit-results.json` | PASS |
| Validacija setup koraka 1 | Prazan naziv → greška + fokus | Kod `:50`; inline `.err` + `aria-invalid` + toast | PASS |
| Skip setup | `setup_done=true`, dijalog zatvoren, toast, fokus na pretragu | Kod `:49` | PASS\* (H-01: upis `LS.set` nije await-ovan; pri kvoti bi setup mogao da se vrati) |
| Završetak setup-a | Upis podešavanja i `setup_done`, reload, toast | Kod `:53-54` | PASS\* (H-01) |
| Setup dijalog se ne može slučajno zatvoriti | `Esc` ne zatvara, `cancel` preventDefault | `ui/ux.js:1084`; shortcuts test „Escape closes active dialog… setup wizard is not closed“ prošao | PASS |
| Pravi prvi start launcher GUI-ja na realnom Desktopu (shortcut, tray, WebView2) | Ispravno sve | Nije izvršeno u ovom auditu; postoje testovi za shortcut/tray/WebView2 | **NIJE TESTIRANO** fizički |

## 2. Radni nalog (NALOG)

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Klik „Novi nalog“ / `Alt+N` / `Ctrl+Alt+N` | Nov prazan NALOG sa sledećim brojem i današnjim datumom, fokus na Broj | `newNalog` test (characterization 01) prošao; screenshot `form-nalog-1366x768.png` | PASS (prečice: L-04) |
| Zaštita nes sačuvanog NALOG-a pri napuštanju | Dijalog Sačuvaj / Odbaci / Otkaži, fokus na Otkaži | UX test „three-way leave…“ prošao; `ui/ux.js:160-190` | PASS |
| Validacija praznog NALOG-a | Sumarni alert + inline greške + fokus na prvo polje, ništa se ne menja u bazi | `form-nalog-validation-1366x768.png`; `saveNalog` test „rejects missing fields… without changing stored data“ prošao | PASS |
| Duplikat broja naloga | Odbijen uz poruku „Nalog sa brojem … već postoji.“ | Karakterizacija 01 test prošao | PASS |
| Snimanje NALOG-a | Upis u `nalozi` + `istorija`/`zadnji_br`, zatvaranje/u dashboard, toast uspeh; pri grešci ostaje na formi uz toast greške | Karakterizacija 01 + phase2 test simulirane greške (UI error only) prošao | PASS |
| Izmena broja naloga | Rename propagira kroz `nalozi`, `istorija`, `nalozi_zatvoreni`, `preuzimanje` i fotografije | Karakterizacija 01 test „editNalog renames order number…“ prošao | PASS |
| Brisanje naloga | Potvrda sa tačnim brojem dokumenata i fotografija; nakon potvrde briše nalog, dokumente, closed marker, pickup, fotografije; greška se prikazuje | Karakterizacija 05 test `Nal.remove…`; `deleteOrderFlow` (`ui/dashboard.js:248-260`); UX test potvrde | PASS (custom potvrda; Vidi L-03 za druge tokove) |
| „Novi nalog za istog korisnika“ (`#ordSame`) | Nov NALOG sa imenom/adresom/mestom/emailom/telefonom kupca | Kod `ui/dashboard.js:283`, `newNalog(n.f)` | PASS |
| Slanje NALOG-a u dokumente | NALOG nema izvoz PDF/Word (dugmi sakriveni/odbijeni) | `exportDoc` `DOC==='NALOG'` return; `form-nalog-1366x768.png` | PASS |

## 3. Izbor naloga i pravljenje dokumenata

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Klik na red naloga | Otvara `dOrder` sa naslovom „Nalog broj · korisnik“, statusom, komentarima, ranijim nalozima, 4 dokumenta, paletom akcija, preuzimanjem, „NAZAD“ | `dialog-nalog-1366x768.png` | PASS |
| Fokus i tastatura u `dOrder` | Fokus na prvi dokument/dugme, Tab trap, Esc vraća fokus na red | UX test „modal wrap/restore“; `showModalSafe` | PASS |
| REVERS → EKSPERTIZA → SERVISNI → OPRAVDANA | Dokument se pravi iz podataka naloga; preuzimaju se osnovni podaci i merenja; zaključak/odluka se ne prenose; blokirani dokumenti daju upozorenje | `applyOpenOrder` (`ui/dashboard.js:167-185`); test „conflict detection cancels the older opposite verdict, and blocked document warning is advisory“ prošao; svi `form-*.png` | PASS (upozorenje za blokirani dokument je native confirm — L-03) |
| REVERS | Samo PDF izvoz; tekst saglasnosti; zamenski akumulator/provera auta; polje „Preuzimanje“ u `dOrder` | `form-revers-1366x768.png`; `exportDoc` odbija DOCX za REVERS | PASS |
| OPRAVDANA | Radio odluka obavezna; AGM/GEL isključuje elektrolit; PDF/Word izvoz | `form-opravdana-1366x768.png`; `validate()` proverava odluku | PASS |
| Duplikat/konflikt odluka | Suprotna odluka poništava stariju uz toast | Karakterizacija 03 test prošao | PASS |
| Izbor tipa dokumenta u command bar-u | Meni se otvara, strelice/Enter/Esc rade, fokus se vraća na dugme | `ui/shortcuts.js`, UX test „native select/radio, template confirm + undo, contextual Odluka“; `ui/dashboard.js:14-17` | PASS |

## 4. Forma, validacija, izvoz i slanje

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Popunjavanje forme i „Provere“ panel | Automatski proračuni (napon, masa, gustina, kapacitet, garancija, starost) i preporuke | Karakterizacija 02 testovi; `form-ekspertiza-1366x768.png`, `form-opravdana-1366x768.png` | PASS |
| Autosave nacrta i oporavak posle reload-a | Nacrt dokumenta se čuva u `draft_v3` i vraća pri otvaranju; statusna traka je istinita | Dokazi: karakterizacija 01 „document draft auto-saves and restores…“ prošao; UX test „truthful NALOG status…“ | PASS |
| F2 / Ctrl+S „Sačuvaj“ | Čuva NALOG (ostaje na formi) ili dokument u istoriju; pri async grešci istorije prikazuje grešku (F2 put) | UX test; `ui/ux.js:543-579` (`saveCurrent` čeka `lastSavePromise`) | PASS |
| Toolbar „Sačuvaj“ (`#bSnap`) i izvoz | Čuva/izvozi dokument i dodaje u istoriju; greška se prikazuje | `js/app.js:40`, `documents/exporter.js:25-27` | FAIL\* — H-01: ne čekaju `Hist.lastSavePromise`, mogu prijaviti uspeh iako upis istorije padne |
| PDF izvoz (jedan dokument) | Validacija → print-ready HTML → `window.print()`; PDF se nudi za sve tipove osim NALOG-a | Benchmark `doc-pdf` (printCalls=1, 223.304 HTML chars, toast „PDF je napravljen.“) i golden testovi (char. 04) | PASS\* — stvarni Windows print dijalog i vizuelni PDF **NIJE TESTIRANO** |
| Word izvoz | `.docx` sa tačnim sadržajem; Revers nema Word | Benchmark `doc-docx` (167.370 B fajl), char. 04 golden | PASS |
| Batch PDF izvoz | Odabir po tipu/poništenim/datumima, progress, stop, ZIP ili folder | Benchmark `batch-vector-pdf`: 14/14 uspešno, ZIP 2.850.591 B; testovi u char. 04/UX | PASS (fizički dijalog izbora foldera/FS Access **NIJE TESTIRANO**) |
| Excel izvoz sa dashboarda | XLSX ili CSV fallback; poštuje trenutni filter/pretragu/sort | Char. 04 test „dashboard Excel rows…“ prošao; `#dXls` | PASS |
| Obaveštenje kupcu (`dMail`) | Default tekst po ishodu, izbor ishoda menja preview, „Kopiraj“ i „Otvori mejl“ rade | `dialog-mail-1366x768.png`; char. 04 test „customer notification defaults…“ prošao | PASS (stvarni mail klijent/Clipboard permissions **NIJE TESTIRANO**) |
| Napuštanje forme sa izmenama | `Esc`/dashboard/pretraga štite unos; `dLeave` 3 opcije | UX test prošao | PASS |
| Prečice `Alt+1..6`, `F1`, `/`, `Ctrl+F`, `Ctrl+Alt+H/O/D` | Rade u dozvoljenim kontekstima, ne unutar polja gde bi smetale, ne u dijalozima | `ui/ux.js`, `ui/shortcuts.js`; shortcuts 5/5 + UX 4/4 testa prošla | PASS (Alt+N vs Ctrl+Alt+N: L-04) |

## 5. Dashboard, pretraga i istorija

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Lista svih naloga, grupe Otvoreni/Završeni, filteri, Bento, nedavno | Tačni brojevi i sortiranje; Bento u Linear izgledu | Char. 03 test „dashboard lists all orders…“; screenshotovi dashboard-* | PASS\* (M-01/M-02 vizuelno sečenje; M-03 status count) |
| Pretraga (debounce 150 ms) | Filtrira po broju, korisniku, prodavcu, mestu, telefonu, modelu, serijskom, komentaru; normalizuje dijakritiku | Char. 03; benchmark small 153 ms (uklj. debounce), 10k 340 ms | PASS |
| Napredni filteri (napon, kapacitet, datumi, godina, vraćeni iz arhive) | Rade i prikazuju broj aktivnih filtera | `ui/dashboard.js:116-124`; screenshot `dashboard-1366x768.png` | PASS |
| Tastatura na dashboardu | Strelice/Home/End/Enter, roving focus, `/` i `Ctrl+F` fokusiraju pretragu | UX test „dashboard roving focus…“ prošao | PASS |
| Otvaranje Dokumenti (`dHist`) i pretraga | Lista grupisana po nalogu, filter tipa, brojanje, PDF/Uvezi/Obriši | `dialog-dokumenti-1366x768.png`; char. 03 test pretrage; responsive `dHist` se uklapa | PASS\* (brisanje: H-01; performansa: L-06) |
| „Uvezi“ dokument iz istorije u formu | Učitava snapshot u formu i otvara dokument | `ui/history.js:21`; kod | PASS |
| „PDF“ iz istorije | Privremeno učita snapshot, izveze PDF, vrati prethodno stanje | `ui/history.js:14-19` | PASS (vizuelni PDF **NIJE TESTIRANO**) |
| „Obriši“ dokument uz potvrdu | Custom potvrda sa posledicama po fotografije; fokus posle brisanja | Kod `ui/history.js:23-39`; UX test | PASS\* (H-01: `LS.set` bez await-a; `deletePhotos` catch ignoriše greške) |
| Statistika (`dStat`) | KPI, ishodi, modeli, serviseri, tipovi dokumenata; 6 sekcija | `dialog-statistika-1366x768.png`; char. 03 test; benchmark 21 ms small / 137 ms 10k | PASS |
| Podešavanja (`dSet`) otvaranje i tabovi | 6 tabova, role=tab/tabpanel, strelice/Home/End, ESC pita za izmenu | UX test „settings dirty/F2/tab semantics“; screenshotovi svih tabova | PASS |
| Podešavanja — Servis (podaci, serviseri, potpisi, logo) | Izmene se čuvaju tek na „Sačuvaj“; dodavanje/izmena/brisanje servisera i potpisa sa potvrdama; logo preview i pravilo 512×256 | `dialog-podesavanja-servis-1366x768.png`; `ui/settings.js:13-43` | PASS\* (H-01 za upis; L-01/M-04 za sitne a11y stvari) |
| Podešavanja — Dokumenti | Pretraga tekstova, izmene po dokumentima, reset na original | `dialog-podesavanja-dokumenti-1366x768.png`; char. 06 test; `filterSettingsDocs` | PASS |
| Podešavanja — Prodavci | Dodavanje, pretraga, uvoz/izvoz `.txt`, brisanje, vraćanje uklonjenih; čuva se odmah | `dialog-podesavanja-prodavci-1366x768.png`; char. 03 test „sellers list…“ | PASS\* (M-04 labele) |
| Podešavanja — Granice | Pragovi, validacija, reset; primenjuju se nakon čuvanja | `dialog-podesavanja-granice-1366x768.png`; char. 06 | PASS |
| Podešavanja — Izgled | Tema, akcenat, Linear/Classic, efekti; preview odmah, cancel vraća; trajno na Sačuvaj | `dialog-podesavanja-izgled-1366x768.png`; char. 06 „cancelling settings reverts live theme…“ | PASS |
| Podešavanja — Podaci (backup, restore, PDF-ovi, stari format) | Status backup-a, ručni backup, preuzimanje sa/bez fotografija, restore, uvoz/izvoz podešavanja | `dialog-podesavanja-podaci-1366x768.png`, `...1280x720.png`; UX/phase5 testovi | PASS\* (L-03 native confirm; S-01 veličine) |
| Zatvaranje Podešavanja sa nesačuvanim izmenama | `tryCloseDialog` pita; `Esc`/Otkazi ne čuvaju | UX test | PASS |
| Brisanje/filtriranje arhive godina (`dArchive`) | Plan arhiviranja, retention, permanent, export/delete; eksplicitne potvrde | `dialog-arhiva-1366x768.png`; phase5 p3/p5 testovi (prošli delom u audit prolazu p3 2/2) | PASS\* (native confirm L-03; UI deo „Obriši“ testiran u p5) |

## 6. Fotografije i kamera

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Dodavanje fotografija (file picker/drop) | Slike se čuvaju uz nalog; originalni bajtovi; thumbnail-i; brojač | UX test „photos… real upload trigger, original manual bytes“ prošao; `ui/photos.js` | PASS (S-01 rizik veličine) |
| Pregled fotografije (`dPhotoView`) | Otvara se sa fokusom, strelice/„+“/„-“/0, info o dimenzijama/izvoru/veličini/SHA, Esc zatvara | `dialog-fotografija-1366x768.png`; UX test „keyboard gallery/zoom…“ | PASS (fixture slika je 1×1 px — očekivano za sintetički test) |
| Brisanje fotografije | Potvrda sa jasnim opisom, undo toast 9 s, fokus na susednu/„Dodaj“ | UX test „safe delete confirm + undo“; `ui/photos.js:70-88` | PASS |
| Camera status pill / `dCamera` | Prikazuje stanje Bridge/kamere/telefona/naloga; bezbedan kada kamera nije aktivna | `dialog-kamera-1366x768.png`; `ui/ux.js:920-1024` | PASS (stvarna kamera/Bridge van obima i **NIJE TESTIRANO**; Camera Bridge nije diran) |

## 7. Backup, restore, arhiva i podešavanja backup-a

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Automatski backup u launcher režimu | Dnevni `.ekpz` bez fotografija, nedeljni/mesečni/godišnji, rotacija; ručni/safety se ne rotiraju | Phase5 p2 testovi postoje u suite-u (nisu svi ponovo pokrenuti u ovom prolazu); launcher screenshot „Backup: čeka aplikaciju“ | PASS\* (fizički launcher backup tok kroz WebView2 **NIJE TESTIRANO** u ovom auditu; testovi ga pokrivaju) |
| Ručni backup sada (`#bkNow`) | U launcher režimu pravi `.ekpz`; bez launchera pravi IndexedDB backup (bez fotografija, max 12) | `storage/backups.js:137-155`; char. 05 test autoBackup retention | PASS |
| Preuzimanje backup-a (`#bkDownload`, `#bkDownloadPh`) | JSON fajl sa/bez fotografija; greška se prikazuje | `storage/backups.js:81-87`; ručna provera preuzimanja **NIJE TESTIRANO** (fizički download dijalog) | PASS\* |
| Vraćanje backup-a | Potvrda, validacija, safety backup, atomični restore, reload; greška ne menja podatke | Phase5 p4 4/4 prošla; char. 05 restore testovi; `storage/restore.js` | PASS\* (native confirm L-03; fizički restore iz izabranog fajla na realnim podacima **NIJE TESTIRANO**) |
| Launcher „Vrati iz backup-a“ | Ako migracija nije završena, upozorava; inače otvara Podešavanja → Podaci → restore sekciju | Kod `LauncherApp.cs:1838-1872`; phase4 testovi postoje | PASS\* (fizički GUI **NIJE TESTIRANO**) |
| Launcher „Podesi backup“ | Otvara `BackupSettingsDialog` sa opcijama i čuva ih | Kod `LauncherApp.cs:1821-1836, 1914-2057` | FAIL na 150%/200% DPI — H-02; funkcionalno na 100% PASS (fizički dijalog nije snimljen) |

## 8. Launcher, startup, update, tray, migracija

| Korak | Očekivano | Stvarno / dokaz | Status |
|---|---|---|---|
| Pokretanje launcher GUI-ja | Server na stabilnom originu, glavni prozor sa statusima, „Otvori aplikaciju“ | `launcher-main-100.png`; ciljani launcher testovi 6/6 prošli | PASS (fizički GUI start sa WebView2 **NIJE TESTIRANO** u ovom prolazu) |
| Drugi klik na launcher | Postojeći launcher se aktivira / otvara WebView2, ne diže drugi server | Mutex + IPC; test „Launcher tray: no-update startup hides to tray; second desktop launch…“ postoji; nije ponovo pokrenut | PASS\* (fizički **NIJE TESTIRANO**) |
| Startup update check | Ne blokira otvaranje aplikacije; greška/offline ne blokira | 3 ciljana testa prošla (app opens immediately; failure never blocks; offline starts WebView2) | PASS |
| Ručna provera/instalacija/odlaganje/rollback update-a | Potpisana provera, SHA-256, staging, rollback | Postojeći phase3 testovi; u ovom auditu nisu ponovo pokretani | **NIJE TESTIRANO** fizički (automatizovano pokriveno u suite-u) |
| Desktop shortcut | Kreira se asinhrono, ne blokira GUI; postojeći se ne dira; greška se loguje | Kod `Program.cs:81-105`; existing tests; ciljani „GUI startup with legacy AutoOpenBrowser=true… starts server, creates shortcut“ prošao | PASS\* (fizički OneDrive/AV scenario **NIJE TESTIRANO**) |
| Migracija iz starog browsera | Ako postoji legacy data → na `ui/migration.html`; source read-only, target SHA-256 verifikacija, rollback | Kod `MigrationService.cs`, `ui/migration.js`; auto-skip test prošao; pravi prenos iz starog profila **NIJE TESTIRANO** (profil nije diran); ograničenja L-07 | PASS\* / **NIJE TESTIRANO** |
| Tray minimizacija i gašenje | Sakriva u tray osim ako je `--no-tray`/exit; izlaz zaustavlja server i backup | Kod; testovi postoje; fizički tray **NIJE TESTIRANO** | PASS\* |
| GAUS / COM | — | Nema implementacije u kodu | **NIJE TESTIRANO / N/A** |

## 9. Zaključak o tokovima

Svi osnovni korisnički tokovi u normalnim uslovima (bez kvota/I/O grešaka i na 100% DPI sa dovoljno velikim prozorom) rade ispravno i potvrđeni su kombinacijom ručnog pregleda screenshotova i 60 automatizovanih testova. Jedini tok koji je potvrđeno neispravan u normalnim uslovima je prikaz broja naloga u statusnoj traci (M-03) i vizuelno sečenje na manjim/scale-ovanim prikazima (M-01/M-02). Najveći rizik u realnom radu je H-01: svaki od navedenih tokova može tiho izgubiti izmenu ako IndexedDB upis ne uspe, uz lažnu poruku o uspehu.
