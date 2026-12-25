# Ekspertiza Camera — Faza 1 (Windows Bridge GUI): Izveštaj

- **Datum:** 2026-12-25
- **Verzija:** `1.0.0-phase1`
- **Status:** Faza 1 završena u zadatom obimu; Faza 2 nije započeta, integracija sa Windows Ekspertizom nije rađena.
- **Workspace:** `<camera-source>`

## 1. Rezime

U okviru Faze 1 konzolni Windows Bridge PoC pretvoren je u Windows desktop/tray aplikaciju sa
Fluent GUI-jem, trajnom delivery queue, target lease-om, zasebnim loopback adapter API-jem i
lokalnim mock adapterom. Android 1.0.0 protokol (QR uparivanje, mTLS, pinovanje servera,
mDNS, chunked upload sa nastavkom, SHA-256 i ograničenje 12 MP) je zadržan.

Ključni rezultati:

| Provera | Rezultat |
|---|---|
| Novi Phase 1 test suite (`tests/Phase1BridgeTests`) | **14 / 14 PASS** |
| Prilagođeni stari integracioni testovi (`tests/BridgeIntegrationTests`) | **12 / 12 PASS** |
| Stvarni telefon (Ekspertiza Camera 1.0.0, Xiaomi test device (Android 16)) → Bridge → mock | **PASS**, SHA-256 originala identičan na telefonu, Bridge-u i mock-u |
| GUI smoke iz izdanog paketa (`--screenshot`, 6 stranica) | **PASS** |
| Packaged EXE headless smoke (adapter API odgovara na paketnom EXE-u) | **PASS** |
| Ekspertiza, Android izvorni kod i APK | **nisu menjani** |

Izdati paket:

- `artifacts/phase1-gui/EkspertizaCameraBridge-1.0.0-phase1-win-x64.zip`
- SHA-256 ZIP-a: `445328e5a3d4710686ffb1159455c924d2975f8bb4b8e91135810d8af1a68105`
- SHA-256 EXE-a: `dfa3ae907078ef8147fedad8bc1892ea3514560683a537ca68e1dd4c0925eb6c`

## 2. Obim i granice

Urađeno:

- Desktop WinForms GUI sa custom Fluent/GDI+ crtanjem, Lucide SVG ikonama, Ekspertiza logom,
  tray ikonom, jednom instancom po data folderu i Light/Dark/System temom.
- Odvojen `EkspertizaCameraBridge.Core` (net10.0 + ASP.NET Core) koji dele GUI i `--headless`
  režim.
- Trajna delivery queue u `state.json` sa atomskim upisom i idempotentnim operacijama.
- In-memory target lease sa eksplicitnim konfliktom između klijenata.
- Zaseban loopback adapter API na portu 8444 sa tokenom (DPAPI CurrentUser).
- Lokalni mock adapter sa sintetičkim nalozima, sopstvenim skladištem i ACK/NACK logikom.
- GUI stranice: Pregled, Uparivanje (QR), Telefoni, Prenosi, Čeka Ekspertizu (ručno
  pridruživanje), Greške i dijagnostika.

Nije rađeno (van obima Faze 1):

- Faza 2 i bilo kakva izmena Android aplikacije (Android 1.0.0 je korišćen kao postojeći
  klijent).
- Integracija sa Windows Ekspertizom, pristup njenoj IndexedDB bazi, izmene `ekspertiza - work`,
  `ekspertiza - release` ili `Ekspertiza-Install`.
- Cloud, centralni server, korisnički profili ili organizacije.
- Produkcijski code signing, installer i auto-start.

## 3. Arhitektura

### 3.1 Projekti i glavni fajlovi

| Putanja | Uloga |
|---|---|
| `bridge/EkspertizaCameraBridge.Core/` | Zajednički Core: modeli, opcije, identitet, mTLS/HTTPS, mDNS, target lease, delivery queue, adapter API, mock adapter |
| `bridge/EkspertizaCameraBridge.Core/BridgeService.cs` | Poslovna logika: upload, complete, target, delivery, ACK/NACK, manual assign |
| `bridge/EkspertizaCameraBridge.Core/BridgeHost.cs` | Kestrel LAN HTTPS listener (8443) + loopback adapter listener (8444), auth middleware i rute |
| `bridge/EkspertizaCameraBridge.Core/TargetLeaseManager.cs` | In-memory lease aktivnog targeta i pravila konflikta |
| `bridge/EkspertizaCameraBridge.Core/DeliveryQueue.cs` | Trajna queue i state tranzicije |
| `bridge/EkspertizaCameraBridge.Core/AdapterTokenStore.cs` | DPAPI zaštita adapter tokena (`adapter.token`) |
| `bridge/EkspertizaCameraBridge.Core/MockEkspertizaAdapter.cs` | Lokalni mock klijent adapter API-ja |
| `bridge/EkspertizaCameraBridge.Core/BridgeIdentity.cs`, `MdnsResponder.cs`, `JpegInspector.cs` | Postojeći Phase 1 PoC identitet, mDNS i JPEG validacija |
| `bridge/EkspertizaCameraBridge/Program.cs` | GUI ulaz, tray, single-instance mutex, `--headless` i `--screenshot` režim |
| `bridge/EkspertizaCameraBridge/Gui/` | Fluent tema, SVG ikone, stranice, dijalozi, log store |
| `tests/Phase1BridgeTests/` | 14 Phase 1 testova |
| `tests/BridgeIntegrationTests/` | 12 prilagođenih starih integracionih testova |

### 3.2 Portovi i sigurnosne granice

| Endpoint | Podrazumevani port | Pristup |
|---|---|---|
| LAN HTTPS + mTLS (`/v1/*`) | TCP 8443 | Privatne mreže + upareni klijentski sertifikat |
| Loopback adapter API (`/adapter/v1/*`) | TCP 8444 | Samo loopback + `X-Bridge-Adapter-Token` |
| Loopback admin API (`/admin/*`) | TCP 8443 | Samo loopback + `X-Admin-Token` |
| mDNS | UDP 5353 | `_ekspertiza-cam._tcp.local` |

- `/adapter/*` nije dostupan na LAN listeneru (vraća `404`).
- Adapter API odbija ne-loopback adrese (`403 adapter_loopback_only`) i zahteva token
  konstantnog vremena (`403 adapter_forbidden`).
- Admin API zahteva loopback i admin token.
- Adapter token se po pravilu generiše slučajno i čuva DPAPI-zastićen (`CurrentUser`) u
  `<data-dir>/adapter.token`; `--adapter-token` postoji za testove i ne upisuje se u state.
- Server privatni ključ i PIN ostaju u postojećim `<data-dir>` fajlovima (`server-cert.pfx`,
  `server-cert.pass.dpapi`) i ne ulaze u izdati paket.

### 3.3 Podaci u data folderu

Podrazumevano: `%LOCALAPPDATA%\EkspertizaCameraBridgePoC` (može se promeniti sa `--data-dir`).

| Fajl / folder | Sadržaj |
|---|---|
| `bridge-id.txt` | Stabilni Bridge ID |
| `server-cert.pfx`, `server-cert.pass.dpapi` | Server sertifikat i DPAPI-zaštićena lozinka |
| `adapter.token` | DPAPI-zaštićen adapter token (ako nije zadan CLI token) |
| `state.json` | Upareni uređaji, fotografije, delivery queue, katalog naloga |
| `photos/<deviceId>/<photoId>.jpg` | Originalni primljeni JPEG do ACK-a i posle njega |
| `logs/bridge.log` | Lokalni log bez tajni i bez binarnog sadržaja fotografija |
| `mock-adapter/mock-orders.json` | Sintetički katalog mock naloga |
| `mock-adapter/mock-store.json` | Evidencija ACK-ovanih isporuka u mock skladištu |
| `mock-adapter/orders/<orderNo>/` | Kopije originala koje je mock upisao pre ACK-a |

## 4. Android 1.0.0 protokol i kompatibilnost

Android aplikacija nije menjana. Bridge zadržava postojeće ugovore:

- QR payload i jednokratni pairing token (`POST /v1/pair`) sa mTLS klijentskim sertifikatom.
- Pinovanje serverskog sertifikata i mDNS objavljivanje.
- `POST /v1/uploads`, `PUT /v1/uploads/{photoId}?offset=...`, `GET /v1/uploads/{photoId}`,
  `GET /v1/photos`, `GET /v1/status`.
- Server validira JPEG i ograničenje 12 MP na stvarnim bajtovima, ne samo na metapodacima.
- Original se čuva bajt-po-bajt; SHA-256 se računa na Bridge-u i mora odgovarati onom koji je
  telefon prijavio.

Namerna promena Faze 1 je značenje `complete` u slučaju važećeg targeta:

1. `POST /v1/uploads/{photoId}/complete` vraća `state=unassigned`, `reason=awaiting_ekspertiza`,
   `orderNo=null` i kreira automatsku (`auto`) delivery stavku. To je kompatibilno sa Android
   1.0.0 WAITING prikazom.
2. `assigned` se **nikada** ne postavlja pre potvrde adaptera. Tek nakon adapter `ack` stavka
   prelazi u `assigned` i `GET /v1/uploads/{photoId}` vraća `orderNo`.
3. Ako je target promenjen tokom prenosa, ili nema aktivnog targeta, fotografija ostaje
   `unassigned` sa `target_changed` odnosno `no_active_target`; nema automatskog preusmeravanja
   na drugi nalog.

## 5. Target lease i delivery queue

### 5.1 Target lease

- `TargetLeaseManager` drži samo jedan aktivni target u memoriji; lease podrazumevano traje 15 s
  (`--target-lease-seconds`) i obnavlja se heartbeat-om.
- Lease namerno ne preživljava restart Bridge-a: stari target ID posle restarta nije validan.
- `acquire` drugog `clientId`-a dok je tuđi lease živ vraća `409 target_conflict`. Target se ne
  deli „tiho“ između instanci klijenta.
- Samo vlasnik targeta (`adapterId == activeTarget.ClientId`) može claim-ovati automatsku
  delivery stavku za taj target.

### 5.2 Delivery queue i stanja fotografije

Queue se čuva u `state.json` i atomski se upisuje (privremeni fajl + `File.Move(..., overwrite)`).
Delivery ID je `<deviceId>:<photoId>`, pa dupli zahtevi ne mogu napraviti drugu logičku
isporuku za istu fotografiju.

Stanja delivery stavke: `pending`, `claimed`, `acked`, `failed`, `cancelled`.
Tipovi: `auto` (vezan za target lease) i `manual` (izričito pridruživanje).

Ključna pravila:

- **Pre ACK-a:** fotografija je `unassigned`; original i SHA-256 ostaju sačuvani.
- **Claim:** kratkoročni claim lease (podrazumevano 30 s, `--claim-lease-seconds`); drugi claim
  vraća `409 delivery_claimed`; već ACK-ovana stavka vraća `409 delivery_completed` (idempotentno).
- **ACK:** proverava `attemptId`, SHA-256 i validnost targeta za `auto`; tek tada `photo.State`
  postaje `assigned`, a delivery `acked`. Dupli ACK je idempotentan.
- **NACK:** poznat `reason` može vratiti stavku u `pending` (retryable) ili je ostaviti
  `failed`; nepoznat nalog (`order_missing`) ostaje `failed` i fotografija `unassigned`.
- **Restart Bridge-a:**
  - `auto` stavke u `pending`/`claimed` prelaze u `failed` + `target_expired_restart`, a
    fotografija u `unassigned` bez automatskog preusmeravanja;
  - `manual` stavke preživljavaju restart; `claimed` manual se vraća u `pending` i ponavlja kad
    adapter ponovo bude dostupan.
- **Promena targeta:** otkazuju se otvorene `auto` stavke starog targeta; sadržaj/ACK za
  otkazanu stavku vraćaju `409 target_changed`.
- **Ručno pridruživanje:** dozvoljeno za `unassigned` fotografije (uključujući `target_changed`,
  `no_active_target`, `target_expired_restart`); bira se sačuvani nalog iz kataloga. Nalog se
  validira kroz adapter; nepostojeći nalog biva NACK-ovan (`order_missing`) i ne upisuje se.

## 6. Adapter API (loopback, port 8444)

Autentifikacija: `X-Bridge-Adapter-Token: <token>`. LAN listener ne izlaže nijednu `/adapter/*`
rutu.

| Metoda | Putanja | Namena |
|---|---|---|
| `GET` | `/adapter/v1/status` | Status Bridge-a, targeta, uređaja, kataloga i brojača queue-a |
| `GET` | `/adapter/v1/catalog` | Preuzimanje kataloga naloga |
| `POST` | `/adapter/v1/orders/catalog` | Sinhronizacija kataloga naloga |
| `POST` | `/adapter/v1/target/acquire` | Preuzimanje target lease-a za `clientId` |
| `POST` | `/adapter/v1/target/heartbeat` | Produženje lease-a |
| `POST` | `/adapter/v1/target/release` | Eksplicitno oslobađanje targeta |
| `GET` | `/adapter/v1/deliveries?status=...` | Lista delivery stavki (opcioni filter) |
| `GET` | `/adapter/v1/deliveries/{deliveryId}` | Detalj delivery stavke |
| `POST` | `/adapter/v1/deliveries/{deliveryId}/claim` | Claim isporuke uz `adapterId` i kratkoročni lease |
| `GET` | `/adapter/v1/deliveries/{deliveryId}/content?attemptId=...` | Originalni JPEG uz `X-Content-Sha256` |
| `POST` | `/adapter/v1/deliveries/{deliveryId}/ack` | Potvrda upisa; jedini put ka `assigned` |
| `POST` | `/adapter/v1/deliveries/{deliveryId}/nack` | Odbijanje/retry ili trajni fail |
| `POST` | `/adapter/v1/photos/{photoId}/manual-assign` | Ručno pridruživanje fotografije nalogu |

## 7. Mock adapter

`MockEkspertizaAdapter` je zaseban HTTP klijent adapter API-ja, lokalni i sintetički. Ne koristi
Ekspertizu, IndexedDB, cloud niti stvarne kupce.

- Podrazumevani sintetički katalog: `NALOG-2026-014` (MOCK KUPAC A / VARTA 60),
  `NALOG-2026-015` (MOCK KUPAC B / VARTA 70), `NALOG-2026-016` (MOCK KUPAC C / EXIDE 74).
- Poll-uje queue, claim-uje isporuke, preuzima original, proverava SHA-256, upisuje kopiju u
  `mock-adapter/orders/<orderNo>/` i tek onda šalje ACK. Ako upis ili provera ne uspe, šalje NACK.
- Test kontroleri: `Available`, `ActiveOrderNo`, `DropNextAckOnce` (simulacija izgubljenog ACK-a),
  `WriteDelayMs`, `PollIntervalMs`, `TargetLeaseSeconds`, `HeartbeatIntervalMs`.
- Beleži brojače ACK/store/NACK/dropped ACK/target conflict.
- U GUI režimu je uključen podrazumevano; isključuje se sa `--no-mock-adapter`.

## 8. GUI

Tehnologija: .NET 10 WinForms sa custom GDI+ Fluent crtanjem, Lucide SVG ikonama i Ekspertiza
logom. Ista aplikacija ima `--headless` režim za testove i dijagnostiku.

| Stranica | Sadržaj |
|---|---|
| **Pregled** | Broj telefona, aktivan nalog, fotografije koje čekaju Ekspertizu, broj upisanih; target lease kartica; mock adapter prekidač i izbor aktivnog mock naloga; poslednje fotografije |
| **Uparivanje** | Veliki QR kod, vreme važenja, Bridge ID, adresa, server pin, mDNS status, dugmad „Novi QR kod“ i „Kopiraj URI“ |
| **Telefoni** | Lista uparenih uređaja sa statusom i akcijom uklanjanja |
| **Prenosi** | Sve fotografije sa filterima (Sve / Čeka Ekspertizu / Upisano / Odbijeno), SHA-256, statusom prenosa i isporuke |
| **Čeka Ekspertizu** | Nedodeljene fotografije sa razlogom i dugmetom „Pridruži nalogu“ → izbor sačuvanog mock naloga |
| **Greške** | Kopiranje dijagnostike bez tajni, otvaranje data foldera, poslednji log zapisi |

Ostalo:

- Tray ikona (prikaz/sakrivanje, izlaz), single-instance mutex po normalizovanoj putanji data
  foldera, Light/Dark/System tema.
- Startup podrazumevano sluša loopback + privatne IPv4 adrese; `--host` omogućava eksplicitni
  USB tethering bind (npr. `<RNDIS_IP>,127.0.0.1`).
- `--screenshot <png> --page <overview|qr|devices|transfers|pending|errors>` snima stranicu za
  vizuelnu proveru i izlazi.

Screenshotovi iz finalnog paketa (`artifacts/phase1-gui/`):

- `screenshot-overview.png`
- `screenshot-qr.png`
- `screenshot-devices.png`
- `screenshot-transfers.png`
- `screenshot-pending.png`
- `screenshot-errors.png`

Popunjeni prikazi (`screenshot-*-populated.png`) snimljeni su iz istog paketa nad privremenim
sintetičkim demo state-om (tri test fotografije, jedan demo uređaj, sintetički nalozi) da bi se
proverio izgled lista, statusa i dugmadi „Pridruži nalogu“; taj demo state nije u paketu i
obrisan je posle snimanja.

## 9. Testovi

Okruženje: Windows NT 10.0.26300.0, .NET SDK 10.0.405, runtime 10.0.16.
Build: 0 warning, 0 error za GUI, Core, Phase1BridgeTests i BridgeIntegrationTests.

### 9.1 Novi Phase 1 test suite — 14/14 PASS

Pokrenuto iz `tests/Phase1BridgeTests/bin/Release/net10.0/Phase1BridgeTests.dll`
(realni Bridge proces u `--headless` režimu, loopback HTTPS/mTLS, random slobodni portovi,
zaseban temp data folder po testu).

| Test | Rezultat | Šta je dokazano |
|---|---|---|
| `T01_android_1_0_0_protocol_qr_mtls_upload_auto_delivery_via_mock_adapter` | PASS | QR pairing, mTLS + pin, upload 12 MP (8.399.162 B), SHA-256, `unassigned/awaiting_ekspertiza` → adapter ACK → `assigned NALOG-2026-014` |
| `T02_interrupt_resume_upload_bridge_restart_no_stale_target` | PASS | 5 chunk-ova + duplikat, trajni offset 1.310.720, hard restart, nastavak od offseta, stale target → `unassigned/target_changed`, ručno pridruživanje `NALOG-2026-015`, SHA nepromenjen |
| `T03_bridge_restart_invalidates_auto_pending_and_preserves_original` | PASS | `auto` pending pre restarta → `failed/target_expired_restart`, fotografija `unassigned`, bez automatskog preusmeravanja, original SHA sačuvan |
| `T04_manual_delivery_survives_bridge_restart_and_adapter_unavailability` | PASS | Manual delivery čeka dok je mock nedostupan, preživljava hard restart Bridge-a, biva ACK-ovana kad mock ozivi, SHA isti |
| `T05_cold_restart_simulation_persists_assigned_unassigned_and_queue` | PASS | Hard kill Bridge procesa i prekid mock klijenta, novi procesi iz istog data foldera: `assigned` fotografija, `unassigned` fotografija i manual queue preživljavaju; queue ACK-ovan; svi SHA-256 jednaki |
| `T06_duplicate_claim_and_ack_idempotent` | PASS | Pogrešan vlasnik claim `409 target_conflict`; drugi claim `409 delivery_claimed`; ACK + dupli ACK idempotentni; nema duplih fotografija/delivery zapisa |
| `T07_lost_ack_retry_no_duplicate` | PASS | ACK bačen nakon upisa; delivery ostaje `claimed` (ne `assigned`); retry posle claim lease, `attempts=2`, `alreadyPresent=true`, jedan fajl u mock-u, SHA isti |
| `T08_mock_adapter_unavailable_keeps_original_and_manual_after_available` | PASS | Mock nedostupan oslobađa target → `unassigned`, nema auto isporuke; manual čeka `pending`; mock dostupan → ACK → `assigned NALOG-2026-015`; original sačuvan |
| `T09_target_change_during_upload_no_retarget` | PASS | Target promenjen tokom chunk-ova → complete `unassigned/target_changed`, nema auto preusmeravanja, mock store prazan, SHA sačuvan |
| `T10_target_change_during_delivery_cancels_auto_delivery` | PASS | Promena targeta tokom `claimed` auto isporuke otkazuje delivery; content/ACK `409`, fotografija `unassigned/target_changed`, nikad nije `assigned` |
| `T11_multiple_client_instances_no_shared_target` | PASS | Druga instanca dobija `target_conflict`; vlasnik A zadržava lease i isporuku; eksplicitni release omogućava B da preuzme novi target ID; konflikti evidentirani |
| `T12_manual_assignment_missing_order_rejected_then_valid` | PASS | Nepostojeći nalog → mock NACK `order_missing`, ostaje `unassigned`, nema upisa; validan `NALOG-2026-014` → ACK → `assigned` |
| `T13_original_sha_preserved_and_13mp_rejected` | PASS | Original SHA-256 identičan u Bridge-u i mock-u; 13 MP JPEG odbijen `422 invalid_jpeg` i nije upisan |
| `T14_adapter_api_auth_loopback_and_dpapi_token_persistence` | PASS | Adapter API bez/pogrešan token `403`, skriven na LAN listeneru (`404`), admin token obavezan, DPAPI token preživljava restart bez plaintexta |

Dokazi:

- `artifacts/phase1-gui/tests/phase1-test-results.json`
- `artifacts/phase1-gui/tests/phase1-test-log.txt`
- `artifacts/phase1-gui/tests/phase1-test-console.txt`
- `artifacts/phase1-gui/tests/sha256-original-bridge-mock.txt`
- `artifacts/phase1-gui/tests/sha256-proof.txt`
- `artifacts/phase1-gui/tests/state-*.json`

### 9.2 Prilagođeni stari integracioni testovi — 12/12 PASS

Stari `tests/BridgeIntegrationTests` ažuriran je na Phase 1 semantiku (`complete` → `unassigned`,
`assigned` tek posle adapter ACK-a), novu putanju GUI/headless DLL-a i adapter port/token.
Pokrenuto: `RESULT: 12 passed, 0 failed, 12 total`.

Obuhvaćeno: QR payload i pairing, odbijanje pogrešnog/replay tokena, nepoznat/missing klijentski
sertifikat, pogrešan server pin, mDNS packet, upload + SHA-256 + idempotencija, restart Bridge-a
i nastavak od trajnog offseta, target switch bez pogrešnog pridruživanja, foto bez targeta +
eksplicitno PC pridruživanje, 12 MP limit na bajtovima, revoke uređaja, mDNS bez curenja admin
podataka. Dokazi su u `artifacts/phase1-gui/legacy-tests/` (uključujući
`legacy-test-console.txt`).

Napomena: ovo su black-box testovi iz .NET klijenta, ne testovi na stvarnom Android uređaju.

### 9.3 Stvarni Android 1.0.0 uređaj → Phase 1 Bridge → mock adapter

- Uređaj: Xiaomi test device (Android 16), postojeća Ekspertiza Camera 1.0.0 (APK SHA-256
  `0d379f1c1a8711a025cd226830cb48c8504e165d664f00579b1cc9bb0e305d28`, nepromenjen).
- Bridge je pokrenut u `--headless` režimu sa Phase 1 Core-om i kopiranim Phase 2 testnim Bridge
  identitetom (da telefon već bude uparen), na `<RNDIS_IP>:9443` preko USB RNDIS-a, sa
  `--no-mdns`; mock adapter je držao aktivan nalog `NALOG-2026-014`.
- Telefon je kroz postojeći UI napravio fotografiju; Bridge ju je primio, mock upisao i ACK-ovao,
  a telefon je dobio status `assigned` za `NALOG-2026-014`.
- SHA-256 provera (sva tri identična, 891.276 B):
  `c8f2ff4070bc89ee673bd8bb33d4391c9d9f2813ac4f915cc6640f8a20c19c33`
  (telefon `files/photos/5af1e51e-...jpg` = Bridge `photos/<test-device-id>/5af1e51e-...jpg` =
  mock `orders/NALOG-2026-014/<test-device-id>_5af1e51e-...jpg`).
- Dokazi: `artifacts/phase1-gui/phone-e2e/` (`sha256-phone-bridge-mock.txt`,
  `bridge-state-after-phone-upload.json`, `mock-store-after-phone-upload.json`,
  `mock-status-after-phone-upload.json`, `bridge-stderr-phone-e2e.txt`,
  `ui-home-after-phone-upload.xml`). Fotografija i kopirani data folder su uklonjeni iz temp-a.

### 9.4 Smoke izdanog paketa

- `EkspertizaCameraBridge.exe` iz `artifacts/phase1-gui/EkspertizaCameraBridge-1.0.0-phase1-win-x64/`
  pokrenut je za svih 6 stranica sa `--screenshot` i svih 6 je uspešno snimljeno.
- Isti EXE pokrenut je u `--headless` režimu sa privremenim data folderom; `/adapter/v1/status`
  je vratio `200` uz ispravan token, a data folder je dobio samo očekivane identity/cert fajlove.
- ZIP je raspakovan u privremeni folder i iz njega je pokrenut `EkspertizaCameraBridge.exe`
  sa `--screenshot`; proces je završio sa exit code 0 i snimio PNG.
- Dokaz: `artifacts/phase1-gui/package-smoke.txt`.

## 10. Obavezni scenariji — mapiranje

| Scenario | Pokrivenost | Status |
|---|---|---|
| Prijem od Android 1.0.0 | `T01`, legacy testovi, stvarni telefon E2E | PASS |
| Prekid/nastavak prenosa | `T02`, legacy `Bridge_restart_and_resume_from_durable_offset` | PASS |
| Restart Bridge-a | `T02`, `T03`, `T04`, `T05` | PASS (simulirani hard restart procesa) |
| Restart računara | `T05` cold restart simulacija (hard kill Bridge procesa, prekid mock klijenta, novi procesi iz istog data foldera) | PASS kao simulacija; stvarni OS reboot nije izvršen |
| Dupliran zahtev za isporuku | `T06` (dupli claim/ACK), `T12` | PASS |
| Izgubljen ACK | `T07` (`DropNextAckOnce`) | PASS |
| Nedostupan mock adapter | `T04`, `T08` | PASS |
| Ručno pridruživanje | `T02`, `T04`, `T08`, `T12`, GUI dijalog | PASS |
| Promena targeta tokom prenosa | `T09` (tokom uploada), `T10` (tokom isporuke) | PASS |
| Više instanci klijenta | `T06`, `T11` | PASS (jedan Bridge data folder / target lease) |
| Očuvanje originalnog SHA-256 | `T01`–`T05`, `T07`, `T09`, `T13`, stvarni telefon E2E | PASS |

## 11. Izdati paket

- Folder: `artifacts/phase1-gui/EkspertizaCameraBridge-1.0.0-phase1-win-x64/`
- ZIP: `artifacts/phase1-gui/EkspertizaCameraBridge-1.0.0-phase1-win-x64.zip`
- ZIP veličina: 58.196.432 B
- ZIP SHA-256: `445328e5a3d4710686ffb1159455c924d2975f8bb4b8e91135810d8af1a68105`
- EXE veličina: 144.526.304 B
- EXE SHA-256: `dfa3ae907078ef8147fedad8bc1892ea3514560683a537ca68e1dd4c0925eb6c`
- Sadržaj ZIP-a:
  - `EkspertizaCameraBridge-1.0.0-phase1-win-x64/EkspertizaCameraBridge.exe`
  - `EkspertizaCameraBridge-1.0.0-phase1-win-x64/assets/ekspertiza_logo.png`
  - `EkspertizaCameraBridge-1.0.0-phase1-win-x64/README.txt`
- Publikovanje: `dotnet publish ... -c Release -r win-x64 --self-contained true
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true
  -p:DebugType=None -p:DebugSymbols=false`. Paket je self-contained (ne zahteva instaliran
  .NET runtime na ciljnoj mašini).
- Hash fajlovi: `artifacts/phase1-gui/SHA256SUMS.txt` i
  `EkspertizaCameraBridge-1.0.0-phase1-win-x64.zip.sha256`.

Paket ne sadrži `state.json`, `adapter.token`, `server-cert.pfx`, `server-cert.pass.dpapi`,
`launcher.config.json`, `.env`, logove, test fotografije, mock skladište, korisničke niti
stvarne podatke.

## 12. Ograničenja

1. **Stvarni OS reboot nije izvršen.** `T05` je najbliža bezbedna simulacija: hard kill
   Bridge procesa, prekid mock klijenta i novo pokretanje Bridge procesa i novog mock klijenta
   iz istog trajnog data foldera. Pravi power-cycle i prekid struje nisu testirani.
2. **Stvarni telefon E2E je rađen nad headless Core-om**, ne kroz GUI prozor, i sa `--no-mdns`
   preko USB RNDIS-a. Korišćen je postojeći Phase 2 testni Bridge identitet da se izbegne
   ponovno uparivanje; mDNS na stvarnom telefonu nije ponovo testiran u ovoj fazi (mDNS packet
   je pokriven legacy testom).
3. **Mock adapter je jedini adapter.** Nema stvarne Ekspertize, IndexedDB pristupa niti
   produkcijskog adapter API klijenta. Ručno pridruživanje bira iz sačuvanog mock kataloga.
4. **Target lease je in-memory po dizajnu.** Posle restarta Bridge-a stari target ne postoji;
   automatske isporuke se namerno ne preusmeravaju, već traže ručno pridruživanje.
5. **Single-instance zaštita važi po data folderu.** Dva Bridge procesa sa različitim data
   folderima/portovima su nezavisne instance; target konflikt se čuva u okviru jednog Bridge-a.
6. **EXE nije code-signed.** Na čistoj Windows mašini može se pojaviti SmartScreen/antivirus
   upozorenje. Nema instalatera, uninstallera, auto-starta niti Windows servisa.
7. **Samo Windows x64.** Paket je self-contained `win-x64`; druge arhitekture nisu publikovane.
8. **DPAPI token je vezan za Windows korisnika.** Kopiranje data foldera drugom korisniku čini
   `adapter.token` nečitljivim; Bridge ga u tom slučaju regeneriše.
9. **GUI i dalje ima ograničenja PoC nivoa:** nema produkcijskog lokalizacionog sistema,
   accessibility audit nije rađen, a prikaz je projektovan za podrazumevanu veličinu prozora
   (oko 1050×760) uz WinForms/GDI+ rendering.
10. **Nema cloud-a, korisničkih profila ni organizacija** — to je namerna granica Faze 1.

## 13. Dokaz da Ekspertiza i Android nisu dirani

U ovoj fazi vršene su samo izmene unutar `camera` (Bridge, testovi, dokumentacija
i `artifacts/phase1-gui`). Ekspertiza i Android nisu otvarani za upis.

Provera poslednjih modifikacija (read-only `Get-ChildItem`) na kraju rada:

| Lokacija | Najnovija izmena | Napomena |
|---|---|---|
| `<repo-root>` | 2026-12-24 21:14:47 (`docs\CAMERA-INTEGRATION-PLAN.md`) | Stariji od rada na Fazi 1 |
| `<release-workspace>` | 2026-12-24 18:18:48 (`dist\releases\5.1.1\...`) | Nije otvaran za upis |
| `<installed-app>` | 2026-12-24 01:59:17 | Nije otvaran za upis |
| `...\camera\android` | 2026-12-24 20:46:06 | Android izvorni kod nije menjan |

- Android APK `artifacts/phase2/EkspertizaCamera-1.0.0-debug.apk` ima SHA-256
  `0d379f1c1a8711a025cd226830cb48c8504e165d664f00579b1cc9bb0e305d28`, identično vrednosti
  iz `PHASE2-REPORT.md` i `README.md`.
- U izdatom paketu nema Ekspertiza fajlova, baze, niti korisničkih podataka.

## 14. Reprodukcija

```powershell
$dotnet = "$env:USERPROFILE\.dotnet\dotnet.exe"
$poc = "<camera-source>"

# Build GUI + Core
& $dotnet build "$poc\bridge\EkspertizaCameraBridge\EkspertizaCameraBridge.csproj" -c Release

# Phase 1 testovi (14)
& $dotnet build "$poc\tests\Phase1BridgeTests\Phase1BridgeTests.csproj" -c Release
& $dotnet "$poc\tests\Phase1BridgeTests\bin\Release\net10.0\Phase1BridgeTests.dll"

# Prilagođeni stari integracioni testovi (12)
& $dotnet build "$poc\tests\BridgeIntegrationTests\BridgeIntegrationTests.csproj" -c Release
& $dotnet "$poc\tests\BridgeIntegrationTests\bin\Release\net10.0\BridgeIntegrationTests.dll"

# GUI iz izvora
& $dotnet run --project "$poc\bridge\EkspertizaCameraBridge\EkspertizaCameraBridge.csproj" -c Release

# Screenshot smoke (primer)
& "$poc\artifacts\phase1-gui\EkspertizaCameraBridge-1.0.0-phase1-win-x64\EkspertizaCameraBridge.exe" `
  --data-dir "$env:TEMP\ekp-shot" --no-mdns --host 127.0.0.1 `
  --screenshot "$poc\artifacts\phase1-gui\screenshot-overview.png" --page overview
```

Napomena: testovi sami biraju slobodne portove i brišu svoje privremene data foldere; za
pokretanje na mašini gde port 8443/8444/5353 nisu slobodni koristiti `--port`, `--adapter-port`
i `--mdns-port`.

## 15. Zaključak

Faza 1 je završena u okviru zadatih granica: GUI/tray Bridge, trajna i idempotentna delivery
queue, eksplicitni target lease, loopback adapter API sa DPAPI tokenom, lokalni mock adapter i
kompletan dokazni set. Svi obavezni scenariji su pokriveni automatizovanim testovima (osim
stvarnog OS reboot-a, koji je dokumentovan kao ograničenje i simuliran cold restartom), a
stvarni Android 1.0.0 uređaj je uspešno poslao fotografiju kroz novi Bridge do mock adaptera uz
očuvan originalni SHA-256. Android aplikacija i Windows Ekspertiza nisu menjani; Faza 2 nije
započeta.
