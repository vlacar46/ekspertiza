# TEST MATRIX — v5.4.0 (usaglašeno sa konačnim odlukama)

Datum: 2026-12-26
Status: **USAGLAŠENO — finalna test matrica; implementacija čeka posebno odobrenje P1**

Povezani dokumenti: `PHASE1-ARCHITECTURE-v5.4.0.md`, `EKPZ-FORMAT-SPEC-v1.md`, `ROLLOVER-SCHEDULER-RESTORE-v5.4.0.md`, `COMPRESSION-BENCHMARK-v5.4.0.md`, `DECISIONS-AND-OPEN-QUESTIONS-v5.4.0.md`.

> Svi testovi koriste isključivo sintetičke podatke i izolovane privremene direktorijume/portove/profile. Nikada ne koristiti stvarne korisničke podatke, tajne, privatne ključeve, produkcijski backup folder, instaliranu aplikaciju ni `-release`. Launcher/WebView2 testovi se pokreću sekvencijalno (`--test-concurrency=1`) zbog single-instance mutex-a.

---

## 1. Baseline i pravila

### 1.1 Postojeći baseline (mora ostati zelen)

Iz v5.3.1 release izveštaja:
- **113/113 testova PASS** (48 + 26 + 28 + 11) — komande po grupama:
  - G1: `node --test --test-concurrency=1 tests/characterization/*.test.mjs tests/phase2/*.test.mjs tests/ux/ux-regression.test.mjs tests/phase3/shortcuts.test.mjs` (48)
  - G2: `node --test --test-concurrency=1 tests/phase3/launcher.test.mjs tests/phase3/release.test.mjs` (26)
  - G3: `node --test --test-concurrency=1 tests/phase4/launcher-hotfix.test.mjs tests/phase4/launcher-backup.test.mjs tests/phase4/launcher-hardening.test.mjs tests/phase4/launcher-milestone-c.test.mjs` (28)
  - G4: `node --test --test-concurrency=1 tests/phase4/camera-page.test.mjs tests/phase4/launcher-bridge-e2e.test.mjs tests/phase4/webview2-camera.test.mjs` (11; camera testovi zahtevaju Bridge/APK build po potrebi)
- **Golden:** `node tests/golden/capture.mjs --verify` → **16/16**.
- **Fixture determinizam:** `node tests/fixtures/generate-fixtures.mjs --check`.
- Novi testovi idu u `tests/phase5/*.test.mjs` + pomoćni moduli `tests/phase5/helpers/*` (bez izmena postojećih testova osim ako odluka (npr. HIST_MAX) to izričito zahteva; i tada dokumentovati).

### 1.2 Predloženi novi fajlovi

| Fajl | Oblast |
| --- | --- |
| `tests/phase5/ekpz-format.test.mjs` | `.ekpz` ZIP/manifest/payload roundtrip, v5 kompatibilnost, validacija |
| `tests/phase5/security-limits.test.mjs` | zip bomb, path traversal, enkripcija, duplikati, limiti, auth/path API |
| `tests/phase5/compression.test.mjs` | kompresija po tipovima, byte-identical, Store/Deflate politika, benchmark harness (brzi gate) |
| `tests/phase5/streaming-memory.test.mjs` + `tests/phase5/LauncherBench/` (.NET mali harness) | chunking, bounded memory, velike fotografije, 10k/50k, throughput, cancel cleanup |
| `tests/phase5/scheduler-rotation.test.mjs` | daily/weekly/monthly, slotovi, due, missed, rotacija edge, legacy netaknut |
| `tests/phase5/annual-rollover.test.mjs` | orderYear/status/scope, 0/1/100/1k/10k, planHash, preview, 2-phase, idempotentnost, recovery |
| `tests/phase5/restore-merge.test.mjs` | legacy/`.ekpz` restore, single-order, MERGE + konflikti, safety, rollback, journal recovery |
| `tests/phase5/space-expired.test.mjs` | merenje veličina/uštede, preflight, expiry/politika/audit, EXPIRED bez auto-brisanja |
| `tests/phase5/ui-phase5.test.mjs` | CDP UI: dashboard filteri, ARHIVA, Settings summary, launcher progress/cancel (isolated GUI test hooks) |

Pomoćni moduli (planirano): `tests/phase5/helpers/ekpz.mjs` (minimalni ZIP writer/reader za test fixtures + kreiranje zlonamernih ZIP-ova), `tests/phase5/helpers/synth.mjs` (sintetički snapshot/order/photo generatori), `tests/phase5/helpers/launcher.mjs` (start/stop launcher servera, API pozivi, temp folderi/portovi).

---

## 2. Matrica 1 — `.ekpz` format, manifest, v5 kompatibilnost

| ID | Test | Ulaz / radnja | Očekivano |
| --- | --- | --- | --- |
| FMT-01 | Prazan/sintetički `full-backup` roundtrip | generiši 0/1/100/1.000/10.000 naloga v5 snapshot → `.ekpz` full-backup → rekonstrukcija | svi kv ključevi/vrednosti i photo record-i jednaki (semantički deep-equal; red nizova/ključeva objekata sačuvan); counts tačni; `roundTripSha256` za svaki entry true |
| FMT-02 | Manifest schema 1 obavezna polja i tipovi | validan manifest + varijante sa nedostajućim/pogrešnim tipovima | sve obavezne provere; pogrešno → odbijeno sa jasnom greškom |
| FMT-03 | Nepoznat `schema`/`format`/`scope`/`kind` | `schema:2`, `format:"x"`, `scope:"annual-archive"` uz `kind:"backup"` | odbijeno (`unsupported_schema`/`invalid_manifest`), bez izmena |
| FMT-04 | Allowlist putanja | validni `payload/orders/0001.json`, `payload/kv/0001.json`, `payload/photos/0001.json`; nevalidni `payload/orders/1.json` (manje od 4 cifre), `other/x.json`, bez manifesta | validni prihvaćeni; nevalidni odbijeni |
| FMT-05 | `entries`/`integrity.payloadSha256` | izmenjen manifest (dodat/uklonjen entry, izmenjen `sha256`/`size`/`compressedSize`/`method`) | verify detektuje; restore odbija bez izmena |
| FMT-06 | ZIP/central directory invarijante | manja/veća veličina, pogrešan CRC/deflate stream, truncated ZIP, duplikat imena (case-insensitive), directory entry, symlink/Unix attr, GPBF enkripcija bit | odbijeno bez upisa van temp-a; temp očišćen |
| FMT-07 | Annual archive shard ↔ manifest | 250/251/500/1.000/10.000 naloga; provera broja shardova, `orderShards`, `orders` summary, duplikati, dodatni bundle van manifesta, pogrešan `shard` | validno prihvaćeno; svaka nekonzistentnost odbijena |
| FMT-08 | Photo externalization / partovi | nalog sa 1 velikom fotografijom (> target), nalog sa više velikih fotografija (part 1..N), prazan photo record, photo record bez `updated` | restore spaja tačan `{key, photos, updated?}` 1:1; part bez dela/nepravilan redosled → odbijeno |
| FMT-09 | Manifest summary minimalnost | provera `manifest.orders[]` | sadrži potrebna polja; NE sadrži email/telefon/adresu/komentare/photo `d`; Unicode ispravno |
| FMT-10 | Otvaranje bez dekompresije payload-a | list/pretraga/daetalji iz manifesta | ne čita/dekompresuje `payload/*`; radi sa 10k summary-ja u razumnom vremenu |
| FMT-11 | Determinizam manifesta | isti ulaz dva puta | `entries` sortirane po path; isti `payloadSha256`; `archiveSha256` se beleži (ne mora biti identičan ako se ZIP timestamp menja — proveriti politiku) |
| FMT-12 | ZIP64 | test vektor sa ZIP64 strukturom / forsiran ZIP64 writer | reader prihvata i validira; writer pravi ZIP64 kada je potrebno (ili odbija >limita sa jasnom greškom) |
| FMT-13 | Legacy v5 kompatibilnost | golden `Ekspertiza-v5-backup-2026-12-23.json` i `...bez-fotografija` | legacy restore i dalje radi; `.ekpz` full-backup od istog ulaza daje ekvivalentne podatke; v5.3.1 snapshot semantika nepromenjena |
| FMT-14 | v5.4 legacy izvoz | izvoz v5 JSON iz v5.4 | fajl je važeći `ekspertiza-backup` v5; stari testovi ga validiraju |
| FMT-15 | PhotosIncluded=false | daily metadata-only: manifest/payload/verify/restore | nijedan photo entry; counts 0; manifest `photos.included=false`; restore: `podaci` se zamenjuju, postojeće `fotografije` ostaju netaknute (D-04), potvrda to eksplicitno navodi; nema opcije brisanja fotografija |
| FMT-16 | `archive-manifest.json` pozicija | manifest poslednji (writer) i ručno pomeren na prvo/kraj | reader prihvata oba preko central directory-ja; tačno jedan manifest |

---

## 3. Matrica 2 — Kompresija i lossless integritet

| ID | Test | Ulaz / radnja | Očekivano |
| --- | --- | --- | --- |
| CMP-01 | Byte-identical round-trip po formatima | JSON (snapshot 0/1/100/1k/10k), JPEG (12MP/13MP/320×240), PNG (icon/logo/synthetic), PDF, DOCX, XLSX, Unicode tekst, duplikati, random 1 MB, truncated JPEG/PDF, corrupt/nevalidni JSON stringovi | dekompresovani bajtovi = original (SHA-256), za svaki entry i za ceo ZIP; JSON semantički deep-equal |
| CMP-02 | Politička provera | JSON/photo JSON entry → Deflate; JPEG/PNG/PDF/DOCX/random → Store (ili fallback ako compressed≥raw) | metod u manifestu odgovara stvarnom i politici; nema lossy rekompresije slike (bajtovi `d` identični) |
| CMP-03 | Deflate fallback | mali/nekompresibilni JSON entry gde deflate poveća veličinu | izabran Store; manifest `method:"store"`; verify prolazi |
| CMP-04 | Base64 foto JSON ušteda | JSON sa 8,4 MB JPEG base64 | Deflate-6 veličina ≈ 75% JSON-a (~100% originalnog JPEG-a); dekompresija vraća identičan JSON (uključujući base64 string) |
| CMP-05 | Nivoi i rezerva | Deflate nivo 6 rezultat ≤ nivo 1; benchmark odnos u granicama dogovorenog praga | test ne pada zbog manjih varijacija zlib-a (tolerancija ±2 pp) |
| CMP-06 | Benchmark gate | `tests/phase5` benchmark harness na sintetičkom korpusu | izveštaj se generiše; svi round-trip true; odnos JSON metadata i JPEG u dogovorenim okvirima; bez regresa >20% u vremenu na istoj mašini (orijentaciono) |
| CMP-07 | Korupcija/truncated arhive | odsečen `.ekpz` na 25/50/75/99%, pokvaren bajt u deflate streamu, pokvaren manifest | verify vraća `ok:false` sa jasnom greškom; nijedan podatak u IDB se ne menja; temp očišćen |
| CMP-08 | Oštećeni ulazni podaci | `.ekpz`/JSON sa nevalidnim UTF-8, kontrolnim znacima, ogromnim brojem, dubinom >256, duplikatima JSON polja | odbijeno bez pada/bez izmena; greška klasifikovana |
| CMP-09 | Bez dedup-a | ista fotografija u više naloga; dupli fajlovi | svaki photo record se čuva zasebno (self-contained); restore jednog backup-a ne zavisi od drugog fajla; nema refcount/GC logike |
| CMP-10 | .NET Framework 4.8 ZIP/Deflate (D-15) | test harness prevodi Phase 1 benchmark korpus: `ZipArchive` `CompressionLevel.Optimal` + Store fallback na 23 sintetička uzorka (+ streaming 16/64/128 MiB) | svi round-trip SHA-256 true (100%); odnos na 10k JSON ≈9,4–9,6%; base64 JPEG JSON ≈75–76%; JPEG/PNG/PDF/DOCX ≈97–100% (Store fallback); ZIP header/central directory podržani; streaming ne drži ulaz u memoriji (peak working set u granicama); `Fastest` se ne koristi |

---

## 4. Matrica 3 — Streaming, memorija, otkazivanje

| ID | Test | Ulaz / radnja | Očekivano |
| --- | --- | --- | --- |
| STR-01 | 10k snapshot chunking | 10.000 naloga metadata-only → `.ekpz` preko streaming protokola | kompresija radi; max entry ≤8 MiB (osim dozvoljenih izuzetaka); max JS string/objekat u memoriji je veličine jednog chunk-a/fotografije (instrumentacija u testu) |
| STR-02 | Velike fotografije | order sa 1–3 velike JPEG (do limita), photo record van inline granice, partovi | streaming bez držanja svih fotografija odjednom; tačan restore; nijedan entry > 256 MiB |
| STR-03 | .NET launcher memorija | .NET harness/working set tokom verify/restore 10k i velike fotografije | peak working set < 256 MB (ili dogovoreni prag); nema `File.ReadAllBytes` na payload-u/arhivi (statička provera koda) |
| STR-04 | Otkazivanje u svakoj fazi | cancel tokom: begin, posle N entry-ja, tokom velikog entry-ja, u finish verify, u rollover brisanju (pre tx), u restore validaciji/safety/apply (granica batch-a/naloga), verify, export | status `canceled`; temp očišćen; nijedan finalni fajl nije ostao; aktivni podaci netaknuti (ili prema pravilu rollback-a ako je apply počeo) |
| STR-05 | Cleanup stale temp | prekinut proces ostavlja `.part`/`.ekpz-tmp-*`; restart | launcher start briše stale temp; ne briše validne finalne/arhive/safety fajlove; log/audit |
| STR-06 | `istorija_ekspertiza` >50.000 | sintetički 50k/60k snapshot-i: `Hist.save()` bez tihog trim-a (D-11) | nijedan zapis nije tiho obrisan; nema `slice(-50000)` gubitka; UI prikazuje upozorenje na 45.000/50.000 sa predlogom arhiviranja/izvoza; upis i dalje uspeva (bez hard blokade) |
| STR-07 | Paralelne operacije | dva taba/dupli klik, auto backup + restore/rollover, camera upis tokom restore-a | launcher single-flight (drugi `busy`/409); IDB queue serijalizovan; kamera suspendovana; nema korupcije/duplih fajlova |
| STR-08 | Vreme/propusnost | 10.000 naloga metadata-only (cilj: arhiva <60 s na referentnoj mašini; verify <30 s), 1.000 sa tipičnim fotografijama | u dogovorenim okvirima; rezultati upisani u `tests/docs/phase5-*.md/json` (ne obarati test zbog manjih odstupanja mašine — koristiti široke granice ili meriti u izveštaju) |

---

## 5. Matrica 4 — Scheduler i rotacija

| ID | Test | Ulaz / radnja | Očekivano |
| --- | --- | --- | --- |
| SCH-01 | Daily metadata-only | slot danas, app ready → backup | jedan `Ekspertiza-daily-YYYY-MM-DD.ekpz`; `photosIncluded=false`; nema `payload/photos/*`; manifest category/slot tačni; `lastSlot` upisan |
| SCH-02 | Weekly (ISO nedelja) sa fotografijama | granični datumi (ponedeljak, nedelja, 29.12., 31.12., 1.1., prestupna godina) | slot `YYYY-Www` po ISO pravilu; fajl `Ekspertiza-weekly-YYYY-Www.ekpz`; `photosIncluded=true`; sadrži sve fotografije |
| SCH-03 | Monthly sa fotografijama | 1. i poslednji dan meseca, prelaz godine | slot `YYYY-MM`; fajl `Ekspertiza-monthly-YYYY-MM.ekpz`; fotografije prisutne |
| SCH-04 | Manual | launcher/UI manual zahtev; sa launcher-om `.ekpz` sa fotografijama; bez launcher-a legacy in-page `manual` bez fotografija | `category:'manual'`; fotografije prisutne (launcher); rotacija ne dira manual; ne menja `lastSlot`; in-page legacy jasno označen i ne rotira se |
| SCH-05 | Safety | restore/merge flow | `category:'safety'`; pune fotografije; validiran; ne rotira se; ne menja `lastSlot` |
| SCH-16 | Annual backup | `annual` slot `YYYY`, prvi due u godini; sa fotografijama; expiry 5 god | `Ekspertiza-annual-YYYY.ekpz`, scope `full-backup`, `photosIncluded:true`; ne count-rotira se; expiry prema D-16; odvojen od annual arhive (D-08) |
| SCH-17 | In-page vs launcher konkurencija | launcher aktivan (token+appReady+backupAvailable) vs browser/x.bat; `rezervne_kopije` sa `auto`/`manual`/`safety`/`import` | launcher aktivan → in-page `autoBackup` se ne izvršava (nema duplog dnevnog backup-a); launcher nedostupan → in-page auto radi (metadata-only); in-page retencija briše samo `auto` iznad 12, nikad `manual`/`safety`/`import`; „Napravi backup sada“ = launcher manual `.ekpz` (fotografije) ili legacy in-page manual bez fotografija |
| SCH-06 | Jedan backup po due slotu | u istom trenutku due daily+weekly (ponedeljak 1. u mesecu) | tačno po jedan fajl za svaku due kategoriju (sekvencijalno), ne jedan objedinjen; svaki rotira samo svoju kategoriju |
| SCH-07 | Bez backfill-a | simuliraj da je aplikacija bila zatvorena 10 dana / 5 nedelja / 3 meseca → start | prave se samo tekući slotovi (najviše 1 po kategoriji); prošli slotovi se ne prave; `missedSlots`/audit zabeleženi; nema storm-a fajlova |
| SCH-08 | Idempotentnost / restart | validan fajl za tekući slot postoji, state nema `lastSlot`; ili restart posle uspeha | ne pravi duplikat; `lastSlot` se dopunjava; nema drugog fajla za isti slot |
| SCH-09 | Rotacija posle validacije | daily 30/31, weekly 4/5, monthly 12/13 | posle novog uspešnog fajla briše se najstariji u toj kategoriji; novi je uvek zadržan; druge kategorije netaknute; manual/safety/legacy netaknuti |
| SCH-10 | Neuspeo/otkazan nov backup | simuliraj pad upload-a/verify/disk_full/cancel | nijedan stari fajl nije obrisan; rotacija se ne poziva; state zabeleži neuspeh/retry |
| SCH-11 | Edge keep | `keep=1`, manje od keep, tačno keep, keep+1, duplikat slot-a, budući/nenormalan slot, file readonly/locked, fajl nestane tokom rotacije | ponašanje prema spec 2.5; delete greška logovana, ostali obrađeni, stanje konzistentno |
| SCH-12 | Legacy i in-page | folder sa `Ekspertiza-auto-*.json`, `manual`, `safety`, `.ekpz`, `.part`; in-page `rezervne_kopije` sa `auto`/`manual`/`import` | legacy netaknut i prikazan odvojeno (ne ulazi u keep/rotaciju); `.part` očišćen; in-page rotira samo `auto` (max 12), `manual`/`safety`/`import` ostaju; nema auto-brisanja legacy fajlova |
| SCH-13 | Promena foldera/podešavanja | promeni dir/disable/enable/global enable | disable zaustavlja nove backup-e, ne briše; novi folder dobija nove fajlove; stari ostaju; enable ponovo procenjuje tekući slot |
| SCH-14 | Retry | pad pa uspeh u istom slotu pre isteka retry intervala | ponovni pokušaj posle intervala; jedan uspešan fajl; bez duplikata |
| SCH-15 | 10.000 fajlova u folderu (performanse listinga) | sintetički/sparse fajlovi ili mock | listanje asinhrono/keširano; UI ne blokira; rotacija ne skenira sve po svakom upisu |

---

## 6. Matrica 5 — Annual rollover / arhiva

| ID | Test | Ulaz / radnja | Očekivano |
| --- | --- | --- | --- |
| ARC-01 | 0 kandidata | godina sa 0 zatvorenih naloga | nema arhivskog fajla; nema greške; `checkedEmpty`/audit; aktivni podaci netaknuti |
| ARC-02 | 1 / 100 / 1.000 / 10.000 naloga | sintetički zatvoreni nalozi sa dokumentima/fotografijama | tačan broj/arhiva; verify; aktivni store sadrži samo što treba; vreme/memorija u granicama; counts tačni |
| ARC-03 | Otvoreni/parcijalni ostaju | revers-only, ekspertiza bez zaključka, opravdana bez `od`, samo `nalozi` bez dokumenata, konflikt (`ponisteno`), rucno zatvoren bez dokumenta | samo `done` (završen dokument ili ručno zatvoren) se arhivira; ostali ostaju aktivni i vidljivi („Raniji otvoreni“/parcijalni) |
| ARC-04 | Cross-year | tekuća godina svi; prethodna otvoreni ostaje aktivan, zatvoreni ide u arhivu; stariji zaostali zatvoreni idu u svoju arhivu; `#id`/bez `broj` ostaje aktivan | pravila 1.3; podaci tekuće godine netaknuti; nijedan otvoreni nije u arhivi |
| ARC-05 | `orderYear` i ambiguous | `f_d_prijem` i sufiks `broj` se poklapaju / razilaze; samo jedan postoji; samo `vreme`; oba različita; `-99/-00/-24/-69/-70` pivot; neobičan broj | deterministički `orderYear`; ambiguous ostaje aktivan + upozorenje u preview-u; pivot pravilo testirano |
| ARC-06 | Nedostajući prilozi/fotografije | nalog bez fotografija, photo record prazan niz, orphan `fotografije['nalog:'+key]` za arhivirani key, `nacrt` fotografije, orphan key bez naloga | arhiva konzistentna; sve što pripada arhiviranom ključu je uključeno; `nacrt`/nepovezani ostaju aktivni |
| ARC-07 | Preview + potvrda (prvi rollover) i odbijanje | pokreni prvi plan; odbij potvrdu (Otkaži/Esc); proveri da nema izmena; ponovi i potvrdi | odbijanje: nema arhive, nema brisanja, nema IDB izmena, `rollover-declined` u audit/state; ponuda ostaje za prvi rollover; potvrda pokreće 2-phase; `confirmed:true` u journal-u; preview prikazuje kandidate/otvorene/ambiguous/restored |
| ARC-17 | Kasniji automatski rollover (D-18) | prvi rollover već potvrđen; simuliraj novu godinu i `app-ready` sa `done` nalozima prethodne godine; bez korisničkog klika | automatski plan + arhiva + brisanje uz notifikaciju/audit; bez blokirajućeg modala; ako nema kandidata → bez fajla; ako automatski padne → podaci netaknuti, audit, retry |
| ARC-08 | 2-phase invarijanta | provera redosleda u logu/dogadjima | nijedno brisanje iz IDB pre nego što je `archive-created` i verify/u indeksu; arhiva postoji pre brisanja |
| ARC-09 | Prekid/retry u svakoj tački | hook-ovi: posle begin, posle N entry-ja, u finish pre move-a, posle move-a pre indeksa, posle indeksa pre app receipt-a, posle receipt-a pre IDB tx, tokom IDB tx (abort), posle IDB commit-a pre journal cleanup-a | svaki slučaj po recovery tabeli (spec 1.7): nema gubitka, nema duplog brisanja, arhiva validna, ponovni poziv idempotentan |
| ARC-10 | Race sa izmenom | izmeni nalog između plana i brisanja | `planHash` mismatch → abort bez brisanja; poruka; arhiva (ako je već napravljena) ostaje validna; ponovni plan |
| ARC-11 | Immutable arhiva / `-p02` deo | arhiva za Y već postoji; naknadno zatvoren stari nalog Y | postojeći fajl se ne prepisuje; pravi se novi deo `Ekspertiza-archive-YYYY-pNN.ekpz` (`archivePart:NN`); indeks vodi sve delove; MERGE i single-order rade preko bilo kog dela; originalni SHA ostaje nepromenjen |
| ARC-12 | Restored/re-rollover (D-20) | restore nalog iz arhive (`restoredKeys`), pa pokreni rollover ponovo; zatim eksplicitno „Arhiviraj ponovo“ | automatski rollover preskače restored nalog (nema bounce-a/duplog brisanja); nalog vidljiv u „Vraćeni iz arhive“; „Arhiviraj ponovo“ ga arhivira u novi deo `-pNN` uz preview/potvrdu; originalni deo nepromenjen |
| ARC-13 | History cap >50.000 (D-11) | 50k/60k snapshots u aktivnoj istoriji sa godinama | bez tihog trim-a; nijedan zapis se ne gubi; upozorenje 45k/50k; arhiviranje po godini smanjuje aktivni broj; chunking radi; performanse izmerene u izveštaju |
| ARC-14 | Putanja arhive (D-01) | provera lokacije | `<backupDir>/Archives/<YYYY>/Ekspertiza-archive-<YYYY>[-pNN].ekpz`; `<backupDir>` je izabrani backup folder (default `%LOCALAPPDATA%\EkspertizaBackups` se ne menja); nema pisanja van dozvoljenih foldera; temp u istom folderu/volumes-u |
| ARC-15 | Manifest/indeks | provera `orders` summary, `orderShards`, `entries`, `counts`, `planHash`; rebuild indeksa skeniranjem `Archives/**` | indeks se može rekonstruisati iz fajlova; summary bez PII polja; konzistentan |
| ARC-16 | Dugi prekid/restart | launcher restart u sredini rollover-a; app restart u sredini | recovery na init-u dovrši ili bezbedno odustane; aktivni podaci bez gubitka; audit |

---

## 7. Matrica 6 — Restore i merge

| ID | Test | Ulaz / radnja | Očekivano |
| --- | --- | --- | --- |
| RST-01 | Legacy v5 JSON restore | golden snapshot sa/bez fotografija; nevalidan JSON/oblik; potvrda odbijena | validan restore tačan; nevalidan odbijen bez izmena; `photosIncluded:false`: `podaci` zamenjeni, fotografije ostaju netaknute (D-04); potvrda odbijena = nema izmena; novi engine ne upisuje `import-*` (D-22) |
| RST-02 | `.ekpz` full restore (daily/weekly/monthly/annual/manual/safety) | svaki tip; daily metadata-only | tačan restore svih kv/photo (za photosIncluded:true); daily: fotografije ostaju netaknute (D-04); validacija pre izmena; safety backup prvo; posle restore auto-invalidacija |
| RST-03 | Safety backup obavezan | simuliraj neuspeh safety-ja (nema mesta/greška) | restore se ne startuje; nijedan podatak nije menjan; jasna greška |
| RST-04 | Safety validacija | safety fajl se validira pre primene; sa validnim safety-om restore uspeva | safety je validan `.ekpz` sa svim podacima/fotografijama; upisan u indeks/audit; ne rotira se |
| RST-05 | Single-order restore bez konflikta | arhiva sa 1/100 naloga; vrati jedan `key` | order + svi history snapshot-i + mape + photo record tačno vraćeni; ostali nalozi/arhiva netaknuti; audit; dashboard prikazuje nalog |
| RST-06 | Single-order konflikt (D-06) | aktivni `nalozi[key]` / history / photos / mape već postoje; bez potvrde i sa posebnom potvrdom overwrite | bez potvrde: nema izmena, upozorenje; sa potvrdom: aktivni zapisi za key zamenjeni arhivskim; drugi nalozi netaknuti; „uvezi kao novi broj“ se ne nudi |
| RST-07 | Full annual MERGE bez konflikata | arhiva Y, aktivna baza bez tih ključeva (uključujući više delova `-pNN`) | svi arhivirani nalozi vraćeni tačno (order/history/maps/photos); arhiva nepromenjena; `restoredKeys` upisan; nalog u „Vraćeni iz arhive“; reload/refresh radi |
| RST-08 | Full annual MERGE sa konfliktima (D-05) | neki ključevi postoje aktivno (različiti razlozi: nalog/history/photos/maps); default i eksplicitni overwrite | prikazana konflikt lista sa razlozima; default Preskoči (aktivni netaknut); „Zameni aktivni arhivskim“ samo uz eksplicitnu potvrdu po konfliktu; nema replace iz arhive; arhiva ostaje nepromenjena |
| RST-09 | Merge ponovljen (idempotentnost) | pokreni merge dvaput bez izmena | drugi put nema duplikata history snapshot-a/naloga; `appliedKeys`/plan sprečava duplo; nema greške |
| RST-10 | Merge prekid/cancel | cancel pre apply (potpuni abort); cancel tokom apply (granica naloga); pad u toku apply | pre: nema izmena; tokom: već primenjeni nalozi ostaju + jasan izveštaj + safety dostupan; pad: recovery nastavlja ili rollback prema spec 3.5; nijedan nalog nije polovično upisan |
| RST-11 | Full restore rollback | simuliraj pad u toku batch primene / IDB kvota / abort | journal `applying`; na startu/recovery rollback iz safety-ja (ili nastavak) daje prethodno stanje; ako rollback ne uspe → blokirajući recovery ekran, nema normalnog rada sa polupodacima |
| RST-12 | Potvrde bez overwrite-a | svaki destruktivni dijalog: odbijanje potvrde, Esc, zatvaranje | nijedan podatak se ne menja; nijedan safety se ne pravi (ili se čisti); journal nema |
| RST-13 | API/path bezbednost | pogrešan token/Host/Origin, nepostojeći restoreId/fileId, `../` u parametrima, neovlašćen entry, previše zahteva | 403/400/404/409; nijedan podatak/fajl nije dira; log sanitizovan |
| RST-14 | Konkurentnost | dupli klik restore, drugi tab, auto backup u toku, camera upis | single-flight; queue; camera suspend; bez korupcije |
| RST-15 | Restore posle prekida/restarta aplikacije | kill app u fazama validacije/safety/apply | journal recovery prema spec 3.2/4.3; bez gubitka; korisnik dobija jasan status |
| RST-16 | Legacy/daily `photosIncluded:false` (D-04) | restore bez fotografija: `podaci` se menjaju, fotografije postoje pre restore-a | postojeći photo record-i ostaju identični (SHA/JSON), nijedan se ne briše/menja; potvrda eksplicitno navodi da fotografije ostaju; nema opcije brisanja fotografija |

---

## 8. Matrica 7 — Prostor, expiry, audit

| ID | Test | Ulaz / radnja | Očekivano |
| --- | --- | --- | --- |
| SPC-01 | Realne veličine | `.ekpz` fajl, manifest, FileInfo, `sum(entries.size)`, `sum(compressedSize)` | UI/API prikazuju tačne bajtove; `savedBytes = rawSum - compressedSum`; nema zaokruživanja koja lažu |
| SPC-02 | IDB merenje | kv/photo veličine pre/posle arhiviranja | prikazuje „u bazi“ i „na disku“ odvojeno; oslobođeni prostor se prikazuje tek posle commit-a |
| SPC-03 | Preflight disk full | mock/nisko slobodno mesto pre backup-a/arhive/restore-a | `disk_full`/`insufficient_space` pre bilo kakvog upisa/brisanja; stari backup-i/arhive netaknuti |
| SPC-04 | IDB kvota | simuliraj StorageWriteError/kvotu tokom restore-a/arhiviranja | rollback/journal; korisnik dobija poruku; nema polupodataka |
| SPC-05 | Expiry računanje (D-16) | Y=2020/2025/2026, retention 5, permanent false/true, granica godine | `expiresAt = 1.1.(Y + retentionYears + 1)` lokalno (npr. Y=2020 → 1.1.2026); status active/expired/permanent tačan; permanent nema expiry; važi za annual archive i annual backup |
| SPC-06 | EXPIRED upozorenje | arhiva/annual backup stariji od 5 godina | vidljivo upozorenje u dashboard/ARHIVA/Settings/launcher; nema automatskog brisanja; fajl ostaje i čitljiv |
| SPC-07 | EXPIRED izvoz | izvoz istekle arhive | kopija sa istim SHA-256; original ostaje; audit `archive-exported` |
| SPC-08 | EXPIRED brisanje | eksplicitna potvrda (ukucavanje/checkbox) → delete; odbijanje; delete greška | bez potvrde nema brisanja; sa potvrdom fajl nestaje + audit `expired-delete-confirmed`; na grešku fajl ostaje + audit failed; nema auto-brisanja |
| SPC-09 | Permanent | uključi permanentRetention | status permanent, nema expiry upozorenja; ručno brisanje permanent arhive/backup-a moguće samo eksplicitnom potvrdom + audit; bez potvrde nema brisanja |
| SPC-10 | Audit log | sve operacije | `archive-audit.jsonl` append-only validan JSON po liniji; bez tajni/PII (email/telefon/adresa); rotacija/veličina po politici |
| SPC-11 | Procena prostora | provera formula/modela u `SPACE-PROJECTION-v5.4.0.md` na malom sintetičkom uzorku | izračunate vrednosti u okviru ±10% stvarnih za dogovorene pretpostavke (dokumentovati) |

---

## 9. Matrica 8 — UI (CDP / WebView2)

| ID | Test | Radnja | Očekivano |
| --- | --- | --- | --- |
| UI-01 | Dashboard podrazumevani prikaz | seed sa nalozima tekuće, prethodne i starijih godina (open/closed/done) + restored nalog | prikaz: tekuća svi + prethodna samo otvoreni + „Raniji otvoreni“ + „Vraćeni iz arhive“ (restoredKeys); zatvoreni stariji nisu u glavnoj listi; filter godina radi; pretraga po opsegu |
| UI-02 | ARHIVA ulaz | dashboard | ARHIVA dugme vidljivo, pristupačno (keyboard/focus/aria), badge za EXPIRED/broj arhiva |
| UI-03 | ARHIVA lista/pretraga/detalji | arhive sa 0/1/1k naloga | lista godina/delova/statusa/veličina/uštede; pretraga po broju/korisniku/modelu/serijskom; detalji prikazuju dokumente/fotografije/hash; bez dekompresije celog payload-a |
| UI-04 | ARHIVA akcije | Izvezi / Proveri / Vrati nalog / Vrati celu arhivu (MERGE) / Obriši isteklih | svaka akcija otvara odgovarajući potvrdu/progress; konflikt lista vidljiva; cancel radi; ishodi prikazani |
| UI-05 | Settings backup summary | nakon daily/weekly/monthly/arhive | prikaz merenih veličina IDB/foldera, uštede, poslednji/sledeći po kategoriji, EXPIRED upozorenja; legacy v5 izvoz i manual backup rade; legacy jasno označen |
| UI-06 | Progress i cancel | pokreni duže arhiviranje/verify/restore | progress bar sa %/bajtovima; dugme Otkaži; nakon cancel-a jasno „Otkazano“ i nema izmena/artefakata |
| UI-07 | Launcher UI | kartica, dijalog podešavanja, progress/cancel, EXPIRED | kategorije/statusi/veličine/ušteda; dijalog validira/čuva; disabled u external mode-u; pristupačnost |
| UI-08 | Potvrde/bezbednost | sve destruktivne akcije: Esc/odbijanje/dupli klik | nema izmena bez potvrde; fokus se vraća; nema duplih operacija; poruke na srpskom |
| UI-09 | External/x.bat režim (D-13) | `externalServerMode` | backup/arhiva/restore i `/api/archive/*` onemogućeni sa jasnim statusom; legacy in-page v5 JSON izvoz/uvoz radi; nema `.ekpz` akcija |
| UI-10 | Pristupačnost | tastatura, screen-reader labele, kontrast (postojeći standardi) | sve nove kontrole fokusabilne, aria označene, bez zamki fokusa |

---

## 10. Matrica 9 — Regresija, kompatibilnost, migracija, release

| ID | Test | Radnja | Očekivano |
| --- | --- | --- | --- |
| REG-01 | Postojećih 113 testova | G1–G4 komande | 113/113 PASS (G4 ponoviti ako flake; dokumentovati) |
| REG-02 | Golden | `node tests/golden/capture.mjs --verify` | 16/16 identično |
| REG-03 | Fixture determinizam | `node tests/fixtures/generate-fixtures.mjs --check` | PASS; nema izmena fixture-a osim ako odobreno |
| REG-04 | IndexedDB schema | `indexedDB.open('ekspertiza-v5')` | version 1, 3 store-a, keyPath nepromenjeni |
| REG-05 | Migracija browser → WebView2 | `ui/migration.html`/`importMigrationStores` sa/bez novih `arhiva_*` kv ključeva i sa legacy `rezervne_kopije` | prenos radi; nema gubitka; novi ključevi se prenose kroz kv; bez DB upgrade-a |
| REG-06 | Backup state/settings migracija | start sa starim `backup-settings.json`/`backup-state.json` (v5.3.1) | čita se bez greške; defaulti za kategorije; legacy polja sačuvana/mapirana; nema brisanja |
| REG-07 | Legacy v5 fajlovi | folder sa auto/manual/safety JSON i novi `.ekpz` | legacy vidljiv/čitljiv/restore-ovan; novi scheduler/listanje ne briše legacy; rotacija ne dira legacy |
| REG-08 | Release allowlista/staging | `launcher/release-lib.mjs`, `prepare-staging`, `tests/phase3/release.test.mjs` (+ novi fajlovi) | novi produkcijski fajlovi u paketu; nema testova/docs/tajni/backup podataka; veličine/hash konzistentni |
| REG-09 | `sw.js` cache | bump cache + ASSETS sadrži nove fajlove | offline shell radi; `/api/*` nije keširan |
| REG-10 | API auth | postojeće `/api/backup/*` i nove `/api/archive/*` rute | Host/Origin/token/page lease provere; tokeni ne u logovima/URL-ovima |
| REG-11 | Version/release metadata | (kada se odobri release) `version.json`, `LauncherVersion`, installer | konzistentni; release iz `-release` tek uz odobrenje; nema commita u Phase 1 |
| REG-12 | `saveImportedBackup` kompatibilnost (D-22) | direktni poziv starog API-ja; novi restore engine (legacy/`.ekpz`) | `saveImportedBackup`/`restoreSnapshot` API zadržava postojeće ponašanje (uključujući `import-*` za direktne pozive); novi restore engine ne kreira `import-*` zapise u `rezervne_kopije`; postojeći `import-*` ostaju netaknuti |
| REG-13 | In-page/launcher retention | in-page `autoBackup`/manual sa launcher-om i bez njega | launcher aktivan → nema in-page scheduled auto backup-a; offline → in-page auto radi; in-page retencija briše samo `auto` iznad 12; manual/import/safety ne brišu se |

---

## 11. Performance / bounded-memory ciljevi (dogovoreni okviri)

- 10.000 naloga metadata-only (17,9 MB raw): arhiva < 60 s, verify < 30 s na referentnoj mašini (Node/deflate6 244 ms je donja granica; .NET ZIP + I/O + JSON validacija realno nekoliko sekundi).
- 1.000 naloga sa tipičnim brojem fotografija (npr. 300 × 4,5 MB): arhiva/verify u razumnom vremenu (streaming; cilj < 2 min na SSD-u, meriti u izveštaju).
- Peak managed/working set launcher-a < 256 MB za 10.000 naloga i scenarije sa velikim fotografijama; JS najveći objekat ≤ jedan chunk/photo record (instrumentisano testom).
- Otkazivanje: odziv ≤ 1 s nakon cancel zahteva (najviše jedan 64 KiB chunk).
- Rotacija/listanje: ne blokira UI; 10.000 fajlova u folderu ne usporava scheduler preko dogovorenog praga (asinhroni listing + indeks).

---

## 12. Pokrivenost obaveznih zahteva (traceability)

| Zahtev iz zadatka | Test grupe |
| --- | --- |
| Annual arhiviranje 0/1/100/1000/10000 naloga, open/closed, cross-year, missing attachments, interrupted/retry | ARC-01–ARC-16 |
| Kompresija JSON/JPEG/PNG/PDF/DOCX/XLSX/Unicode/duplicates/corrupt, byte-identical lossless | CMP-01–CMP-09 |
| Rotacione kategorije daily 30/weekly 4/monthly 12/annual 5 god, missed schedules, rotation only after validation, manual never deleted | SCH-01–SCH-17 |
| Annual backup (fotografije, 5 god) + annual archive odvojeno; immutable `-p02`; restored izuzet; prvi/kasniji rollover i odbijanje | SCH-16, ARC-07, ARC-11, ARC-12, ARC-17 |
| Retencija 5 godina EXPIRED, upozorenje, izvoz, bez auto-brisanja, audit, permanent | SPC-05–SPC-10 |
| Merenje prostora stvarnim veličinama i uštedama, insufficient-space fail-safe | SPC-01–SPC-04, STR-04 |
| Restore legacy v5, novi kompresovani, pojedinačni nalog, cela arhiva MERGE, safety first, no overwrite, rollback | RST-01–RST-16 |
| Streaming, bounded memory, cancellable, cleanup | STR-01–STR-08, FMT-12 |
| Sigurnost: path traversal, zip bomb, limiti, atomic/temp/journal/cleanup, bez tajni/PII | FMT-04–FMT-06, CMP-07/08, STR-04/05, RST-13, SPC-02/10 |
| UI: godišnji prikaz, ARHIVA, lista/pretraga/detalji/izvoz/verify/restore, summary, progress/cancel | UI-01–UI-10 |
| Dedup van obima (self-contained, nema refcount/GC) | CMP-09 |
| Regresija i kompatibilnost | REG-01–REG-13 |
| In-page/launcher konkurencija i legacy | SCH-12, SCH-17, REG-07, REG-12, REG-13 |
| .NET Framework 4.8 ZIP/Deflate round-trip i performanse | CMP-10, STR-03 |
| Istorija >50.000 bez tihog skraćivanja | STR-06, ARC-13 |
| Bezbednost testova (sintetika, izolacija, bez produkcijskih podataka) | pravilo za sve testove; fixture generator + temp folderi |
