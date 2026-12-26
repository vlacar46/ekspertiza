# SPACE PROJECTION — 1, 5 and 10 YEARS (v5.4.0 Phase 1, final policy)

Datum: 2026-12-26
Status: **FINALNA PROJEKCIJA — usklađena sa konačnim odlukama (uključuje annual backup i annual archive); model je informativan, nije merenje produkcijskih podataka**

Povezani dokumenti: `COMPRESSION-BENCHMARK-v5.4.0.md`, `PHASE1-ARCHITECTURE-v5.4.0.md`, `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md`, `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md`.

> Svi ulazni parametri su pretpostavke o obimu posla (nisu stvarni korisnički podaci). Model koristi izmerene odnose: metadata JSON Deflate-6/Optimal = **9,4%** raw-a (Node izmereno; .NET Optimal 9,6% — za projekciju uzeto 9,4%, razlika je u apsolutnim GB zanemarljiva); JSON sa base64 fotografijama Deflate = **75,1%** JSON-a = **~100,1% originalnih JPEG bajtova**; IndexedDB čuva fotografije kao base64 data URL = **4/3 × originalni JPEG** (uvećanje ~33,3%).

---

## 1. Konačna politika kategorija (ugrađena u model)

- `daily`: metadata-only (`photosIncluded:false`), keep **30**.
- `weekly`: sa fotografijama, keep **4**.
- `monthly`: sa fotografijama, keep **12**.
- `annual` backup: puna kopija aktivne baze **sa fotografijama**, 1× godišnje, slot `YYYY`, **5 godina/expiry politika** (nije count rotacija).
- `annual archive`: arhiva zatvorenih naloga po rollover-u, svi podaci + prilozi, godina `YYYY`, **5 godina/expiry politika**, immutable (`-p02` delovi po potrebi).
- `manual`: sa fotografijama, **ne rotira se** (svaka kopija ostaje dok je korisnik ne obriše).
- `safety`: pun sa fotografijama, pravi se pre restore/merge-a, **ne rotira se**.
- Expiry: arhiva/annual backup za godinu `Y` ističe `1.1.(Y + retentionYears + 1)` lokalno (default `retentionYears = 5`); EXPIRED se **ne briše automatski** (ostaje dok korisnik eksplicitno ne potvrdi brisanje); `permanentRetention=true` isključuje expiry.
- Dedup: van v5.4.0.
- Aktivni podaci: pretpostavka da posle rollover-a u aktivnoj IDB ostaje **tekuća godina** (plus zanemarljiv broj starih otvorenih naloga); ako znatan broj starih otvorenih naloga sa fotografijama ostane aktivan, weekly/monthly/annual backup-i (koji nose sve aktivne fotografije) rastu srazmerno — vidi 3.
- Broj arhiva/annual backup-a posle N navršenih godina: N; za 10 godina prikazano **bez brisanja isteklih** (10 arhiva + 10 annual backup-a) i **sa eksplicitnim brisanjem isteklih posle 5 godina** (5 + 5).

### 1.1 Formule

Za scenario sa `orders` naloga/godinu, `docs` dokumenata po nalogu, `photoShare` udela naloga sa fotografijama, `photosPerPhotoOrder` fotografija po takvom nalogu i `avgJpegMB` prosečnom veličinom JPEG-a:

- `metadataRawPerOrder = 1200 + 500 × docs` bajtova (kalibrisano na fixture: 10.000 naloga / 11.856 dokumenata → 17,87 MB raw snapshot-a = 1,79 KB/nalog za 1,186 dok/nalog; uključuje sve kv zapise).
- `metadataRawYear = orders × metadataRawPerOrder`
- `metadataCompressedYear = metadataRawYear × 0,094`
- `photosYear = orders × photoShare × photosPerPhotoOrder`
- `photoBytesYear = photosYear × avgJpegMB × 1024²`
- `activePhotoBytes = photoBytesYear × 4/3` (base64 u IDB)
- `activeDbBytes = metadataRawYear + activePhotoBytes`
- `archiveYearBytes = metadataCompressedYear + photoBytesYear × 0,751 × (4/3)` ≈ `metadataCompressedYear + photoBytesYear × 1,0013`
- `annualBackupYearBytes = archiveYearBytes` (puna kopija aktivne baze sa fotografijama, isti sadržaj kao arhiva te godine u steady-state-u)
- `daily30 = 30 × metadataCompressedYear`
- `weekly4 = 4 × (metadataCompressedYear + activePhotoBytes × 0,751)`
- `monthly12 = 12 × (metadataCompressedYear + activePhotoBytes × 0,751)`
- `annualPairs(N) = N × (archiveYearBytes + annualBackupYearBytes) = 2N × archiveYearBytes` (bez brisanja isteklih); sa brisanjem isteklih posle 5 godina: `2 × min(N, 5) × archiveYearBytes`
- `total = activeDbBytes + daily30 + weekly4 + monthly12 + annualPairs(N)`
- Manual/safety: `+ M × archiveYearBytes` (svaka kopija ≈ godišnja arhiva; nisu u osnovnim totalima; ne rotiraju se).

### 1.2 Scenariji

| Scenario | Naloga/god | Dok/nalog | Nalog sa fotografijama | Fotografija po takvom nalogu | Prosečan JPEG | Fotografija/god |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Light** (mali servis) | 300 | 1,0 | 10% | 1 | 3,0 MB | 30 |
| **Typical** (srednji servis) | 1.000 | 1,2 | 30% | 1 | 4,5 MB | 300 |
| **Heavy** (veliki servis) | 5.000 | 1,5 | 50% | 1,5 | 6,0 MB | 3.750 |

### 1.3 Safety i manual kopije (van redovnih tabela)

- **Safety backup**: ≈ `archiveYearBytes` po kopiji (Light 0,09 GiB; Typical 1,32 GiB; Heavy 22,00 GiB). Ne rotira se; korisnik treba povremeno ručno da ukloni stare safety kopije (UI prikazuje broj/veličinu).
- **Manual backup**: ≈ `archiveYearBytes` po kopiji; Typical 1,32 GiB, Heavy 22,00 GiB; 5 manual kopija godišnje koje se čuvaju = +6,6 GiB/god (Typical) ili +110 GiB/god (Heavy) i akumulira se kroz godine.

---

## 2. Rezultati po scenarijima (GiB = 1024³, MiB = 1024²)

### 2.1 Light (300 naloga/god, 30 fotografija/god × 3 MB)

| Komponenta | Vrednost |
| --- | ---: |
| Metadata raw/god | 0,49 MiB |
| Metadata kompresovano/god | 0,046 MiB |
| Aktivne fotografije (base64 u IDB)/god | 120,0 MiB |
| **Aktivna IDB baza** | **0,118 GiB** |
| Godišnja arhiva (`.ekpz`) | 0,088 GiB |
| Annual backup (`.ekpz`, sa fotografijama) | 0,088 GiB |
| Daily × 30 (metadata-only) | 1,37 MiB |
| Weekly × 4 (sa fotografijama) | 0,352 GiB |
| Monthly × 12 (sa fotografijama) | 1,057 GiB |

| Horizont | Aktivna IDB | Backup folder (daily+weekly+monthly+arhive+annual backup) | **Ukupno (IDB + folder)** |
| --- | ---: | ---: | ---: |
| 1 godina (1 arhiva + 1 annual backup) | 0,118 GiB | 1,586 GiB | **1,704 GiB** |
| 5 godina (5 arhiva + 5 annual backup-a) | 0,118 GiB | 2,291 GiB | **2,408 GiB** |
| 10 godina — bez brisanja isteklih (10 + 10) | 0,118 GiB | 3,171 GiB | **3,289 GiB** |
| 10 godina — istekli obrisani posle 5 god (5 + 5) | 0,118 GiB | 2,291 GiB | **2,408 GiB** |

### 2.2 Typical (1.000 naloga/god, 300 fotografija/god × 4,5 MB)

| Komponenta | Vrednost |
| --- | ---: |
| Metadata raw/god | 1,72 MiB |
| Metadata kompresovano/god | 0,161 MiB |
| Aktivne fotografije (base64 u IDB)/god | 1.800 MiB (1,758 GiB) |
| **Aktivna IDB baza** | **1,759 GiB** |
| Godišnja arhiva (`.ekpz`) | 1,320 GiB |
| Annual backup (`.ekpz`, sa fotografijama) | 1,320 GiB |
| Daily × 30 (metadata-only) | 4,84 MiB |
| Weekly × 4 (sa fotografijama) | 5,281 GiB |
| Monthly × 12 (sa fotografijama) | 15,843 GiB |

| Horizont | Aktivna IDB | Backup folder (daily+weekly+monthly+arhive+annual backup) | **Ukupno (IDB + folder)** |
| --- | ---: | ---: | ---: |
| 1 godina (1 + 1) | 1,759 GiB | 23,770 GiB | **25,529 GiB** |
| 5 godina (5 + 5) | 1,759 GiB | 34,332 GiB | **36,091 GiB** |
| 10 godina — bez brisanja isteklih (10 + 10) | 1,759 GiB | 47,535 GiB | **49,294 GiB** |
| 10 godina — istekli obrisani posle 5 god (5 + 5) | 1,759 GiB | 34,332 GiB | **36,091 GiB** |

Za Typical: weekly + monthly sami zauzimaju 21,1 GiB; annual par (arhiva + annual backup) 2,64 GiB/god; daily metadata backup-i su zanemarljivi (4,8 MiB za 30 kopija).

### 2.3 Heavy (5.000 naloga/god, 3.750 fotografija/god × 6 MB)

| Komponenta | Vrednost |
| --- | ---: |
| Metadata raw/god | 9,30 MiB |
| Metadata kompresovano/god | 0,87 MiB |
| Aktivne fotografije (base64 u IDB)/god | 30.000 MiB (29,30 GiB) |
| **Aktivna IDB baza** | **29,31 GiB** |
| Godišnja arhiva (`.ekpz`) | 22,00 GiB |
| Annual backup (`.ekpz`, sa fotografijama) | 22,00 GiB |
| Daily × 30 (metadata-only) | 26,2 MiB |
| Weekly × 4 (sa fotografijama) | 88,01 GiB |
| Monthly × 12 (sa fotografijama) | 264,03 GiB |

| Horizont | Aktivna IDB | Backup folder (daily+weekly+monthly+arhive+annual backup) | **Ukupno (IDB + folder)** |
| --- | ---: | ---: | ---: |
| 1 godina (1 + 1) | 29,31 GiB | 396,08 GiB | **425,38 GiB** |
| 5 godina (5 + 5) | 29,31 GiB | 572,10 GiB | **601,40 GiB** |
| 10 godina — bez brisanja isteklih (10 + 10) | 29,31 GiB | 792,13 GiB | **821,43 GiB** |
| 10 godina — istekli obrisani posle 5 god (5 + 5) | 29,31 GiB | 572,10 GiB | **601,40 GiB** |

---

## 3. Tumačenje i rizici

1. **Fotografije dominiraju.** Za foto-scenarije metadata backup-i (dnevni) su praktično besplatni; prostor određuju: aktivne fotografije (base64 4/3), 16 kopija u weekly+monthly, annual par (arhiva + annual backup) i manual/safety kopije. Kompresija pomaže JSON-u i vraća base64 overhead u arhivama (~25% u odnosu na base64 JSON), ali ne kompresuje same JPEG bajtove.
2. **Weekly+monthly sa fotografijama + annual par** su najveći faktor (konačna politika: weekly 4 + monthly 12 + annual archive + annual backup). Za Typical na 1 godini: 5,28 + 15,84 + 2,64 = 23,76 GiB u backup folderu (od 25,53 GiB ukupno ≈ 93%). Ako je prostor neprihvatljiv, opcije zahtevaju novu odluku korisnika: smanjiti `keep` brojeve, drugačija foto politika po kategoriji (mimo D-09), isključiti `annual` backup (mimo D-08) ili kasnija deduplikacija (van v5.4.0). Bez odobrenja se politika ne menja.
3. **Stariji otvoreni nalozi sa fotografijama** ostaju aktivni; svaki weekly/monthly/annual backup nosi sve aktivne fotografije, pa zadržavanje mnogo starih otvorenih naloga povećava sve foto-backup-e, ne samo IDB.
4. **10 godina bez brisanja isteklih** je realan maksimum jer EXPIRED arhive i annual backup-i ostaju na disku dok ih korisnik eksplicitno ne obriše (5-godišnja politika je upozorenje + izvoz, ne automatsko brisanje). Sa eksplicitnim brisanjem isteklih prostor se stabilizuje na nivou 5 godina.
5. **Manual/safety kopije** nisu u gornjim totalima i mogu značajno povećati zauzeće; UI mora prikazati njihov broj/veličinu i omogućiti svesno brisanje (bez automatskog).
6. **Rezerva na disku:** pored ukupnog zauzeća treba predvideti slobodan prostor za temp arhive/validaciju i safety backup pri restore-u (najmanje ≈ veličina najveće arhive + 128 MiB–1 GiB rezerve); preflight to proverava pre svake operacije.
7. **Projekcija je gruba:** stvarna veličina zavisi od broja/veličine fotografija (JPEG 4–8 MB), broja dokumenata i podešavanja `keep`. UI će prikazivati realno izmerene veličine i uštede; ova tabela služi za dimenzionisanje diska i odluku o politici pre implementacije.
