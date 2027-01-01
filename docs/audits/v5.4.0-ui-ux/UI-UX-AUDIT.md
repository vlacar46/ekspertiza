# UI/UX audit — Ekspertiza v5.4.0

Dokazi: `EVIDENCE/screenshots/` (30 + 3 high-DPI probe), `EVIDENCE/audit-results.json`, `EVIDENCE/responsive-probe.json`, izvorni kod `index.html`, `style.css`, `ux.css`, `look-linear.css`, `ui/*.js`.

## 1. Sažetak

Vizuelni identitet je konzistentan (svetla/tamna tema, Linear/Classic izgled, dosledni radijusi/senke, jasna primarna akcija). Desktop layout na 1366×768 i 1920×1080 je uredan, dijalozi imaju sticky footer i interni skrol, a responsive prelaz na kartične redove ispod 1100 px je funkcionalan. Potvrđeni UI/UX defekti su: sečenje teksta u dashboard redu na 1280×720/1366×768 (**M-01**), sečenje rok-badge-a u kartičnom layoutu na high-DPI efektivnim širinama (**M-02**), nekonzistentni native `confirm()` u odnosu na custom `dConfirm` (**L-03**), dva različita toka za novi nalog preko `Alt+N` i `Ctrl+Alt+N` (**L-04**), „Zatvori nalog bez dokumenta“ bez potvrde/undo/feedbacka (**L-05**) i sitni brending (**C-01**).

## 2. Potvrđeni nalazi

### M-01 — Dashboard seče korisnika, telefon i model na 1280×720 / 1366×768 (MEDIUM)

- **Status:** potvrđeno.
- **Koraci za reprodukciju:** Otvoriti dashboard sa small fixture (12 naloga) na viewportu 1280×720 (i 1366×768), posmatrati listu „Otvoreni“.
- **Očekivano:** Korisnik (ime + mesto + telefon) i model su čitljivi ili skraćeni sa vidljivim tooltip-om / alternativnim prikazom bez gubitka podataka.
- **Stvarno:** Na 1280×720 sečenje je u 10 redova (`span.o-n`: npr. „ANA PRIMERIĆ / NOVI SAD · 0600000002“ scrollWidth 300–325 vs clientWidth 268; `span.o-m`: „TEST AKUMULATOR P0-01“ 161 vs 153). Na 1366×768 seče se najduže ime „JELENA UZORAK / KRAGUJEVAC · 0600000004“ (325 vs 310). CSS je `white-space:nowrap; overflow:hidden; text-overflow:ellipsis` (ux.css:180-182), a `.o-n` i `.o-m` nemaju `title` atribut (title ima samo ceo red `.ord` i on prikazuje rok + komentar, ne korisnika/model).
- **Dokaz:** `EVIDENCE/screenshots/dashboard-1280x720.png` (vidi „NIKOLA DEMOJEVIĆ VALJEVO · 0600…“, „POWER MAX TEST P O…“), `EVIDENCE/audit-results.json` → `viewports.1280x720@100.clipped` (10 stavki) i `viewports.1366x768@100.clipped` (1 stavka).
- **Uticaj:** Na čestim laptop rezolucijama i pri 1366×768 korisnik ne vidi ceo telefon/model bez otvaranja naloga; otežana identifikacija naloga u listi.
- **Predlog popravke:** Na ≤1440 px suziti manje važne kolone (prodaja/završetak) ili dozvoliti drugi red za mesto/telefon, odnosno dodati `title` na `.o-n` i `.o-m` sa punim tekstom; eventualno povećati `minmax` za korisnika i model u `ux.css:236`. Testirati 1280×720 i 1366×768 screenshot diff-om.
- **Rizik popravke:** Nizak — CSS/title izmene; proveriti da ne uzrokuju horizontalni overflow i da line-height ostane stabilan.

### M-02 — Rok-badge (`-180d`) se seče u kartičnom layoutu ≤1100 px (MEDIUM)

- **Status:** potvrđeno (CDP simulacija; fizički high-DPI **NIJE TESTIRANO**).
- **Koraci za reprodukciju:** Na viewportu ≤1100 CSS px (npr. efektivni CSS viewport za 1366×768@150% je 911×512; za 1920×1080@200% je 960×540), posmatrati prvu kolonu reda naloga (`-180d`, `-217d`, `-344d`, `-773d`).
- **Očekivano:** Badge prikazuje pun broj dana kašnjenja (`-180d`) ili alternativni čitljiv format.
- **Stvarno:** Kolona `.o-st` je fiksno 34 px u `@media(max-width:1100px)` (ux.css:112-117, 238-252); `.bdg.b-act` ima `padding:0 6px`, `min-width:26px`, a `overflow:hidden; text-overflow:ellipsis`. Izmereno: badge width 34, `scrollWidth` 40–42 za sve četiri otvorene stavke → prikazuje se „-1…“ (vidi screenshot).
- **Dokaz:** `EVIDENCE/screenshots/probe-dashboard-1366x768@150_effective.png`, `EVIDENCE/screenshots/probe-dashboard-1920x1080@200_effective.png`, `EVIDENCE/responsive-probe.json` → `badges` (npr. `{"text":"-180d","w":34,"sw":40,"cw":34,"cell":34}`).
- **Uticaj:** Gubi se ključna informacija o roku na high-DPI ekranima i manjim prozorima; korisnik mora da otvori nalog ili pređe mišem preko reda (title nosi pun tekst) da vidi koliko dana kasni.
- **Predlog popravke:** Povećati prvu kolonu na `minmax(48px, auto)` (ili `42–48px`) u oba `@media(max-width:1100px)` bloka; smanjiti horizontalni padding badge-a na 4–5 px za najduže vrednosti; po potrebi skratiti format u `-180` bez `d` u kartičnom režimu (uz `title`).
- **Rizik popravke:** Nizak — može malo pomeriti kolone kartice; proveriti 800–1100 px i 911/960/1024 px.

### L-03 — Native `confirm()` i custom `dConfirm` se mešaju za destruktivne akcije (LOW)

- **Status:** potvrđeno (kod).
- **Koraci:** Pokrenuti (a) brisanje dokumenta iz istorije — custom `dConfirm`; (b) brisanje naloga/fotografije/servisera — custom `dConfirm`; (c) „Vrati backup“ (legacy JSON ili `.ekpz`) — native `confirm()`; (d) brisanje arhive/„permanent“ arhive — native `confirm()`; (e) kreiranje dokumenta koji je već blokiran drugim dokumentom (`applyOpenOrder`) — native `confirm()`.
- **Očekivano:** Jedinstven brendiran dijalog potvrde, isti raspored dugmadi (podrazumevano fokus na „Otkaži“), ista pristupačnost i ESC ponašanje, konzistentno za sve destruktivne akcije.
- **Stvarno:** `storage/backups.js:95,115,124`, `ui/archives.js:303,306,362`, `ui/dashboard.js:170` koriste native `confirm()`, dok `ui/dashboard.js:251-258`, `ui/history.js:37-39`, `ui/photos.js:87-88`, `ui/settings.js:37,41` koriste `ux.confirmThen`/`confirmDialog`. Native dijalog prekida tok i izgleda kao browser/WebView dijalog; u testovima se `window.confirm` često override-uje pa se realan native tok ne testira.
- **Dokaz:** navedene linije koda; `tests/ux/ux-regression.test.mjs` potvrđuje custom tok za deo akcija.
- **Uticaj:** Nekonzistentno korisničko iskustvo, manja kontrola nad fokusom/tekstom dugmadi; rizik slučajnog prihvatanja native dijaloga koji nema uvek istaknut „Otkaži“.
- **Predlog popravke:** Zameniti native `confirm()` pozive sa `ux.confirmThen` (ili `confirmDialog`) i proslediti opener element; za `.ekpz` restore zadržati jasno upozorenje i opis posledica. Ažurirati testove da override rade preko `confirmThen`-a.
- **Rizik popravke:** Nizak/srednji — testovi koji se oslanjaju na override `window.confirm` moraju se prilagoditi; proveriti da `dConfirm` ne ulazi u konflikt sa `dOrder`/`dSet` otvorenim ispod.

### L-04 — Dva različita toka za novi nalog: `Alt+N` vs `Ctrl+Alt+N` (LOW)

- **Status:** potvrđeno (kod + testovi).
- **Koraci:** Na formi sa izmenjenim NALOG-om pritisnuti `Alt+N` (custom `dLeave` sa 3 opcije: Sačuvaj / Odbaci / Otkaži), pa isti scenario sa `Ctrl+Alt+N` (native `confirm()` „Preci na novi nalog? Trenutni unos…“).
- **Očekivano:** Jedan tok potvrde za istu akciju, bez obzira na prečicu.
- **Stvarno:** `ui/ux.js:1198-1201` zove `requestNewNalog()` → `leaveThen` → `askLeaveDialog`; `ui/shortcuts.js:32-39,100` zove `newOrderSafe()` → `confirm()` pa `newNalog()`. Help ih navodi različito („Alt+N“ normalno, „Ctrl+Alt+N (nasleđeno)“ uz napomenu da traži browser potvrdu), ali oba su aktivna. `Ctrl+Alt+N` ne nudi opciju direktnog čuvanja naloga kroz isti dijalog.
- **Dokaz:** kod `ui/ux.js:580-586,1197-1201`, `ui/shortcuts.js:32-39,99-106`; `tests/phase3/shortcuts.test.mjs` testira ponašanje sa native confirm; UX test pokriva three-way leave za `Alt+N`/napuštanje.
- **Uticaj:** Zbunjujuće ponašanje i različit rizik gubitka unosa za istu radnju; održavanje duplog koda.
- **Predlog popravke:** `newOrderSafe()` usmeriti na `EK.ui.ux.requestNewNalog()` (ili `requestNewNalog` izložiti kao jedinstvenu funkciju), a legacy prečicu zadržati samo kao alias; ažurirati test „new order Ctrl+Alt+N confirms from a form“ na custom leave tok.
- **Rizik popravke:** Nizak — potrebno uskladiti test koji očekuje native confirm.

### L-05 — Zatvaranje naloga bez dokumenta bez potvrde/undo/feedbacka (LOW)

- **Status:** potvrđeno (kod; ponašanje delimično u `functional-probe.json`).
- **Koraci:** Otvoriti nalog `7-26` → kliknuti ikonu zaključavanja („Zatvori nalog bez dokumenta“).
- **Očekivano:** Kratka potvrda (ili mogućnost Undo u toastu) i jasna povratna informacija da je nalog zatvoren; mogućnost ponovnog otvaranja vidljiva.
- **Stvarno:** `ui/dashboard.js:294-295` odmah menja `nalozi_zatvoreni`, zatvara dijalog i re-renderuje listu; nema `confirm`, nema toast-a. Akcija je reverzibilna (ista ikona na zatvorenom nalogu menja label u „Ponovo otvori nalog“), ali korisnik to ne vidi odmah, a kod neuspelog upisa nema poruke (deo H-01).
- **Dokaz:** `ui/dashboard.js:160,294-295`; `EVIDENCE/functional-probe.json` → `closeOrderFailure` (toast „“, failure zabeležen, red u DOM-u `done:true`).
- **Uticaj:** Moguć slučajan klik koji sklanja nalog iz aktivne liste; korisnik ne zna da je akcija uspela niti kako da je poništi.
- **Predlog popravke:** Koristiti `ux.confirmThen` sa kratkim tekstom za zatvaranje (ili odmah dati `toastAction` sa „Ponisti“ kao za fotografije) i uskladiti sa H-01 `await` upisom.
- **Rizik popravke:** Nizak.

### C-01 — Brending i dijakritika (COSMETIC)

- **Status:** potvrđeno.
- **Stvarno:** `<title>BATTERY SERVIS</title>` (`index.html:3`) iako je proizvod Ekspertiza; mešavina ASCII i dijakritike u stringovima (npr. „Podesavanja“/„Sačuvaj“ u `index.html` vs „Opravdana reklamacija“/„Prikaži“ u nekim JS stringovima i launcher footeru „Prečice“). Launcher naslov prozora je „Ekspertiza Launcher 5.4.0“.
- **Uticaj:** Kozmetički; u browser tabu/PWA naslovu piše „BATTERY SERVIS“, a tekst deluje nedosledno.
- **Predlog:** Promeniti `<title>` u „Ekspertiza“ (i po potrebi `manifest.json` `name`/`short_name` uskladiti), odlučiti se za doslednu srpsku latinicu sa dijakritikom kroz ceo UI.
- **Rizik:** Nizak; proveriti testove/goldene koji možda zavise od naslova (pretraga pre izmene).

## 3. Pregled po oblastima

### 3.1 Layout, rezolucije, DPI
- 1280×720, 1366×768, 1600×900, 1920×1080, 2560×1440: nema horizontalnog overflow-a dokumenta (`scrollWidth == clientWidth`).
- Dijalozi: `dSet` 780 px širine; na 1280×720 r=780×662 (fit, interni skrol 700/660), na 1366×768 ~780×700 (fit); na efektivnim high-DPI viewportima 911×512, 960×540, 1024×576 `dSet` i `dHist` se uklapaju (width 780/720, height 471/497/530, interni skrol), sticky footer ostaje vidljiv.
- Responsive prelaz na kartice ispod 1100 px: dobro reorganizuje podatke; jedini potvrđen defekt je M-02.
- High-DPI DPR 1/1.25/1.5/2 na istom CSS viewportu 1366×768: layout stabilan, bez overflow-a i bez promene layouta (očekivano, jer DPR menja gustinu piksela); prava promena CSS viewporta pri skaliranju proverena u `responsive-probe.json`.

### 3.2 Vizuelna hijerarhija i doslednost
- Primarne akcije (`Novi nalog`, `Sačuvaj nalog`, `Izvezi PDF`, `Sačuvaj`) jasno istaknute; dobar kontrast i na dark/light/linear temama.
- Ikonice imaju dosledan Lucide stil; brand ikone akumulatora u redu; statusni pill „Kamera: nije aktivna“ je diskretan.
- Nema očiglednog preklapanja elemenata na slikama. Zamerka je širina kolona na 1280 (M-01) i badge na malim širinama (M-02).
- `dialog-dokumenti` i `dialog-podesavanja-podaci-1280` prikazuju interni skrol preko celog dijaloga sa sticky footerom — konzistentno; kod `dSet` na 1366×768 donji deo „Servis“ taba (logo) zahteva skrol, što je prihvatljivo.

### 3.3 Forme i validacija
- Validacija NALOG-a: sumarna poruka „Dopunite označena polja (2).“ + crveni okviri + inline poruke i fokus na prvo polje; dobro.
- Document forme: polja su grupisana u kartice; required zvezdica i datumi `ddmmgg` hint; desni panel „Provere“ daje stalni feedback; `Revers` prikazuje fiksni tekst saglasnosti.
- Nedostatak: na nekim mestima se koristi placeholder kao jedina oznaka (vidi M-04 u accessibility izveštaju); na `dSet` prodavci lista je funkcionalna ali vizuelno gusta.

### 3.4 Teme i izgled
- Dark tema: dobar kontrast, konzistentne površine; Linear izgled: Bento kartice daju brz pregled i vizuelno su jasne; Classic postoji u kodu (`izgled`).
- L-01 kontrast (hover primarnog dugmeta u light temi i granični dark `--m2`) je nizak prioritet; vidi `ACCESSIBILITY-AUDIT.md`.

### 3.5 Poruke, toast i povratna informacija
- Toast je `role=status`, `aria-live=polite`; poruke su kratke i razumljive.
- Problem je istinitost poruka kod neuspelog upisa (H-01) i nedostatak poruke kod zatvaranja naloga (L-05).
- Dijalog `dOrder` ima tooltip opise za ikonice (`data-tip` na hover/focus) — dobro.

## 4. Preporuke za UI/UX (van P0)
1. M-01/M-02 popraviti zajedno sa vizuelnim regresionim testom (screenshot/measure na 1280×720, 1366×768, 911×512, 960×540).
2. Ujednačiti potvrde (L-03) i prečice (L-04) u jedan UX sloj (`ux.confirmThen`, `ux.requestNewNalog`).
3. Za `ordClose` dodati potvrdu ili toast sa Undo (L-05).
4. Uskladiti `<title>`/manifest i dijakritiku (C-01).
5. Zadržati postojeći vizuelni jezik — nema potrebe za redizajnom; audit ne predlaže promenu dizajna, samo ciljane popravke.
