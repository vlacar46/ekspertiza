# UI/UX popravke (M-01, M-02, M-03, L-03, L-04, L-05)

Status: sve **Resolved**.
Dokazi: `EVIDENCE/verify-ui-probe.json`, `EVIDENCE/verify-ui-probe.mjs`, `EVIDENCE/responsive-probe.json`, `EVIDENCE/screenshots/after-*.png`, `EVIDENCE/test-core-after.txt`, `EVIDENCE/test-rerun-after.txt`.

## M-01 - Dashboard seckanje imena/telefona/modela

Problem: na 1280x720 i 1366x768 kolone `o-n` i `o-m` su sekle tekst, a nije bilo tooltip-a.

Popravka:
- `ux.css`: desktop grid je promenjen u `40px 48px minmax(0,2fr) 84px minmax(0,.7fr) minmax(0,1.05fr) 62px 62px 96px; gap: 4px` (i usklađene kartične kolone `48px`); kolone dobijaju više prostora za tekst, a uže za badge/status.
- `ui/dashboard.js`: `orderRow` postavlja `title` na `.o-n`, `.o-m` i `.o-s` (pun tekst klijenta/telefona, modela i serijskog broja).
- `.hmore` stil dodat za „Prikaži još” u istoriji.

Rezultat (`verify-ui-probe.json`): na 1280x720, 1366x768, 1366x768@150% (911x512), 1920x1080@200% (960x540), 1280x720@125% (1024x576) i 1920x1080@100%: `clippedCells=[]` (0), `offscreen=[]` (0), `rowTitles=true`; dokument `scrollWidth == clientWidth`.

## M-02 - Rok badge sečen na karticnom layout-u

Problem: u karticnom layout-u ≤1100 CSS px (`-180d`, `-344d`) badge je bio širi od 40 px ćelije.

Popravka:
- `style.css`: `.ord .bdg.b-act { padding: 0 4px; min-width: 26px; text-align: center }` (ranije 6 px padding).
- `ux.css`: kolona statusa u kartičnom grid-u je 48px (dovoljno za `-344d`).

Rezultat: `badgeClippedCount=0` za sve navedene viewporte (uključujući efektivne high-DPI), `statusOverflow=false`.
Screenshot-ovi: `EVIDENCE/screenshots/after-dashboard-1280x720-100.png`, `...1366x768-100.png`, `...1366x768-150-effective.png`, `...1920x1080-200-effective.png`.

## M-03 - Pogrešan broj naloga u statusnoj traci

Problem: `Arhiva: 16 naloga` je zapravo bio broj dokumenata/snapshotova (fixture ima 12 naloga, 16 dokumenata).

Popravka:
- `storage/local-store.js`: `archiveEntityCounts()` računa `orders` kao uniju različitih ključeva iz `istorija_ekspertiza`, `nalozi`, `nalozi_zatvoreni` i `preuzimanje`, a `documents = istorija.length`; kešira rezultat po referencama ulaza.
- `ui/ux.js`: statusna traka prikazuje `Arhiva: X naloga · Y dok.`.
- `storage/backups.js`: `bkInfo` prikazuje `Arhiva: X naloga · Y dokumenata · Z fotografija · N automatskih kopija...`.
- `ui/form.js` fallback takođe koristi `archiveEntityCounts()`.

Rezultat na small fixture-u: status `Arhiva: 12 naloga · 16 dok.`, Podešavanja `Arhiva: 12 naloga · 16 dokumenata · 2 fotografija · 1 automatskih kopija...`. Test pokriva i praznu bazu (0/0), 3 dokumenta na 1 nalogu, 2 naloga sa 3 dokumenta, 3 naloga bez dokumenata i 5 dokumenata na 2 naloga.

## L-03 - Konzistentne potvrde destruktivnih akcija

Problem: deo tokova (restore backup-a, brisanje arhive, duplikat dokumenta) koristio je native `confirm()`, većina custom `dConfirm`.

Popravka:
- `ui/ux.js`: `confirmAsync(opts, opener)` i `confirmThen(opts, onOk, opener)` koriste custom `dConfirm` u produkciji (fokus, Escape, vraćanje fokusa). Native `confirm()` se koristi samo kada je `window.confirm` eksplicitno overridovan u testovima (kompatibilnost postojećih testova).
- Migrirani tokovi: `documents/exporter.js` (duplikat/konflikt), `orders/order-rules.js` (`confirmConflictAsync`), `storage/backups.js` (restore), `ui/archives.js` (`archAsk` za brisanje/permanentno brisanje/restore), `settings/settings-transfer.js`, `ui/form.js` (`bAuto`, šabloni), `ui/history.js` (brisanje dokumenta), `ui/settings.js` (serviser/potpisi), `customers/sellers.js`, `ui/dashboard.js` (zatvaranje naloga), `ui/migration.js` (skip je dvoklik inline potvrda umesto native `confirm`).
- Brisanje arhive i permanentno brisanje imaju odvojene potvrde i neuspeh se prijavljuje bez lažnog uspeha.

Test: `UI L-03` proverava da duplikat dokumenta i restore backup-a otvaraju custom `dConfirm`, da cancel ne menja podatke, i da se potvrda ne oslanja na native dijalog.

## L-04 - Alt+N vs Ctrl+Alt+N

Problem: `Alt+N` je koristio custom leave dijalog, a `Ctrl+Alt+N` native `confirm` sa drugim tokom.

Popravka:
- `ui/ux.js`: `requestNewNalog()` je zajednička funkcija; ako je NALOG izmenjen otvara `dLeave` (Sačuvaj / Odbaci / Otkaži), inače odmah pravi novi nalog.
- `ui/ux.js` tastaturni handler i `ui/shortcuts.js` (`newOrderSafe`) zovu istu funkciju; ažuriran help/tooltip tekst.

Testovi: postojeći `tests/phase3/shortcuts.test.mjs` (unifikovani tok) i novi `tests/v541/shortcuts-l04.test.mjs` (leave-save put čuva stari nalog u kešu i bazi pre otvaranja novog; novi form je prazan).

## L-05 - Zatvaranje naloga bez dokumenta

Problem: `ordClose` je delovao odmah, bez potvrde, bez čekanja upisa i bez toast potvrde posle commit-a.

Popravka (`ui/dashboard.js`):
- Zatvaranje traži custom potvrdu sa brojem naloga, korisnikom i posledicom; ako nalog ima dokumente, poruka kaže da dokumenti ostaju sačuvani; ako nema, kaže da prelazi u „Završene” i može se ponovo otvoriti.
- Upis `nalozi_zatvoreni` se čeka; na neuspeh dijalog ostaje otvoren, keš/baza/red se rollback-uju i prikazuje se greška; na uspeh tek tada sledi toast i zatvaranje dijaloga.
- Ponovno otvaranje (reopen) nema potvrdu ali čeka upis i prijavljuje grešku.
- Dugme je zaštićeno od duplog klika.

Testovi: `UI L-05` (potvrda sa posledicom, cancel ne menja stanje), `H-01 close order` (quota rollback, retry, reopen), ažurirani characterization 01/03.

## C-01 - Naslov / dijakritike

Nije menjano: `<title>BATTERY SERVIS</title>` je postojeći brend/test očekivanje (WebView2 test proverava naslov); promena nije tražena u okviru P0/P1/P2 popravki. Vidi `REMAINING-ISSUES.md`.
