# Windows, DPI, startup i launcher audit — Ekspertiza v5.4.0

Dokazi: `EVIDENCE/screenshots/launcher-main-100.png`, `EVIDENCE/screenshots/probe-dashboard-*.png`, `EVIDENCE/audit-results.json`, `EVIDENCE/responsive-probe.json`, `EVIDENCE/offline-probe.json`, `launcher/*.cs`, `launcher/app.manifest`, `launcher/EkspertizaLauncher.exe.config`, `index.html`/`ux.css`/`style.css`, testovi `tests/phase3/launcher.test.mjs` (ciljanih 6/6 prošlo), `tests/phase3/shortcuts.test.mjs` (5/5), `tests/ux/ux-regression.test.mjs` (4/4).

## 1. Okruženje i šta je fizički testirano

- Windows 11 Pro 10.0.26300 x64, jedan ekran 1920×1080, scaling 100%.
- Fizički multi-monitor, mixed-DPI, 125%/150%/200% Windows scaling, promena DPI-ja u toku rada (prevlačenje između monitora), Windows High Contrast, touch/pen, pravi WebView2 prozor i pravi installer/update **NIJE TESTIRANO**.
- Urađene su: statička analiza koda, ciljani launcher testovi (GUI startup sa legacy konfiguracijom, ugrađeni PerMonitorV2 manifest i offline vendor assets, fresh-start auto-skip migracije, startup update u pozadini + failure + offline), CDP simulacija DPR 1/1.25/1.5/2 na 1366×768 i simulacija efektivnih CSS viewporta za high-DPI (911×512@150%, 960×540@200%, 1024×576@125%), screenshot launcher prozora na 100% (`996×939`).

## 2. Potvrđeni nalazi

### H-02 — `BackupSettingsDialog` izlazi van radne površine na 150%/200% DPI (HIGH)

**Status:** potvrđeno statički (kod + aritmetika); fizički 150%/200% **NIJE TESTIRANO**.
**Lokacija:** `launcher/LauncherApp.cs:1914-2057` (`BackupSettingsDialog`).

**Kod:**
- `FormBorderStyle = FixedDialog`, `MaximizeBox = false`, `MinimizeBox = false`;
- `ClientSize = new Size(640, 540)`;
- `AutoScaleDimensions = new SizeF(96F, 96F); AutoScaleMode = AutoScaleMode.Dpi;`
- kontrole su postavljene apsolutno (`lblTitle` y=18, kartica y=100 visina 304, dugmad `Cancel/Save` na y=478, visina 38 → donja ivica 516; prozor nema `AutoScroll`, `FitToWorkingArea`, `DpiChanged` niti skaliranje preko `UiDpi`).

**Očekivano:** Dijalog se uklapa u radnu površinu na svim podržanim DPI vrednostima, sa vidljivim i dohvatljivim dugmadima (ili ima skrol/resize).

**Stvarno (proračun):**
- 100%: 640×540 + naslovna traka ≈ 640×579 — uklapa se.
- 125%: WinForms `AutoScaleMode.Dpi` skalira na ~800×675 + okvir ≈ 800×714 — uklapa se u 1366×768 radnu površinu (~1366×728) samo ako je taskbar 40 px; ako je veći taskbar (48–60 px) ili je ekran 1280×720, donja ivica je na granici/van.
- 150%: ~960×810 + okvir ≈ 960×849; na 1366×768 radna površina je ~1366×728 → **~120 px van ekrana**; dugmad Save/Cancel su na y≈478×1.5 + okvir ≈ 717–774 → donji deo (uključujući deo dugmadi) je ispod radne površine, a prozor je fiksan i ne može da se skroluje niti smanji.
- 200%: ~1280×1080 + okvir ≥1080; na 1920×1080 radna površina ~1040 → donji deo van ekrana; na 1366×768 potpuno neupotrebljivo.
- `StartPosition = CenterParent`; Windows može prozor pomeriti nagore, ali time se gubi gornji deo (naslov/uvod), a dugmad i dalje mogu biti odsečena; nema skrola.

**Dokaz:** navedeni kod; nema screenshot-a dijaloga (nije otvaran u audit screenshot skriptu). Uporediti sa glavnim launcher prozorom koji ima `scrollHost.AutoScrollMinSize` i `FitToWorkingArea` (`LauncherApp.cs:468-640`, `403-426`) i sa WebView2 prozorom koji ima `FitToWorkingArea` + `DpiChanged`.

**Uticaj:** Na čestim Windows laptop konfiguracijama 1366×768@150%/125% i 1920×1080@150%/200% korisnik možda ne može mišem da dohvati „Sačuvaj“/„Otkaži“ u dijalogu za backup podešavanja. Keyboard prečice (Enter osim u TextBox-u, Esc) mogu da posluže kao zaobilaznica, ali to nije očigledno i u TextBox-u Enter ne čuva. Menja se i preglednost/čitljivost teksta ako je skaliranje neujednačeno sa ostalim launcher dijalozima.

**Predlog popravke (jedan od malih pristupa):**
1. Najmanji: konstruisati dijalog kroz `UiDpi.S(this, px)` skaliranje (kao glavni prozor) uz `AutoScaleMode = None` i postaviti `Bounds` u granice `Screen.FromControl(...).WorkingArea`; ako je potrebno, dodati `AutoScroll = true` i `AutoScrollMinSize` (sadržaj u panelu) ili dozvoliti `FormBorderStyle.Sizable` + `MaximizeBox`.
2. Alternativa: zadržati `AutoScaleMode.Dpi` ali na `Shown`/`Load` proveriti `Screen.FromControl(this).WorkingArea` i skalirati/smanjiti prozor ili uključiti `AutoScroll`; dodati `DpiChanged` handler.
3. Testirati na 125/150/200% i 1366×768 + 1920×1080 (fizički ili UI Automation screenshot na VM-u).

**Rizik popravke:** Nizak/srednji — potrebno uskladiti raspored kontrola (postojeći apsolutni `Bounds`); rizik da neka kontrola postane odsečena ako se samo skalira bez skrola. Proveriti i da `FolderBrowserDialog` ostane u vlasništvu dijaloga.

---

### M-02 (cross-ref) — Rok-badge u kartičnom layoutu na high-DPI efektivnim širinama (MEDIUM)

Detalji u `UI-UX-AUDIT.md` § M-02. Sa Windows/DPI aspekta: na 1366×768@150% (efektivno 911×512 CSS px) i 1920×1080@200% (960×540 CSS px) `@media(max-width:1100px)` prelazi na kartični layout, ali prva kolona `.o-st` je 34 px i `.bdg` se seče (`-180d` → `-1...`). Ovo je posledica DPI skaliranja koje smanjuje CSS viewport ispod 1100 px; popravka je CSS (`minmax(42–48px, auto)` za prvu kolonu u oba media bloka). Dokaz: `responsive-probe.json` `badges` i screenshotovi `probe-dashboard-1366x768@150_effective.png`, `probe-dashboard-1920x1080@200_effective.png`.

## 3. Provereno i ispravno

### 3.1 DPI manifest i .NET konfiguracija
- `launcher/app.manifest`: `<dpiAware>true/pm</dpiAware>` + `<dpiAwareness>PerMonitorV2</dpiAwareness>` + `longPathAware=true`.
- `launcher/EkspertizaLauncher.exe.config`: `DpiAwareness=PerMonitorV2`, `EnableWindowsFormsHighDpiAutoResizing=true`.
- Test „Phase 3 launcher UX: embedded PerMonitorV2 DPI manifest and offline vendor assets“ prošao (proverava ugrađeni manifest u EXE-u i vendored fajlove).
- Glavni launcher: `AutoScaleMode = None`, ručno skaliranje `UiDpi.S(this, px)`, `MinimumSize` skaliran, `InitializeDpi()+FitToWorkingArea()` na `Shown`, `DpiChanged` handler koji postavlja `MinimumSize`, `Bounds = e.SuggestedRectangle`, `LayoutUi`, `FitToWorkingArea`, `ApplyWindowTheme`.
- `FitToWorkingArea` (`LauncherApp.cs:403-426`) klampuje minimum na radnu površinu, računa `maxW/maxH = wa - S(40)`, centrira prozor; sadržaj je u `scrollHost` sa `AutoScrollMinSize`, pa i ako se prozor smanji na 150% visina, može da se skroluje.
- WebView2 forma (`WebView2Form.cs`): `ClientSize 1180×780`, `MinimumSize 720×520`, `AutoScaleMode.Dpi`, `Shown → FitToWorkingArea`, `DpiChanged → SuggestedRectangle + FitToWorkingArea` (minimum se klampuje na `WorkingArea` u `FitToWorkingArea` na linijama 294–305). Na 150% min 720×520 skalira na 1080×780, ali `FitToWorkingArea` ga klampuje na visinu radne površine (~728), pa prozor može da se smanji do radne površine.
- Launcher screenshot na 100%: `996×939` (uključuje okvir), sav sadržaj vidljiv, footer sa prečicama, bez sečenja; u 100% režimu nema problema.

### 3.2 Web aplikacija na high-DPI / malim CSS viewportima
- Simulirani efektivni viewporti: 911×512@1.5, 960×540@2, 1024×576@1.25 — **nema horizontalnog overflow-a** dokumenta ni offscreen interaktivnih elemenata; `dSet` i `dHist` se uklapaju (780×471, 720×471; 780×497, 720×497; 780×530, 720×530) sa internim skrolom.
- DPR 1/1.25/1.5/2 na 1366×768: layout stabilan, 0 offscreen, 1 clipped (Jelena Uzorak — M-01), 0 low contrast na skeniranim elementima.
- Kartični layout ispod 1100 px je čitljiv i dobro reorganizovan (korisnik, napon/model, serijski, datumi), osim M-02 badge-a. Statusna traka na 911 px prikazuje samo deo prečica (očekivano, responsive), a camera pill ostaje vidljiv.

### 3.3 Startup i update
- `OnShown` (`LauncherApp.cs:1337-1385`): start servera, timer za periodičnu proveru, `StartAppUi()` pa tek onda `CheckUpdatesAsync(true)` bez `await`; provera je u pozadini i ne blokira otvaranje aplikacije.
- Ciljani testovi (prošli):
  - „GUI startup with legacy AutoOpenBrowser=true starts server, creates shortcut and does not invoke browser“;
  - „fresh start auto-skips migration when no legacy browser data exists“;
  - „startup update: app opens immediately and update stages in background“;
  - „startup update failure: background check errors never block or replace the running app“;
  - „startup update offline: does not block, starts installed app with WebView2“;
  - „embedded PerMonitorV2 DPI manifest and offline vendor assets“.
- Auto-hide u tray na startu (`HideLauncherToTray(false)`) je namerno i pokriveno testom „Launcher tray: no-update startup hides to tray…“; traka/ikona fizički **NIJE TESTIRANO**.
- Desktop shortcut: kreira se na STA background thread-u u GUI modu da ne blokira kreiranje prozora (`Program.cs:81-105`); greška se loguje; postojeći shortcut se ne dira; testovi za shortcut (uključujući concurrent i missing icon) postoje u suite-u; fizički desktop/OneDrive/AV scenario **NIJE TESTIRANO**.
- Single-instance: named mutex `Local\EkspertizaLauncher.Phase3` (+ `--instance-id` za testove) i named-pipe IPC za aktivaciju postojećeg prozora; testovi u phase3/phase4 (nisu svi ponavljani u ovom audit prolazu).
- Server na fiksnom `127.0.0.1:<cfg.Port>` (default 8080); ako je port zauzet postojećim Ekspertiza serverom (npr. `x.bat`), launcher ne diže svoj server, backup API je unavailable i prikazuje upozorenje; ako je port zauzet nečim drugim, prikazuje grešku i ne menja port (čuva origin). Ovo je dobro za IndexedDB integritet.
- WebView2 UserDataFolder je `stateDir/WebView2`, a ako je stateDir unutar appRoot koristi `%LOCALAPPDATA%/EkspertizaLauncher/WebView2` da preživi update; dobro.

### 3.4 Migracija i startup
- `BuildAppUrl` (`LauncherApp.cs:1203-1225`) odlučuje da li ide na `ui/migration.html` na osnovu `migration.IsCompleted` i `HasLegacyBrowserData()`; ako nema legacy podataka, upisuje `completed.json` (auto-skip) — test prošao. Ograničenja detekcije: L-07 u `OFFLINE-MIGRATION-AUDIT.md`. Pravi redirect i prenos sa starog profila **NIJE TESTIRANO** jer stvarni profil nije diran.

## 4. GAUS / COM

U pregledanom kodu (`launcher/*.cs`, `js/*.js`, `ui/*.js`) **nema GAUS/COM integracije** (nema `ComImport`, `ProgID`, GAUS servisa, COM objekata). Predmet je **NIJE TESTIRANO / N/A** — nema šta da se testira u ovoj verziji.

## 5. Preporuke i fizička verifikacija

1. **P1:** Popraviti H-02 (`BackupSettingsDialog`) i M-02 (CSS badge).
2. **P2:** Fizički testirati na VM/hardveru: 125%, 150%, 200% na 1366×768 i 1920×1080; multi-monitor mixed DPI prevlačenje launcher i WebView2 prozora; `BackupSettingsDialog`; tray; desktop shortcut sa OneDrive; WebView2 runtime missing; update instalacija/rollback; hladan start merenje do WebView2 prozora.
3. Dodati automatski test za `BackupSettingsDialog` bounds u odnosu na `WorkingArea` pri različitim DPI (može biti unit test izračuna ili screenshot na VM-u).
4. U `FitToWorkingArea` za glavni launcher već postoji scroll; razmotriti isti obrazac za sve dijaloge (uključujući `BackupSettingsDialog`).
5. Startup update: trenutno dobro; zadržati da ne blokira i da greške idu samo u log/status. Ne uvoditi modalne dijaloge za automatsku proveru.
