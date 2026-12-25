# Ekspertiza Camera — Faza 1: Tehnički dokaz (PoC)

Datum izvršenja: 24.12.2026.  
Okruženje: Windows (build 10.0.26300), .NET SDK 10.0.405, JDK 23.0.2, Android SDK 35, Gradle 8.10.2.

## 1. Zaključak

Napravljen je potpuno odvojen PoC projekat van `ekspertiza - work`:

- **Windows Bridge** je implementiran i njegov serverski/protokolski deo je automatski
  testiran kroz stvarni proces, stvarni HTTPS, mTLS, prekide i restarte.
- **Android aplikacija** je implementirana i kompajlirana u potpisan debug APK; lint i JVM
  testovi pinovanja prolaze.
- **Testovi na stvarnom Android telefonu nisu izvršeni.** U trenutku testiranja `adb devices`
  nije prijavio nijedan uređaj, a računar nije imao Wi-Fi adapter (samo Remote NDIS USB
  tethering i Bluetooth). Zbog toga nije bilo moguće instalirati APK na telefon niti
  uspostaviti zahtevanu vezu telefon ↔ računar na istoj privatnoj Wi-Fi mreži.

Zato **formalni kriterijumi završetka Faze 1 nisu u potpunosti ispunjeni**. Ono što je
izvršeno predstavlja jaku osnovu i dokaz serverske strane, ali ne zamenjuje testiranje na
uređaju. Dokazi o nedostupnosti uređaja su u
`artifacts/phase1/device-availability.txt`.

Nijedan fajl u `ekspertiza - work`, postojeća IndexedDB baza, release niti Git tag nisu
dirani. PoC ne sadrži nijednu liniju integracije sa Ekspertizom.

## 2. Struktura projekta

```text
camera/
├── README.md
├── docs/PHASE1-REPORT.md
├── bridge/EkspertizaCameraBridge/
│   ├── EkspertizaCameraBridge.csproj
│   ├── Program.cs                 # Kestrel HTTPS, API rute, auth middleware, konzola
│   ├── BridgeOptions.cs           # opcije, privatne IPv4 adrese
│   ├── BridgeIdentity.cs          # serverski ključ/sertifikat, SPKI pin, DPAPI zaštita
│   ├── BridgeService.cs           # pairing, targeti, upload sesije, idempotentnost
│   ├── Models.cs                  # stanje, fotografije, API izuzeci
│   ├── JpegInspector.cs           # SOI/SOF provera i limit od 12 MP
│   └── MdnsResponder.cs           # minimalni mDNS/DNS-SD odgovarač
├── android/
│   ├── settings.gradle.kts, build.gradle.kts, gradle.properties
│   ├── gradle/wrapper/…, gradlew, gradlew.bat
│   └── app/
│       ├── build.gradle.kts
│       └── src/
│           ├── main/AndroidManifest.xml
│           ├── main/java/com/ekspertizacamera/poc/
│           │   ├── MainActivity.kt, App.kt
│           │   ├── data/Models.kt, PhotoDatabase.kt, PhotoRepository.kt
│           │   ├── security/DeviceIdentity.kt, PairingStore.kt, Tls.kt
│           │   ├── net/BridgeApi.kt, PairingPayload.kt
│           │   ├── discovery/MdnsDiscovery.kt
│           │   ├── upload/UploadWorker.kt, UploadScheduler.kt
│           │   └── ui/AppViewModel.kt, HomeScreen.kt, CameraScreen.kt,
│           │       QrScannerScreen.kt, CameraSupport.kt
│           ├── main/res/{drawable/ic_camera.xml,values/themes.xml,xml/data_extraction_rules.xml}
│           └── test/java/…/security/PinnedTrustManagerTest.kt
├── tests/BridgeIntegrationTests/  # .NET black-box test klijent (12 testova)
├── tests/mdns_probe.py            # mDNS multicast sonda (samo standardna biblioteka)
├── testdata/test-photo-12mp.jpg   # sintetička 4000×3000 test fotografija (8.399.162 B)
├── testdata/test-photo-13mp.jpg   # sintetička 4032×3264 fotografija za negativan test
└── artifacts/phase1/              # APK, rezultati, QR, SHA-256 dokazi, logovi
```

Build izlazi (`bin`, `obj`, `build`, `.gradle`) nisu deo izvornog stabla.

## 3. Korišćene tehnologije i zavisnosti

### Windows Bridge
- .NET 10, ASP.NET Core Minimal API / Kestrel, `X509Certificate2`, ECDSA P-256, TLS 1.2/1.3.
- `QRCoder 1.6.0` — generisanje QR PNG-a (bez System.Drawing).
- `System.Security.Cryptography.ProtectedData 10.0.0` — DPAPI zaštita lozinke serverskog PFX-a.
- Sopstveni mDNS odgovarač (UDP 5353, bez eksterne biblioteke) i sopstveni JSON journal stanja.
- Nema baze podataka na računaru; stanje je `state.json`, a fajlovi u приватном `--data-dir`.

### Android
- Kotlin 2.0.21, Jetpack Compose (BOM 2024.10.01), Material 3, Activity Compose 1.9.3,
  Lifecycle 2.8.7, Core KTX 1.15.0, Coroutines Android 1.9.0.
- CameraX 1.4.1 (`camera-core`, `camera-camera2`, `camera-lifecycle`, `camera-view`).
- OkHttp 4.12.0 (TLS/mTLS pin klijent), BouncyCastle `bcpkix-jdk18on 1.79`
  (izdavanje self-signed klijentskog sertifikata), ZXing core 3.5.3 (QR dekodiranje),
  WorkManager 2.10.0 (trajni upload kroz foreground rad).
- AndroidKeyStore (P-256 privatni ključ, neizvoziv), SQLiteOpenHelper, NsdManager, WifiManager
  multicast lock, NotificationCompat.
- `compileSdk/targetSdk 35`, `minSdk 26`. Test: JUnit 4.13.2.
- Build alat: Gradle 8.10.2, Android Gradle Plugin 8.7.3, Android SDK platform 35,
  build-tools 35.0.0, JDK 23 (izvorni nivo 17).

### Pomoćno za test podatke (nije runtime zavisnost)
- Python 3.12 + Pillow (generisanje sintetičkih test JPEG-ova), `zxing-cpp` (dekodiranje
  generisanog QR PNG-a radi dokaza).

## 4. Kako su zahtevi implementirani

### 4.1 HTTPS, TLS i mTLS
- Bridge sluša samo HTTPS na loopback + privatnim IPv4 adresama. Prvi start pravi
  samopotpisani ECDSA P-256 serverski sertifikat (5 godina); PFX i njegova random lozinka
  se čuvaju u data direktorijumu, lozinka zaštićena DPAPI-jem za tekućeg korisnika.
- Kestrel je podešen na `AllowCertificate` jer `/v1/pair` mora da primi telefon koji još
  nema registrovani sertifikat. Za svaku drugu `/v1/*` rutu middleware zahteva klijentski
  sertifikat i proverava njegov SPKI SHA-256 protiv allow-liste uparenih uređaja.
  Prisustvo privatnog ključa dokazuje sam TLS handshake.
- Bridge ne izlaže statičke fajlove, admin API je dostupan samo sa loopback adrese i uz
  `X-Admin-Token`; nepostojeći klijentski sertifikat daje 401, nepoznat 403.

### 4.2 Pinovanje serverskog sertifikata
- QR sadrži `fp=<SPKI SHA-256 servera>`. Android `PinnedTrustManager` prihvata isključivo
  list koji sadrži taj SPKI; `hostnameVerifier` je namerno permisivan jer IP/ime računara
  mogu da se promene kroz DHCP/mDNS, a identitet je pinovan ključem.
- Pogrešan pin prekida TLS pre slanja HTTP zahteva. Isti pin se proverava pri uparivanju
  i pri svakoj kasnijoj vezi.

### 4.3 QR uparivanje i klijentski identitet
- Bridge pravi QR URI `ekspertiza-cam://pair?v=1&id=…&host=…&port=…&fp=…&token=…&name=…`.
  Token je 24 random bajta (192 bita), važi 5 minuta i jednokratan je.
- Android pri prvom uparivanju generiše EC P-256 ključ u AndroidKeyStore-u i self-signed
  X.509 klijentski sertifikat sa `clientAuth` EKU (BouncyCastle). Privatni ključ ostaje u
  Keystore-u; bridge dobija samo sertifikat i registruje SPKI pin.
- Ceo klijentski sertifikat se šalje u JSON telu `/v1/pair`, a TLS sesija za uparivanje je
  pinovana na serverski sertifikat iz QR-a. Posle uparivanja svaki zahtev ide preko mTLS.

### 4.4 Automatsko pronalaženje
- Bridge oglašava `_ekspertiza-cam._tcp.local`, instancu `Ekspertiza-<bridgeId>`, SRV na
  API port, TXT `id=<bridgeId>`, `v=1`, `fp=<pin>`, `name=<naziv>` i A zapis(e) za
  reklamirane IPv4 adrese.
- Android `MdnsDiscovery` koristi `NsdManager.discoverServices` + `resolveService`, filtrira
  po imenu instance uparenog bridge-a i vraća host/port. Ako mDNS ne uspe, ViewModel
  pokušava poslednju poznatu adresu; nakon uspešnog razrešenja ažurira keširani endpoint.
- Discovery se ne smatra dokazom identiteta: svaka veza i dalje mora proći pin proveru.

### 4.5 Slanje u delovima, nastavak i SHA-256
- `POST /v1/uploads` registruje `photoId`, veličinu, SHA-256 i dimenzije. Delovi su hasirani
  SHA-256-om celog fajla; `PUT /v1/uploads/{photoId}?offset=N` prima najviše 1 MiB.
- Bridge upisuje deo, poziva `Flush(true)` pa tek onda atomski beleži novi `offset` u
  `state.json`. Na restartu skraćuje `.part` fajl na poslednji potvrđeni offset.
- Android upisuje svaki potvrđeni offset u SQLite pre sledećeg dela. WorkManager ponavlja
  posao posle mrežne greške/restarta; `initUpload` vraća durabilni offset bridge-a.
- `complete` zahteva da je primljeno tačno `size` bajtova, računa SHA-256 nad primljenim
  sadržajem, proverava JPEG (SOI, SOF, ≤ 12.000.000 piksela) i tek onda premešta fajl u
  `photos/<deviceId>/<photoId>.jpg`. Posle toga Android ponovo računa SHA-256 u svom
  lokalnom redu pre slanja; u testu su original, serverski SHA i fajl na disku identični.
- Fotografija dobija `assigned` samo ako je `captureTargetId` jednak **trenutno aktivnom**
  targetu u trenutku `complete`. Inače je `unassigned` sa razlogom `target_changed` ili
  `no_active_target`; takvu fotografiju PC može samo izričito dodeliti preko `assign`.
- Idempotentnost: ključ je `(deviceId, photoId)`. Ponovljen `init`, `complete` ili isti
  chunk vraćaju postojeće stanje/offset bez novog fajla ili zapisa; isti ID sa drugim
  SHA-256/size daje 409.

### 4.6 Android organizacija fotografija
- Tabela `photos` čuva `order_no` (trenutna grupa), `capture_order_no` (nalog u trenutku
  okidanja), `target_id`, SHA-256, offset, stanja i greške. UI grupiše po `order_no`;
  `null` znači posebnu grupu **Nedodeljene**.
- Bez aktivnog/svežeg targeta fotografija se snima sa `targetId=null`; bridge je prima kao
  `unassigned` i tek izričito `assign` na računaru menja grupu.
- Fotografija se čuva u privatnom `filesDir/photos` i u bazi dok je korisnik ne obriše.
  Telefon nema API za brisanje na bridge-u; “Obriši sa telefona” briše samo lokalni red/fajl.
- Worker ponovo šalje sve `PENDING`/`UPLOADING`; `WAITING` (primljeno, čeka nalog) se ne
  šalje ponovo, već se sinhronizuje kroz `GET /v1/photos`.
- I fotografija bez targeta može stići u bridge-ov inbox kao `unassigned`, ali tamo nije
  vezana ni za jedan nalog i ne može se automatski pridružiti. Original i dalje ostaje u
  telefonovoj grupi „Nedodeljene“ do izričitog `assign` na računaru; brisanje sa telefona
  ne dira taj inbox kopiju.

### 4.7 Rezolucija i originalni JPEG
- CameraX se prvo otvara samo sa preview-om, iz `Camera2CameraInfo` pročita
  `SCALER_STREAM_CONFIGURATION_MAP`, izabere najveći podržani JPEG ≤ 12 MP (preferira 4:3),
  zatim ponovo bind-uje preview + `ImageCapture` sa tim targetom (fallback
  `FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER`) i `JPEG_QUALITY=100`.
- Fajl koji napravi CameraX šalje se bez `Bitmap.compress`, skeniranja ili promene dimenzija.
  Ako bi izlaz ipak bio > 12 MP, aplikacija ga odbija i ne čuva (ne smanjuje ga potajno).
- Bridge nezavisno proverava stvarne JPEG dimenzije iz zaglavlja; test sa lažnim metapodacima
  (4000×3000) i stvarnim 4032×3264 fajlom je odbijen sa 422 i nije sačuvan.

## 5. Rezultati testova

### 5.1 Windows Bridge — automatski black-box testovi

Komanda: `BridgeIntegrationTests.dll` (Release). Test klijent je .NET proces koji pokreće
stvarni bridge proces, koristi stvarni TLS sa klijentskim ECDSA sertifikatima i stvarni
`testdata/test-photo-12mp.jpg` (8.399.162 bajta). Ovo **nisu** Android testovi.

Rezultat: **12/12 PASS**, vreme celog suite-a oko 4 s. Detalji:
`artifacts/phase1/bridge-integration-results.json`.

| # | Test | Rezultat | Šta je dokazano |
|---|---|---|---|
| 1 | `QR_payload_and_pairing` | PASS | QR PNG validan; URI sadrži tačan `id`, `host`, `port`, `fp`; jednokratni token prihvaćen; uređaj upamćen |
| 2 | `Pairing_token_reuse_and_wrong_token_rejected` | PASS | Pogrešan token → 403; ponovna upotreba iskorišćenog tokena → 403 |
| 3 | `Unknown_or_missing_device_certificate_rejected` | PASS | Bez sertifikata → 401; nepoznat sertifikat → 403 i za status i za upload; nije nastao nijedan zapis/fajl |
| 4 | `Wrong_server_certificate_pin_rejected` | PASS | TLS prekinut zbog pogrešnog server pin-a pre slanja HTTP zahteva |
| 5 | `mDNS_service_discovery_packet` | PASS | Odgovor sadrži PTR `Ekspertiza-<id>._ekspertiza-cam._tcp.local`, SRV port, TXT `id`/`v=1`, A zapis |
| 6 | `Upload_success_SHA256_and_idempotency` | PASS | Prenos 8.399.162 B; SHA originala = SHA na disku = SHA u odgovoru; ponovljeni `complete`/`init` ne prave duplikat (1 fajl, 1 zapis) |
| 7 | `Bridge_restart_and_resume_from_durable_offset` | PASS | Posle 5 delova bridge ubijen i ponovo pokrenut; offset 1.310.720/8.399.162 očuvan; nastavljeno 7.088.442 B; finalni SHA identičan; 1 fajl |
| 8 | `Target_switch_does_not_misattach_photo` | PASS | Target promenjen tokom upload-a → `unassigned`/`target_changed`, `orderNo=null`; eksplicitni PC `assign` → `POC-2026-002` |
| 9 | `No_active_target_waits_for_explicit_PC_assignment` | PASS | Snimak bez targeta → `unassigned`/`no_active_target`; posle otvaranja naloga i eksplicitnog `assign` → `POC-2026-003` |
| 10 | `Server_side_12MP_limit_enforced_on_bytes` | PASS | Metapodaci tvrde 4000×3000, stvarni JPEG 4032×3264 → 422 `invalid_jpeg`; nijedan fajl nije sačuvan |
| 11 | `Revoked_device_is_rejected` | PASS | Posle `revoke` isti klijentski sertifikat → 403 |
| 12 | `Unauthenticated_mDNS_query_does_not_expose_admin` | PASS | mDNS TXT sadrži samo `id`, `v`, `fp`, `name`; nema tokena/admin podataka |

Napomena: test 7 koristi novi HTTP klijent sa istim registrovanim sertifikatom, što
proverava protokol i bridge, ali **nije** isto što i gašenje Android procesa.

### 5.2 mDNS na standardnom portu 5353 (stvarna mrežna interfejs sonda)

- Bridge je pokrenut sa podrazumevanim bind-om na `127.0.0.1` i `<RNDIS_IP>` (RNDIS
  privatni interfejs), mDNS na **UDP 5353**.
- `tests/mdns_probe.py <RNDIS_IP> 5353` poslao je multicast PTR upit i dobio:
  `response_bytes=454 from=<RNDIS_IP>:5353 answers=4 rcode=0`,
  `contains_ekspertiza_service=true`, `contains_txt_id=true`, `contains_txt_proto_v1=true`.
- Dokaz: `artifacts/phase1/mdns-5353-probe.txt`.
- Ovo dokazuje rad bridge mDNS odgovarača na standardnom portu; ne dokazuje da Android
  `NsdManager` na konkretnom telefonu ispravno obrađuje odgovor (nije testirano).
- Zapažanje: Windows DNS Client servis takođe koristi UDP 5353; bridge koristi
  `ReuseAddress`. Multicast na privatnom interfejsu je radio. Direktan unicast upit na
  `127.0.0.1:5353` nije dobio odgovor u ovom okruženju, pa se pouzdanost oslanja na
  standardni multicast tok.

### 5.3 QR dokaz

- Generisani `artifacts/phase1/qr-pairing.png` je nezavisno dekodiran Python `zxing-cpp`
  bibliotekom; dekodirani string je identičan URI-ju iz bridge-a (`qr-decode-proof.txt`).
- Ovo dokazuje da QR PNG nosi ispravan payload; skeniranje kamerom telefona nije izvršeno.

### 5.4 Android build, lint i JVM testovi

| Provera | Rezultat | Dokaz |
|---|---|---|
| `gradlew assembleDebug` | PASS | `artifacts/phase1/EkspertizaCameraPoC-debug.apk`, 17.325.629 B, SHA-256 `72835ea1c8cf980aa4db5f28c45c395baf29d436c4db9c06762189daea14e48d` |
| `apksigner verify` | PASS | APK Signature Scheme v2; debug sertifikat (CN=Android Debug) |
| `gradlew lintDebug` | PASS | 0 grešaka, 14 upozorenja |
| `gradlew testDebugUnitTest` | 3/3 PASS | `PinnedTrustManagerTest`: prihvata pinovani SPKI, odbija pogrešan pin, odbija prazan lanac |

Lint upozorenja: 11 predloga za novije verzije biblioteka, upozorenje na BouncyCastle
biblioteku (lažna pozitiva za njen sopstveni trust kod), namerno upozorenje na custom
`X509TrustManager` (pin umesto system CA) i jedno zastarelo `SDK_INT` proveravanje. Nema
grešaka koje blokiraju build.

### 5.5 SHA-256 dokaz

Ulaz: `testdata/test-photo-12mp.jpg` (sintetički generisan šum, 4000×3000, 8.399.162 B).

```text
original: 4e67fd7f0eae45c29b2c6ddf7a9c88a1b43d095ab5718d4cdbb5d6eb49d1f298
bridge:   4e67fd7f0eae45c29b2c6ddf7a9c88a1b43d095ab5718d4cdbb5d6eb49d1f298
disk:     4e67fd7f0eae45c29b2c6ddf7a9c88a1b43d095ab5718d4cdbb5d6eb49d1f298
```

Isti hash je potvrđen i za običan prenos i za prekid/restart/nastavak. Fajlovi:
`artifacts/phase1/sha256-success-original.txt`, `sha256-success-received.txt`,
`sha256-resume-original.txt`, `sha256-resume-received.txt`.

## 6. Obavezni scenariji — stvarni status

| Scenario iz zahteva | Status | Napomena |
|---|---|---|
| Uspešno prvo uparivanje putem QR koda | **DELIMIČNO** | QR generisan i dekodiran; uparivanje payload-om i tokenom provereno .NET klijentom. Skeniranje QR-a kamerom telefona nije izvršeno. |
| Automatsko pronalaženje uparenog računara | **DELIMIČNO** | Bridge mDNS odgovor proveren na UDP 5353 multicastom. Android NSD nije pokrenut na telefonu. |
| Uspešan prenos fotografije | **DELIMIČNO** | Server strana u celosti proverena sa 8,4 MB JPEG-om; Android CameraX + Worker + UI nisu pokrenuti na uređaju. |
| Prekid Wi-Fi veze tokom prenosa i nastavak | **NIJE IZVRŠENO NA TELEFONU** | Protokol i bridge su provereni prekidom klijenta i restartom bridge-a od offseta. Stvarno gašenje Wi-Fi-ja na telefonu nije testirano. |
| Restart Android aplikacije tokom prenosa | **NIJE IZVRŠENO** | Dizajn (SQLite offset + WorkManager + idempotentni init) je implementiran i kompajliran, ali proces na telefonu nije ubijen niti ponovo pokrenut. |
| Restart Windows Bridge programa | **PASS** | Automatski test 7; offset i SHA potvrđeni posle restarta. |
| Provera identičnosti SHA-256 | **PASS** | Automatski testovi 6 i 7; hash originala, bridge-a i fajla na disku identičan. |
| Odbijanje nepoznatog uređaja | **PASS (server)** | 401 bez sertifikata, 403 sa nepoznatim sertifikatom i posle revoke; Android klijentska strana nije testirana na uređaju. |
| Odbijanje pogrešnog sertifikata | **PASS (server + JVM pin)** | .NET test odbija pogrešan pin pre HTTP-a; Android `PinnedTrustManager` JVM testovi 3/3. Realni Android TLS prema bridge-u nije izvršen. |
| Ponovljeni zahtevi ne stvaraju duplikate | **PASS (server)** | Automatski test 6; ponovljeni init/complete/chunk → 1 fajl i 1 zapis. |

## 7. Problemi i ograničenja

### Blokirajuće za zatvaranje Faze 1
1. **Nema stvarnog Android uređaja na vezi.** `adb devices` je prazan; nije moguće instalirati
   APK, skenirati QR, pokrenuti CameraX, AndroidKeyStore mTLS, NsdManager niti prekinuti
   Wi-Fi na telefonu.
2. **Računar nema Wi-Fi mrežni interfejs.** Aktivna veza je `Remote NDIS based Internet
   Sharing Device #2` (USB tethering), Bluetooth PAN je isključen, WLAN servis ne radi.
   Čak i uz USB debug telefon, tražena topologija „isti privatni Wi-Fi LAN“ se u ovom
   okruženju ne može uspostaviti bez Wi-Fi adaptera ili druge Wi-Fi mreže.

### Ograničenja PoC implementacije (ne blokiraju build, ali su važna)
3. **Nema potvrde na računaru pri uparivanju.** Ko poseduje važeći QR token u roku od 5
   minuta može da upari svoj sertifikat. Pre produkcije dodati eksplicitnu potvrdu na PC-ju.
4. **Nema Windows UI-ja niti Ekspertiza integracije.** `target open/close` i `assign` su
   konzolne/admin simulacije. To je u skladu sa zabranom integracije u Fazi 1.
5. **mDNS je minimalan:** samo IPv4, jedan servis, bez conflict probing-a i bez AAAA;
   periodični announcement izostaje (odgovara na upite). Potrebna validacija sa Android
   NSD-om i različitim Windows mrežnim konfiguracijama.
6. **Klijentska autentifikacija:** Kestrel koristi `AllowCertificate` + SPKI allowlist u
   middleware-u, a ne `RequireCertificate`, jer pairing ruta mora da bude dostupna bez
   prethodno registrovanog sertifikata. TLS i dalje dokazuje posedovanje ključa, a sve
   ostale rute vraćaju 401/403 pre obrade.
7. **Mrežna izloženost bridge-a:** bind na sve privatne IPv4 + loopback; nema biranja
   konkretnog Wi-Fi interfejsa niti automatskog firewall pravila. Firewall TCP 8443 / UDP
   5353 za Private profile mora ručno dozvoliti.
8. **Spool na računaru nije šifrovan na disku.** Fajlovi su u korisničkom profilu, zaštićeni
   ACL-om; privatni serverski ključ je u PFX-u čija je lozinka DPAPI-zaštićena. Enkripcija
   sadržaja spool-a nije deo PoC-a.
9. **Android čuva podatke u SQLiteOpenHelper-u, ne Room-u.** Za PoC je jednostavnije i
   stabilnije; pre Faze 2 odlučiti da li uvesti Room i migracije.
10. **12 MP ograničenje:** birа se podržana CameraX JPEG veličina ≤ 12 MP, a preveliki
    rezultat se odbija (ne kompresuje se). Potrebno je proveriti izabranu veličinu i izlaz
    na više modela kamera; nema automatskog fallback-a na drugu veličinu.
11. **Sertifikat klijenta je vezan za Keystore alias**, ne za Android Key Attestation;
    brisanje podataka aplikacije ili reinstalacija gubi identitet i zahteva ponovno
    uparivanje (što je prihvatljivo za PoC).
12. **Nema rate limiting-a za pairing pokušaje**; token ima 192 bita i kratak rok, ali
    pre produkcije dodati ograničenje pokušaja i PC potvrdu.
13. **JPEG validacija na bridge-u je strukturna** (SOI + SOF + dimenzije), ne puna dekodacija
    slike. Za Fazu 4/realni prijem treba robustan sandbox decoder i zaštita od decompression
    bombova; veličina je ograničena na 50 MiB i 12 MP.
14. **Ime uređaja i QR host:** QR nosi jednu IPv4 adresu; na multi-homed računaru može biti
    izabrana adresa koja telefonu nije dostupna. mDNS posle uparivanja otklanja promenu IP-a.
15. **Debug APK** je potpisan debug ključem; produkcijsko potpisivanje i distribucija nisu
    deo Faze 1.

## 8. Procena spremnosti za Fazu 2 — Android MVP

**Formalni status: Faza 1 nije zatvorena**, jer nedostaje obavezna real-device verifikacija.
Procena spremnosti: **uslovno spremno, oko 65–70% kriterijuma Faze 1 ispunjeno**.

- **Windows Bridge:** visoko spreman. Protokol, TLS, mTLS allowlist, pin, chunk/resume,
  SHA, idempotentnost, target zaštita, 12 MP provera i mDNS odgovarač rade u stvarnim
  procesnim testovima. Pre ozbiljnije upotrebe treba dodati PC potvrdu uparivanja, firewall
  install korak i UI za čekajuće fotografije.
- **Android kod:** arhitektura i implementacija su kompletni za PoC i build/lint/JVM testovi
  prolaze, ali nijedan CameraX, Keystore, NSD, WorkManager ni UI tok nije izvršen na telefonu.
  Rizik je koncentrisan u runtime ponašanju (AndroidKeyStore potpis, Conscrypt mTLS,
  CameraX izbor rezolucije, NsdManager callback-ovi, OEM ograničenja pozadinskog rada).
- **Pre prelaska u Fazu 2 — obavezna real-device matrica (isti uređaj i mreža):**
  1. instalirati APK i potvrditi da se aplikacija pokreće bez pada;
  2. skenirati QR i upariti uređaj; proveriti status „Povezano“;
  3. ugasiti i upaliti bridge; proveriti automatsko pronalaženje preko mDNS-a bez ručnog IP-a;
  4. snimiti fotografiju kamerom, proveriti dimenzije ≤ 12 MP i da je fajl na telefonu
     bajt-identičan onome koji je bridge primio (SHA-256);
  5. prekinuti Wi-Fi tokom slanja i vratiti ga; proveriti nastavak od offseta bez duplikata;
  6. ubijti Android proces tokom slanja i ponovo ga otvoriti; proveriti nastavak;
  7. restartovati bridge usred slanja; proveriti nastavak;
  8. poslati sa neuparenog telefona / pogrešnim pinom i potvrditi odbijanje;
  9. proveriti ponašanje bez naloga („Nedodeljene“) i eksplicitno pridruživanje na PC-ju;
  10. proveriti da brisanje na telefonu ostavlja kopiju na računaru netaknutom.
- Tek kada svi ti scenariji prođu, Faza 1 se može označiti završenom i bezbedno započeti
  Faza 2 (Android MVP) sa Room-om/UI doradom i PC potvrdom uparivanja.

## 9. Dokazi i komande za reprodukciju

Sve u `artifacts/phase1/`:

- `bridge-integration-results.json`, `bridge-integration-console.txt`
- `EkspertizaCameraPoC-debug.apk`
- `qr-pairing.png`, `qr-pairing-uri.txt`, `qr-decode-proof.txt`
- `sha256-success-original.txt`, `sha256-success-received.txt`
- `sha256-resume-original.txt`, `sha256-resume-received.txt`
- `mdns-5353-probe.txt`
- `device-availability.txt`
- `android-build.log` (poslednji build/lint/test izlaz), `bridge-test-log.txt`

Reprodukcija na ovoj mašini:

```powershell
$env:JAVA_HOME="$env:USERPROFILE\.jdks\openjdk-23.0.2"
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
$dotnet="$env:USERPROFILE\.dotnet\dotnet.exe"

cd bridge\EkspertizaCameraBridge
& $dotnet build -c Release
cd ..\..
cd tests\BridgeIntegrationTests
& $dotnet build -c Release
& $dotnet bin\Release\net10.0\BridgeIntegrationTests.dll

cd ..\..\android
.\gradlew.bat testDebugUnitTest lintDebug assembleDebug --no-daemon
```

Ovim putem su dobijeni gore navedeni rezultati; testovi na stvarnom telefonu ostaju
neizvršeni do obezbeđivanja uređaja i Wi-Fi okruženja.
