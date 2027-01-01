# Ekspertiza v5.4.0 — UI/UX, QA, Windows, performanse, integritet podataka i pristupačnost — izvršni rezime

Datum audita: 2027-01-01 (radna kopija `C:\Users\Mihic\Desktop\ekspertiza - work`, tag `v5.4.0` + prethodno postojeće necommitovane izmene u worktree-ju)
Režim: **samo audit** — nije menjan nijedan produkcijski fajl, verzija, git istorija, instalacija, `-release`, `Ekspertiza-Install`, `ekspertiza` (legacy), Camera Bridge niti stvarni korisnički podaci. Svi novi artefakti su isključivo u `docs/audits/v5.4.0-ui-ux/`.

## 1. Obim i metod

- Pregledan je kompletan launcher (WinForms GUI, DPI, startup/update, migracija, backup dijalog) i web aplikacija (svi ekrani, svih 13 `<dialog>` dijaloga, svih 5 tipova dokumenata, podešavanja, fotografije, istorija, statistika, arhiva, backup/restore, offline/SW).
- Napravljeno je 30 audit screenshotova (`EVIDENCE/screenshots/`) i dodatna 3 screenshot-a za efektivne high-DPI viewporte.
- Izmereni su layout/overflow/dijalozi/fokus/targeti/kontrast (`EVIDENCE/audit-results.json`, `EVIDENCE/responsive-probe.json`), performanse (`EVIDENCE/benchmark-results.*`, `EVIDENCE/scale-*-probe.json`), ponašanje pri simuliranom kvotu upisa (`EVIDENCE/functional-probe.json`) i offline resursi (`EVIDENCE/offline-probe.json`).
- Pokrenuto je 60 automatizovanih testova u okviru audita: characterization 01–06 (30), phase2 storage-integrity + migrations (8), phase2 large-dataset (1), phase5 p3 rollover (2), p4 restore (4), UX regression (4), shortcuts (5), ciljani launcher testovi (6) — **svih 60 prošlo**.
- GAUS / COM integracija: **nije prisutna u kodu** (nije nađen nijedan COM/GAUS servis ni u launcheru ni u web aplikaciji; jedini pomen je tekstualni naziv uređaja „GAUS HIGH RATE DISCHARGE TESTER“ u `data/dokument_tekstovi.js`); nije bilo predmeta testiranja.
- Fizički multi-monitor i Windows scaling 125/150/200% na realnom ekranu **NIJE TESTIRANO** (okruženje: jedan 1920×1080 ekran, 100%). Umesto toga urađene su statičke provere koda i CDP simulacije DPR-a i efektivnih CSS viewporta (`911×512@150%`, `960×540@200%`, `1024×576@125%`).
- Stvarni legacy browser profil (postojeći Brave IndexedDB `127.0.0.1:8080`) **nije diran ni čitan**. Migracija je proveravana čitanjem koda i testom auto-skip-a na izolovanom profilu; pravi prenos podataka iz starog profila **NIJE TESTIRANO**.
- Detaljna metodologija i ograničenja su u svakom pojedinačnom izveštaju; svi dokazi su u `EVIDENCE/`.

## 2. Ukupna ocena

Aplikacija je u osnovi funkcionalna, vizuelno čista i dobro pokrivena testovima za normalne tokove. Nisu nađeni CRITICAL defekti (nema potvrđenog totalnog gubitka baze, korupcije backup-a ni bezbednosnog proboja). Postoje **2 HIGH**, **4 MEDIUM**, **7 LOW**, **1 COSMETIC** nalaz i **1 SUSPICION** (rizik, nije potvrđen kao defekt).

| ID | Severity | Status | Kratak opis | Dokument |
|---|---|---|---|---|
| H-01 | HIGH | Potvrđeno (repro) | „Fire-and-forget“ lokalni upisi: UI prikazuje uspeh iako IndexedDB upis padne (podešavanja, preuzimanje, zatvaranje naloga, brisanje iz istorije, setup, serviser; takođe izvoz/„Sačuvaj“ ne čekaju upis istorije) | `DATA-INTEGRITY-AUDIT.md`, `FUNCTIONAL-BUGS.md` |
| H-02 | HIGH | Potvrđeno statički (fizički DPI NIJE TESTIRANO) | `BackupSettingsDialog` je fiksni 640×540 sa `AutoScaleMode.Dpi`; na 150%/200% prelazi radnu površinu, dugmad Save/Cancel van ekrana, bez skrola | `WINDOWS-DPI-STARTUP-AUDIT.md` |
| M-01 | MEDIUM | Potvrđeno | Dashboard seče imena/telefone/model na 1280×720 (10 redova) i 1366×768 (najduže ime); `o-n`/`o-m` nemaju tooltip | `UI-UX-AUDIT.md` |
| M-02 | MEDIUM | Potvrđeno | U kartičnom layout-u ≤1100 CSS px (npr. 1366×768@150% → 911×512, 1920×1080@200% → 960×540) rok-badge se seče: `-180d` → `-1...` (scrollWidth 40–42 vs 34) | `UI-UX-AUDIT.md`, `WINDOWS-DPI-STARTUP-AUDIT.md` |
| M-03 | MEDIUM | Potvrđeno | Statusna traka prikazuje „Arhiva: 16 naloga“ iako postoji 12 naloga (16 je broj dokumenata/snapshotova) | `FUNCTIONAL-BUGS.md` |
| M-04 | MEDIUM | Potvrđeno | Nedostaju programske labele na delu polja: dinamički unos imena servisera, `#pv_new`, `#pv_q`, `#t_h/#t_m/#t_s`; radio grupa odluke nema pristupačno ime | `ACCESSIBILITY-AUDIT.md` |
| L-01 | LOW | Potvrđeno | Kontrast: `.pri:hover` beli tekst na `#3b74f0` = 4.25:1 (ispod 4.5); dark `--m2` na `--c` = 4.50:1 (granično) | `ACCESSIBILITY-AUDIT.md` |
| L-02 | LOW | Potvrđeno | Kamera-status dugme je visine 22 px (ispod 24 px); checkbox kvadratići 16 px (unutar veće label klik-površine — verovatno prolazi spacing izuzetak) | `ACCESSIBILITY-AUDIT.md` |
| L-03 | LOW | Potvrđeno | Nekonzistentni destruktivni dijalog: deo tokova koristi native `confirm()` (restore backup-a, brisanje arhive, duplikat dokumenta), većina custom `dConfirm` | `UI-UX-AUDIT.md`, `WORKFLOW-AUDIT.md` |
| L-04 | LOW | Potvrđeno | Dva puta za novi nalog: `Alt+N` (custom leave dijalog) vs `Ctrl+Alt+N` (native confirm, drugačiji tok) | `UI-UX-AUDIT.md`, `WORKFLOW-AUDIT.md` |
| L-05 | LOW | Potvrđeno | „Zatvori nalog bez dokumenta“ deluje odmah, bez potvrde, bez undo i bez toast potvrde | `UI-UX-AUDIT.md`, `FUNCTIONAL-BUGS.md` |
| L-06 | LOW | Potvrđeno (sintetički stres) | Istorija renderuje sve dokumente iz prvih 60 grupa; patološki oblik 50.000 dokumenata na 12 naloga = 30 s otvaranje; realan 50.000/12.500 = 220 ms | `PERFORMANCE-AUDIT.md` |
| L-07 | LOW | Potvrđeno ograničenje | Migracija se detektuje samo za konfigurisani port i 4 Chromium browsera/Default/Profile*; prvo pokretanje bez detekcije trajno upisuje `completed.json`, pa kasnija legacy baza ili drugi port neće pokrenuti migraciju | `OFFLINE-MIGRATION-AUDIT.md` |
| C-01 | COSMETIC | Potvrđeno | `<title>BATTERY SERVIS</title>` umesto Ekspertiza; mešana upotreba dijakritika u novijim stringovima | `UI-UX-AUDIT.md` |
| S-01 | SUSPICION | Nije potvrđen defekt | Ručne fotografije se čuvaju kao originalni base64 bez ograničenja veličine/kompresije; rizik kvote/memorije pri mnogo velikih slika | `DATA-INTEGRITY-AUDIT.md` |

## 3. Potvrđeno dobro (ne menjati bez potrebe)

- Nema horizontalnog overflow-a na 1280×720, 1366×768, 1600×900, 1920×1080, 2560×1440; dijalozi `dSet`/`dHist` se uklapaju u 1366×768, 1280×720 i efektivne high-DPI viewporte (911×512, 960×540, 1024×576), uz interni skrol i sticky footer.
- Tastatura: focus trap i vraćanje fokusa u dijalozima, roving focus na dashboardu, `Esc`, `Enter`/`Shift+Enter`, `F1/F2`, prečice — 5/5 shortcut i 4/4 UX testa prošlo; `dSetup` se ne može slučajno zatvoriti na `Esc`.
- Validacija: sumarni `role=alert` + inline poruke + `aria-invalid` + `aria-describedby` + fokus na prvo polje; NALOG validacija i čuvanje sa ispravnim `await`/rollback-om (phase2 test).
- Offline: `sw.js` keš sadrži 82/82 postojećih asseta; 0 eksternih mrežnih zahteva; vendored `docx`, `FileSaver`, `XLSX` su lokalni, u kešu i učitani (`offline-probe.json`).
- Performanse na realnim veličinama su dobre: 12 naloga hladan start ~218–377 ms; 1.000 naloga ~615 ms; 10.000 naloga ~1,94 s hladan (7 long task-ova, max 325 ms); realan 50.000 dokumenata / 12.500 naloga ~1,58 s, otvaranje istorije 220 ms, pretraga 56 ms (`benchmark-results.*`, `scale-realistic-probe.json`).
- DPI manifest (`PerMonitorV2`) i .NET config su ugrađeni; glavni launcher prozor ima `FitToWorkingArea`, `DpiChanged` i skrolabilan sadržaj; WebView2 forma ima `FitToWorkingArea` i `DpiChanged`; efektivni high-DPI CSS viewporti nemaju horizontalni overflow (osim M-02 badge).
- Startup update check je u pozadini i ne blokira prikaz aplikacije (3 ciljana testa prošla: app se otvara odmah, greška ne blokira, offline start WebView2 radi); auto-skip migracije na svežem profilu bez legacy podataka radi (test prošao).
- Backup/restore: atomični upisi, safety backup pre restore-a, provera SHA-256, rollback, journal recovery, `.ekpz` i legacy v5 JSON restore — phase5 p4 (4/4) i phase2 (ukupno 38/38 u ovom prolazu) prošli; bezbednosni testovi arhive/restore postoje u suite-u.

## 4. Prioriteti

- **P0 (odmah, pre sledećeg izdanja):** H-01 — otkloniti lažni uspeh pri neuspelom upisu i neusklađeno čekanje upisa (uključujući `exportDoc`/`#bSnap`), dodati regresione testove sa simuliranim `QuotaExceededError` za sve pogođene tokove.
- **P1 (sledeći patch):** H-02 DPI backup dijalog; M-01/M-02 truncation i badge na 1280/1366 i high-DPI; M-03 status count; M-04 accessibility labele; L-01/L-02 kontrast i target; L-03/L-04/L-05 konzistentnost potvrda i shortcut-a.
- **P2 (backlog/hardening):** L-06 cap/virtualizacija istorije; L-07 migracija (ručno ponovno pokretanje / detekcija drugih portova); S-01 politika veličine fotografija; C-01 naslov/dijakritike; proširenje test pokrivenosti iz `TEST-COVERAGE-GAPS.md`; fizička DPI/multi-monitor/čitač ekrana/print/WebView2/installer verifikacija.

## 5. Odgovori na 10 pitanja

1. **Da li je UI konzistentan i upotrebljiv na svim ekranima i dijalozima?** Uglavnom da: jedinstven dizajn, teme (light/dark/linear), jasna hijerarhija, sticky akcije u dijalozima i bez horizontalnog overflow-a. Nedostaci: M-01/M-02 sečenje teksta i rok-badge-a na manjim/scale-ovanim prikazima, L-03/L-04/L-05 nekonzistentne potvrde i shortcut tok, C-01 sitni brending.
2. **Da li su glavni radni tokovi funkcionalno ispravni?** Da u normalnim uslovima: NALOG → dokumenti → izvoz → istorija → backup/restore → arhiva; svih 60 testova i ručni pregled 5 tipova dokumenata i 13 dijaloga potvrđuju tokove. Izuzetak je ponašanje pri neuspelom upisu (H-01) i pogrešan broj u statusnoj traci (M-03).
3. **Da li su podaci, fotografije i backup/restore zaštićeni od gubitka?** Arhitektonski da (atomika, rollback, safety backup, SHA-256, journal), ali H-01 znači da kod kvota/I/O grešaka deo izmena (podešavanja, preuzimanje, zatvaranje naloga, brisanje iz istorije, setup) može biti tiho izgubljen uz lažnu poruku o uspehu. S-01 je rizik za velike fotografije. Pravi restore na korisničkim podacima nije izvršen (`NIJE TESTIRANO`).
4. **Da li je Windows integracija ispravna?** Kod i testovi podržavaju launcher, single-instance, tray, shortcut, WebView2, fallback browser i background update. Fizički installer/update/rollback na čistoj mašini, tray ponašanje i desktop shortcut sa OneDrive redirekcijom **NIJE TESTIRANO** u ovom auditu.
5. **Da li DPI skaliranje i rezolucije rade bez problema?** CSS deo je responsive i bez horizontalnog overflow-a i na efektivnim high-DPI viewportima, ali M-02 seče rok-badge; launcher `BackupSettingsDialog` (H-02) na 150%/200% izlazi van ekrana. Fizički 125/150/200% i mixed-DPI multi-monitor **NIJE TESTIRANO**.
6. **Da li aplikacija radi offline i da li je migracija pouzdana?** Offline keš je kompletan (82/82 asseta, 0 eksternih zahteva, vendor biblioteke lokalne). Migracioni API je dobro dizajniran (read-only izvor, token, SHA-256, rollback, empty-target guard) i svež start bez legacy podataka se ispravno preskače; pravi prenos iz starog profila **NIJE TESTIRANO**, a detekcija ima ograničenja L-07.
7. **Da li je performansa prihvatljiva?** Da za realne veličine: 10.000 naloga hladno ~1,94 s; 50.000 dokumenata / 12.500 naloga ~1,58 s; istorija 220 ms; pretraga 56 ms. Hladni 10k ima 7 long task-ova (max 325 ms) i patološki oblik mnogo dokumenata po jednom nalogu može blokirati istoriju (L-06).
8. **Da li je pristupačnost zadovoljavajuća?** Veliki deo jeste (tastatura, fokus, focus-visible, aria-live, error summary, reduced-motion, labele većine polja). Nisu: M-04 nedostajuće programske labele, L-01 granični kontrast, L-02 mali target; pravi čitač ekrana (NVDA/Narrator) **NIJE TESTIRANO**.
9. **Da li su dokumenti/PDF/Word/Excel ispravni?** Validacija, generisanje i golden testovi (DOCX/XLSX/print HTML/batch vektorski PDF) prolaze; 14/14 PDF u batch testu. Stvarni „Sačuvaj kao PDF“ iz Windows print dijaloga i vizuelna provera PDF-a **NIJE TESTIRANO** (benchmark stubuje `print`).
10. **Koji su glavni rizici i šta nije testirano?** Glavni rizici: H-01 (tihi gubitak izmena pri grešci upisa), H-02 (DPI backup dijalog), M-01/M-02 (čitljivost na malim/skaliranim ekranima), M-04/L-01/L-02 (pristupačnost). Nije testirano: fizički DPI 125/150/200% i multi-monitor, GAUS (nema ga), prava migracija starog profila, realni print-to-PDF, mail klijent, instalacija/update na čistoj mašini, čitač ekrana, realni kvar diska/kvote. Vidi `TEST-COVERAGE-GAPS.md`.
