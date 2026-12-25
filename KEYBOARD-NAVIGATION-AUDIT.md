# KEYBOARD-NAVIGATION-AUDIT — EKSPERTIZA v5.2.0

- **Datum:** 2026-12-25
- **Predmet:** Ekspertiza 5.2.0 (`version.json` → `5.2.0`, `releaseId 2026.12.25-camera1`)
- **Tip audita:** read-only audit tastaturne navigacije i pristupačnosti; bez izmena aplikacije, baze, Git-a, releasa ili instalirane aplikacije.
- **Test okruženje:** izolovani headless Edge/Chromium profil na lokalnom statičkom serveru, sintetički fixture `tests/fixtures/data/dataset-small.json`, bez pristupa produkcijskim podacima ili instaliranoj aplikaciji.
- **Metod:** stvarni CDP `Input.dispatchKeyEvent` / `Input.insertText` događaji (ne samo statički `tabindex`), merenje `document.activeElement`, stvarni DOM obrasci, kod i ranije UX nalaze.

---

## 1. Opšta ocena korišćenja bez miša

**Ocena: 5.8/10 za osnovni rad iskusnog servisera; 4/10 za potpunu tastaturnu pristupačnost.**

| Oblast | Ocena | Kratko obrazloženje |
|---|---:|---|
| Novi nalog, izbor dokumenta i čuvanje | **6/10** | Može se završiti bez miša (Ctrl+Alt+N, Tab, Ctrl+S, Tab + Enter na kartici dokumenta). Fokus se gubi posle izbora dokumenta, a Escape može da odbaci unos. |
| Ekspertiza i Servisni izveštaj | **6.5/10** | Forma je potpuno dostupna Tabom; automatski tekst i Word/PDF izvoz rade tastaturom. Sekcijske prečice ne rade dok je fokus u polju; fokus se gubi posle modala. |
| Opravdana reklamacija | **6/10** | Radio odluka radi strelicama (ArrowRight/ArrowLeft); Word/PDF izvoz radi. Fokus kroz odluku je posredan (Shift+Tab sa komentara) i polja nisu jasno označena kao obavezna. |
| Pretraga i izmena | **6/10** | `/`, Tab do reda, Enter, modal, Enter na `Izmeni podatke naloga`, izmena i Ctrl+S rade. Do prvog reda treba 8 Tabova posle pretrage (16 od početka stranice), a fokus posle izmene pada na `BODY`. |
| Fotografije | **2/10** | Dodavanje fotografija tastaturom **nije moguće** (labela nije fokusabilna, `input` je hidden). Pregled/zoom ne postoji ni mišem. Brisanje je moguće Tab+Enter, ali **odmah i bez potvrde**. |
| Modali i dijalogi | **6/10** | Native `<dialog>` čuva sadržaj od pozadinskih kontrola, Esc uglavnom radi i fokus se vraća na otvarača. Na granicama Tab/Shift+Tab fokus izlazi na `BODY`/`DIALOG`; `dStat` inicijalno fokusira scroll div; `dPdfAll` Esc ne zaustavlja posao. |
| Vizuelni fokus | **5.5/10** | Dugmad i redovi imaju jasan 2 px outline; polja imaju samo tanku donju liniju/1 px inset — vidljivo, ali znatno slabije od ostalih kontrola. |
| Podešavanja / potpisi / dokumenti | **4.5/10** | Otvaranje potpisa servisera tastaturom nije moguće (labela sa skrivenim fajl inputom); tab `Dokumenti` ima ~129 kontrola i zahteva ogroman broj Tab koraka. |
| Otkrivanje prečica i pomoć | **4/10** | Prečice postoje ali su sakrivene u tooltip-ovima i delu statusne trake; nema pregleda prečica. Ctrl+Alt kombinacije su blokirane u poljima za unos. |

### Glavni zaključak

**Iskusan serviser može da obavi osnovni tok A–E bez miša**, ali tek nakon što nauči niz prečica i pomiri se sa gubitkom fokusa na prelazima. Nije tačno da je miš neophodan za novi nalog, ekspertizu, opravdanu, servisni izveštaj, pretragu ili izmenu — svi su uspešno završeni u testu korišćenjem samo tastature. **Miš je neophodan za dodavanje fotografija i za učitavanje/zamenu potpisa servisera**, dok pregled fotografija nije implementiran ni za miš. Najveći rizik po podatke je **Escape u formi novog naloga**, koji može tiho odbaciti unos bez potvrde.

---

## 2. Lista testiranih ekrana i komponenti

| Ekran / komponenta | Kako je testiran | Rezultat |
|---|---|---|
| Dashboard — Radni nalozi | Tab/Shift+Tab kroz sve kontrole, `/`, Enter/Space na red, strelice | Dosežan; 16 Tabova od početka stranice do prvog reda; 8 Tabova od pretrage; strelice ne pomeraju fokus |
| Novi nalog (`#form`, `DOC=NAlOG`) | `Ctrl+Alt+N`, popunjavanje svih 18 polja Tabom, datumi, autocomplete, Ctrl+S | Forma kompletna Tabom; čuvanje Ctrl+S radi; nakon čuvanja modal; fokus na `ordEdit` |
| Modal izbora dokumenta (`#dOrder`) | Otvaranje Enter/Space na redu; Tab/Shift+Tab kroz sve kontrole; Enter na kartici; Esc | Inicijalni fokus `ordEdit`; kartice su Tab-om dostupne; Tab/Shift+Tab na granici ide na `BODY`; Esc vraća fokus na red |
| Revers | Otvaranje kartice Enterom; Ctrl+Alt+4; unos komentara; PDF prečica | Sekcija dostupna; `Ctrl+Alt+4` fokusira `r_komentar`; PDF pokreće print iframe |
| Ekspertiza | `/` pretraga, red, kartica, Ctrl+Alt+2, polja testa, Tab do `Automatski tekst`, potvrda, Word izvoz | Završeno bez miša; `.docx` fajl generisan; potvrda native confirm radi |
| Opravdana reklamacija | Kartica dokumenta, Ctrl+Alt+5, Shift+Tab na radio, ArrowRight, komentar, Word izvoz | Radiosi rade strelicama; `.docx` generisan; odluka `kratak` sačuvana |
| Servisni izveštaj | Kartica dokumenta, Ctrl+Alt+5, unos mišljenja/zaključka, PDF izvoz | Sekcija dostupna; PDF izvoz pokrenut; fokus ostaje u iframe-u do ručnog čišćenja u testu |
| Sekcija Fotografije | DOM kontrola, Ctrl+Alt+6, Tab, Enter na dugmetu × | Dodavanje nije fokusabilno; samo × je u Tab redu; Enter briše bez dijaloga |
| Dokumenti (`#dHist`) | Enter na `bHist`, Tab kroz pretragu i akcije, Esc | Inicijalni fokus `hq`; Esc vraća `bHist`; red akcija je dugačak Tab niz |
| Statistika (`#dStat`) | Enter/Space na `bStat`, Tab, Esc | Inicijalni fokus je scroll div `#statBody`, ne dijalog/dugme; Esc vraća `bStat` |
| Podešavanja (`#dSet`) | Enter na `bSet`, Tab kroz tabove i formu, Enter na tab, Esc | Inicijalni fokus prvi tab; tabovi se menjaju Enterom; strelice ne rade; potpis nije fokusabilan; Esc vraća `bSet` |
| Obaveštenje kupcu (`#dMail`) | Enter na `bMail`, Tab, Esc | Inicijalni fokus `mn`; `#mprev` je dodatni Tab stop; Esc vraća `bMail` |
| Prvo pokretanje (`#dSetup`) | Sveže poreklo, Tab, Enter, Esc, prelazak koraka | Fokus na `su_naziv`; Esc ne zatvara; Dalje vodi na unos servisera; Tab ciklus ima BODY na kraju |
| Meni tipa dokumenta (`#docs`) | Enter na `bDocType`, Tab, strelice, Esc, Enter na stavci | Tab ulazi u stavke; strelice ne rade; Esc/izbor ostavljaju fokus na `BODY` |
| Meni šablona (`#tplmenu`) | Enter na `bTplAll`, Tab, Esc; provera `i[data-del]` | Tab ulazi u šablone; strelice ne rade; brisanje custom šablona nije fokusabilno (`I`, tabIndex -1) |
| Autocomplete (`f_model`) | Kucanje, ArrowDown/Up, Enter, Escape | Strelicama + Enter radi izbor i pomera fokus na `f_serijski`; Esc bez otvorene liste napušta formu na dashboard |
| PDF izvoz / print iframe | Ctrl+Shift+P u Servisnom izveštaju | Toast uspeha, `iframe` ostaje u DOM-u i preuzima fokus (u headless testu) |
| Batch PDF dijalog (`#dPdfAll`) | Ručno otvoren sa `PA.run=true`, Tab, Esc | Inicijalni fokus `pa_stop`; Esc zatvara dijalog ali `PA.run` ostaje `true` |

---

## 3. Rezultati testiranja radnih procesa

> Svi testovi su izvedeni samo tastaturom; unos teksta je rađen kroz `Input.insertText` na fokusirano polje (ekvivalent kucanja), a ne klikom miša. Brojevi Tabova su izmereni od trenutka kada je navedeni element fokusiran.

### Scenario A — Novi nalog

**Da li je moguće završiti bez miša:** **DA** za kreiranje naloga, čuvanje i otvaranje Reversa; **PDF izvoz** pokreće native print dijalog/iframe, pa samo čuvanje PDF-a kroz sistemski dijalog nije testirano u headless okruženju.

**Korišćeni tasteri:** `Ctrl+Alt+N` → `Tab` kroz 18 polja → `Ctrl+S` → `Tab` (5 do kartice `PRIJEM (REVERS)`) → `Enter` → `Ctrl+Alt+4` → tekst → `Ctrl+Shift+P`.

**Izmereno:**

- `Ctrl+Alt+N` iz dashboarda postavlja fokus na `f_id_br` (selektovana vrednost `13-26`).
- Tab redosled u formi: `f_id_br` → `f_prodavac` → `f_korisnik` → `f_adresa` → `f_mesto_korisnika` → `f_email` → `f_telefon` → `f_model` → `f_v` → `f_ah` → `f_cca` → `f_serijski` → `f_garancija` → `f_d_proizvodnja` → `f_d_prodaja` → `f_d_prijem` → `t_u_prijem` → `f_komentar` (18 polja, prirodan redosled).
- Odabir modela iz baze (npr. `VARTA BLUE DYNAMIC A15`) nakon `Tab` automatski popunjava `V 12`, `Ah 40`, `A (EN) 360`; datumi se normalizuju na `01.01.2024.` / `25.12.2025.`; `f_komentar` prima tekst.
- `Ctrl+S` čuva nalog, prikazuje toast „Nalog 13-26 je sačuvan.“, otvara `#dOrder`; fokus je na `ordEdit` (prva od 4 ikonice u zaglavlju), a ne na prvoj kartici dokumenta.
- 5 Tabova vodi na karticu `PRIJEM (REVERS)`; Enter otvara Revers, ali **aktivan element je `BODY`** (fokus nije postavljen ni na polje ni na sekciju).
- `Ctrl+Alt+4` iz `BODY` fokusira `r_komentar` (sekcija Revers) — radi.
- PDF prečica `Ctrl+Shift+P` pokreće print iframe; u headless testu nije bilo standardnog download-a već print dijalog/iframe (vidi P2-07).

**Gde navigacija postaje nelogična:**

- Posle čuvanja naloga očekuje se fokus na prvu karticu dokumenta, a dobija se fokus na ikonicu `Izmeni podatke naloga`; prva akcija Enterom bi otvorila izmenu umesto izbora dokumenta.
- Nakon izbora dokumenta fokus je na `BODY`; potreban je dodatni `Tab` ili prečica da se dođe do prvog polja.
- Ako korisnik pokuša da prekine unos sa `Esc` pre nego što popuni `Korisnik`/`Model`/`Serijski`, nalog se **tiho odbacuje bez pitanja** (P0-01).
- Dugme `Sačuvaj nalog` nije u Tab nizu posle polja; do njega se stiže samo `Ctrl+S` ili Shift+Tab do zaglavlja.

**Nepotrebni Tab koraci:** 18 polja + 4 dugmeta režima + 1 `+ Težina` pre test polja, i 5 Tabova do prve kartice dokumenta u modalu.

**Preskočeni važni elementi:** nijedno obavezno polje nije preskočeno; međutim, nikakva oznaka obaveznosti ne postoji, pa se do greške dolazi tek na `Ctrl+S` („Dopunite označena polja (2)“).

**Mogućnost slučajne pogrešne akcije:** **visoka** — `Esc` u novom nalogu može odbaciti podatke; u modalu je `ordDel` na 3 Tab koraka od početnog fokusa.

---

### Scenario B — Ekspertiza

**Da li je moguće završiti bez miša:** **DA** — čak je generisan i `.docx` fajl (`Ekspertiza(11-26)-FIRMA DEMO DOO.docx`).

**Korišćeni tasteri:** `/` → `11-26` → 8×`Tab` → `Enter` → 5×`Tab` do `EKSPERTIZA` → `Enter` → `Ctrl+Alt+2` → unos → `Tab` → unos → `Tab` → unos → 3×`Tab` do `Automatski tekst` → `Enter` → native confirm `Enter` → `Ctrl+E`.

**Izmereno:**

- `/` fokusira `#dq`; pretraga `11-26` filtrira; od polja pretrage do prvog reda treba **8 Tabova** (`dAdvBtn`, 6 filtera, prvi red).
- Enter na red otvara `#dOrder`; fokus je na `ordEdit`; do kartice `EKSPERTIZA` treba **5 Tabova** (`ordSame`, `ordClose`, `ordDel`, `PRIJEM (REVERS)`, `EKSPERTIZA`).
- Enter otvara dokument; ponovo je aktivan element **`BODY`**, ne prvo polje.
- `Ctrl+Alt+2` fokusira `t_u_posle_dopune`; Tab vodi na `t_struja_testa` (320) i `t_u_opterecenje` (9,4); unos ih menja.
- **`Ctrl+Alt+5` nije radio dok je fokus bio u polju `t_u_opterecenje`** (shortcuts.js ignorše editable targete). Tek posle 3 Tab koraka (`Elektrolit` summary, `bAuto`) fokus je došao na `Automatski tekst`.
- Enter na `Automatski tekst` otvara native confirm „Zameniti postojeći tekst mišljenja automatskim?“ (Enter potvrđuje); fokus se vraća na `m_misljenje`; tekst i zaključak su popunjeni.
- `Ctrl+E` izvozi Word; toast „Dokument je izvezen i sačuvan u istoriji.“; fajl je u download folderu; fokus ostaje u formi.

**Gde navigacija postaje nelogična:**

- Posle otvaranja dokumenta nema fokusa; Tab od `BODY` tek tada ide na `f_id_br` (readonly, ali fokusabilan).
- Sekcijska prečica ne radi iz polja, tako da je za prelazak iz Testiranja u Nalaz potrebno Tab kroz preostala polja ili posebno napuštanje polja.
- Modal stavlja izmenu/akcije naloga ispred dokumenata; do Ekspertize je 5 Tabova, do Opravdane 7.

**Nepotrebni Tab koraci:** 8 do reda posle pretrage; 5 do Ekspertize; 3 od poslednjeg test polja do `Automatski tekst`; `bSave`/damage/`show-age` tek posle 29–34 Tab stopa u formi.

**Preskočeni važni elementi:** nema preskakanja polja; polja `m_misljenje`, `m_zakljucak` i obavezni uslovi nisu zvučno/tekstualno označeni.

**Mogućnost slučajne pogrešne akcije:** srednja — native confirm za automatski tekst je bezbedan (može se otkazati), ali globalni `Esc` u formi napušta dokument; `Enter` na `<select>` preusmerava fokus (vidi P2-03).

---

### Scenario C — Opravdana reklamacija

**Da li je moguće završiti bez miša:** **DA** — generisan je `Opravdana reklamacija(2-24)-ANA PRIMERIĆ.docx`.

**Korišćeni tasteri:** `/` → `2-24` → 8×`Tab` → `Enter` → 7×`Tab` do `OPRAVDANA` → `Enter` → `Ctrl+Alt+5` → `Shift+Tab` do radio grupe → `ArrowRight` → `Tab` → `o_komentar` → unos → `Ctrl+E`.

**Izmereno:**

- Do kartice `OPRAVDANA` treba **7 Tabova** od `ordEdit`.
- Posle otvaranja dokumenta fokus je `BODY`; `Ctrl+Alt+5` fokusira `o_komentar` (polje komentara), ne radio odluku, jer `focusFree` preskače radio inpute.
- `Shift+Tab` sa `o_komentar` ulazi u radio grupu na `od_kapacitet` (poslednji radio); `ArrowRight` prelazi na `od_kratak` i menja `checked` na `kratak`; fokus ostaje na radio inputu.
- `Tab` vraća na `o_komentar`; unos komentara i `Ctrl+E` izvoze Word; dokument je sačuvan.

**Gde navigacija postaje nelogična:**

- Sekcijska prečica vodi na komentar **ispod** odluke, pa korisnik mora unazad (Shift+Tab) da bi došao do obavezne odluke; vizuelno je odluka iznad komentara.
- `Enter` na radio ne radi ništa posebno (standardno), `Space`/strelice rade; radio polja nemaju jasno označeno da su obavezna.
- Ako se odabere ćelija sa kratkim spojem, odluka se popunjava, ali fokus ostaje na dugmetu ćelije; korisnik mora da skroluje/pomera fokus do izvoza.

**Nepotrebni Tab koraci:** dozvoljena su 3 režima (`Opterećenje`, `Kapacitet`) i `6` dugmadi ćelija; svi su u Tab nizu pre odluke.

**Preskočeni važni elementi:** obavezna odluka se otkriva tek pri izvozu (toast „Izaberite odluku o reklamaciji.“) — nije preskočena u DOM-u, ali nije istaknuta.

**Mogućnost slučajne pogrešne akcije:** niska/srednja — strelice na radio grupi mogu promeniti odluku; nema potvrde, ali promena je vidljiva.

---

### Scenario D — Servisni izveštaj

**Da li je moguće završiti bez miša:** **DA** — PDF izvoz je pokrenut; toast „Dokument je izvezen i sačuvan u istoriji.“, ali je ostao print `iframe` (vidi P2-07).

**Korišćeni tasteri:** `/` → `2-24` → 8×`Tab` → `Enter` → 6×`Tab` do `SERVISNI IZVEŠTAJ` → `Enter` → `Ctrl+Alt+5` → unos mišljenja → `Tab` → unos zaključka → `Ctrl+Shift+P`.

**Izmereno:**

- Do kartice `SERVISNI IZVEŠTAJ` treba **6 Tabova** od `ordEdit`.
- Ako nalog već ima drugi finalni dokument, `blockedBy` može prikazati potvrdu; u testu je bila prihvaćena native confirm dijalogom.
- Posle otvaranja fokus je `BODY`; `Ctrl+Alt+5` fokusira `m_misljenje`; Tab vodi na `m_zakljucak`; unos radi.
- `Ctrl+Shift+P` je pokrenuo PDF; toast je uspešan; u DOM-u je ostao jedan `iframe`; ručno uklanjanje iframe-a je bilo potrebno da bi test nastavio.

**Gde navigacija postaje nelogična:**

- Ista forma kao Ekspertiza; nema tastaturnog objašnjenja razlike između ta dva dokumenta.
- PDF izvoz preuzima fokus na skriveni iframe; u realnom WebView2/print dijalogu korisnik mora da završi native dijalog pre povratka u aplikaciju.

**Nepotrebni Tab koraci:** isto kao Ekspertiza (17 polja pre test dugmadi, 3 Tab-a do `Automatski tekst`).

**Preskočeni važni elementi:** nema.

**Mogućnost slučajne pogrešne akcije:** srednja — native confirm kod `blockedBy` i print dijalog mogu se pojaviti bez jasnog fokusa u aplikaciji.

---

### Scenario E — Pretraga i izmena

**Da li je moguće završiti bez miša:** **DA** — pronađen nalog `12-26`, izmenjen telefon na `060999888`, sačuvan kroz `Ctrl+S`, promena potvrđena u `Nal.peek('12-26')`.

**Korišćeni tasteri:** `/` → `12-26` → 8×`Tab` → `Enter` → `Enter` na `ordEdit` → 7×`Tab` do `f_telefon` → `Ctrl+A` → unos → `Ctrl+S`.

**Izmereno:**

- `Enter` na redu otvara `#dOrder` sa fokusom na `ordEdit`; `Enter` odmah otvara formu `NALOG` za izmenu; fokus je `BODY`.
- Do `f_telefon` treba **7 Tabova** od `BODY` (preko `f_id_br`, `f_prodavac`, `f_korisnik`, `f_adresa`, `f_mesto_korisnika`, `f_email`).
- `Ctrl+A` selektuje staru vrednost, unos je menja, `Ctrl+S` čuva; toast „Nalog 12-26 je sačuvan.“; fokus posle čuvanja je `BODY`, `view='dash'`, `doc` ostaje `NALOG`.

**Gde navigacija postaje nelogična:**

- Odmah posle otvaranja izmene fokusa nema; sedam Tabova do telefona je sporo za čestu izmenu.
- Posle čuvanja nema fokusa na redu naloga niti na pretrazi; vraćanje na tastaturni rad zahteva ponovni Tab kroz navigaciju ili `/`.

**Nepotrebni Tab koraci:** 7 do telefona; 4 ikonice u modalu pre dokumenta.

**Preskočeni važni elementi:** `f_id_br` je readonly ali u Tab redu (može se kopirati — korisno); `t_u_prijem` je u redu.

**Mogućnost slučajne pogrešne akcije:** srednja — `Enter` na `ordEdit` je prva akcija u modalu; ako korisnik misli da otvara prvi dokument, otvoriće izmenu naloga.

---

### Scenario F — Fotografije

**Da li je moguće završiti bez miša:** **NE za dodavanje i pregled; delimično za brisanje.**

**Izmereno:**

- Nakon otvaranja Ekspertize dodat je sintetički thumbnail (setup kroz aplikacioni API radi pripreme testa) i pregledan je DOM sekcije:
  - `<label class="btn">Dodaj fotografije<input type="file" ... hidden></label>` → **label `tabIndex = -1`, input `hidden=true`, `display:none`**.
  - Jedini fokusabilan element u sekciji je `<button title="Ukloni">×</button>` (`tabIndex=0`).
  - `Ctrl+Alt+6` ne postavlja fokus ni na jednu kontrolu u sekciji (fokus ostaje `BODY`), jer `focusFree` ne nalazi fokusabilno polje/textarea/select.
- Enter na fokusiranom dugmetu `×` **odmah briše fotografiju** iz IndexedDB; nema potvrde, nema undo-a, nema toast obaveštenja; broj fotografija pada sa 1 na 0.
- U kodu i DOM-u nema lightbox-a, zoom-a, prethodne/sledeće fotografije, galerije ni načina da se otvori pregled; tastaturna navigacija kroz fotografije i zatvaranje pregleda nisu primenljivi jer pregled ne postoji.
- Nema fokusabilnog načina da se pokrene file chooser za ručno dodavanje fotografija.

**Gde navigacija postaje nelogična:** sekcija je potpuno slepa ulica za tastaturu: nema ulaza (upload), nema pregleda, postoji samo destruktivni izlaz (×).

**Nepotrebni Tab koraci:** nema ih u sekciji (nema dovoljno kontrola); problem je suprotan — nema dovoljno fokusabilnih kontrola.

**Preskočeni važni elementi:** `Dodaj fotografije` i preview/gallery; fokus ih u potpunosti preskače.

**Mogućnost slučajne pogrešne akcije:** **visoka** — Enter na jedinom fokusabilnom dugmetu `×` trajno briše fotografiju bez potvrde.

---

## 4. Problematika fokusa i TAB redosleda

### 4.1 Dashboard — izmereni Tab redosled

Od `BODY` na startu stranice:

1. `bHome` (Radni nalozi)
2. `bHist` (Dokumenti)
3. `bStat` (Statistika)
4. `bSet` (Podešavanja)
5. `select#m_serviser`
6. `dXls` (Excel)
7. `dNew` (Novi nalog)
8. `input#dq` (pretraga)
9. `#dAdvBtn` (Sortiranje i filteri)
10–15. šest filter chipova (`Svi`, `Otvoreni`, `Čeka preuzimanje`, `Završeni`, `Opravdane`, `Neopravdane`)
16. prvi red naloga `.ord` (`PRIJEM`…)

- Redovi su `<div role="button" tabindex="0">`; **Enter i Space rade** i otvaraju modal; fokus ima jasan 2 px outline.
- **Strelice ne pomeraju fokus** između redova; nema `Home`/`End`; nema roving tabindex-a; svih 12 redova su posebni Tab stopovi.
- Nakon pretrage `/` fokus je na `#dq`; do prvog reda treba **8 Tabova** (filteri su između).
- Nema skip linka niti prečice „fokus na prvi red“; `/` je najbolji postojeći ulaz.

### 4.2 Forma — izmereni Tab redosled (Ekspertiza)

Od `BODY` nakon otvaranja dokumenta, prvi Tab ide na `f_id_br`; zatim redom:

`f_id_br` → `f_prodavac` → `f_korisnik` → `f_adresa` → `f_mesto_korisnika` → `f_email` → `f_telefon` → `f_model` → `f_v` → `f_ah` → `f_cca` → `f_serijski` → `f_garancija` (SELECT) → `f_d_proizvodnja` → `f_d_prodaja` → `f_d_prijem` → `t_u_prijem` → `Opterećenje` → `Kapacitet` → `Opterećenje + Kapacitet` → `Bez testa` → `bMasa` → `t_u_posle_dopune` → `t_struja_testa` → `t_u_opterecenje` → `summary` Elektrolit → `bAuto` → `bTplAll` → `m_misljenje` → `m_zakljucak` → `bSave` → `damage_case` → `damage_terminal` → `show-age` → `BODY` (tranzicija) → `bHome` → sekcijski nav… → `bDocType` → `bSnap` → …

- Redosled u osnovnim poljima je **prirodan i logičan**; 17 polja pre test dugmadi je dugo, ali odgovara DOM rasporedu.
- `f_v`, `f_ah`, `f_cca` se popunjavaju automatski za poznat model i ostaju u Tab redu (mogu se ručno ispraviti) — ispravno.
- `t_m_diff` i `t_preracunato_c20` su `readonly tabindex="-1"` — namerno preskočeni (dobro).
- `m_misljenje`/`m_zakljucak` u nizu su logični; `show-age` je poslednji u formi (u desnom panelu).
- Enter u tekstualnom polju prelazi na **sledeće tekstualno polje**, ali na `<select>` `f_garancija` **ne otvara select** — prebacuje fokus na `f_d_proizvodnja` (vidi KB-P2-03).
- Unutar `textarea` običan Enter pravi novi red; Ctrl+Enter prelazi na sledeće polje umesto da bude „potvrdi glavnu akciju“.
- Dinamička polja (`+ Težina`) su u DOM-u između test sekcija i kad se otvore ulaze u Tab red prirodno; međutim, ako je fokus na `bMasa`, Tab ide u test polja (ne u novootkrivena polja odmah) — očekivano s obzirom na DOM, ali treba biti svestan.

### 4.3 Vizuelni fokus

| Kontrola | Izmereni stil fokusa | Ocena |
|---|---|---|
| Dugmad (`button`) | `outline: solid 2px rgb(21,23,28); outline-offset: 2px` | Jasno, dobro |
| Red naloga `.ord` | `outline: solid 2px rgb(21,23,28); outline-offset: 2px` + promena pozadine | Jasno, dobro |
| Polja `input/select/textarea` | `outline: none`; plava donja linija 1 px + `box-shadow: inset 0 -1px 0 0` | Vidljivo ali **slabo** u odnosu na dugmad; na svetloj temi lako se previdi |
| Checkbox/radio obični | native focus ring (browser) + global `:focus-visible` outline | U redu |
| `.dchip` checkbox (fizičko oštećenje) | input je 1×1 px, opacity 0, `pointer-events:none`; CSS `:has(input:focus-visible)` daje 2 px outline na labeli | Dobro rešeno; testiran CSS |
| `#m_serviser` select | select je prekriven preko `.nserv` labela, opacity 0; `.nserv:focus-within` daje 2 px outline | Funkcionalno |
| `.ord` u Linear izgledu | `box-shadow: 0 0 0 2px var(--a) inset` | U redu |
| Scroll container `#statBody`, `#mprev` | dobijaju fokus i globalni outline; izgledaju kao običan tekst koji je „selektovan“ | Zbunjuje (vidi P2-02) |

### 4.4 Gubitak i vraćanje fokusa — izmereni slučajevi

| Akcija | Aktivan element posle akcije | Očekivano |
|---|---|---|
| Izbor dokumenta u `#dOrder` (`Enter`) | `BODY` | Prvo polje / sekcija dokumenta ili naslov |
| Otvaranje izmene naloga (`ordEdit` → `Enter`) | `BODY` | `f_korisnik` ili prvo polje naloga |
| Čuvanje izmene naloga (`Ctrl+S`) | `BODY` (`view=dash`) | Red naloga ili pretraga |
| `Esc` iz forme (dashboard) | `BODY` | Red naloga / poslednji fokusirani red ili pretraga |
| `Esc` iz forme dokumenta (`Hist` auto-save) | `BODY` | Isto |
| Izbor stavke u meniju tipa dokumenta | `BODY` | `bDocType` ili prvo polje novog dokumenta |
| `Esc` u meniju tipa dokumenta dok je fokus na stavci | `BODY` | `bDocType` |
| `Esc` u meniju šablona dok je fokus na stavci | `BODY` | `bTplAll` |
| Enter na `×` za fotografiju | `BODY` | Sledeći thumbnail ili bezbedno dugme |
| Zatvaranje `#dSet` preko Esc | `bSet` | Ispravno |
| Zatvaranje `#dHist` preko Esc | `bHist` | Ispravno |
| Zatvaranje `#dMail` preko Esc | `bMail` | Ispravno |
| Zatvaranje `#dStat` preko Esc | `bStat` | Ispravno |
| Zatvaranje `#dOrder` preko Esc | prethodni red `.ord` | Ispravno (dobar native dialog) |
| `dSetup` Esc u koraku 1 i 2 | ostaje otvoren | Ispravno (wizard se ne može slučajno zatvoriti) |
| PDF izvoz (`Ctrl+Shift+P`) | `IFRAME` (print iframe) | Trigger dugme / form polje nakon štampe |
| Batch PDF `#dPdfAll` Esc | dijalog zatvoren, nema fokusa na logičnom mestu; `PA.run` ostaje true | Zaustavi posao i vrati fokus |

### 4.5 Tekstualne prečice i unos

- **Radi (izmereno):** `Ctrl+A` selektuje ceo tekst polja (`[0,3]`); `Shift+ArrowRight` proširuje selekciju (`[0,2]`); `Shift+ArrowLeft` od kraja (`[4,5]`); `Home`/`End` pomeraju kursor; `Ctrl+C` / `Ctrl+V` kopira i nalepi vrednost; `Ctrl+Z` vraća prethodnu vrednost (`XYZ` → `ABC`).
- **Napomena:** aplikacija ne blokira ove native prečice; rade u tekstualnim poljima i textarea. Numerička polja vrše sanitizaciju na `input` i normalizaciju na `focusout`, što je u skladu sa unosom.
- **Ne radi / nije implementirano:** strelice/Home/End za kretanje kroz redove dashboarda, stavke menija i kartice; `ArrowLeft/Right` za tabove Podešavanja; `Home/End` u autocomplete listi; `Ctrl+F`/`Ctrl+N`/`Ctrl+P` standardne aplikacione prečice ne postoje (vidi sekciju 7).

### 4.6 Skrivene/nedostupne kontrole

- **Fotografije:** label `.btn` i hidden file input — nije fokusabilno (P1-01).
- **Potpis servisera:** `.sbtn` label sa hidden file input — nije fokusabilno; edit/delete dugmad jesu, upload nije (P1-02).
- **Custom šablon brisanje:** `<i data-del="0">×</i>` unutar dugmeta šablona — `tabIndex=-1`, nema keyboard aktivacije (P2-08).
- **Scroll containeri** `#statBody`, `#mprev` su slučajno u Tab redu (Chromium ih čini fokusabilnim zbog `overflow:auto`), iako nisu interaktivni (P2-02).
- **`#m_serviser`** je opacity 0 iznad labela, ali je fokusabilan i ima `.nserv:focus-within` ring — namerno i prihvatljivo.
- **`f_id_br` readonly** je fokusabilan u dokumentu (može se selektovati/kopirati) — prihvatljivo; `t_m_diff`/`t_preracunato_c20` su namerno izvan Taba.

---

## 5. Problemi u modalima i dijalozima

| Dijalog | Inicijalni fokus | Tab/Shift+Tab unutar? | Esc | Fokus posle zatvaranja | Destruktivne akcije / napomene |
|---|---|---|---|---|---|
| `#dSetup` wizard | `su_naziv` | Da, ali poslednji Tab ide na `BODY` / poslednji `stDone`; Shift+Tab sa `stDone` nazad | **Ne zatvara** (cancel preventDefault u oba koraka) | Nije primenljivo (još je otvoren) | Skip/Dalje/Završi su dugmad; korak 2 fokusira unos novog servisera; nema zaštite od gubitka unosa ako se klikne Skip? skip je eksplicitan |
| `#dOrder` | `ordEdit` | Da; posle `ordBack` Tab ide na `BODY`; Shift+Tab sa `ordEdit` na `BODY` | Zatvara; fokus na prethodni red | Red naloga — ispravno | 4 ikonice (izmeni/novi za istog/zatvori/obriši) pre kartica; `ordDel` zahteva native confirm; fokus nije na prvoj kartici |
| `#dHist` Dokumenti | `hq` (pretraga) | Da; mnogo akcija po dokumentu u nizu; posle poslednjeg dugmeta verovatno `BODY` | Zatvara; fokus na `bHist` | `bHist` — ispravno | Svaki dokument ima PDF/Uvezi/Obriši; `Obriši` je obično dugme u nizu; native confirm generički |
| `#dStat` | `#statBody` (scroll div) | Da; `#statBody` je prvi stop, zatim `Zatvori`, pa `BODY` | Zatvara; fokus na `bStat` | `bStat` — ispravno | Inicijalni fokus na neinteraktivni scroll sadržaj je zbunjujuć; `Zatvori` je poslednji |
| `#dSet` Podešavanja | prvi tab `Servis` | Da; tabovi su pojedinačni Tab stopovi; posle `bSetSave` Tab na `BODY`; Shift+Tab sa prvog taba na `DIALOG` | Zatvara; fokus na `bSet` | `bSet` — ispravno | Tabovi `role=tablist` bez `role=tab`/`aria-selected`; strelice ne rade; 6 tabova pa 129 kontrola u Dokumentima; nema potvrde za nesačuvane izmene pri Esc |
| `#dMail` | `mn` | Da; posle `bMailCopy` na `BODY`; `#mprev` je dodatni Tab stop | Zatvara; fokus na `bMail` | `bMail` — ispravno | `mprev` nije interaktivan ali je fokusabilan; native `mailto:`/clipboard dugmad rade |
| `#dPdfAll` | `pa_stop` | Da; `pa_stop` je jedini fokusabilni, pa `BODY` | **Zatvara dijalog, ali `PA.run` ostaje `true`; posao se ne zaustavlja** | Nije vraćen na logičan opener | P1/P2: Esc zaobilazi `PA.close()`/cleanup; sledeći batch izvoz može biti blokiran (`if(PA.run)return`) |
| Native `confirm`/`prompt` | browser default | Native dijalog (ne DOM) | Esc/Cancel radi | Vraća fokus na otvarača | `confirm` brisanja naloga/dokumenta i `prompt` za šablon su keyboard-dostupni; destruktivni confirm treba bezbedan default (predlog: custom dijalog sa fokusom na Otkaži) |

**Posebno:** `#dOrder`, `#dHist`, `#dStat`, `#dMail`, `#dSet`, `#dPdfAll` su `<dialog>` otvoreni preko `showModal()`. Pozadinske kontrole nisu bile fokusirane tokom Tab/Shift+Tab prolaza (inert), ali na granicama fokus prelazi na `BODY` ili sam `DIALOG` pre nego što se vrati u modal. To nije probijanje u pozadinske kontrole, ali nije čist fokus ciklus i u WebView2 treba proveriti da li se isto ponaša.

---

## 6. Postojeće tastaturne prečice

### 6.1 Aplikacione prečice (pronađene u kodu)

| Prečica | Akcija | Gde važi | Kod / napomena |
|---|---|---|---|
| `Tab` / `Shift+Tab` | sledeći/predhiodni fokusabilni element | globalno | native browser; redosled vidi sekciju 4 |
| `Enter` | aktivira dugme/link/red; u formi prelazi na sledeće tekstualno polje | dugmad/redovi/forme | `js/app.js:11-16`; **na `<select>` preusmerava fokus** (KB-P2-03); u textarea običan Enter = novi red |
| `Space` | aktivira dugme/checkbox/radio; na redu `.ord` otvara modal | globalno | native + `ui/dashboard.js:162` |
| `Esc` | zatvara aktivni autocomplete/meni; u formi vraća na dashboard; u dijalogu zatvara (osim `dSetup`) | globalno | `js/app.js:5-6`, `ui/shortcuts.js:75-84`, `ui/autocomplete.js:8`; **ako autocomplete nema listu, `Esc` napušta formu** |
| `Ctrl+S` | sačuvaj nalog (NALOG) / sačuvaj snapshot u istoriju | dashboard (blokira browser save), forma | `js/app.js:7-8`; u dashboardu `preventDefault` bez akcije; u dijalogu nije eksplicitno blokiran (vidi napomenu) |
| `Ctrl+Shift+P` | Izvezi PDF | forma | `js/app.js:9`; u dashboardu rani `return` ignoriše; otvara print iframe/print dijalog |
| `Ctrl+E` | Izvezi Word | forma | `js/app.js:10`; na dashboardu nije blokiran, pa u eksternom browseru može otvoriti address/search bar |
| `Ctrl+Alt+1..6` | fokus na sekciju Predmet/Testiranje/Elektrolit/Revers/Nalaz/Fotografije | forma, van editable polja i bez otvorenog dijaloga | `ui/shortcuts.js:94-98`; u poljima **ignorisano**; indeks prati DOM redosled (skriveni Revers utiče na broj) |
| `Ctrl+Alt+N` | Novi nalog (uz potvrdu ako je forma prljava) | van editable polja / bez dijaloga | `ui/shortcuts.js:32-39, 100` |
| `Ctrl+Alt+F` | fokus na pretragu; ako nije dashboard, prvo `goDash()` | van editable polja / bez dijaloga | `ui/shortcuts.js:19-31, 101`; iz forme može pokrenuti `goDash()` potvrdu |
| `Ctrl+Alt+H` | otvori Dokumente | van editable polja / bez dijaloga | `ui/shortcuts.js:45-50, 102` |
| `Ctrl+Alt+D` | povratak na dashboard | van editable polja / bez dijaloga | `ui/shortcuts.js:40-44, 103` |
| `Ctrl+Alt+O` | otvori Podešavanja | van editable polja / bez dijaloga | `ui/shortcuts.js:51-56, 104` |
| `/` | fokus na pretragu | dashboard, van editable polja i bez dijaloga | `ui/shortcuts.js:86-91` |
| `Enter` na fokusiranom `<summary>` (`Elektrolit`) | otvara/zatvara sekciju | forma | native `<details>` |
| strelice na `<select>` / radio grupi | menjaju vrednost/selekciju | forma/dijalozi | native; potvrđeno za `f_garancija` i `o_odluka` |
| `Ctrl+A`, `Ctrl+C`, `Ctrl+V`, `Ctrl+Z`, `Shift+strelice`, `Home`, `End` | standardno uređivanje teksta | tekstualna polja | native; izmereno u testu |
| native `confirm`/`prompt` | Enter/Esc/Tab | brisanje, šablon, potvrde | browser native; nema custom fokus menadžment |

### 6.2 Neslaganja i rizici postojećih prečica

- **Editable polja blokiraju sve `Ctrl+Alt+...` prečice** (`ui/shortcuts.js:93-94`), uključujući skok na sekcije i pretragu — najčešće mesto gde je korisnik (unutar forme) nema te prečice.
- **`Ctrl+Alt` je na mnogim rasporedima AltGr**, pa je blokiranje u poljima namerno; to znači da iste prečice ne mogu da se koriste kao globalne bez rizika od unosa karaktera. Potrebna je druga kombinacija za navigaciju (npr. `Alt+1..6` ili `Ctrl+Shift+...`).
- **`Ctrl+E` na dashboardu nije `preventDefault`**; u eksternom Edge/Chrome browseru otvara pretragu/adresnu traku (u WebView2 verovatno nema efekta, ali treba proveriti).
- **`Ctrl+Shift+P`/`Ctrl+E`/`Ctrl+S` nisu ograničeni na otvoreni dijalog u kodu** (`js/app.js:8-10` ne proverava `dialog[open]`); potrebno je proveriti u WebView2 da li se ponašaju dok je modal otvoren i onemogućiti ih kada modal zahteva fokus.
- **`Esc` je preširok:** u formi izlazi na dashboard, a u autocomplete-u se zaustavlja samo ako postoji lista (`ui/autocomplete.js:6-8`); bez liste isti `Esc` napušta formu.
- **`Ctrl+Alt+1..6` indeksira DOM listu**, ne vidljive sekcije; za Revers/Opravdanu skriveni `Revers` button pomera značenje brojeva (npr. `Ctrl+Alt+4` ne radi u Opravdanoj, a `5` je Nalaz).
- Nema prečice za čuvanje šablona, izmenu naloga, otvaranje pretrage iz forme, potvrdu/otkazivanje dijaloga izuzev native, ni pregled prečica.

---

## 7. Predlog novih tastaturnih prečica

> Predlozi su predlog, ne implementacija. Svaka kombinacija je proverena u odnosu na postojeće prečice, browser/WebView2 i Windows ponašanje.

| Predlog | Svrha | Sudar / rizik | Preporuka |
|---|---|---|---|
| **`Alt+1..6`** | fokus na sekcije Predmet, Testiranje, Elektrolit, Revers/Nalaz/Odluka, Fotografije; radi i iz polja | Windows nema standardne Alt+broj prečice; browser nema (Alt+broj nije tab switch — to je Ctrl+1..8); na AltGr rasporedima AltGr je Ctrl+Alt, ali čist Alt+broj nije AltGr; treba proveriti u WebView2 i srpskom Latin rasporedu | **Preporučeno** kao primarna sekcijska navigacija; zadržati `Ctrl+Alt+1..6` kao nasleđe, ali primarno `Alt+1..6`; za Opravdanu labela „Odluka“ |
| **`Alt+N`** ili zadržati `Ctrl+Alt+N` | Novi nalog | `Ctrl+N` je u Chrome/Edge/WebView2 standard „novi prozor“ — ne koristiti kao primarno bez `preventDefault` i svesne odluke; `Alt+N` nema standardni konflikt | Preporučiti `Alt+N` uz potvrdu ako je forma prljava; zadržati `Ctrl+Alt+N` |
| **`Ctrl+F`** (ili `Alt+F`) | fokus na pretragu naloga iz bilo kog ekrana | `Ctrl+F` je browser „Find in page“; u WebView2 se može presresti kada je app fokusirana (standardno za poslovne aplikacije), ali u eksternom browser fallback-u menja ponašanje; `Alt+F` nema konflikt ali je manje intuitivno | Ako je WebView2 primarni host: **`Ctrl+F`** uz `preventDefault`, uz očuvanje `Ctrl+Alt+F` kao rezerve. Ako se mora sačuvati browser Find: `Alt+F` |
| **`Ctrl+S`** | čuvanje naloga/dokumenta | standardni browser „Save page“; app već presreće u dashboardu i formi | **Zadržati**, proširiti na bezbedno ponašanje unutar dijaloga (sačuvaj dijalog, ne dokument ispod) i jasno prikazati „Sačuvano“ |
| **`Ctrl+P`** | PDF/štampa dokumenta | standardni browser/WebView2 „Print“; `Ctrl+Shift+P` je postojeći | Ako app želi `Ctrl+P`, presresti i usmeriti na PDF/print preview uz potvrdu; zadržati `Ctrl+Shift+P` kao alias; u eksternom browseru očekivati da će browser otvori svoj print ako se ne presreće |
| **`Ctrl+Enter`** | potvrda glavne akcije u dijalogu (npr. Sačuvaj podešavanja / potvrdi bezbednu akciju); u formi eventualno izvezi primarni dokument | Trenutno u `textarea` `Ctrl+Enter` prelazi na sledeće polje (`js/app.js:11-16`); browser retko koristi Ctrl+Enter; za destruktivne potvrde ne sme biti default OK | Uvesti **samo u dijalozima za primarnu bezbednu akciju**, uz vidljivo dugme; u formi tek nakon što se ukloni staro ponašanje Ctrl+Enter i uz validaciju; nikada za brisanje bez potvrde |
| **`Esc`** | hijerarhijski: zatvori autocomplete → meni → dijalog → ako je forma prljava `Sačuvaj/Odbaci/Ostani` → dashboard | postojeći `Esc` u formi već vraća na dashboard; browser fullscreen/stop loading | **Preporučeno** preurediti `Esc` kontekstualno; ne napuštati formu ako je autocomplete otvoren ili ako unos nije sačuvan bez potvrde |
| **`Ctrl+/`** ili `F1` | pregled svih prečica / pomoć | `F1` u browseru/WebView2 otvara help; `Ctrl+/` nema standardni browser konflikt (u nekim editorima komentar) | Preporučiti `Ctrl+/` za modal „Prečice“ (i `?` na dashboardu van polja kao alias) |
| **`Alt+E`** ili `Ctrl+Alt+E` | Izmeni podatke otvorenog naloga (iz modala/forme) | Alt+E nema browser standard; Ctrl+Alt+E je slobodan ako se odustane od AltGr rizika | Opciono; korisno za Scenario E, ali nije neophodno ako modal ima fokus na `ordEdit` |
| **`Delete`** | brisanje izabrane fotografije/šablona **sa potvrdom/undo** | u inputima Delete briše tekst; koristiti samo kad fokus nije editable | Nije prioritetno; bolje fokusabilno dugme + confirm/undo |
| **`Home`/`End`/`Arrow`** u listama/menijima | kretanje kroz redove naloga, dokumente, meni tipa dokumenta, šablone, tabove Podešavanja | nema konflikt sa browserom kada je fokus na odgovarajućem elementu; potrebno sprečiti scroll stranice | **Preporučeno** implementirati roving tabindex/ARIA obrasce; nije klasična prečica ali je deo tastaturne navigacije |

**Zaključak o predlozima:** Najveći dobitak bez rizika su `Alt+1..6` (dostupno i iz polja), `Alt+N`, kontekstualni `Esc` i `Ctrl+/` pomoć. `Ctrl+F`/`Ctrl+P`/`Ctrl+N` su standardne browser prečice i mogu se koristiti samo ako je WebView2 primarni host i ako se eksplicitno presreću; ne uvoditi ih kao „globalne“ bez te odluke.

---

## 8. Svi pronađeni problemi sa prioritetima

### P0 — Kritično

#### KB-P0-01 — `Esc` u formi novog naloga tiho odbacuje unos

- **Ekran/komponenta:** Forma `NALOG` + globalni `Esc` (`js/app.js:5-6`, `ui/dashboard.js:105`, `ui/form.js:168-169`, `ui/form.js:12` `Hist.hasContent`).
- **Koraci za reprodukciju:** Dashboard → `Ctrl+Alt+N` → uneti `Prodavac`, `Adresa`, `Mesto`, `Email`, `Telefon`, `Datum prodaje` (bez `Korisnik`/`Model`/`Serijski`) → pritisnuti `Esc`.
- **Očekivano ponašanje:** `Esc` prvo zatvara aktivni autocomplete/meni; ako je forma prljava, prikazuje izbor `Sačuvaj / Odbaci / Ostani` ili čuva nacrt; nikada ne odbacuje unos bez potvrde.
- **Stvarno ponašanje:** `goDash()` proverava samo `Hist.hasContent(snap())` (korisnik/model/serijski); pošto su prazni, nema `confirm` dijaloga, `VIEW` prelazi na `dash`, sva uneta polja su izgubljena; `saveDraft` za `NALOG` ne radi, a statusna traka je ranije prikazivala „Nacrt sačuvan“.
- **Prioritet:** **P0**
- **Predlog:** Kontekstualni `Esc` + autosave nacrta `NALOG` (ili tačan status „Nije sačuvano“) + modal sa tri dugmeta i fokusom na `Ostani`; proširiti `hasContent` na sva polja naloga.
- **Složenost:** S/M

#### KB-P0-02 — `Enter` na `×` briše fotografiju bez potvrde ili undo-a

- **Ekran/komponenta:** Sekcija Fotografije (`ui/photos.js:39-46`, `index.html:186-188`).
- **Koraci za reprodukciju:** Otvoriti nalog sa fotografijom → fokusirati `×` (jedini fokusabilni element u sekciji) → pritisnuti `Enter`.
- **Očekivano ponašanje:** Potvrda ili undo toast; jasno razdvajanje brisanja iz dokumenta i trajnog brisanja; fokus na sledeći thumbnail ili bezbedno dugme.
- **Stvarno ponašanje:** `PHOTOS` i IndexedDB se odmah ažuriraju, fotografija nestaje, nema dijaloga/undo-a; fokus pada na `BODY`.
- **Prioritet:** **P0**
- **Predlog:** Fokusabilno dugme `Ukloni` sa potvrdom ili undo toastom (5–8 s), ili „Ukloni iz PDF-a“ odvojeno od trajnog brisanja; nakon brisanja fokus pomeriti na susedni thumbnail.
- **Složenost:** S

### P1 — Visok prioritet

#### KB-P1-01 — Dodavanje fotografija nije dostupno tastaturom

- **Ekran/komponenta:** `#sec-photo`, `label.btn` + `input[type=file][hidden]` (`index.html:187`, `ui/photos.js:47-52`).
- **Koraci za reprodukciju:** Otvoriti dokument → `Ctrl+Alt+6` ili Tab do sekcije Fotografije → pokušati fokusirati/aktivirati `Dodaj fotografije`.
- **Očekivano ponašanje:** Fokusabilno dugme/veza `Dodaj fotografije` koje na `Enter`/`Space` otvara file picker.
- **Stvarno ponašanje:** Label ima `tabIndex=-1`, input je `hidden`/`display:none`; nijedna kontrola za dodavanje nije u Tab redu; `Ctrl+Alt+6` ostavlja fokus na `BODY`; miš je neophodan.
- **Prioritet:** **P1**
- **Predlog:** Zameniti labelu pravim `<button type="button">` koji poziva skriveni input (ili omogućiti inputu fokus i `sr-only` stil umesto `hidden`) + keyboard handler; zadržati drag&drop kao alternativu.
- **Složenost:** S

#### KB-P1-02 — Učitavanje/zamena potpisa servisera nije dostupno tastaturom

- **Ekran/komponenta:** Podešavanja → Servis → `sigList` (`ui/settings.js:18-38`, posebno `21`).
- **Koraci za reprodukciju:** Otvoriti Podešavanja (`Ctrl+Alt+O`) → Tab kroz red servisera → pokušati fokusirati „Učitaj potpis“/„Zameni potpis“.
- **Očekivano ponašanje:** Fokusabilno dugme za izbor slike potpisa koje otvara file picker.
- **Stvarno ponašanje:** To je `<label class="sbtn">` sa `input[type=file][hidden]`; label `tabIndex=-1`, input `display:none`; Tab vidi samo `Izmeni ime` i `Izbriši servisera`; upload potpisa zahteva miš.
- **Prioritet:** **P1**
- **Predlog:** Koristiti `<button type="button">` umesto labele ili dodati `role="button" tabindex="0"` + `keydown` za Enter/Space; fokus nakon odabira vratiti na red.
- **Složenost:** S

#### KB-P1-03 — Fokus se gubi na `BODY` nakon ključnih prelaza

- **Ekran/komponenta:** `openOrder`/`Hist.apply` (`ui/dashboard.js:116-123`), `editNalog` (`ui/dashboard.js:128`), `saveNalog` (`ui/dashboard.js:140-147`), `goDash` (`ui/dashboard.js:105`), doc menu (`ui/dashboard.js:124`), tpl menu (`ui/form.js:98-105`).
- **Koraci za reprodukciju:** (a) Dashboard → red → `Enter` → kartica `EKSPERTIZA` → `Enter`; (b) `ordEdit` → `Enter`; (c) nakon izmene `Ctrl+S`; (d) `Esc` u formi; (e) izbor stavke u `Tip dokumenta` ili `Esc` sa fokusa na stavci menija.
- **Očekivano ponašanje:** Fokus ide na logično mesto: prvo polje/naslov otvorenog dokumenta, prvo polje izmene naloga, fokusirani red naloga nakon čuvanja, red/pretraga nakon povratka, `bDocType` nakon zatvaranja menija.
- **Stvarno ponašanje:** U svim navedenim slučajevima `document.activeElement` je `BODY`; nema vidljivog fokusa; korisnik mora da počne Tab od početka stranice (često 15–30 Tabova).
- **Prioritet:** **P1**
- **Predlog:** Nakon `showView('form')` fokusirati prvo relevantno polje (ili naslov/sekciju), nakon `saveNalog` fokusirati sačuvani red ili `dq`, nakon zatvaranja menija vratiti fokus na `bDocType`/`bTplAll`, nakon `goDash` fokusirati poslednji aktivni red ili `dq`.
- **Složenost:** S

#### KB-P1-04 — Sekcijske prečice ne rade dok je fokus u polju za unos

- **Ekran/komponenta:** `ui/shortcuts.js:93-98` (`isEditableTarget` guard).
- **Koraci za reprodukciju:** Otvoriti Ekspertizu, fokusirati `t_u_opterecenje`, pritisnuti `Ctrl+Alt+5` (Nalaz) ili `Ctrl+Alt+4` (Revers); ponoviti u novom nalogu u `f_korisnik`.
- **Očekivano ponašanje:** Korisnik može da skoči na drugu sekciju bez napuštanja tastature i bez Tab kroz desetine polja.
- **Stvarno ponašanje:** Prečica se ignoriše; fokus ostaje u polju; u testu je trebalo Tab kroz 3 koraka do `Automatski tekst` (ili više do drugih sekcija).
- **Prioritet:** **P1**
- **Predlog:** Uvesti navigacionu prečicu koja je bezbedna i u poljima (npr. `Alt+1..6`, gde Alt nije AltGr), ili omogućiti `Ctrl+Alt+1..6` i u poljima na rasporedima bez AltGr konflikta; zadržati postojeće kao alias.
- **Složenost:** S/M

#### KB-P1-05 — `Esc` u autocomplete-u bez liste napušta formu

- **Ekran/komponenta:** `ui/autocomplete.js:6-8`, `js/app.js:5-6`, `ui/form.js` autocomplete polja `f_model`, `f_mesto_korisnika`, `f_korisnik`, `f_prodavac`.
- **Koraci za reprodukciju:** Otvoriti Ekspertizu → fokusirati `f_model` → ukucati niz bez predloga (npr. `ZZZ`) → pritisnuti `Esc`.
- **Očekivano ponašanje:** `Esc` zatvara samo autocomplete (ili ostaje u polju); ne napušta formu.
- **Stvarno ponašanje:** Kada je lista prazna, `ac` keydown se odmah vraća (`if(!list.length)return`), `Esc` stiže do globalnog handlera i `goDash()` vraća na dashboard (`VIEW='dash'`); za postojeći dokument `Hist.save` je sačuvao snapshot, ali korisnik je izbačen iz forme bez namere.
- **Prioritet:** **P1**
- **Predlog:** U `ac` keydown uvek zaustaviti `Esc` (i kad je lista prazna) ili u globalnom handleru proveriti da li je fokus u autocomplete polju; `Esc` prvo čisti listu, pa tek drugi `Esc` napušta formu uz potvrdu.
- **Složenost:** S

#### KB-P1-06 — Primena šablona tastaturom prekriva postojeći tekst bez potvrde

- **Ekran/komponenta:** `Nalaz` → `Šabloni` (`ui/form.js:98-105`).
- **Koraci za reprodukciju:** Otvoriti dokument sa unetim `Mišljenje servisa`/`Konačan zaključak` → fokusirati `Šabloni` → `Enter` → `Tab` do željenog šablona → `Enter`.
- **Očekivano ponašanje:** Ako su polja neprazna, potvrda „Zameniti postojeći tekst?“ ili undo; isto kao `Automatski tekst` (`confirm` postoji).
- **Stvarno ponašanje:** `applyTpl` direktno upisuje `m` i `z` u `m_misljenje` i `m_zakljucak` bez potvrde; stari tekst je izgubljen.
- **Prioritet:** **P1**
- **Predlog:** Dodati istu proveru kao za `bAuto` + undo toast; po mogućstvu ponuditi „Sačuvaj trenutni tekst kao šablon“ pre zamene.
- **Složenost:** S

#### KB-P1-07 — `#dPdfAll` `Esc` zaobilazi cleanup i ostavlja posao aktivnim

- **Ekran/komponenta:** `ui/shortcuts.js:75-84` naspram `documents/batch-export.js:21-22, 29-46`.
- **Koraci za reprodukciju:** Podešavanja → Podaci → pokrenuti `Izvezi sve PDF-ove` → u toku izvoza pritisnuti `Esc`.
- **Očekivano ponašanje:** `Esc` zaustavlja izvoz i izvršava `PA.close()` cleanup (ili se ignoriše dok posao traje).
- **Stvarno ponašanje:** `shortcuts.js` samo poziva `dlg.close()`; `PA.close()` se ne poziva, pa `PA.run` ostaje `true`, `PA.finished=false`; nakon toga novi `PA.start()` je blokiran (`if(PA.run)return`). U testu je potvrđeno `open:false, run:true` posle `Esc`.
- **Prioritet:** **P1**
- **Predlog:** U globalnom Esc handleru za `#dPdfAll` pozvati `PA.stop=true`/`PA.close()` umesto direktnog `dlg.close()`; ili dodati listener na `close` koji radi cleanup.
- **Složenost:** S

#### KB-P1-08 — Prekidač/dugme za potpis i foto upload: nema fokusa za dijalog izbora fajla

- *(Već pokriveno kroz KB-P1-01 i KB-P1-02; objedinjeno radi pretrage: svi `input[type=file][hidden]` unutar `<label>` bez `tabindex` su nedostupni tastaturi.)*
- **Ekran/komponenta:** `photoDrop`, `sigList`; srodni file inputi koji su unutar `<button>` (npr. `bLogoPick`, `bkRestore`, `pv_imp`, `bkIn`) su dostupni jer ih otvara dugme. Proveriti i sve buduće labele.
- **Prioritet:** **P1**
- **Predlog:** Standardizovati pattern: `<button type="button" data-file-trigger="...">` + skriveni input van labele; nikad ne oslanjati se na labelu kao jedini klik target.
- **Složenost:** S

#### KB-P1-09 — Potvrda destruktivnih akcija nije bezbedna za tastaturu

- **Ekran/komponenta:** `#dOrder` `ordDel` (`index.html:283`, `ui/dashboard.js:172`), `#dHist` brisanje (`ui/history.js:20-22`), `sigList` brisanje servisera (`ui/settings.js:36`), native `confirm`.
- **Koraci za reprodukciju:** Otvoriti `#dOrder` (fokus `ordEdit`) → 3×`Tab` na `ordDel` → `Enter`; ili u `Dokumenti` fokusirati `Obriši` → `Enter`.
- **Očekivano ponašanje:** Potvrda sa fokusom na `Otkaži`/`Ne` kao podrazumevanim, jasno naveden broj dokumenata/fotografija koje se brišu; ili undo.
- **Stvarno ponašanje:** Native `confirm` se prikazuje (poruka je jasna), ali je to browser native dijalog sa podrazumevanim `OK` u većini okruženja; brzi dvostruki `Enter` na `ordDel` (prvi otvara confirm, drugi potvrđuje) može izbrisati nalog. U testu je potvrda otkazana (Esc/odustajanje) i nalog je ostao; brisanje nije izvršeno.
- **Prioritet:** **P1** (rizik ozbiljne greške; potvrda je u osnovi keyboard-dostupna)
- **Predlog:** Custom modal sa fokusom na `Otkaži` i eksplicitnim crvenim dugmetom `Obriši`; za `ordDel` po mogućstvu tražiti potvrdu kucanjem broja naloga ili držanje; nikada ne stavljati `ordDel` na putanju prvog Entera.
- **Složenost:** S/M

### P2 — Srednji prioritet

#### KB-P2-01 — Dashboard: previše Tab koraka i nema Arrow/Home/End navigacije

- **Ekran/komponenta:** `#dash` (`index.html:88-100`, `ui/dashboard.js:50-59, 162`).
- **Koraci:** Sa `BODY` pritisnuti Tab 16 puta do prvog reda; nakon `/` i pretrage 8 Tabova do reda; strelice/Home/End ne pomeraju fokus.
- **Očekivano:** Brz ulaz u listu (skip link ili `Alt+L`/automatski fokus na prvi red nakon pretrage); strelice/Home/End kretanje kroz redove.
- **Stvarno:** Fokus prolazi kroz 15 kontrola zaglavlja/filtera pre prvog reda; strelice samo skroluju (ili ništa); svih 12 redova su odvojeni Tab stopovi.
- **Prioritet:** P2
- **Predlog:** Roving tabindex na redove (samo jedan red u Tab nizu, strelice/Home/End pomeraju fokus), `Enter`/`Space` otvara; dodati `Ctrl+F`/`Alt+F` fokus pretrage i `Enter` iz pretrage na prvi rezultat.
- **Složenost:** M

#### KB-P2-02 — Modalni fokus ciklus nije čist; `#statBody`/`#mprev` su lažni Tab stopovi

- **Ekran/komponenta:** `#dStat`, `#dMail`, `#dSet`, `#dOrder`, `#dSetup`, `#dPdfAll`; CSS `#statBody`, `#mprev` (`style.css:208-209, 247`).
- **Koraci:** Otvoriti `Statistika` (Space na `bStat`) → fokus je na `#statBody`; Tab kroz dijalog do poslednjeg dugmeta → Tab odlazi na `BODY`; Shift+Tab sa prvog elementa na `BODY` ili `DIALOG`.
- **Očekivano:** Inicijalni fokus na naslov/bezbedno dugme (`Zatvori`); Tab/Shift+Tab ciklus isključivo unutar dijaloga; scroll divovi nisu Tab stopovi (`tabindex="-1"`).
- **Stvarno:** `dStat` počinje na neinteraktivnom scroll divu; `dMail` uključuje `#mprev` kao Tab stop; granice ciklusa daju `BODY`/`DIALOG`; pozadinske kontrole nisu dostupne (dobro).
- **Prioritet:** P2
- **Predlog:** `tabindex="-1"` na scroll panele ili fokusabilan sadržaj sa `role`; za dijaloge postaviti `autofocus` na prvi smislen element (npr. prva kartica dokumenta, `Zatvori`/prvi tab) i po potrebi dodati wrap-around focus trap (keydown Tab na prvom/poslednjem).
- **Složenost:** S/M

#### KB-P2-03 — `Enter` na `<select>` preusmerava fokus na sledeće polje

- **Ekran/komponenta:** `js/app.js:11-16` (globalni Enter handler u `#form`).
- **Koraci:** Otvoriti nalog/dokument → fokusirati `Garantni rok` (`f_garancija`) → pritisnuti `Enter`.
- **Očekivano:** Enter otvara/prihvata select (ili bar ne pomera fokus); strelice menjaju vrednost.
- **Stvarno:** Handler ignoriše target `<select>` kao polaznu tačku, nađe sledeći input (`f_d_proizvodnja`) i tamo premesti fokus; vrednost selecta ostaje nepromenjena (24).
- **Prioritet:** P2
- **Predlog:** U Enter handleru preskočiti sve ne-tekstualne kontrole (uključujući `select`, checkbox/radio), ili eksplicitno obraditi `select` po native ponašanju; testirati `f_garancija`, `mi`, `pa_tip`, `dSort`, `dV`, `dAh`.
- **Složenost:** S

#### KB-P2-04 — Meniji i lista šablona: nema strelica/Home/End; fokus se gubi na izlasku

- **Ekran/komponenta:** `#docs` (`ui/dashboard.js:15, 23`, `ui/form.js:93-105`), `#tplmenu`.
- **Koraci:** Fokusirati `bDocType`/`bTplAll` → `Enter` → Tab do stavke → `ArrowDown` (ne menja fokus) → `Esc` (fokus `BODY`).
- **Očekivano:** Strelice/Home/End kroz stavke; `Esc` vraća fokus na `bDocType`/`bTplAll`; ARIA `role="menu"`/`menuitem` ili jasna lista dugmadi.
- **Stvarno:** Strelice ne rade; Tab radi; `Esc` ili izbor stavke sakriva meni dok je fokus na stavci → `BODY`; `i[data-del]` za custom šablone nije fokusabilan (`tabIndex=-1`, `ui/form.js:97,103`).
- **Prioritet:** P2
- **Predlog:** Roving fokus/ARIA meni ili ostaviti obične dugmiće bez `menuwrap` ARIA pretenzija; pri zatvaranju vratiti fokus na trigger; brisanje custom šablona pretvoriti u pravo fokusabilno dugme (npr. u meniju odvojeno dugme „Obriši šablon“).
- **Složenost:** S/M

#### KB-P2-05 — Modal naloga: prva akcija je izmena/opasne ikone, a ne izbor dokumenta

- **Ekran/komponenta:** `#dOrder` (`index.html:279-289`, `ui/dashboard.js:106-121`).
- **Koraci:** Otvoriti nalog → fokus je `ordEdit`; `Tab` 1–3 puta vodi na `ordSame`, `ordClose`, `ordDel`; prva kartica je tek 5. Tab stop.
- **Očekivano:** Fokus na prvu karticu dokumenta (ili naslov) i logičan redosled `dokumenti → akcije naloga`; destruktivna akcija na kraju.
- **Stvarno:** Fokus je na olovci; `ordDel` je treći Tab od početka; do `EKSPERTIZA` treba 5 Tabova, do `OPRAVDANA` 7.
- **Prioritet:** P2
- **Predlog:** Postaviti fokus na prvu karticu (ili `ordT` sa `tabindex=-1`), pomeriti toolbar akcije iza kartica ili u „Više“ meni; strelice između kartica; zadržati `ordDel` na kraju i sa bezbednom potvrdom.
- **Složenost:** S

#### KB-P2-06 — Podešavanja: pogrešna semantika tabova, nema strelica, ogroman Tab put

- **Ekran/komponenta:** `#setTabs` (`index.html:199`, `ui/app.js:20`, `ui/settings.js:12`), `#dSet` tabovi.
- **Koraci:** Otvoriti Podešavanja → fokus na `Servis` → `ArrowRight` (fokus se ne pomera) → `Enter` na `Dokumenti` (menja tab); Tab kroz 129 kontrola.
- **Očekivano:** `role="tablist"` + `role="tab"` + `aria-selected` + strelice/Home/End; ili obični dugmići bez tablist uloge; skraćen put do često korišćenih polja.
- **Stvarno:** `role=tablist` postoji, ali dugmad nemaju `role=tab`, `aria-selected`; strelice ne rade; samo Enter/Space menjaju tab; Dokumenti ima 129 kontrola u nizu Tabova.
- **Prioritet:** P2
- **Predlog:** Implementirati ARIA tabs sa strelicama ili ukloniti `role=tablist`; grupisati/razdvojiti „Napredna podešavanja dokumenata“; omogućiti pretragu polja; čuvati fokus na tabu pri promeni.
- **Složenost:** M

#### KB-P2-07 — PDF izvoz: skriveni iframe preuzima fokus; print dijalog nije deo aplikacionog fokusa

- **Ekran/komponenta:** `js/generator_pdf.js:244-270`, `pdf/pdf-export.js:18-32`, `documents/exporter.js:23-25`, `js/app.js:9`.
- **Koraci:** U formi pritisnuti `Ctrl+Shift+P`.
- **Očekivano:** Fokus ostaje na triggeru ili se vraća na formu nakon zatvaranja print dijaloga; ako je podržan direktan PDF download, ne otvarati print iframe.
- **Stvarno:** `GeneratorPDF.render` kreira skriveni `iframe`, poziva `w.focus(); w.print()`; u headless testu `document.activeElement` je postao `IFRAME` i iframe je ostao u DOM-u; u realnom WebView2/print dijalogu fokus je van aplikacije dok se dijalog ne zatvori, a `afterprint` tek nakon 500 ms uklanja iframe. `Ctrl+Shift+P` radi, ali fokus nije eksplicitno vraćen na trigger.
- **Prioritet:** P2
- **Predlog:** Sačuvati `document.activeElement` pre printa i vratiti fokus u `done`/`afterprint`; razmotriti direktan `VectorPDF`/`sink` i za pojedinačni PDF (kao batch export) da se izbegne print iframe; ako se zadržava print, jasno usmeriti fokus na formu nakon zatvaranja.
- **Složenost:** S/M

#### KB-P2-08 — Nema galerije/pregleda fotografija; nema tastaturne navigacije kroz fotografije

- **Ekran/komponenta:** `#sec-photo` (`index.html:186-188`, `ui/photos.js:46`).
- **Koraci:** Otvoriti dokument sa fotografijama → pokušati otvoriti uvećanje klikom ili tastaturom → nema handlera.
- **Očekivano:** Fokusabilan thumbnail (dugme) otvara lightbox; strelice/Home/End menjaju fotografiju, `Esc` zatvara i vraća fokus na thumbnail; `Enter`/`Space` otvara.
- **Stvarno:** Thumbnail je `<div class=th><img><button>×</button></div>`; slika nema ulogu dugmeta ni fokus; nema lightbox-a; jedina tastaturna akcija je brisanje.
- **Prioritet:** P2
- **Predlog:** Thumbnail učiniti dugmetom (ili dodati `tabindex=0`/role) sa `keydown` za Enter/Space; implementirati pristupačan lightbox sa fokus trap-om i strelicama; zadržati fokus na thumbnailu posle brisanja/otvaranja.
- **Složenost:** M/L

#### KB-P2-09 — Validacione poruke i toast nisu dostupni screen readeru; polja nemaju `aria-invalid`/`aria-describedby`

- **Ekran/komponenta:** `index.html` forma, `#checks`, `#toast`, `.err` (`documents/exporter.js:4-7`, `ui/dashboard.js:131-135`, `style.css:61`).
- **Koraci:** Pritisnuti `Ctrl+S` ili izvoz sa praznim obaveznim poljem; posmatrati fokus/DOM.
- **Očekivano:** Fokus na prvo neispravno polje + `aria-invalid="true"` + tekst greške povezan `aria-describedby`; toast/status sa `role="status"`/`aria-live="polite"`; poruka uz polje.
- **Stvarno:** Fokus se ispravno pomera na prvo polje i dodaje `.err` (crveni okvir), ali nema `aria-invalid`, nema opisa polja, `#toast` nema `role`/`aria-live`; screen reader ne dobija poruku „Dopunite označena polja“.
- **Prioritet:** P2
- **Predlog:** Dodati `aria-invalid` na neispravna polja i `aria-describedby` ka kratkoj poruci greške; `#toast` pretvoriti u `role="status" aria-live="polite"`; dijalozima dodati `aria-labelledby` na `h2`; ne stavljati ARIA svuda, samo gde nosi značenje.
- **Složenost:** S/M

#### KB-P2-10 — Vizuelni fokus na poljima je znatno slabiji od fokusa na dugmadima

- **Ekran/komponenta:** `style.css:20, 56`, `ui/form.js`; `.rd`/`select`/`textarea`.
- **Koraci:** Fokusirati polje Tabom i uporediti sa fokusiranim dugmetom/redom.
- **Očekivano:** Jedinstven, uočljiv fokus prsten na svim interaktivnim kontrolama (2 px, dovoljan kontrast i u svetloj i tamnoj temi).
- **Stvarno:** Dugmad/redovi/`summary` imaju 2 px outline; `input/select/textarea` imaju `outline:none` i samo 1 px plavu donju liniju/inset shadow; u svetloj temi na beloj pozadini lako se previdi; u Classic/Linear pravilima se dodatno menja.
- **Prioritet:** P2
- **Predlog:** Za `:focus-visible` polja koristiti 2 px prsten sa offsetom (ili kombinaciju outline + bottom border) u svim temama; proveriti kontrast u dark/light; ne dirati fokus na miš (`:focus-visible`).
- **Složenost:** S

#### KB-P2-11 — Prečice nisu otkrivene i `Ctrl+Alt` je blokiran u poljima

- **Ekran/komponenta:** `ui/shortcuts.js`, `js/app.js`, statusna traka (`index.html:195`), tooltip-ovi.
- **Koraci:** Otvoriti aplikaciju; u formi pokušati `Ctrl+Alt+2` dok je fokus u polju; pogledati statusnu traku/tooltip.
- **Očekivano:** Vidljiv pregled prečica (`?`/`Ctrl+/`); prečice za navigaciju rade i iz polja; jasno naznačeno kada su blokirane.
- **Stvarno:** Detaljne prečice su samo u `title` atributima; footer prikazuje 3 prečice; `Ctrl+Alt` je ignorisan u poljima; `Ctrl+E` na dashboardu nije blokiran.
- **Prioritet:** P2
- **Predlog:** Dijalog „Prečice“ (`Ctrl+/`), tooltip/help; uvesti `Alt+1..6` za sekcije i `Alt+N` za novi nalog; proveriti konflikte u WebView2; na dashboardu blokirati `Ctrl+E` ili ga mapirati na Word izvoz aktivnog naloga ako je smisleno.
- **Složenost:** S/M

### P3 — Nizak prioritet

#### KB-P3-01 — Nema `aria-label`/opisa na nekim ikoničnim kontrolama

- **Ekran/komponenta:** dugme `×` za fotografiju (`index.html:187`, `ui/photos.js:46`) ima samo `title="Ukloni"`, nema `aria-label`; slično proveriti sve ikonične `sbtn` (većina ima `aria-label` u `index.html:280-283` i `ui/settings.js:17`, što je dobro).
- **Predlog:** Dodati `aria-label="Ukloni fotografiju N"` i vidljiv fokus; zadržati postojeće `aria-label` na `ordEdit/ordSame/ordClose/ordDel`, `bDocType`, `bAdvBtn` (dobre prakse).
- **Prioritet:** P3
- **Složenost:** S

#### KB-P3-02 — Autocomplete nema ARIA combobox/listbox semantiku ni Home/End

- **Ekran/komponenta:** `ui/autocomplete.js:3-10`, `.ac` div.
- **Koraci:** Fokus `f_model`, kucanje `VARTA`, ArrowDown/Up/Enter (rade), Home/End (ne).
- **Očekivano:** `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, lista `role="listbox"`/`option`; Home/End na prvu/poslednju stavku.
- **Stvarno:** Lista je običan `div` sa `div` stavkama; keyboard radi strelicama/Enter/Esc, ali semantika i Home/End nedostaju.
- **Prioritet:** P3
- **Složenost:** S

#### KB-P3-03 — `dSetup` nema fokus na zaglavlje/opis i nema `aria-labelledby` dijaloga

- **Ekran/komponenta:** `#dSetup`, `#dSet`, `#dHist`, `#dStat`, `#dMail`, `#dOrder`, `#dPdfAll`.
- **Koraci:** Otvoriti bilo koji dijalog pomoću tastature; proveriti accessible name u Accessibility tree (nije direktno merenje, iz HTML-a).
- **Očekivano:** `<dialog aria-labelledby="...">` povezan sa `h2`; početni fokus na naslov/first control; `aria-modal` native dialog ga već nosi.
- **Stvarno:** `h2` nema `id`, dialog nema `aria-labelledby`/`aria-label`; screen reader čuje samo „dialog“.
- **Prioritet:** P3 (P2 za ozbiljniju accessibility usklađenost)
- **Složenost:** S

#### KB-P3-04 — Podešavanja/Dokumenti i `#dHist` imaju veoma duge Tab nizove

- **Ekran/komponenta:** `#dSet` tab Dokumenti (~129 kontrola), `#dHist` (16 dokumenata × 3 dugmeta), `ui/history.js:8-11`.
- **Koraci:** Otvoriti Dokumente sa 16 zapisa; Tab prolazi kroz sva dugmad redova pre `Zatvori`; u Podešavanjima kroz 129 kontrola.
- **Očekivano:** Skupine sa sopstvenim fokusom/arrow navigacijom ili skraćene akcije; `Esc` je dostupan kao izlaz (radi).
- **Stvarno:** Fokus je linearan kroz sve akcije; `Esc` pomaže, ali ciljano dugme je teško doći.
- **Prioritet:** P3
- **Složenost:** M

#### KB-P3-05 — Scroll containeri i neinteraktivni elementi ulaze u Tab red

- **Ekran/komponenta:** `#statBody` (`style.css:247`), `#mprev` (`style.css:209`), eventualno `#pv_list`, `#pa_log`, `#hl` sa `overflow:auto`.
- **Koraci:** Otvoriti Statistiku/Obaveštenje; Tab redosled uključuje scroll divove.
- **Očekivano:** Ako nisu interaktivni, `tabindex="-1"` ili fokusabilan naslov/dugme; ako jesu, jasan fokus stil i uloga.
- **Stvarno:** Chromium ih čini fokusabilnim; u `dStat` je prvi fokus upravo `#statBody`; u `dMail` je `#mprev` treći Tab stop.
- **Prioritet:** P3
- **Složenost:** S

---

## 9. Predlog optimalnog rasporeda tastaturne navigacije

### 9.1 Globalna pravila

1. **Jedan fokus vidljiv u svakom trenutku**, nikad `BODY` posle akcije gde postoji logičan cilj.
2. **Redosled `Esc`:** autocomplete → otvoreni meni → aktivni dijalog → (ako je forma prljava) `Sačuvaj / Odbaci / Ostani` → dashboard. Drugi `Esc` tek onda napušta formu.
3. **Dijalozi:** fokus ulazi na prvu smislenu kontrolu (npr. prva kartica dokumenta, a ne toolbar olovka; u `dStat` na naslov/dugme, ne scroll div); Tab/Shift+Tab kruže unutar dijaloga; `Esc` vraća na tačan trigger; destruktivni confirm ima fokus na `Otkaži`.
4. **Globalne prečice poštuju kontekst:** u dijalogu rade samo dijalog-prečice; u polju `Alt+...` navigacija radi (bez AltGr kolizije); `Ctrl+S/E/Shift+P` ne pale akcije ispod modala.
5. **Svaka fokusabilna kontrola ima vidljiv 2 px fokus prsten** (uključujući polja), u svim temama i izgledima.

### 9.2 Predloženi raspored po ekranima

```text
DASHBOARD
├─ Fokus ulaz: bHome (ili / / Ctrl+F → dq)
├─ dq (pretraga) ──Tab──▶ filteri? (opciono preskočiti na prvi red sa Enter/ArrowDown)
├─ Redovi naloga: roving tabindex (jedan Tab ulaz), ArrowUp/Down/Home/End, Enter/Space otvara
├─ Akcije: Excel, Novi nalog (Alt+N), filteri/sort
└─ Donja navigacija: Dokumenti (Alt+H), Statistika, Podešavanja (Alt+O), Serviser, Pomoć (Ctrl+/)

FORMA / DOKUMENT
├─ Ulazak: fokus na prvo relevantno polje (ili f_id_br/f_korisnik); naslov dokumenta vidljiv
├─ Alt+1..6: Predmet, Testiranje, Elektrolit, Revers/Odluka, Nalaz, Fotografije
├─ Ciklični Tab kroz logične grupe; readonly izračunata polja van Taba (već)
├─ Select: standardni Enter/Space/Alt+Down; Tab normalno prelazi na sledeće polje
├─ Autocomplete: ArrowUp/Down + Enter + Esc (uvek hvata Esc); Home/End
├─ Nalaz: m_misljenje → m_zakljucak → Automatski tekst/Šabloni (redosled kao vizuelni)
├─ Fotografije: thumbnail dugme (Enter otvara galeriju) → strelice/Home/End kroz slike → Esc vraća fokus;
│              „Dodaj fotografije“ pravo fokusabilno dugme; „Ukloni“ sa confirm/undo
└─ Zaglavlje: Tip dokumenta (Alt+D?), Sačuvaj (Ctrl+S), Word (Ctrl+E), PDF (Ctrl+P / Ctrl+Shift+P)

MODAL NALOGA
├─ Inicijalni fokus: prva kartica dokumenta (ne ordEdit)
├─ Kartice: Tab ili strelice između 4 tipa; Enter otvara
├─ Akcije naloga: Izmeni (Alt+E), Novi za istog kupca, Zatvori — u sekundarnom redu/meniju
├─ Obriši nalog: poslednja akcija, crvena, custom potvrda sa fokusom na Otkaži
└─ Esc: vraća na prethodni red naloga

DIJALOZI
├─ dHist: fokus hq; rezultati kao lista/kartice; Tab kroz akcije jednog zapisa; Esc → bHist
├─ dStat: fokus na Zatvori ili naslov; #statBody tabindex=-1; Esc → bStat
├─ dSet: ARIA tabs + strelice/Home/End; Enter/Space bira tab; Tab kroz aktivni panel; Esc → bSet
├─ dMail: fokus mn; #mprev tabindex=-1; Tab: mn → mi → Zatvori → Otvori mejl → Kopiraj; Esc → bMail
├─ dSetup: fokus su_naziv; Tab kroz korak; Esc ne zatvara; Dalje -> fokus na unos servisera
└─ dPdfAll: fokus pa_stop; Esc zaustavlja posao kroz PA.close(); fokus nazad na pa_start
```

### 9.3 Redosled fokusa — principi

- **Grupa „Kupac“ → „Akumulator“ → „Prijem“** i vizuelno i u Tab redu (već je uglavnom tako).
- **Akcije zaglavlja forme** (Tip dokumenta, Sačuvaj, Word, PDF) treba da budu dostupne preko prečica, a u Tab redu mogu ostati na početku/kraju; bitno je da `Shift+Tab` sa prvog polja brzo stigne do `Sačuvaj nalog` (već radi).
- **Dinamičke kontrole** (masa, elektrolit, polja zavisna od režima) ulaze u Tab samo kada su vidljive; potvrditi da `details` zatvoren ne uvlači fokus u unutrašnje kontrole (trenutno radi).
- **Destruktivne akcije** uvek na kraju niza, sa potvrdom i fokusom na otkazivanje.

---

## 10. Deset najvažnijih poboljšanja

| # | Poboljšanje | Pokriva problem | Očekivani efekat |
|---:|---|---|---|
| 1 | **Učiniti `Esc` kontekstualnim i zaustaviti tiho odbacivanje novog naloga** (autocomplete → meni → dijalog → potvrda/autosave → dashboard) | KB-P0-01, KB-P1-05 | Sprečava gubitak unosa i neželjeni izlazak iz forme |
| 2 | **Zaštititi brisanje fotografije** (confirm/undo + fokus na sledeći thumbnail) | KB-P0-02 | Sprečava trajni gubitak dokaznog materijala |
| 3 | **Omogućiti dodavanje fotografija tastaturom** — fokusabilno dugme umesto labela + hidden input | KB-P1-01, KB-P1-08 | Scenario F postaje dostupan bez miša |
| 4 | **Omogućiti upload potpisa tastaturom** u Podešavanjima | KB-P1-02 | Servisni podaci i dokumenti se mogu kompletirati bez miša |
| 5 | **Vratiti fokus na logično mesto posle svake tranzicije** (dokument, izmena, čuvanje, izlazak, meniji) | KB-P1-03 | Uklanja desetine Tabova i gubitak orijentacije |
| 6 | **Uvesti sekcijske prečice koje rade i iz polja za unos** (npr. `Alt+1..6`) i zadržati postojeće kao alias | KB-P1-04, KB-P2-11 | Brza navigacija kroz dugu formu bez napuštanja polja |
| 7 | **Popraviti `Enter` na select i modal-scoped prečice / `dPdfAll` Esc cleanup** | KB-P2-03, KB-P1-07 | Uklanja preusmeravanje fokusa i zaostali batch posao |
| 8 | **Bezbedne potvrde za brisanje naloga/dokumenta i potvrda kod šablona** | KB-P1-06, KB-P1-09 | Sprečava slučajni gubitak podataka i tekstova |
| 9 | **Roving tabindex/Arrow/Home/End na dashboardu i menijima + fokus na prvu karticu u modalu naloga** | KB-P2-01, KB-P2-04, KB-P2-05 | Smanjuje broj Tab koraka i olakšava izbor dokumenta |
| 10 | **ARIA i fokus stilovi: `aria-live` toast, `aria-invalid`/`describedby`, `aria-labelledby` dijaloga, 2 px fokus prsten na poljima, uklanjanje lažnih Tab stopova** | KB-P2-02, KB-P2-08, KB-P2-09, KB-P2-10, KB-P3-01–05 | Pristupačnije za screen reader i jasnije za sve korisnike |

**Napomena o prioritetu:** Ako treba birati prvo, redosled je 1 → 2 → 3/4 → 5 → 6 → 7 → 8 → 9 → 10. Promene 1, 2, 3, 4, 6 i 7 su male i mogu se uvesti bez redizajna interfejsa; 5, 8, 9 i 10 zahtevaju malo više fokusa na testiranje, ali ne menjaju osnovni model rada.

---

## Završni kriterijum — Da li iskusan serviser može sve bez miša?

**Može za osnovni tok A–E**, uz svesno korišćenje prečica i tolerantnost na gubitak fokusa:

- novi nalog i čuvanje: **DA** (`Ctrl+Alt+N`, `Tab`, `Ctrl+S`);
- pronalaženje i otvaranje naloga: **DA** (`/`, `Tab`, `Enter`);
- ekspertiza, opravdana reklamacija, servisni izveštaj: **DA** (forma, automatski tekst, Word/PDF prečice);
- izmena naloga i čuvanje: **DA** (`ordEdit`, `Enter`, `Tab`, `Ctrl+S`);
- dokument se generiše: **DA za Word download** (`Ctrl+E` je generisao `.docx`); **PDF** se generiše kroz print dijalog (`Ctrl+Shift+P`), što zahteva interakciju sa native print dijalogom.

**Ne može bez miša za:**

- **dodavanje fotografija** (nema fokusabilne kontrole za upload);
- **učitavanje/zamenu potpisa servisera** (labela sa skrivenim inputom);
- **pregled fotografija** — ne postoji nikakav preview ni mišem;
- **bezbedno brisanje fotografije** — moguće je Enterom, ali bez potvrde/undo-a.

**Gde se tačno gubi tastaturna nit:** posle izbora dokumenta u `#dOrder` fokus pada na `BODY`; posle otvaranja izmene naloga fokus je `BODY`; posle čuvanja izmene i posle `Esc` iz forme fokus je `BODY`; u `Tip dokumenta`/`Šabloni` meniju `Esc` sa stavke ostavlja `BODY`; u Fotografijama nema fokusabilnog ulaza; u PDF izvozu fokus odlazi u skriveni `iframe`/print dijalog. To su konkretna mesta koja treba prvo popraviti.

---

### Ograničenja audita

- Testirano u headless Chromium/Edge na 1366×900, bez stvarnog WebView2 print dijaloga, Windows IME/AltGr rasporeda, 200% skaliranja, touch uređaja i produkcione baze; sve je izolovan sintetički fixture.
- Native `confirm`/`prompt` dijalog u headless testu je vođen kroz CDP dialog handler; stvarni izgled i default fokus u WebView2 treba proveriti ručno.
- Kod `dPdfAll` je testirano bez stvarnog dugotrajnog PDF posla (stanje `PA.run=true` je postavljeno u testu), ali je cleanup putanja u kodu potvrđena.
- Snimci/DOM dokazi su iz privremenog test okruženja; u repozitorijum nije dodat nijedan fajl osim ovog audit dokumenta.

**Ključni rezime:** Ekspertiza je blizu toga da bude potpuno upotrebljiva bez miša za iskusnog korisnika, ali nije još: najveće blokade su nedostupan upload fotografija i potpisa, gubitak fokusa na prelazima, `Esc` koji može izgubiti novi nalog, i nezaštićeno brisanje fotografije. Prvih šest promena iz sekcije 10 rešava većinu svakodnevnih problema bez promene osnovnog dizajna.
