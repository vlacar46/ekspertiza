# UX-IMPLEMENTATION-REPORT — Ekspertiza v5.2.0

Datum: 2026-12-25
Radni prostor: `C:\Users\Mihic\Desktop\ekspertiza - work`
Status: implementacija i verifikacija završene u razvojnom radnom prostoru; **ništa nije commit-ovano, push-ovano, tag-ovano niti objavljeno**. Izvršna aplikacija, `-release` i instalacioni folder nisu dirani.

## 1. Šta je urađeno (po fazama)

### Faza 1 — tastatura, fokus i dijalog pomoći
- Novi centralni sloj `ui/ux.js` (ucitan pre `ui/shortcuts.js`, `ui/camera.js` i `js/app.js`) i stilovi `ux.css`.
- Uklonjen stari globalni Enter/Escape/Ctrl+S/Ctrl+Shift+P/Ctrl+E handler iz `js/app.js`; sada postoji jedan put za ove prečice.
- `Enter` / `Shift+Enter` kroz sva tekstualna polja u formi i dijalozima (uključujući dinamički generisana polja i vidljive tabove), sa logičnim redosledom; `textarea` zadržava običan `Enter` za novi red (`Ctrl+Enter` prelazi na sledeće polje); `select`, checkbox, radio i date kontrole zadržavaju native ponašanje; na poslednjem polju fokus ide na glavno dugme (bez automatskog čuvanja/izvoza/dupliranja).
- `F1`: globalni dijalog pomoći i pretrage funkcija/prečica, sa kontekstualnim savetima za ekran/dijalog i fokusom koji se vraća na otvarač pri `Esc`.
- `F2`: čuva u zavisnosti od konteksta — NALOG ostaje na formi i ažurira postojeći nalog (bez dupliranja), dokument se čuva u istoriju, u Podešavanjima čuva aktivni tab; u dijalozima gde čuvanje nema smisla daje vidljivu poruku i ne izvršava akciju u pozadini.
- `Alt+1..6` rade i dok je fokus u polju za unos; `Alt+N` otvara novi nalog uz zaštitu nesačuvanog NALOG-a; `Ctrl+F`/`Alt+F`, `/`, `Ctrl+S`, `Ctrl+P/Ctrl+Shift+P`, `Ctrl+E`, `Ctrl+/` obrađeni bez duplih poziva. Nasleđene `Ctrl+Alt+...` prečice i njihova zaštita u poljima su zadržane zbog postojećih testova.
- Kontekstualni `Esc`: prvo zatvara menije/autocomplete/dijaloge, čuva formu pri izlasku, ne zatvara `dSetup`, a u `dPdfAll` poziva `PA.close()` cleanup; `Esc` u autocomplete polju sa praznom listom ostaje u polju.
- Modalni fokus: praćenje steka dijaloga, početni fokus po dijalogu (`dOrder` → prva kartica dokumenta, `dStat` → `Zatvori`, `dSet` → izabrani tab, `dHist` → pretraga, `dMail` → `mn`, `dPdfAll` → `Prekini`, `dSetup` → naziv servisa, `dHelp` → pretraga, `dLeave`/`dConfirm` → `Otkaži`, `dPhotoView` → `Zatvori`), Tab/Shift+Tab kruženje unutar najgornjeg dijaloga i vraćanje fokusa nakon zatvaranja; scroll kontejneri (`#statBody`, `#mprev`, `#hl`, `#pv_list`, `#pa_log`) više nisu Tab stopovi.
- Dashboard: skip link, roving `tabindex` na redovima, strelice/Home/End, `Enter`/`Space`, `/` i `Ctrl+F`/`Alt+F`, `Enter` iz pretrage na prvi red, vraćanje fokusa na red/pretragu nakon povratka.

### Faza 2 — bezbednost podataka
- NALOG više ne lažno tvrdi da je nacrt sačuvan: status je tačan („Novi nalog još nije sačuvan…“, „Nije sačuvano…“, „Nalog … je sačuvan…“), uz `F2`/`Ctrl+S`.
- Detekcija prljavštine pokriva **sva** polja forme (uključujući polja koja `Hist.hasContent` ignoriše) i menja se u realnom vremenu.
- Troopcijski dijalog `#dLeave` (`Otkaži` / `Odbaci` / `Sačuvaj`) za `Esc`, povratak na dashboard, `Alt+N`, novi nalog i `Uvezi`/otvaranje drugog dokumenta iz prljavog NALOG-a; `Sačuvaj` validira i čuva, `Odbaci` vraća na dashboard, `Otkaži` vraća fokus i podatke. Dodat je i `beforeunload` prompt za prljav NALOG.
- Brisanje fotografija: potvrda sa jasnim obimom („fotografija X od N“, izvor, poslednja fotografija) i undo toast 9 s; fokus prelazi na susedni thumbnail ili dugme za dodavanje. Nizak-nivo API `removePhotoAt(index)` je zadržan za kompatibilnost.
- Brisanje naloga, dokumenta iz arhive, servisera, potpisa i šablona sada ide kroz bezbedan potvrđni dijalog sa fokusom na `Otkaži` (uz očuvan fallback na `window.confirm` kada ga testovi eksplicitno override-uju); poruke navode broj dokumenata i fotografija gde je primenljivo.
- Podešavanja: potvrda pri napuštanju nesačuvanih izmena (`Esc`/zatvaranje), validacija praznog naziva servisa sa inline greškom i fokusom, `F2` čuva, izuzeće „Prodavci“ tabele koja se i dalje čuva odmah.

### Faza 3 — Camera vidljivost, fotografije i potpisi
- Status Camera integracije u statusnoj traci (`#bCameraStatus` pill) i detaljni dijalog `#dCamera`: Bridge status/verzija, broj uređaja (telefon), aktivni nalog, target/lease, broj fotografija u nalogu, prenos u toku/čeka, poslednji ACK/NACK, poslednja greška i katalog. U sekciji Fotografije prikazuje se i `#camNote`.
- `ui/camera.js`: dodati samo aditivni state fieldovi (`pendingCount`, `devicesCount`, `bridgeVersion`, `processingCount`) i read-only osvežavanje preko **postojećeg** `/api/camera/status` endpointa; protokol, API rute, format fotografija i način ACK/NACK nisu menjani.
- Fotografije: thumbnail je stvarno fokusabilno dugme; galerija `#dPhotoView` sa strelicama/Home/End, `+`/`-`/`0` zoom-om, `Delete` za brisanje, izvorom (Kamera/telefon vs ručno), dimenzijama, vremenom, veličinom i SHA-256 kada postoji. Ručni upload čuva originalne bajte i rezoluciju (bez canvas downscale-a).
- Fokus i tastatura za dodavanje fotografija: pravo dugme `[data-ph-add]` otvara skriveni `input[data-ph]` preko `Enter`/`Space`; fokus ostaje logičan nakon upload-a/brisanja/undo-a.
- Potpis servisera: `<label class="sbtn">` zamenjen pravim fokusabilnim dugmetom `[data-sigpick]` + skrivenim file inputom; radi u Podešavanjima i setup čarobnjaku; fokus se vraća na red nakon izmene/brisanja.

### Faza 4 — forme, validacija i dokumenti
- Obavezna polja imaju `*` marker, `required`/`aria-required`; za OPRAVDANU se dodatno označavaju odluka i njena polja.
- Inline greške ispod polja (`.ferr`), `aria-invalid`, `aria-describedby`, zbirni `#formErrors` (`role="alert"`), fokus na prvo neispravno polje; `toast` ima `role="status"`/`aria-live`. Postojeći `.err` skup i tačne toast poruke karakterizacionih testova su sačuvani.
- Format datuma `ddmmgg` je jasno istaknut u formi; nedostajuća/neispravna polja i odluka kod OPRAVDANE blokiraju čuvanje/izvoz sa jasnom porukom.
- Elektrolit se više ne otvara automatski za REVERS/OPRAVDANU; naslovi sekcija su vidljivi na desktopu (kompaktni), a u Opravdanoj se „Nalaz“ kontekstualno prikazuje kao „Odluka“.
- U modalu naloga kartice dokumenata imaju kratke opise i jasnije stanje (`sačuvano`, `u izradi`, `završeno`, `već postoji`, `nema dokumenta`); traka akcija je u DOM-u posle kartica (vizuelno gore desno), sa tooltip labelama na hover/fokus i odvojenim crvenim brisanjem.
- Šabloni: primena preko nepraznog teksta traži potvrdu i nudi undo; brisanje custom šablona je fokusabilno dugme sa potvrdom.
- `#dPdfAll` i fokus posle print-a: `Esc` čisti `PA.run/PA.finished/GeneratorPDF.sink/__batchPdf`; `GeneratorPDF.render` vraća fokus na prethodni element posle `print()` i u `afterprint` cleanup-u (bez uticaja na štampani HTML).

### Faza 5 — dashboard, pretraga i responzivnost
- Red naloga prikazuje kompaktne indikatore dokumenata (R/E/I/O tačke sa `title`/`aria-label` opisom statusa), nedavno otvorene naloge (`#dRecent`, samo UI localStorage ključ van backup šeme) i ranije naloge istog kupca u modalu naloga.
- Pretraga je akcent-insenzitivna; filteri imaju vidljivo dugme „Filteri“ sa brojem aktivnih filtera i `aria-expanded`; sačuvani su default sort i tačni prikazi filtera zbog karakterizacionih ugovora.
- Dijalog Dokumenti ima filter tipa dokumenta, responzivne kartice i jasniju poruku brisanja; Podešavanja → Dokumenti imaju pretragu tekstova.
- Responzivno: dashboard redovi prelaze u kompaktan raspored na ≤1100 px (uključujući Linear/Classic), history i command bar na ≤1100 px, statusna traka na ≤900 px skriva prečice da ne bi sekla sadržaj, „Provere“ kartica ide iznad forme na ≤900 px; provereni 1920×1080, 1366×900, 1024×768 i 800×600.

## 2. Promenjeni i novi fajlovi

Novi:
- `ui/ux.js` — centralni UX/keyboard/focus/validacija/leave/camera-status sloj
- `ux.css` — fokus, pomoć, dijalog, galerija, dashboard/responzivna i pristupačna stilizacija
- `tests/ux/ux-regression.test.mjs` — 4 automatska UX regresiona testa (dashboard tastatura/F1, Enter/šabloni/Odluka, NALOG bezbednost/Podešavanja, fotografije/Camera/dPdfAll)

Izmenjeni:
- `index.html` — novi dijalog markup (`dHelp`, `dLeave`, `dConfirm`, `dCamera`, `dPhotoView`), ARIA/obavezne oznake, foto dugme, camera pill, filter pretrage, `dRecent`, skrivene scroll tabindex izmene
- `ui/shortcuts.js` — bez izmena (kompatibilno)
- `ui/autocomplete.js` — ARIA combobox/listbox, Home/End, `Esc` i Shift+Enter ponašanje, scroll aktivne opcije
- `ui/form.js` — kontekstualne oznake, obavezna polja/ Elektrolit, šabloni sa potvrdom/undo-om, status
- `ui/dashboard.js` — roving fokus, bezbedan `goDash`/`openOrder`/`saveNalog`, opisi dokumenata, istorija kupca, nedavni nalozi, potvrde brisanja, `dOrder` fokus
- `ui/photos.js` — galerija, zoom, potvrda+undo brisanja, čuvanje originalnih uploadovanih bajtova, fokus
- `ui/settings.js` — fokusabilan upload potpisa, ARIA tabovi, fokus i validacija setup-a
- `ui/history.js` — filter tipa, jasniji obim brisanja, fokus
- `ui/camera.js` — aditivni status fieldovi i status polling bez promene API-ja
- `ui/ux.js`/`ux.css` povezani u `sw.js` (cache `ekspertiza-v63-20261225-ux`)
- `js/app.js` — jedinstveni init, bez starog keydown handlera, bezbedno otvaranje dijaloga, validacija podešavanja
- `documents/exporter.js` — inline validacija uz očuvane tačne poruke/`.err` skup
- `documents/batch-export.js`, `documents/mail.js` — bezbedan modalni fokus i otvarač
- `js/generator_pdf.js` — vraćanje fokusa posle print-a

Nisu menjani: šema IndexedDB (`ekspertiza-v5`, version 1), backup formati/ključevi, golden dokumenti, Camera protokol/API rute, `version.json`, release skripte, ikonice/brending.

## 3. Mapiranje UX audita (`UX-AUDIT-EKSPERTIZA.md`)

| ID | Status | Kratko obrazloženje / gde je rešeno |
|---|---|---|
| P0-01 | REŠENO | Tačan NALOG status u `#sbDraft` (bez lažnog „Nacrt sačuvan“), `beforeunload`, puna detekcija prljavštine i `#dLeave` Sačuvaj/Odbaci/Otkaži (`ui/ux.js`, `ui/dashboard.js`). |
| P0-02 | REŠENO | Brisanje fotografije traži potvrdu sa obimom, nudi undo 9 s i čuva fokus na susednom thumbnailu; low-level API zadržan (`ui/photos.js`, `ui/ux.js`). |
| P1-01 | REŠENO | Camera pill u statusnoj traci + `#dCamera` detalji + `#camNote` u formi: Bridge, telefon/uređaji, aktivni nalog, target, foto broj, pending, ACK/NACK, greške (`ui/ux.js`, `ui/camera.js`). |
| P1-02 | REŠENO | `*` markeri, `aria-required`, `ddmmgg` hint, inline `.ferr` poruke, `aria-invalid`/`aria-describedby`, zbirni alert, fokus na prvo neispravno polje (`ui/ux.js`, `ui/form.js`, `documents/exporter.js`, index). |
| P1-03 | REŠENO | Troopcijski bezbedan izlazak za NALOG kroz `Esc`, dashboard, `Alt+N`, `Uvezi` i novi nalog; dokumenti se auto-čuvaju u istoriju pri napuštanju. Napomena: NALOG se ne auto-snima (svesno izabrana opcija B iz audita: tačan status + dijalog). |
| P1-04 | REŠENO | Vidljivi kompaktni naslovi sekcija, Elektrolit ostaje sklopljen (i za REVERS/OPRAVDANA), „Nalaz“ → „Odluka“ u navigaciji i naslovu za OPRAVDANU. |
| P1-05 | DELIMIČNO REŠENO | Kartice dokumenata imaju opise i jasnija stanja; „već postoji“ je i dalje klikabilno uz upozorenje (eksplicitno „Napravi još jedan“ i onemogućavanje nisu uvedeni zbog karakterizacionih testova i toka potvrde). |
| P1-06 | DELIMIČNO REŠENO | Tooltip labele na hover/fokus (`data-tip`), crveno odvojeno brisanje, potvrda sa brojem dokumenata/fotografija; naslov `ordClose` je zadržan tačno zbog testa, overflow meni nije uveden. |
| P1-07 | REŠENO | Responzivni dashboard redovi ≤1100 px, kartice u Dokumentima, skraćeni command bar sa vidljivim tipom dokumenta, „Provere“ iznad forme ≤900 px, statusbar bez sečenja; provereno na 4 rezolucije. |
| P1-08 | DELIMIČNO REŠENO | Lightbox sa izvorom/dimenzijama/vremenom/veličinom/SHA, keyboard galerija, očuvan original ručnog uploada (bez gubitka rezolucije); automatski backup i dalje bez fotografija i nema novog podsetnika/dugmeta u dashboardu. |
| P1-09 | REŠENO | Primena šablona preko postojećeg teksta traži potvrdu i nudi undo; potvrda se preskače samo kada su polja prazna. |
| P2-01 | DELIMIČNO REŠENO | ARIA tabovi + strelice/Home/End, pretraga tekstova dokumenata, potvrda pri napuštanju prljavih podešavanja, validacija naziva servisa, `F2` save; podešavanja nisu razdvojena u dva dijaloga, a „Prodavci“ se i dalje čuvaju odmah. |
| P2-02 | REŠENO | R/E/I/O indikatori stanja dokumenata u svakom redu dashboarda sa tekstualnim `aria-label`/`title` opisom. |
| P2-03 | DELIMIČNO REŠENO | Vidljivo dugme „Filteri“ sa brojem aktivnih filtera i ARIA stanjem; default sort i redosled filtera zadržani zbog karakterizacionih testova, aktivni filter čipovi sa × nisu dodati. |
| P2-04 | DELIMIČNO REŠENO | U modalu naloga prikazani raniji nalozi istog kupca (klik menja nalog); `ordSame` kopira podatke kupca; prag autocomplete predloga je i dalje 3 naloga zbog karakterizacionog testa. |
| P2-05 | DELIMIČNO REŠENO | Filter tipa dokumenta, responzivne kartice, veći hit targeti, potvrda koja tačno navodi šta se briše (dokument/nalog, fotografije ostaju ili se brišu); nema datumskog filtera i poslednji dokument se i dalje može obrisati uz eksplicitno upozorenje. |
| P2-06 | DELIMIČNO REŠENO | „Preskoči (podrazumevana podešavanja)“ + tooltip i toast upozorenje; nema blokirajuće potvrde/pregleda jer WebView2 test klikće `stSkip` direktno. |
| P2-07 | DELIMIČNO REŠENO | Validacija obaveznih polja i odluke je inline, sa fokusom i jasnim porukama; prošireni checklist/meko upozorenje pre izvoza nije dodato da se ne bi promenili postojeći izvozni testovi i golden izlazi. |
| P2-08 | DELIMIČNO REŠENO | Veći kontrast sekundarnog teksta i 11 px minimum za zaglavlja/badge; korisničko podešavanje veličine fonta nije uvedeno. |
| P2-09 | REŠENO | `F1`/`Ctrl+/` dijalog sa pretragom funkcija i prečica, kontekstualni saveti, footer i help akcije. |
| P2-10 | NIJE REŠENO | Nema dashboard statusa „poslednji spoljni backup“ niti redovnog podsećanja; postojeći backup tekst je samo blago pojednostavljen. |
| P2-11 | DELIMIČNO REŠENO | Pojednostavljeni neki tekstovi („Vrati podrazumevani logo“, „Kompletna baza i rezervne kopije“, hint potpisa); tehnički pojmovi u opisu IndexedDB/backup-a i dalje postoje. |
| P3-01 | NIJE REŠENO | Tri izgleda (Modern/Linear/Classic) nisu konsolidovana niti im je menjana funkcionalnost; van opsega bezbedne UX faze. |
| P3-02 | REŠENO | Toast na desktopu pomeren desno iznad statusne trake, dodat `role="status"`/`aria-live` i undo dugme; ne prekriva centralne akcije. |
| P3-03 | REŠENO | `.ac` ima ograničenu visinu (`min(250px,38vh)`) i sopstveni scroll, aktivna opcija se skroluje u vidno polje. |
| P3-04 | NIJE REŠENO | Statistika nema vremenski filter (mesec/kvartal/godina/sve); nije dirana da se ne bi menjali njeni postojeći prikazi i testovi. |

## 4. Mapiranje keyboard audita (`KEYBOARD-NAVIGATION-AUDIT.md`)

| ID | Status | Kratko obrazloženje / gde je rešeno |
|---|---|---|
| KB-P0-01 | REŠENO | `Esc` u prljavom NALOG-u otvara `#dLeave` (Sačuvaj/Odbaci/Otkaži), fokus na `Otkaži`; puna detekcija prljavštine u `ui/ux.js`. |
| KB-P0-02 | REŠENO | `Enter` na `×` otvara potvrdu, `Otkaži` je podrazumevani fokus, potvrda briše uz undo i pomera fokus na susedni thumbnail. |
| KB-P1-01 | REŠENO | `Dodaj fotografije` je pravo fokusabilno dugme `[data-ph-add]`; `Enter`/`Space` otvara file input. |
| KB-P1-02 | REŠENO | `Učitaj/Zameni potpis` je pravo dugme `[data-sigpick]` sa pridruženim skrivenim file inputom. |
| KB-P1-03 | REŠENO | Fokus se postavlja posle otvaranja dokumenta (`focusFirstFormField`), izmene naloga (`f_id_br`), čuvanja (red/ostaje u polju kod F2 NALOG), povratka na dashboard (poslednji/aktivni red ili pretraga), zatvaranja menija (`bDocType`/`bTplAll`). |
| KB-P1-04 | REŠENO | `Alt+1..6` rade i u poljima za unos; nasleđeni `Ctrl+Alt+1..6` ostaju zaštićeni u poljima zbog postojećih testova (dokumentovano u F1 pomoći). |
| KB-P1-05 | REŠENO | Autocomplete input uvek konzumira `Esc` (i sa praznom listom), zatvara listu i ostaje u polju; forma se ne napušta. |
| KB-P1-06 | REŠENO | Ista zaštita kao `Automatski tekst`: potvrda pre prepisivanja + undo toast. |
| KB-P1-07 | REŠENO | `Esc` u `#dPdfAll` zove `PA.close()` cleanup, resetuje `PA.run/finished/stop`, `GeneratorPDF.sink`, `__batchPdf` i vraća fokus. |
| KB-P1-08 | REŠENO | Standardizovan pattern pravo dugme + skriveni input za foto i potpis; više nema `<label>` sa `tabIndex=-1` kao jedinim okidačem. |
| KB-P1-09 | REŠENO | Destruktivne akcije (foto, nalog, dokument, serviser, potpis, šablon, napuštanje podešavanja) idu kroz dijalog sa fokusom na `Otkaži`; `window.confirm` fallback ostaje samo kada ga testovi eksplicitno zamene. Savetodavna „već postoji“ potvrda ostaje native iz kompatibilnosti. |
| KB-P2-01 | REŠENO | Skip link, roving `tabindex`, strelice/Home/End, `Enter`/`Space`, pretraga → prvi red; fokus posle akcija. |
| KB-P2-02 | REŠENO | `tabindex="-1"` na scroll panele, Tab/Shift+Tab kruženje unutar najgornjeg modala, eksplicitni početni fokus po dijalogu. |
| KB-P2-03 | REŠENO | Enter obrađuje samo tekstualna polja/textarea; `select`, checkbox, radio i date se ne preusmeravaju. |
| KB-P2-04 | REŠENO | Dokumenti i šabloni imaju strelice/Home/End, `Esc` vraća fokus na trigger; brisanje šablona je odvojeno fokusabilno dugme. |
| KB-P2-05 | REŠENO | Početni fokus u `#dOrder` je prva kartica dokumenta; toolbar akcija je u DOM-u posle kartica (vizuelno gore desno), brisanje je poslednje i odvojeno. |
| KB-P2-06 | DELIMIČNO REŠENO | Tabovi imaju `role=tab/tabpanel`, `aria-selected`, roving tabindex i strelice/Home/End; dodat filter pretrage za Dokumente; ako se pretraga ne koristi, Dokumenti i dalje imaju dug Tab niz (nema razdvajanja naprednih podešavanja). |
| KB-P2-07 | DELIMIČNO REŠENO | Fokus se vraća na prethodni element odmah posle `print()` i u `afterprint` cleanup-u; štampanje i dalje koristi skriveni iframe i sistemski print dijalog (nije prebačeno na direktan download). |
| KB-P2-08 | REŠENO | Thumbnail je dugme, `Enter`/`Space` otvara galeriju, strelice/Home/End menjaju fotografiju, `+/-/0` zoom, `Delete` briše, `Esc` vraća fokus na thumbnail. |
| KB-P2-09 | REŠENO | `aria-invalid`, `aria-describedby` ka `.ferr`, zbirni `role=alert`, `#toast` `role=status`/`aria-live`, svi dijaloci dobijaju `aria-labelledby`. |
| KB-P2-10 | REŠENO | `:focus-visible` na tekstualnim poljima ima 2 px outline + prsten (`ux.css`), uočljivo u svim temama/izgledima. |
| KB-P2-11 | REŠENO | F1/Ctrl+/ pregled svih prečica, footer i help akcije; `Alt+1..6` rade u poljima, `AltGr` (`Ctrl+Alt`) zaštita zadržana; `Ctrl+E` na dashboardu ne izvozi skriveni dokument. |
| KB-P3-01 | REŠENO | Fotografije imaju `aria-label` na otvaranju i brisanju; kamera/zoom/ord akcije imaju `title`/`aria-label`; tooltip labele za toolbar naloga. |
| KB-P3-02 | REŠENO | Autocomplete ima `role=combobox`, `aria-expanded`, `aria-controls`, `aria-activedescendant` i `role=listbox`/`option`, Home/End. |
| KB-P3-03 | REŠENO | `dialogReturnWatcher` dodeljuje `aria-labelledby` postojećim `h2` naslovima; svi dijaloci dobijaju smislen početni fokus (uključujući `dSetup` → naziv servisa). |
| KB-P3-04 | DELIMIČNO REŠENO | Dokumenti imaju filter tipa i pretragu, Podešavanja → Dokumenti pretragu i sklopljene grupe; `#dHist` i dalje može imati dugačak niz dugmadi kada ima mnogo zapisa. |
| KB-P3-05 | REŠENO | `#statBody`, `#mprev`, `#hl`, `#pv_list`, `#pa_log` imaju `tabindex="-1"`; fokusabilni sadržaj Forsira prvi smisleni element. |

## 5. Verifikacija

Sve komande su izvršene u `C:\Users\Mihic\Desktop\ekspertiza - work` (Node v26.15.0, Edge/Chromium kroz postojeći CDP harness).

| Komanda | Rezultat |
|---|---|
| `node --test tests/characterization/01-orders-numbering.test.mjs ... 06-phase1-architecture.test.mjs tests/phase3/shortcuts.test.mjs tests/ux/ux-regression.test.mjs` | **39/39 prošlo** (uključujući 30 karakterizacionih, 5 phase3 shortcuts i 4 nova UX testa) |
| `node --test tests/phase2/large-dataset.test.mjs tests/phase2/migrations.test.mjs tests/phase2/storage-integrity.test.mjs` | **9/9 prošlo**; ~6.000 naloga: dashboard 124.9 ms, historyAll 79.3 ms, pretraga 39.5 ms, autocomplete 156.9 ms, statistika 130.3 ms |
| `node --test tests/phase3/shortcuts.test.mjs` | **5/5 prošlo** (nasleđene prečice, tooltip-ovi, zaštita u poljima, Esc u dijalozima) |
| `node --test --test-concurrency=1 tests/phase4/camera-page.test.mjs` | **9/9 prošlo** (auto/manual delivery, 12MP original, atomic guard, retry idempotencija, NACK, suspend/resume, storage failure) |
| `node --test tests/ux/ux-regression.test.mjs` | **4/4 prošlo** (dashboard/F1, Enter/šabloni/Odluka, NALOG/bezbednost/Podešavanja, foto galerija/undo/originalni upload/dPdfAll/Camera neaktivna) |
| `node tests/golden/capture.mjs --verify` | **16/16 golden izlaza OK** (12 byte-exact, 4 canonicalized binary) — dokumenti, PDF/DOCX/XLSX/backup/štampa nepromenjeni |
| Ad-hoc CDP Camera UI scenario (mock backend, `ux-camera-ui.mjs` u temp-u) | prošlo: pill „Kamera: 1-24 · 0 foto“ → posle dostave „1 foto“; dijalog prikazuje Bridge/telefon/nalog/target/ACK; suspend → „pauzirana“ warn; refresh i Esc fokus |
| Ad-hoc CDP scenariji A–F (temp `ux-suite-1/2/3.mjs`) | prošlo: A tastatura-only novi nalog, B Ekspertiza polja/šabloni, C Opravdana odluka, D Servisni izveštaj, E izmena naloga mišem + preimenovanje, F fotografije; bez page izuzetaka |
| Responzivni pregled (CDP emulacija + screenshot-ovi) | 1920×1080, 1366×900, 1024×768, 800×600: nema horizontalnog prelivanja dokumenta/redova/statusbara; dashboard redovi čitki, forme i dijalog naloga/podešavanja u okviru viewport-a; screenshot-ovi u `%TEMP%\opencode\shots` |

Napomena o kompatibilnosti: svesno su zadržani tačni stringovi i semantika koje čuvaju postojeći testovi (npr. `#form .err` skup, „Dopunite označena polja (N).“, „Izaberite odluku o reklamaciji.“, `ordClose.title`, default sort `broj/-1`, prag autocomplete-a 3, `Ctrl+Alt` zaštita u poljima). Zbog toga su neke audit preporuke označene kao DELIMIČNO REŠENO umesto da rizikuju regresiju karakterizacije ili golden izlaza.

## 6. Ograničenja i preporučeni sledeći koraci (van ove faze)

1. P2-10: dashboard podsetnik/status poslednjeg spolja preuzetog backup-a (zahteva novi bezbedan UI ključ ili računanje bez kvarenja backup liste).
2. P3-04: vremenski filter statistike (mesec/kvartal/godina/sve) uz očuvanje podrazumevanog prikaza.
3. P1-05/P1-06: eksplicitno „Napravi još jedan“ za zauzet tip dokumenta i overflow meni za akcije naloga (uz ažuriranje karakterizacionih ugovora).
4. P2-04: dodatni panel istorije kupca u samoj formi i eventualno snižavanje praga predloga (uz izmenu karakterizacionog testa).
5. P3-01: konsolidacija izgleda (Modern/Linear/Classic) kao odvojena dizajn odluka.
6. Release: pre bilo kakvog izdanja obaviti odobreni commit/tag iz `-release` po `RELEASE-POLICY.md`; ovaj radni prostor nije release izvor i ništa ovde nije objavljeno.
