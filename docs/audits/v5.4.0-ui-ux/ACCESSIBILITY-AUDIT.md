# Accessibility audit — Ekspertiza v5.4.0

Dokazi: `EVIDENCE/audit-results.json` (automatski DOM scan za dashboard, formu EKSPERTIZA i sve otvorene dijaloge), `EVIDENCE/responsive-probe.json`, `style.css`, `ux.css`, `look-linear.css`, `index.html`, `ui/ux.js`, testovi `tests/ux/ux-regression.test.mjs` (4/4) i `tests/phase3/shortcuts.test.mjs` (5/5). Reference: WCAG 2.2 AA (1.3.1, 1.4.3, 2.1.1, 2.4.3, 2.4.7, 2.5.8, 4.1.2).

Napomena o metodu: DOM scan je brojao pristupačno ime preko `aria-label`, `aria-labelledby`, `title`, vidljivog teksta, `<label for>`/wrapping `<label>` i **kao fallback `placeholder`** — zato je `missingNameCount = 0` na statički skeniranim ekranima iako placeholder nije prava labela. Ručna revizija je zato našla M-04. Pravi čitač ekrana (NVDA/Narrator), Windows High Contrast i fizička tastatura kroz WebView2 **NIJE TESTIRANO**; zaključci o čitaču ekrana su statički.

## 1. Potvrđeni nalazi

### M-04 — Nedostaju programske labele na delu polja i radio grupe (MEDIUM)

- **Status:** potvrđeno (DOM/kod).
- **Pogođena polja:**
  1. Dinamički input za izmenu imena servisera: `ui/settings.js:19` `<input class="u" data-sname ... placeholder="Ime i prezime servisera">` — nema `<label>`, `aria-label` ni `aria-labelledby`.
  2. Podešavanja → Prodavci: `#pv_new` textarea (`index.html:233`) i `#pv_q` search (`index.html:234`) — samo `placeholder`, bez labele/aria-labela.
  3. Vreme trajanja kapaciteta `#t_h`, `#t_m`, `#t_s` (`index.html:144`) — vizuelno „Vreme h : m : s“ je običan `<div class="f wt">`, nije `<label>`/`<fieldset>`; inputi imaju samo `placeholder="h"/"m"/"s"`.
  4. Radio grupa odluke u OPRAVDANA (`index.html:184-187`) dobija `role="radiogroup"` (`ui/ux.js:339-342`), ali nema pristupačno ime (nije povezana sa vidljivim naslovom „Odluka“ preko `aria-labelledby`/`aria-label`).
  5. `#dq` dashboard pretraga ima `title` i `placeholder`, ali ne i `<label>`/`aria-label`; `title` je fallback u accessible name kalkulaciji, ali je slabiji za čitače ekrana i ne pomaže pri autocomplete/pretrazi (preporuka da dobije `aria-label="Pretraži naloge"`).
  6. `#f_d_proizvodnja`, `#f_d_prodaja`, `#f_d_prijem`, `#op_dat` su unutar `<label class="f">` (imaju labelu), pa nisu problem; `#su_naziv`, `#op_nap`, `#f_komentar` takođe imaju wrapping labelu.
- **Dokaz:** navedeni HTML/kod; `audit-results.json` `missingNameCount=0` uz objašnjenje da skener koristi placeholder kao fallback (npr. `#t_h` bi bio „h“); screenshot `dialog-podesavanja-prodavci-1366x768.png`, `form-opravdana-1366x768.png`.
- **Uticaj:** Korisnik čitača ekrana čuje „edit h“, „edit m“, „edit s“, „edit Ime i prezime servisera“ bez konteksta grupe; u dijalogu izmene servisera polje nema stalno ime; radio grupa se čita bez naslova „Odluka“, što otežava razumevanje izbora.
- **Predlog:** Dodati `aria-label` na dinamički `[data-sname]` („Ime i prezime servisera“) i na `#pv_new`, `#pv_q`, `#dq`; grupisati `#t_h/#t_m/#t_s` u `<fieldset>` sa `<legend>` ili dodati `aria-label="Vreme (h, m, s)"` pojedinačno („Sati“, „Minuti“, „Sekunde“); povezati radio grupu sa naslovom preko `aria-labelledby` (dodati id naslovu „Odluka“). Ažurirati DOM scan da ne koristi placeholder kao dovoljno ime (ili ga prijavljuje kao upozorenje).
- **Rizik:** Nizak — atributi i markup; proveriti da ne utiču na CSS grid za `.f wt` i `.hms`.

### L-01 — Kontrast ispod 4.5:1 u dva svetla stanja (LOW)

- **Status:** potvrđeno proračunom CSS tokena.
- **Stvarno:**
  - `.pri:hover` u light temi: beli tekst (`--oa:#fff`) na `--ah:#3b74f0` = **4,25:1** (normalan tekst ~13 px, prag 4,5:1). Normalno stanje `.pri` je `#fff` na `#2563eb` = 5,17:1 (prolazi).
  - Dark tema: `.pri` je crn tekst `#000` na `#6ea0ff` = 8,14:1; `--m2 #7d8594` na `--c #1a1e25` = 4,50:1 tačno (granično; na `--bg #0e1013` = 5,13:1 prolazi). Preporuka je malo posvetliti `--m2` u dark temi radi margine.
  - Provereno je i da `.ohead` u `ux.css:106-107` koristi `--m` (`#5b6170` na `#f3f4f7` = 5,63:1) i da pseudo-labele `prodaja`/`prijem`/`završetak` (`style.css:334`) stoje na beloj kartici (`#6b7280` na `#fff` = 4,83:1) — oba prolaze. Zato je jedini potvrđeni tekstualni kontrastni defekt `.pri:hover` (4,25:1); `--m2` na `--bg` (4,396:1) ostaje kao granični rizik za buduće elemente, ne kao potvrđeni defekt.
- **Dokaz:** proračun relativne luminanse (WCAG formula) iz CSS tokena; `audit-results.json` `lowContrastCount=0` jer skener preskače elemente sa background-image/aktivna hover stanja i ne meri pseudo-elemente/placeholder.
- **Uticaj:** Blago otežano čitanje teksta na hover primarnog dugmeta i na graničnim mestima u dark temi.
- **Predlog:** Za hover koristiti tamniju nijansu (npr. `--ah:#2f65d8` ≈ 5,6:1 sa belim tekstom) ili `--oa`/tamni tekst; u dark temi podići `--m2` na npr. `#8b93a3` (≈5,2:1 na `--c`). Proveriti sve parove u temama skriptom u CI.
- **Rizik:** Nizak — samo tokeni; proveriti vizuelni izgled svetle teme.

### L-02 — Mali targeti: camera pill 22 px i checkbox 16 px (LOW)

- **Status:** potvrđeno merenjem; checkbox verovatno prolazi WCAG 2.5.8 spacing izuzetak.
- **Stvarno:** `audit-results.json` smallTargets:
  - `button#bCameraStatus.cam-pill`: 132×**22** px (na svim ekranima i u statusu); direktan klik target je 22 px visok.
  - `input#show-age` (16×16), `input#s_logo_on` (16×16), `input#pa_pon` i `input#bk_hist` (16×16) — unutar su `<label class="chk">` koji proširuje klik površinu na tekst (efektivno veći target). Za njih nije potvrđen WCAG neuspeh (spacing/label), ali vizuelni kvadrat je mali za motorički ograničene korisnike.
  - `#bCameraStatus` je u statusnoj traci, nema susednih targeta na <24 px, pa verovatno prolazi spacing izuzetak (24 px krug ne preseca druge targete), ali je 22 px ispod nominalnog minimuma i teško ga je pogoditi na dodir/visokom DPI-ju.
- **Dokaz:** `audit-results.json` `smallTargets` za dashboard/form/settings/dialoge; `EVIDENCE/screenshots/dashboard-1366x768.png` (dno).
- **Predlog:** Povećati `min-height` camera pill-a na 26–28 px (u skladu sa launcher pill-ovima 26 px) i padding; za checkboxe kao vizuelni kvadrat zadržati 16 px ako dizajn zahteva, ali osigurati da label ima min 24 px visinu/širinu klik zone (proveriti `.chk` CSS). Ako su u gustom redu, primeniti `min-width:24px; min-height:24px` na `.chk`.
- **Rizik:** Nizak — statusna traka je fiksne visine; proveriti da pill ne prelazi 28 px i ne gura statusbar na 1280×720.

## 2. Šta je dobro i provereno

- **Tastatura i fokus:** vidljiv `:focus-visible` (debeo outline, u Linear izgledu box-shadow); focus trap u modalima (`Tab`/`Shift+Tab` kruži samo unutar top dijaloga, `ui/ux.js:1152-1167`); vraćanje fokusa na opener posle zatvaranja; roving focus na dashboard redovima (strelice/Home/End); `Esc` zatvara menije/dijaloge i ne izlazi iz `dSetup`; `Enter`/`Shift+Enter` navigacija kroz polja; `Skip-link` „Preskoci na listu radnih naloga“.
- **Prečice:** `F1` pomoć sa pretragom, `F2`/`Ctrl+S` čuvanje, `Ctrl+P`/`Ctrl+Shift+P` PDF, `Ctrl+E` Word, `Ctrl+F`/`Alt+F`/`/` pretraga, `Ctrl+Alt+H/O/D`, `Alt+1..6`, `Alt+N`; sakrivene u dijalozima gde ne treba; `isEditableTarget` štiti unos (AltGr). Testovi 5/5 + 4/4 prošli.
- **ARIA i semantika:** `lang="sr"`; `<main>`/`<nav>`/`<aside>` landmark-ovi; dijalozi dobijaju `aria-labelledby` preko prvog `<h2>` (ux.js:90-97); `role=tablist`/`tab`/`tabpanel` + strelice/Home/End u Podešavanjima; `role=alert` za formErrors; `role=status aria-live=polite aria-atomic=true` za toast; `aria-invalid` + `aria-describedby` za greške polja (ux.js:275-292); `aria-expanded` na menijima/filterima; icon-only dugmići imaju `aria-label`/`title` (ordEdit/ordSame/ordClose/ordDel, photo kontrole, sbtn); `docDots` ima `role=img` + `aria-label` sa stanjem svih dokumenata; gauge/status čestitke.
- **Slike i dekoracija:** logo `alt="Logo"`, ikone `<svg>` dekorativne/aria-hidden gde treba, thumbnail `alt="Fotografija N"`, photo view menja alt sa dimenzijama; brend ikone `alt` + `title`.
- **Pokret:** `prefers-reduced-motion` media query u `style.css:262,641` i `ux.css:146,233`; efekti/animacije su podrazumevano isključeni (checkbox „Uključi animacije i vizuelne efekte“), pa je rizik od animacija mali.
- **Teme:** dark/light/linear imaju definisane tokene; kontrast glavnog teksta je dobar (light `--t #15171c` na belom; dark `--t #f2f4f8` na `#1a1e25`; `--m` 6,2:1/8,6:1).
- **DOM scan:** 0 missing names na statički skeniranim ekranima; 0 low contrast na renderovanim elementima bez gradijenta; 13 dijaloga su u DOM-u sa pravilnim otvaranjem/zatvaranjem i fokusom.

## 3. Preporuke

1. Popraviti M-04 (labele), L-01 (kontrast), L-02 (targeti) — sve su male, ciljane izmene.
2. Proveriti pristupačnost sa NVDA/Narrator na Windowsu (čitanje forme, dijaloga, toast-a, grešaka) — **NIJE TESTIRANO**.
3. Proveriti Windows High Contrast / forced-colors (nije testirano; CSS koristi `color-mix` i custom varijable — u forced-colors režimu neki borderi mogu nestati; preporuka `@media (forced-colors: active)` test).
4. Browser zoom 200% je simuliran kroz CSS viewport (911×512, 960×540): nema horizontalnog overflow-a, ali M-02 seče rok-badge; vidi `WINDOWS-DPI-STARTUP-AUDIT.md`.
5. Dodati automatski a11y test (npr. axe-core ili postojeći DOM scan) u CI sa pravilom da placeholder ne važi kao labela i da se mere i pseudo-elementi/placeholder kontrast.
