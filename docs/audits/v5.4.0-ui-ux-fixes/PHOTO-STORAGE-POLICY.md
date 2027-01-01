# S-01 - Politika čuvanja fotografija

Status: **Resolved kao definisana politika i zaštita rukom dodatih fotografija**. Postojeće fotografije nisu menjane; Camera Bridge i kamera tok nisu dirani.
Dokazi: `EVIDENCE/test-rerun-after.txt`, `tests/v541/photo-policy-s01.test.mjs`, `EVIDENCE/test-core-after.txt` (UX photos test).

## 1. Nalaz / rizik iz audita

Ručno dodate fotografije su se čuvale kao originalni base64 data URL bez ikakvog ograničenja veličine. Jedan veliki fajl ili više telefonskih slika mogu dostići kvotu IndexedDB-a; `updatePhotos` upisuje ceo niz fotografija jednog naloga kao jedan record, a `addPhotos` bi tek posle neuspeha prikazao poruku. Nije bilo politike za veličinu, niti zaštite od pokušaja dekodiranja ogromnog fajla pre neuspeha.

## 2. Definisana politika

- **Maksimalna veličina jednog ručno dodatog fajla: 25 MB** (`MANUAL_PHOTO_MAX_BYTES = 25 * 1024 * 1024` u `ui/photos.js`).
- Fajl veći od limita se **odbija pre `FileReader`/dekodiranja** (nema čitanja u memoriju, nema base64 konverzije) uz jasan toast:
  `Nisu dodate fotografije: <ime> (<velicina>; maks. 25,0 MB)`.
- Ne-slika se odbija istom porukom („nije slika”).
- Prihvaćene ručne slike i dalje čuvaju **originalne bajtove i rezoluciju** (bez kompresije/downscale-a), kao i do sada.
- Postojeće fotografije (uključujući one veće od 25 MB ili iz kamere) **nisu menjane, niti se odbijaju pri učitavanju**; politika važi samo za nove ručne dodatke.
- Kamera / Camera Bridge tok (`appendCameraPhoto`, SHA-256, original bytes) nije menjan.
- Kvota greška pri upisu (`updatePhotos`) prikazuje toast
  `Fotografije nisu trajno sačuvane: <opis greške>` (uključujući „nema dovoljno lokalnog prostora (kvota)”) i **ne** menja trenutnu listu fotografija; ponovni pokušaj radi.
- U formi je dodat kratak hint o limitu (25 MB po ručno dodatoj slici) kroz `index.html` photo hint.

## 3. Test (`tests/v541/photo-policy-s01.test.mjs`, 1/1 PASS)

Na small fixture nalogu `12-26` (2 postojeće fotografije):
1. `MAX_MANUAL_BYTES === 25 * 1024 * 1024`.
2. Mala PNG slika (2x2) se prihvata: `source === 'manual'`, `original === true`, `d` je PNG data URL, `w/h = 2`; postojeće 2 fotografije ostaju bajt-po-bajt iste; sirova baza ima 3 fotografije.
3. Fajl sa `size = 25 MB + 1` i `text/plain` fajl se odbijaju; `FileReader.readAsDataURL` brojač je `0` (nije bilo čitanja/dekodiranja); lista i baza ostaju na 3; toast sadrži ime fajla i „maks. 25,0 MB”.
4. Simulirana `QuotaExceededError` na `fotografije` upisu: toast sadrži „Fotografije nisu trajno sačuvane” i „prostora”, `PHOTOS` i baza ostaju nepromenjeni; posle uklanjanja greške ponovni `addPhotos` upisuje 4. fotografiju.
5. Originalne fixture fotografije su i dalje netaknute.

UX photos test (`tests/ux/ux-regression.test.mjs`) i ostali photo/camera testovi prolaze; kamera testovi u phase4 (`camera-page.test.mjs` 9/9) potvrđuju da camera tok i dalje čuva originalne bajtove i SHA-256.

## 4. Ograničenja / šta nije urađeno

- Nema posebnog **ukupnog limita po nalogu** (npr. 100 MB) niti automatske kompresije ručnih slika; originalni kvalitet je namerno sačuvan. Ako korisnik doda mnogo velikih slika, kvota se i dalje može dostići; u tom slučaju prikazuje se jasna greška i retry, bez lažnog uspeha.
- Nema pre-add prikaza `navigator.storage.estimate()` niti pre-check slobodnog prostora pre čitanja fajla (osim same veličine fajla).
- Stvarni disk-full / realna browser kvota na Windows mašini **NIJE TESTIRANO** (simuliran je `QuotaExceededError`).
- Stvarna kamera/telefon i Camera Bridge nisu testirani u ovoj sesiji (van obima; nisu menjani).
