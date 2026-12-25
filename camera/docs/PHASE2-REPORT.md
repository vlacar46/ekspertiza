# Ekspertiza Camera — Faza 2: Završetak Android aplikacije

Datum: 24.12.2026.  
Verzija: **1.0.0** (`versionCode 2`)  
Paket: `com.ekspertizacamera.poc` (ID zadržan iz PoC-a)  
Ciljni uređaj za verifikaciju: Xiaomi test device (Android 16), Android 16 / API 36.

## 1. Rezultat

Android aplikacija **Ekspertiza Camera** je dovršena, instalirana i testirana na stvarnom
telefonu. Zadržana je postojeća PoC arhitektura: Kotlin, Jetpack Compose, CameraX, SQLite,
AndroidKeyStore, OkHttp + TLS pinovanje + mTLS, Android NSD/mDNS i WorkManager. Mrežni
protokol i Windows Bridge nisu menjani u Fazi 2.

Instalabilni APK:

```text
artifacts/phase2/EkspertizaCamera-1.0.0-debug.apk
veličina: 17.640.790 bajtova
SHA-256: 0d379f1c1a8711a025cd226830cb48c8504e165d664f00579b1cc9bb0e305d28
```

APK je debug-potpisan (Android Debug sertifikat) i proveren `apksigner` alatom (APK Signature
Scheme v2). Isti bajtovi su instalirani na telefon; SHA-256 instaliranog `base.apk` je
identičan SHA-256 priloženog APK-a (`artifacts/phase2/installed-base.apk`).

## 2. Pregled originalnih UI resursa Ekspertize

Pre dizajna pregledani su, isključivo čitanjem: `index.html`, `style.css`, `look-linear.css`,
`icon-192.png`, `icon-512.png` i `fonts/` u `ekspertiza - work`.

### Iskorišćeno iz Ekspertize
- **Ikon pack:** Lucide linijske ikone (ISC licenca) iz inline SVG sprajta u `index.html`.
  Doslovno su preuzeti postojeći simboli: `i-photo`, `i-upload`, `i-wait`, `i-check`, `i-x`,
  `i-gear`, `i-trash`, `i-back`, `i-add`, `i-lock`. Za nove kontrolne elemente koji nemaju
  pandan u desktop sprajtu korišćeni su zvanični Lucide glifovi iz **istog pack-a**:
  `camera`, `qr-code`, `refresh-cw`, `wifi`, `wifi-off`, `sun`, `moon`, `circle-alert`,
  `circle-check`, `inbox`, `monitor`, `zap`, `zap-off`, `chevron-right`. Nisu crtane
  zamenske ikone.
- **Brend ikona:** originalni `icon-512.png` je kopiran bez izmena u
  `res/drawable-nodpi/ekspertiza_logo.png` (SHA-256
  `411c4878afd33e2e380ee7a83a019290f16f8775fcb6936d4430e283f09b190c`) i koristi se kao
  launcher ikona i brend u zaglavlju ekrana i u Podešavanjima.
- **Paleta i stil:** Windows 11 Fluent / WinUI 3 tokeni iz `style.css`: svetla tema
  (`#f3f4f7` pozadina, `#ffffff` kartice, `#15171c` tekst, `#5b6170` muted, `#e4e6ec`
  border, akcenat `#2563eb`), tamna tema (`#0e1013`, `#1a1e25`, `#f2f4f8`, `#272c36`,
  akcenat `#6ea0ff`), statusne boje (`#0f7b0f` / `#6ccb5f` uspeh, `#c42b1c` / `#ff8a98`
  greška, `#c77700` / `#f0a830` upozorenje). Dodat je isti tip gradijenta akcenta
  (`accent → accentSecondary`) kao `--grad` u Ekspertizi.
- **Oblik:** zaobljene kartice, tanki 1 dp borderi, suptilne senke, Mica-inspirisana pozadina
  sa veoma blagim radijalnim akcentnim sjajem, „glass“ kontrole u kameri i QR skeneru.

### Šta nije bilo dostupno u PoC-u / originalu
- **Font:** Windows Ekspertiza koristi `Segoe UI Variable` / `Segoe UI`. Ti font fajlovi nisu
  u projektnim fajlovima i nisu redistributivni za Android. Korišćen je sistemski
  sans-serif (Roboto na Androidu) sa težinama i razmacima prilagođenim WinUI hijerarhiji.
  Postojeći `fonts/` folder sadrži samo Roboto varijante za dokumente, ne UI font.
- **Ikon pack kao biblioteka:** u Ekspertizi ne postoji zaseban paket/skup SVG fajlova, već
  inline simboli u `index.html`. Zato su potrebni simboli preneti u `EkspertizaIcons.kt`
  kao `ImageVector` sa istim 24-unit mrežom, zaobljenim krajevima i 1,8 stroke-om.
- Originalna Windows Ekspertiza nema kameru, QR, wifi, sun/moon ikone u svom sprajtu; za njih
  su korišćeni oficijalni Lucide glifovi, što je dokumentovano u kodu.

## 3. UI i ekrani

Dizajn je namerno Fluent/WinUI, a ne generički Material: Material3 se koristi samo kao
infrastruktura (tema, tekst, osnovni dijalog), dok su kartice, dugmad, segmenti, statusi,
skener i kamera sopstvene Fluent komponente bez Material ripple-a.

### Glavni ekran (`HomeScreen.kt`)
- Zaglavlje: originalni Ekspertiza logo, naziv „Ekspertiza Camera“, podnaslov „Servisna
  kamera“, ikone za uparivanje (QR) i podešavanja.
- Kartica veze: „Telefon nije uparen“ / „Tražim računar…“ / „Povezano sa računarom“ /
  „Računar nije dostupan“, sa status pill-om i bojom.
- Kartica **Aktivan nalog**: veliki broj naloga (npr. `NALOG-2026-014`) ili „Nema otvorenog
  naloga“, sa jasnim objašnjenjem da li fotografije idu u nalog ili u „Nedodeljene“.
- Veliko centralno gradijent dugme **Fotografiši** (138 dp, kamera ikona + tekst) koje otvara
  kameru. Ima pritisnu animaciju i pristupačan opis „Otvori kameru i fotografiši“.
- Dve metričke kartice: **Na čekanju** (PENDING + UPLOADING + FAILED) i **Preneto**
  (WAITING + ASSIGNED).
- Brzi pristup: **Galerija** (ukupan broj) i **Nedodeljene** (broj koji čeka nalog).
- Podnožje: napomena da originali ostaju na telefonu i da je prenos zaštićen (TLS + mTLS).

### Kamera (`CameraScreen.kt`)
- CameraX preview preko celog ekrana, tamni gradijentni scrim-i, „glass“ gornja traka.
- Gornja traka: Nazad, centrirani chip trenutnog cilja (`AKTIVAN NALOG` + broj naloga ili
  `NEDODELJENE` + status), prekidač blica.
- Veliki shutter (86 dp beli prsten + belo jezgro), spinner tokom snimanja, kratka potvrda
  „Sačuvano · 3000×4000 · Nalog …“, koja se sama sklanja.
- Ista pravila kao u PoC-u: cilj se uzorkuje tačno na pritisak okidača; ako nema sveže veze
  ili aktivnog targeta, fotografija ide u „Nedodeljene“; podržano je do 12 MP bez
  rekompresije, a preveliki izlaz se odbija umesto da se tajno smanjuje.

### QR uparivanje (`QrScannerScreen.kt`)
- Kamera preko celog ekrana, Mica-staklena gornja traka, maska oko kvadratnog prozora za
  skeniranje, zaobljeni uglovi i animirana linija skeniranja.
- Donja kartica menja stanje: uputstvo, „Uparivanje u toku…“, greška sa dugmetom
  „Skeniraj ponovo“ ili zahtev za dozvolu kamere.
- Ponovno otvaranje skenera posle uspešnog uparivanja više ne izaziva trenutni povratak na
  početni ekran (success događaj se konzumira pri navigaciji).

### Galerija (`GalleryScreen.kt`)
- Segmentirani filter **Sve** / **Nedodeljene** sa brojevima.
- Mreža 2 kolone; grupe „Nalog <broj>“ sortirane po broju i „Nedodeljene“ na kraju.
- Svaka kartica: thumbnail, naziv grupe, datum i vreme, status sa ikonom i bojom.
  Statusi: **Čeka slanje**, **Šalje se** (+ tanka progress traka na thumbnail-u),
  **Uspešno preneto**, **Greška**.
- Prazna stanja za „Sve“ i „Nedodeljene“. Iz galerije se može otvoriti kamera.
- Sistemski Back sada vraća na početni ekran (ispravljen bug nađen na uređaju).

### Detalji fotografije (`PhotoDetailScreen.kt`)
- Veliki pregled originala (dekodiranje u višoj rezoluciji samo za prikaz; fajl na disku se
  ne menja).
- Status kartica: opis stanja, progress i offset pri slanju, dugme **Pokušaj ponovo** za
  greške i prekinute prenose.
- Kartica informacija: nalog, datum/vreme, rezolucija u MP, veličina, „Originalni JPEG“ i
  kompletan SHA-256.
- Brisanje samo lokalne kopije uz potvrdu; dijalog jasno kaže da kopija na računaru ostaje.

### Podešavanja (`SettingsScreen.kt`)
- Povezivanje: upareni računar, trenutni status, dugme za ponovno QR uparivanje i kratko
  objašnjenje automatskog pronalaženja i TLS/mTLS zaštite.
- Izgled: **Sistem / Svetla / Tamna** tema, odmah primenjena i sačuvana.
- O aplikaciji: logo, verzija 1.0.0, kratak opis i napomena da nema clouda/naloga.
- Nema nepotrebnih opcija (nema ručnog unosa IP-a, izbora naloga, naloga korisnika, itd.).

### Zajedničke karakteristike
- Mica pozadina, Fluent kartice sa 12 dp radiusom, tankim borderom i 1 dp senkom; primarna
  dugmad sa gradijentom i mekom senkom; sekundarna i ikonica-dugmad sa konzistentnim
  stanjima pritiska.
- Animirani prelazi ekrana (`Crossfade`, 210 ms), animacija pritiska kartica i glavnog
  dugmeta, animirana linija skeniranja, `AnimatedVisibility` za potvrde u kameri.
- Light i Dark su potpuno podržani; sistemski status/navigation bar ikone se prilagođavaju
  izabranoj temi. Podrazumevano je „Sistem“.

## 4. Završene funkcionalnosti

| Zahtev | Status | Gde / kako |
|---|---|---|
| CameraX do 12 MP, JPEG bez rekompresije | Završeno | `CameraSupport.kt`, `CameraScreen.kt`; dvo-fazni bind, izbor najveće podržane JPEG veličine ≤ 12 MP, validacija stvarnog izlaza |
| Trajno lokalno čuvanje originala | Završeno | `files/photos/<uuid>.jpg` + SQLite `photos`; originali nisu brisani posle prenosa |
| Automatsko pronalaženje Bridge-a (mDNS) | Završeno | `MdnsDiscovery.kt` (Android NSD), ponovno testirano u Fazi 2 preko USB tetheringa |
| QR uparivanje | Završeno | `QrScannerScreen.kt`, `PairingPayload.kt`, `PairingStore.kt` |
| HTTPS, TLS pinning, mTLS | Završeno, bez izmena | `Tls.kt`, `BridgeApi.kt`, `DeviceIdentity.kt` |
| Automatsko slanje i red čekanja | Završeno | WorkManager + foreground worker + SQLite red |
| Automatsko ponovno povezivanje | Završeno | `AppViewModel.connectionLoop`, mDNS + keširani endpoint, `REPLACE` WorkManagera pri povratku veze |
| Nastavak prekinutog prenosa | Završeno | Offset po delu u SQLite-u + `initUpload` vraća durabilni offset bridge-a |
| Organizacija po broju naloga | Završeno | `order_no` u bazi, grupe u galeriji, aktivni nalog na početnom ekranu |
| Kategorija „Nedodeljene“ | Završeno | Brzi pristup sa početne, filter u galeriji, posebna grupa |
| Zaštita od pogrešnog naloga | Završeno | Target se uzorkuje na okidaču; bridge prihvata samo isti aktivni target; bez targeta `unassigned` i čeka PC `assign` |
| Evidencija i oporavak nakon restarta | Završeno | SQLite + fajlovi + WorkManager; provereno force-stop/relaunch |
| Thumbnail, nalog, datum, status u galeriji | Završeno | `GalleryScreen.kt`, `PhotoThumbnail.kt` |
| Detalj + ručni ponovni pokušaj | Završeno | `PhotoDetailScreen.kt`, `retryPhoto` + `UploadScheduler.enqueue(replace = true)` |
| Brisanje samo sa telefona | Završeno | `deleteLocalPhoto`, potvrda; bridge kopija ostaje |

## 5. Ispravke nađene tokom testiranja na uređaju

Pored dva KeyStore bug-a rešenih u Fazi 1.1, Faza 2 je na stvarnom telefonu otkrila i
ispravila sledeće:

1. **Sistemski Back u galeriji nije bio vezan** — vraćao je iz aplikacije umesto na početni
   ekran. Dodat `BackHandler` u `GalleryScreen`.
2. **UI nije video promene iz WorkManagera dok je bridge nedostupan** — worker je upisivao
   `lastError`, ali je ViewModel držao staru listu, pa se dugme „Pokušaj ponovo“ nije
   pojavljivalo. Uveden je zajednički per-process `PhotoRepository.changes` signal; svaka
   izmena baze sada trenutno osvežava UI.
3. **Ručni retry i automatski povratak veze bili su odloženi WorkManager backoff-om** —
   dodato je `UploadScheduler.enqueue(replace = true)` za ručni retry i za prvi uspešan
   reconnect kada postoje fotografije na čekanju; stari backoff lanac se otkazuje i prenos
   počinje odmah od poslednjeg offseta.
4. Manje kozmetičke ispravke: „Upari“ latinično slovo, prikaz „12 MP“ umesto „12.0 MP“.

## 6. Verifikacija

### 6.1 Build i statičke provere
- `gradlew testDebugUnitTest lintDebug assembleDebug --no-daemon`: **BUILD SUCCESSFUL**.
- JVM testovi: `PinnedTrustManagerTest` **3/3 PASS** (prihvata pinovani SPKI, odbija
  pogrešan pin, odbija prazan lanac).
- Lint: **0 grešaka**, 14 upozorenja (11 predloga za novije verzije biblioteka, BouncyCastle
  lažna pozitiva, namerni custom pin trust manager, jedno zastarelo `SDK_INT` proveravanje).
- `apksigner verify`: **Verifies**, APK Signature Scheme v2, debug sertifikat.
- Instalirani APK na telefonu: SHA-256 identičan priloženom APK-u.

### 6.2 Uslovi na uređaju
- Telefon: Xiaomi test device, Android 16 / API 36, ADB serijski `<adb-serial>`.
- Veza: USB tethering (RNDIS), PC `<RNDIS_IP>/24`, telefon `<RNDIS_PHONE_IP>/24`.
- Bridge: Phase 1 build, novi data dir `artifacts/phase2/bridge-data`, `bridgeId`
  `fa8d8374ba9a0587`; početno port 8443, zatim test mDNS prebacivanja na 9443.
- Uparivanje: QR skeniran kamerom telefona; `deviceId=<test-device-id>`.

### 6.3 Provereni korisnički tokovi

| # | Tok | Status | Dokaz / rezultat |
|---|---|---|---|
| 1 | Čista instalacija i pokretanje | PASS | Aplikacija se pokreće na prvi ekran bez pada; `ui-home-unpaired.xml`, `01-home-unpaired.png` |
| 2 | QR uparivanje i mTLS veza | PASS | Skeniran QR, uređaj upamćen, UI „Povezano sa računarom“; `ui-after-pair.xml`, bridge `devices` |
| 3 | Prikaz aktivnog naloga | PASS | `target open NALOG-2026-014` → Home prikazuje veliki `NALOG-2026-014`; `05-home-target.png` |
| 4 | Snimanje kamerom do 12 MP | PASS | 3000×4000 = 12 MP, JPEG; kamera UI `06-camera.png`, `ui-camera-target.xml` |
| 5 | Automatsko slanje u aktivni nalog | PASS | Prva fotografija automatski `assigned` u `NALOG-2026-014`; Home „Preneto 1“; `07-home-after-upload.png` |
| 6 | Galerija i detalji | PASS | Galerija prikazuje grupu, thumbnail, nalog, datum, status; detalj prikazuje SHA-256, 12 MP, veličinu; `08-gallery-one.png`, `09-detail-one.png` |
| 7 | Snimanje bez aktivnog naloga → „Nedodeljene“ | PASS | Zatvoren target → kamera pokazuje `NEDODELJENE`; fotografija `unassigned/no_active_target`; Home „Nedodeljene 1 čeka nalog“; `ui-camera-no-target.xml`, `10-gallery-unassigned.png` |
| 8 | Izričito PC pridruživanje i sinhronizacija | PASS | `assign` na `NALOG-2026-015` → telefon kroz 2–4 s prikazuje „Dodato u nalog NALOG-2026-015“, grupa se menja; `11-detail-assigned.png`, `ui-gallery-all-two-orders.xml` |
| 9 | Snimanje van mreže, prekid i greška | PASS | Bridge zaustavljen → snimanje → status „Čeka slanje / Prekid — čeka automatski nastavak“ i dugme „Pokušaj ponovo“; `15-detail-error-retry.png` |
| 10 | Ručni „Pokušaj ponovo“ | PASS | Dodir na dugme briše grešku i resetuje stavku na „U redu za slanje“; `ui-detail-after-manual-retry.xml` |
| 11 | Oporavak posle restarta bridge-a | PASS | Bridge ponovo pokrenut → fotografija automatski nastavlja i prelazi u „Uspešno preneto“; `ui-detail-after-auto-resume.xml`, `state-4photos.json` |
| 12 | Brisanje samo lokalne kopije | PASS | Potvrda u dijalogu → galerija 3 fotografije, fajl i red uklonjeni sa telefona; bridge i dalje ima 4 fotografije, uključujući obrisanu; `16-delete-confirm.png`, `ui-gallery-after-delete.xml`, `final-sha256-proof.txt` |
| 13 | Restart aplikacije i perzistencija | PASS | Force-stop/reinstall/launch → ista 3 originala, grupe, par i brojevi; `ui-home-after-restart.xml`, `ui-home-after-reinstall-resume.xml` |
| 14 | Automatsko mDNS pronalaženje posle promene porta | PASS | Bridge 8443 → 9443, keširani endpoint pao, NSD otkrio novi port, `pairing.xml` `port=9443`, UI ponovo „Povezano“; `ui-home-after-mdns-9443.xml` |
| 15 | Teme (Light/Dark/System) | PASS | Svetla, tamna i sistemska tema menjaju paletu odmah; `02-settings-light.png`, `03-settings-dark.png`, `04-settings-light-explicit.png`, `13-home-dark.png` |
| 16 | Sistemski Back kroz ekrane | PASS | Detalj → galerija → početni; skener → početni; podešavanja → početni (posle ispravke) |
| 17 | Ponovno otvaranje QR skenera posle uparivanja | PASS | Skener ostaje otvoren sa uputstvom, ne vraća odmah na Home; `ui-pairing-reopen.xml` |

Napomena: u Fazi 2 je svaki pojedinačni `input tap` na shutter proizveo tačno jednu
fotografiju (prvi prenos, „Nedodeljene“, offline snimak i kontrolni snimak).

### 6.4 SHA-256 dokaz (telefon = računar)

Sve fotografije su 3000×4000 (12 MP). Telefonski originali su izvučeni preko `run-as`
(debug APK) i upoređeni sa bridge kopijama:

| Fotografija | Stanje | Telefon (B) | SHA-256 (telefon = bridge) |
|---|---|---:|---|
| `37d08ccd-69ed-4c07-bbcd-264da40bea64` | `NALOG-2026-014`, ASSIGNED | 4.335.917 | `0c027bcdeee339ae22f1bbe134cbf23783207d61bcbadacbad2570168874b142` |
| `b71c724c-9034-48c8-bb21-c0128b9bbf53` | `NALOG-2026-015`, ASSIGNED preko PC `assign` | 4.103.106 | `f90c79a9dac8f4185ca40df88f830d767ee30fc3bd1057851f89138d6b1746d7` |
| `efda2199-5cf0-47cc-bd87-fe67233d534c` | `Nedodeljene`, WAITING | 3.946.058 | `99d204e0ebc26b51a23f291dadf3e6a228a885a80e2285c9e2e9abe1dae9e663` |
| `27d11d53-a493-43d7-89bc-e9eb01c8cffb` | obrisana sa telefona posle prenosa; bridge kopija ostaje | 4.455.973 | `cae19155c13c50005109a13ec4b911efc142b345c80e81029159f4c9af89c4b6` |

Dokaz: `artifacts/phase2/final-sha256-proof.txt`, izvučeni fajlovi u
`artifacts/phase2/phone-files/`, bridge kopije u `artifacts/phase2/bridge-data/photos/`.
SQLite baza telefona na kraju ima 3 reda: dva `ASSIGNED` i jedan `WAITING` (očekivano).

## 7. Šta nije urađeno ili nije testirano

- **Ekspertiza integracija** — nije rađena i eksplicitno je van obima Faze 2. Windows
  Ekspertiza, `ekspertiza - work`, release direktorijumi, IndexedDB baza i Git tagovi nisu
  dirani; bridge je nepromenjen Phase 1 PoC.
- **Windows Bridge GUI i potvrda uparivanja** — i dalje konzolna aplikacija; nema
  interaktivnog „Dozvoli telefon“ dijaloga, nema Windows UI-ja za čekajuće fotografije.
- **Wi-Fi mreža** — računar nema Wi-Fi adapter, pa su uređajni testovi rađeni preko USB
  tetheringa. Isti Android NSD/mDNS, TLS i upload kod je radio preko RNDIS veze; fizički
  Wi-Fi i prekid Wi-Fi-ja nisu ponovo testirani u Fazi 2 (u Fazi 1 je prekid prenosa
  testiran na bridge strani).
- **Prekid Android procesa usred aktivnog slanja** — nije izvršen u Fazi 2; perzistencija
  posle force-stop/reinstalacije i nastavak sačuvanih offseta su provereni, ali ubijanje
  tačno u sredini HTTP chunk-a nije ponovljeno na telefonu.
- **Permanentna 4xx greška servera** — nije izazvana na uređaju; UI greške i retry su
  provereni kroz mrežni prekid (transientna greška). Kod za `FAILED` i ručni retry je isti i
  kompajlira se; nije posebno izazvan lažni/neispravni JPEG.
- **Automatski Compose UI testovi** — ne postoje; uređajne provere su rađene ADB +
  `uiautomator dump` + screenshot skriptama, a JVM test pokriva pin trust manager.
- **Drugi modeli telefona / proizvođači** — testiran je jedan uređaj (Xiaomi test device (Android 16),
  Android 16).
- **Release potpisivanje** — nije urađeno; isporučen je debug-potpisan, instalabilan APK.

## 8. Poznata ograničenja

- ID paketa je i dalje `com.ekspertizacamera.poc`; za javnu distribuciju treba odabrati
  produkcijski applicationId i sopstveni release keystore.
- Nema adaptive launcher ikone; korišćen je originalni `icon-512.png` kao legacy PNG ikona.
- `Segoe UI Variable` nije dostupan; korišćen je sistemski Roboto.
- „Greška“ je predviđena za trajne greške; mrežni prekid se prikazuje kao „Čeka slanje“ /
  „Šalje se“ sa napomenom „Prekid — čeka automatski nastavak“ i dugmetom za ručni retry.
- `WAITING` fotografije su u statusu „Uspešno preneto“, ali ostaju u grupi „Nedodeljene“ dok
  ih korisnik izričito ne pridruži na računaru (u ovoj fazi putem bridge admin komande).
- SQLiteOpenHelper i dalje vodi evidenciju (bez Room migracionog sloja).
- Bridge binduje sve privatne IPv4 adrese; Windows firewall mora dozvoliti TCP port i UDP
  5353. Na testnom računaru su postojala `dotnet.exe` inbound pravila.
- Ako korisnik obriše fotografiju sa telefona dok je ona u `PENDING` stanju, worker
  prestaje da je obrađuje (red se preskače); bridge može zadržati samo već primljeni deo
  kao `.part` ako je prenos bio započet. To je lokalno čišćenje i ne utiče na Ekspertizu.

## 9. Zaključak

Aplikacija **Ekspertiza Camera 1.0.0** je funkcionalno i vizuelno dovršena za predviđeni
obim: svi traženi glavni tokovi su prošli na stvarnom telefonu, uključujući QR uparivanje,
mTLS, mDNS preko USB tetheringa, 12 MP snimanje, automatski prenos, SHA-256 proveru,
„Nedodeljene“, izričito PC pridruživanje, oporavak od prekida, ručni retry, brisanje samo
lokalne kopije, teme i restarte. Preostala ograničenja su navedena gore; najvažnija su
debug potpis, nepostojanje Ekspertiza integracije (van obima) i činjenica da Wi-Fi putanja
nije ponovo testirana bez Wi-Fi adaptera.

## 10. Artefakti

Sve u `artifacts/phase2/`:

- `EkspertizaCamera-1.0.0-debug.apk` — isporučeni APK
- `installed-base.apk` — APK izvučen sa telefona (isti SHA-256)
- `final-sha256-proof.txt`, `phone-files/` — SHA-256 dokaz i izvučeni originali/baza
- `ui-*.xml`, `NN-*.png` — snimci ekrana i UI hijerarhije kroz tokove
- `state-*.json` — bridge stanja kroz test
- `final-build.log`, `bridge-*.log` — build i bridge logovi
- `pairing-qr.png`, `pairing-offer.json` — QR upotrebljen za uparivanje

Bridge proces je zaustavljen posle testiranja; aplikacija je ostala instalirana na telefonu
sa uparivanjem i tri test fotografije (dve pridružene, jedna u „Nedodeljene“). Bridge data
direktorijum sadrži četiri kopije (uključujući fotografiju obrisanu samo sa telefona).
