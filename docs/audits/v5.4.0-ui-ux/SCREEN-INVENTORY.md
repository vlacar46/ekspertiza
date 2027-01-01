# Inventar ekrana, dijaloga i stanja — Ekspertiza v5.4.0

Ovaj dokument popisuje sve ekrane, sekcije, dijaloge i prozore koji su pregledani u auditu, sa načinom otvaranja i dokazom (screenshot / kod). Screenshotovi su u `EVIDENCE/screenshots/`, metrike u `EVIDENCE/audit-results.json` i `EVIDENCE/responsive-probe.json`.

## 1. Web aplikacija (`index.html`)

### 1.1 Pregled (view `dash`)

| # | Ekran / sekcija | Kako se otvara | Dokaz |
|---|---|---|---|
| 1 | Splash ekran (`#splash`) | Pri pokretanju aplikacije | Kod: `index.html:19`, `js/app.js`; nije zasebno slikan |
| 2 | Radni nalozi — header + akcije (`ARHIVA`, `Excel`, `+ Novi nalog`) | Podrazumevani ekran | `dashboard-1366x768.png`, `dashboard-1280x720.png`, `dashboard-1920x1080.png`, `dashboard-2560x1440.png` |
| 3 | Bento pregled (`#dBento`, Linear izgled) | Izgled „Linear“ | `dashboard-linear-1366x768.png` |
| 4 | Nedavno otvoreni (`#dRecent`) | Posle otvaranja naloga | `dialog-nalog-1366x768.png` (iza dijaloga), kod `ui/dashboard.js:97` |
| 5 | Pretraga, filteri, sortiranje, napredni filteri (`#dq`, `#dFilters`, `#dAdv`) | Dashboard | `dashboard-1366x768.png`, `dashboard-1280x720.png`; sadržaj `#dAdv` u kodu `index.html:94-101` |
| 6 | Lista naloga: otvoreni / završeni, kartični layout ≤1100 px | Dashboard | `dashboard-1366x768.png`, `dashboard-1280x720.png`, `probe-dashboard-1366x768@150_effective.png`, `probe-dashboard-1920x1080@200_effective.png` |
| 7 | Prazno stanje („Još nema radnih naloga…“) | Prazna baza | `first-start-setup-1366x768.png` (iza setup dijaloga) |
| 8 | Statusna traka + Camera status pill + prečice | Uvek na dashboardu/forminama | `dashboard-1366x768.png`, `form-ekspertiza-1366x768.png` |
| 9 | Teme: light / dark / Linear (i Classic u kodu) | Podešavanja → Izgled | `dashboard-dark-1366x768.png`, `dashboard-linear-1366x768.png` |
| 10 | DPR / skaliranje: DPR 100/125/150/200% i efektivni high-DPI CSS viewporti | Simulacija | `dashboard-1366x768-dpr150.png`, `probe-dashboard-*.png`, `audit-results.json` `dpr`, `responsive-probe.json` |

### 1.2 Forma / obrada dokumenta (view `form`, `#layer`)

| # | Ekran / sekcija | Kako se otvara | Dokaz |
|---|---|---|---|
| 11 | Command bar (tip dokumenta, Sačuvaj, Obaveštenje kupcu, Word, Izvezi PDF / Sačuvaj nalog) | Forma | svi `form-*.png` screenshotovi |
| 12 | Bočna navigacija sekcija (Predmet, Testiranje, Elektrolit, Revers, Nalaz/Odluka, Fotografije) + Dokumenti/Statistika/Podešavanja/Serviser | Forma | `form-ekspertiza-1366x768.png`, `form-revers-1366x768.png` |
| 13 | Predmet (osnovni podaci naloga + validacija) | `Novi nalog` / `Izmeni nalog` / dokument | `form-nalog-1366x768.png`, `form-nalog-validation-1366x768.png` |
| 14 | Testiranje — režimi `Opterećenje`, `Kapacitet`, `Opterećenje + Kapacitet`, `Bez testa`; Dopuna, Opterećenje, Kapacitet C20, `+ Težina` (masa) | Forma dokumenta | `form-ekspertiza-1366x768.png`, `form-opravdana-1366x768.png` |
| 15 | Elektrolit (fold; gustine/boje; sakriven za AGM/GEL) | Forma EKSPERTIZA/OPRAVDANA | `form-ekspertiza-1366x768.png` (sažeto), `form-opravdana-1366x768.png` (AGM) |
| 16 | Revers (komentar, zamenski akumulator, provera auta, tekst saglasnosti) | Dokument REVERS | `form-revers-1366x768.png` |
| 17 | Nalaz — Ekspertiza (preporuka, mišljenje, zaključak, oštećenja) | Dokument EKSPERTIZA | `form-ekspertiza-1366x768.png` |
| 18 | Nalaz — Opravdana reklamacija (radio odluka, komentar) | Dokument OPRAVDANA | `form-opravdana-1366x768.png` |
| 19 | Servisni izveštaj | Dokument SERVISNI IZVEŠTAJ | `form-servisni-1366x768.png` |
| 20 | Fotografije (drop zona, thumbnail-i, kamera napomena) | Sekcija Fotografije | `form-ekspertiza-1366x768.png` (donji deo), `dialog-fotografija-1366x768.png` |
| 21 | Side panel „Provere“ i „Eksploatacija“ (+ checkbox „Prikaži na dokumentu“) | Forma EKSPERTIZA/OPRAVDANA | `form-ekspertiza-1366x768.png`, `form-opravdana-1366x768.png` |
| 22 | Validaciono stanje forme (sumarni alert + inline greške + fokus) | Prazan `Sačuvaj nalog` | `form-nalog-validation-1366x768.png` |

### 1.3 Dijalozi (13 `<dialog>` elemenata u `index.html`)

| # | Dialog ID | Svrha | Kako se otvara | Dokaz |
|---|---|---|---|---|
| 23 | `dSet` (6 tabova: Servis, Dokumenti, Prodavci, Granice, Izgled, Podaci) | Podešavanja servisa, potpisi, logo, tekstovi, prodavci, granice, tema/izgled, PDF izvoz, backup/restore, uvoz/izvoz podešavanja | `Podešavanja` / `Ctrl+Alt+O` / `F2` | `dialog-podesavanja-servis-1366x768.png`, `dialog-podesavanja-dokumenti-1366x768.png`, `dialog-podesavanja-prodavci-1366x768.png`, `dialog-podesavanja-granice-1366x768.png`, `dialog-podesavanja-izgled-1366x768.png`, `dialog-podesavanja-podaci-1366x768.png`, `dialog-podesavanja-podaci-1280x720.png` |
| 24 | `dPdfAll` | Napredak masovnog izvoza svih PDF-ova | Podešavanja → Podaci → „Izvezi sve PDF-ove“ | Kod `index.html:267`, test `phase5`/characterization (nije slikan tokom rada) |
| 25 | `dArchive` | Godišnja arhiva: izbor godine, retention, plan, lista, restore/export/delete | `ARHIVA` | `dialog-arhiva-1366x768.png` |
| 26 | `dHelp` | Pomoć i pretraga prečica | `F1` / `Ctrl+/` | `dialog-pomoc-1366x768.png` |
| 27 | `dLeave` | Zaštita nes sačuvanog NALOG-a (Sačuvaj / Odbaci / Otkaži) | Napuštanje prljave NALOG forme | Kod `index.html:288-292`, `ui/ux.js:160-190`; UX test |
| 28 | `dConfirm` | Custom potvrda destruktivnih akcija | Brisanje naloga/fotografije/potpisa/servisera/dokumenta | Kod `index.html:294-298`, `ui/ux.js:116-159`; UX test |
| 29 | `dCamera` | Camera status / osvežavanje prenosa | Klik na status pill „Kamera“ | `dialog-kamera-1366x768.png` |
| 30 | `dPhotoView` | Galerija fotografije (zoom, lista, brisanje) | Klik na thumbnail | `dialog-fotografija-1366x768.png` |
| 31 | `dSetup` | First-run čarobnjak (2 koraka: servis, serviseri/potpisi) | Prvo pokretanje bez podešavanja | `first-start-setup-1366x768.png` |
| 32 | `dStat` | Statistika (KPI, ishodi, modeli, …) | `Statistika` | `dialog-statistika-1366x768.png` |
| 33 | `dHist` | Dokumenti / arhiva sa pretragom i filterom tipa | `Dokumenti` / `Ctrl+Alt+H` | `dialog-dokumenti-1366x768.png` |
| 34 | `dOrder` | Izbor naloga / izbor dokumenta / preuzimanje / akcije naloga | Klik na red naloga | `dialog-nalog-1366x768.png` |
| 35 | `dMail` | Obaveštenje kupcu (izbor ishoda, preview, kopiraj/otvori mejl) | `Obaveštenje kupcu` | `dialog-mail-1366x768.png` |

Napomena: `ui/ux.js` na startu automatski dodaje `aria-labelledby` na dijaloge koji ga nemaju (preko prvog `<h2>`), pa `dSet`, `dSetup`, `dHist`, `dOrder`, `dMail` dobijaju programsko ime dijaloga iako ga u statičkom HTML-u nemaju.

### 1.4 Ostale stranice u web root-u

| # | Stranica | Svrha | Dokaz |
|---|---|---|---|
| 36 | `ui/migration.html` — stanje bez sesije | Prikazuje „Otvorite je iz Ekspertize“ ako nema tokena | `migration-page-1366x768.png` |
| 37 | `ui/migration.html` — source režim (izvor u starom pregledaču) | Read-only čitanje stare `ekspertiza-v5` baze, prikaz sažetka, upload | Kod `ui/migration.js:150-179`; nije slikano (zahteva stari profil) |
| 38 | `ui/migration.html` — target režim | Čekanje na izvor, uvoz uz SHA-256 proveru, oporavak prekinutog prenosa, skip | Kod `ui/migration.js:181-280`; `first-start`/migration test auto-skip; pravi prenos **NIJE TESTIRANO** |
| 39 | `tests/bench/benchmark.html` (ne-produkcijski) | Benchmark stranica (nije deo korisničkog UI-ja) | Nije deo ovog UI audita |

## 2. Windows launcher (WinForms)

| # | Prozor / stanje | Svrha | Dokaz |
|---|---|---|---|
| 40 | Glavni launcher prozor — svetla tema | Status servera/aplikacije/kamere/backup-a, update kartica, backup kartica | `launcher-main-100.png` (996×939 @ 100%) |
| 41 | Glavni launcher prozor — tamna tema | Isti sadržaj u dark temi | Kod `LauncherTheme.ApplyWindowTheme`, `--launcher-theme`; nije slikan zasebno |
| 42 | Glavni prozor u uskom/scale-ovanom režimu | `scrollHost` + `AutoScrollMinSize`, wrap dugmadi | Kod `LauncherApp.cs:468-640`; fizički DPI **NIJE TESTIRANO** |
| 43 | Tray ikona i meni (Otvori aplikaciju, Prikaži launcher, Izlaz) | Kad je launcher sakriven u tray | Kod `LauncherApp.cs:657-765`; test „Launcher tray“; fizički tray **NIJE TESTIRANO** |
| 44 | `BackupSettingsDialog` | Uključi auto backup, folder, broj kopija, fotografije, rotacija (v5.4 .ekpz tekst) | Kod `LauncherApp.cs:1914-2057`; nije slikan; high-DPI defekt H-02 |
| 45 | WebView2 prozor aplikacije (`WebView2Form`) | Hostuje web aplikaciju na `127.0.0.1:8080` | Efektivni high-DPI viewporti testirani u browseru; pravi WebView2 prozor **NIJE TESTIRANO** u ovom auditu |
| 46 | Fallback na podrazumevani pregledač | Kad WebView2 runtime nije dostupan ili `--external-browser` / postojeći server | Kod `LauncherApp.cs:1248-1279`; testovi za missing runtime / legacy browser |
| 47 | Windows `MessageBox` dijalozi | Greške, potvrda ulaska u restore, upozorenja pri update-u | Kod `LauncherApp.cs:1874-1883`; fizički dijalozi nisu snimljeni (test `--test-suppress-dialogs`) |
| 48 | Update tok (provera, preuzimanje, odlaganje, instalacija, rollback) | Launcher kartica „Aplikacija i ažuriranje“ | Kod `LauncherApp.cs:1559-1625`; testovi u `tests/phase3/launcher.test.mjs`; ručni GUI update na realnom izvoru **NIJE TESTIRANO** |
| 49 | Migracioni redirect | Ako postoji legacy browser data → `ui/migration.html#target=...` | Kod `LauncherApp.cs:1203-1225`; test auto-skip-a; pravi redirect sa starim profilom **NIJE TESTIRANO** |
| 50 | GAUS / COM ekran ili integracija | — | **Ne postoji integracija** u kodu (samo tekstualni pomen uređaja u `data/dokument_tekstovi.js`); predmet nije primenljiv (**NIJE TESTIRANO / N/A**) |
