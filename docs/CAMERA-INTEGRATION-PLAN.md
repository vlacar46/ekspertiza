# Ekspertiza Camera — Tehnički plan integracije sa Ekspertizom

Datum: 2026-12-24  
Status: **predlog za pregled i odobrenje — faza 0, bez implementacije**  
Obim: read-only analiza postojeće Ekspertize 5.1.1 i projekta `ekspertiza-camera-poc`; jedini novi fajl je ovaj dokument.

> Ovaj dokument opisuje buduću integraciju. U ovoj fazi nije menjan nijedan postojeći fajl Ekspertize, Android aplikacije, Windows Bridge PoC-a, IndexedDB baze, Git istorije, release paketa niti installer-a.

---

## 1. Pregled trenutne arhitekture

### 1.1 Ekspertiza (Windows)

- Aplikacija je vanilla JS web aplikacija koju pokreće C# WinForms launcher (`launcher/EkspertizaLauncher.exe`, .NET Framework 4.8) na stabilnom lokalnom origin-u **`http://127.0.0.1:8080/`**.
- Launcher:
  - služi statičke fajlove iz `<appRoot>` preko `HttpStaticServer` (`TcpListener` na `127.0.0.1`, bez administratorskih prava);
  - prikazuje aplikaciju u ugrađenom **WebView2** prozoru (`WebView2Form`), sa profilom u `stateDir\WebView2` (van `appRoot`);
  - ima loopback `/api/*` rutiranje preko `ILocalHttpHandler`; trenutno ga koristi `MigrationService` za browser → WebView2 migraciju;
  - ima signed updater (RSA PKCS#1 v1.5 SHA-256, SHA-256 paketa, rollback/backup) koji menja samo `app\` fajlove.
- WebView2 bezbednosna podešavanja (`WebView2Form.ConfigureSettings`):
  - `AreDevToolsEnabled=false`, `AreDefaultContextMenusEnabled=false`, `AreHostObjectsAllowed=false`, **`IsWebMessageEnabled=false`**, `AreBrowserAcceleratorKeysEnabled=false`, autofill/password/zoom/status/error page off;
  - navigacija je ograničena na `http://127.0.0.1:<port>`; eksterni `http/https/mailto` linkovi se otvaraju u podrazumevanom pregledaču, ostalo se blokira;
  - `PermissionRequested` uvek vraća `Deny` (nema kamere/mikrofona/lokacije/notifikacija iz WebView2);
  - `DownloadStarting` je podrazumevano browser download; test hookovi menjaju samo test putanju.
- Postojeći loopback API obrazac (`MigrationService`):
  - ruta `/api/migration/*`; proverava `Host == 127.0.0.1:<port>`, `Origin` (ako postoji) tačno `http://127.0.0.1:<port>`, i token `X-Migration-Token` u konstantnom vremenu;
  - token je 32 nasumična bajta (hex) i prenosi se stranici preko URL hash fragmenta (`#target=<token>` ili `#source=<token>`), ne u query stringu/logovima;
  - nema CORS; service worker ne kešira `/api/` rute.

### 1.2 IndexedDB i fotografije u Ekspertizi

- Baza: **`ekspertiza-v5`**, verzija **1**, object store-ovi:
  - `podaci` (`kv`, `keyPath: 'key'`) — svi ključevi uključujući `nalozi`, `istorija_ekspertiza`, `ekspertiza_podesavanja_servisa`, `preuzimanje`, `nalozi_zatvoreni` itd.;
  - **`fotografije`** (`photos`, `keyPath: 'key'`) — zapisi oblika:
    ```js
    { key: "nalog:1-26", photos: [ { d: "data:image/jpeg;base64,...", w: 3000, h: 4000 }, ... ], updated: 1700000000000 }
    ```
    ili `key: "nacrt"` za dokument bez broja naloga;
  - `rezervne_kopije` (`backups`, `keyPath: 'id'`) — snapshot-ovi formata `ekspertiza-backup` v5 (ručni backup može sadržati i `photos` store; automatski backup je bez fotografija).
- Struktura jedne fotografije u postojećim zapisima je **`{ d, w, h }`**:
  - `d` je data URL (trenutno ručni unos uvek `data:image/jpeg;base64,...`),
  - `w` i `h` su dimenzije u pikselima.
- Trenutni ručni unos (`ui/photos.js`):
  - `addPhotos(files)` koristi `loadPhoto(f)`: canvas scaling na max 1600 px i `canvas.toDataURL('image/jpeg', 0.85)` — dakle **ručni unos rekompresuje** sliku;
  - `PHOTOS` je memorijski niz za tekući dokument; `PHOTO_KEY` je ključ učitanog zapisa;
  - `photoKey()` računa `$('f_id_br').value.trim()` → `"nalog:" + broj` ili `"nacrt"` ako je prazno;
  - `persistPhotos()` upisuje ceo `PHOTOS` niz preko `EkspertizaDB.savePhotos(key, PHOTOS)`;
  - `loadPhotosForCurrent()` učitava `EkspertizaDB.getPhotos(photoKey())`;
  - `renderPhotos()` prikazuje `<img src="${p.d}">` u `#thumbs`;
  - `savePhotos`/`getPhotos`/`deletePhotos` su u `js/storage.js`, sa serijalizovanim operacionim redom (`enqueue`) i `flush()` praćenjem grešaka.
- Fotografije se prikazuju u PDF izvozu:
  - `documents/exporter.js`: `GeneratorPDF.photos = kind === 'pdf' ? PHOTOS : []` (Word/DOCX ne dobija fotografije);
  - `js/generator_pdf.js` (`GeneratorPDF.layoutPhotos`, `render`) i `js/pdf_vector.js` (`VectorPDF.build`) ubacuju `img src="${photos[i].d}"` na posebnu stranu PDF-a; `render()` koristi `window.print()` iz skrivenog iframe-a, a `VectorPDF.build` koristi jsPDF;
  - batch PDF (`documents/batch-export.js`) poziva `Hist.apply(x)`, `loadPhotosForCurrent()`, pa `exportDoc('pdf', true)`.
- Backup/restore/migracija:
  - `EkspertizaDB.exportSnapshot(withPhotos)` čita `podaci` i `fotografije` i pravi `ekspertiza-backup` v5;
  - `restoreSnapshot`/`saveImportedBackup` atomno zamenjuju kv i (ako je `photosIncluded !== false`) ceo `fotografije` store; zatim aplikacija radi reload;
  - migracija browser → WebView2 (`ui/migration.js`, `/api/migration/*`) prenosi `podaci`/`fotografije`/`rezervne_kopije`, računa SHA-256 celih podataka i brojače, i atomno uvozi u prazan WebView2 profil;
  - `Nal.rename(a, b)` posle kv transakcije premešta zapis `nalog:a` u `nalog:b` (`savePhotos` novi, `deletePhotos` stari);
  - `Nal.remove(broj)` posle kv transakcije briše `fotografije/nalog:<broj>`;
  - `ui/history.js` briše fotografije pri brisanju zapisa iz istorije pod uslovom da broj nije aktivan.

### 1.3 Kako Ekspertiza trenutno određuje „otvoreni“ nalog

U aplikaciji **ne postoji perzistentni globalni `activeOrder` entitet**. Postoji UI stanje:

- `VIEW` (`ui/dashboard.js`): `'dash'` ili `'form'`; `showView(v)` postavlja `VIEW` i `document.body.dataset.view`.
- `DOC` (`ui/form.js`): trenutni tip dokumenta — `'NALOG'`, `'REVERS'`, `'EKSPERTIZA'`, `'SERVISNI IZVESTAJ'`, `'OPRAVDANA'`; `f_id_br` je broj naloga u formi.
- `NAL_EDIT` (`orders/order-store.js`): kod `DOC === 'NALOG'` čuva ključ naloga koji se menja; prazno za novi nalog; `newNalog()` postavlja `f_id_br = nextBr()` (privremeni/naredni broj) i `NAL_EDIT=''`; `editNalog(key)` postavlja `NAL_EDIT=key` i puni polja; `saveNalog()` upisuje `Nal.put(nb, f)`, eventualno `Nal.rename(prevEdit, nb)` i prelazi na dashboard (`showView('dash')`), gde modal `openChooser` prikazuje izbor dokumenata.
- `openOrder(key, doc)` iz dashboard chooser-a učitava dokument preko `Hist.apply(s)`; `Hist.apply` postavlja `f_id_br` i zove `loadPhotosForCurrent()` / `showView('form')`.
- `newDoc()` čisti formu, postavlja `PHOTOS=[]`, `PHOTO_KEY=''`, `f_id_br=nextBr()`; `photoKey()` je i tada `nalog:<novi-broj>` dok je polje popunjeno, iako nalog još nije sačuvan u `nalozi` — postojeći ručni unos tako može privremeno napraviti zapis fotografija pod budućim brojem.
- Dashboard (`VIEW='dash'`) nema otvoren dokument; `DASH.open` je samo ključ u modalu `dOrder` za izbor dokumenta.

**Posledica:** za automatiku je potrebno uvesti eksplicitan, usko definisan pojam „aktivan nalog“ i „target lease“, a ne oslanjati se na `f_id_br` ili `PHOTO_KEY` globalno.

### 1.4 Ekspertiza Camera PoC — Android

- Android: Kotlin + Jetpack Compose, CameraX, SQLite (`ekspertiza_camera_poc.db`, tabela `photos`), AndroidKeyStore, OkHttp + TLS pinning + mTLS, Android NSD/mDNS, WorkManager.
- Verzija **1.0.0** (`versionCode 2`), paket `com.ekspertizacamera.poc`, debug APK SHA-256 `0d379f1c1a8711a025cd226830cb48c8504e165d664f00579b1cc9bb0e305d28`, testirano na Xiaomi 14T Pro / Android 16 preko USB tetheringa; Wi-Fi putanja nije ponovo testirana (nema Wi-Fi adaptera na PC-ju).
- CameraX izbor najveće JPEG veličine ≤ 12 MP (preferira 4:3), `jpegQuality=100`, bez post-capture resize/rekompresije; original se čuva u `files/photos/<uuid>.jpg` i SQLite redu; veličina se proverava; prekoračenje se odbija.
- QR uparivanje: QR URI `ekspertiza-cam://pair?v=1&id=<bridgeId>&host=<host>&port=<port>&fp=<serverSpkiSha256>&token=<hex>&name=<name>`; token je jednokratni, vezan za 5 min; `PairingPayload` validira format; `DeviceIdentity` pravi ECDSA P-256 ključ u AndroidKeyStore i self-signed klijentski certifikat (EKU clientAuth); `BridgeSession.pairing()` koristi pinovan server SPKI bez klijentskog certa; `BridgeSession.create()` koristi pinovani server SPKI + mTLS klijentski cert.
- TLS: self-signed server ECDSA P-256 cert (5 godina), SPKI SHA-256 pin iz QR-a; `PinnedTrustManager` proverava pin; `hostnameVerifier { _, _ -> true }` jer je identitet vezan za pin, ne za IP/DHCP; mTLS klijentski cert se šalje u TLS handshake-u.
- mDNS/NSD: `_ekspertiza-cam._tcp.local`; instance `Ekspertiza-<bridgeId>._ekspertiza-cam._tcp.local`; TXT `id`, `v=1`, `fp`, `name`; A record; Android traži `Ekspertiza-<bridgeId>` i koristi pronađeni host/port samo kao lokator (pin i dalje verifikuje server).
- Status/veza: `connectionLoop` svakih 2 s radi `/v1/status`; ako padne, traži mDNS (timeout 4 s) i menja endpoint; status nosi `activeTarget { id, orderNo, openedAt } | null`.
- Snimanje: `captureTarget()` uzorkuje target **u trenutku pritiska okidača** samo ako je poslednji uspešan status stariji od 5 s i target nije null; inače je `targetId=null`, `captureOrderNo=null` (fotografija je „Nedodeljena“).
- Upload protokol (`BridgeApi.kt`, `UploadWorker.kt`):
  - `POST /v1/uploads` sa `photoId`, `size`, `sha256`, `width`, `height`, `targetId`, `orderNo` (capture);
  - `PUT /v1/uploads/{photoId}?offset=N` u delovima 512 KiB (server max 1 MiB), sekvencijalno, sa durable offset-om; ponavljanje/duplikat chunk-a je idempotentno; offset mismatch vraća `durableOffset`;
  - `POST /v1/uploads/{photoId}/complete` — server proverava dužinu, SHA-256 celog fajla i JPEG (SOF marker, ≤ 12 MP), premešta `.part` u `photos/<deviceId>/<photoId>.jpg`, vraća `PhotoView`;
  - `GET /v1/uploads/{photoId}`, `GET /v1/photos` (lista bez `uploading`).
- Android lokalna stanja (`LocalStates`): `PENDING`, `UPLOADING`, `WAITING`, `ASSIGNED`, `FAILED`; `applyServerPhoto`/`applyServerList`:
  - Bridge `state == "assigned"` → Android `ASSIGNED`, `orderNo = server.orderNo`;
  - Bridge `state == "unassigned"` → Android `WAITING`, `orderNo = null`, `serverReason`;
  - ostala Bridge stanja (`uploading`, `rejected`, i eventualna nova) Android 1.0.0 ne mapira u `applyTo` (za `complete` sa novim stanjem bi zadržao prethodno lokalno stanje). Ovo je važno za kompatibilnost pri uvođenju međustanja „čeka upis u Ekspertizu“.
- Android briše samo lokalnu kopiju (ne šalje brisanje Bridge-u); `allowBackup=false`, `usesCleartextTraffic=false`.

### 1.5 Ekspertiza Camera PoC — Windows Bridge

- Konzolna .NET 10 aplikacija (`bridge/EkspertizaCameraBridge`, ASP.NET Core Kestrel, QRCoder 1.6.0, DPAPI `ProtectedData`).
- Podrazumevani data dir: `%LOCALAPPDATA%\EkspertizaCameraBridgePoC`; fajlovi:
  - `bridge-id.txt` (16 hex),
  - `server-cert.pfx` + `server-cert.pass.dpapi` (ECDSA P-256, DPAPI CurrentUser),
  - `state.json` (`bridgeId`, `activeTarget`, `devices`, `photos`),
  - `uploads/<deviceId>/<photoId>.part`, `photos/<deviceId>/<photoId>.jpg`,
  - `pairing/pairing-*.png` za konzolnu `pair` komandu.
- Bind adrese: loopback + sve privatne IPv4 adrese (10/8, 172.16/12, 192.168/16, 169.254/16); HTTPS port podrazumevano **8443**; mDNS UDP **5353**; Kestrel TLS 1.2/1.3, `ClientCertificateMode.AllowCertificate`, TLS cert validacija je „any“ na Kestrel nivou, a aplikativni middleware radi allowlist po SPKI.
- Autentifikacija:
  - `/v1/pair` — anoniman, ali traži važeći jednokratni pairing token iz QR-a (`offers` u memoriji, 5 min, `Used`), proverava klijentski cert (PEM, clientAuth EKU), registruje `PairedDevice` sa SPKI SHA-256;
  - `/v1/*` (osim `/v1/pair`) — traži klijentski cert i registrovan SPKI; vraća `401 client_certificate_required` / `403 unknown_device`;
  - `/admin/*` — samo loopback i `X-Admin-Token` (fixed-time); token se generiše slučajno po procesu ako nije prosleđen `--admin-token`; admin API je na istom Kestrel portu ali middleware blokira ne-loopback.
- `BridgeService`:
  - `InitUpload`: validira `photoId` regex `^[A-Za-z0-9_-]{8,64}$`, SHA-256 hex, `0 < size <= 50 MB`, dimenzije ≤ 12 MP/20000 px; isti `deviceId+photoId` sa različitim size/hash → `409 photo_id_conflict`; postojeći `uploading`/`unassigned`/`assigned` vraća idempotentno; `rejected` omogućava restart;
  - `UploadChunkAsync`: max 1 MiB, proverava offset, upisuje flush na disk, čuva `state.json` atomski (`tmp` + move), `RecoverUploads()` na startu skraćuje `.part` na poslednji durable offset;
  - `CompleteUpload`: SHA-256 celog fajla mora odgovarati; `JpegInspector` proverava SOI, SOF, dimenzije ≤ 12 MP; premešta u final; tada:
    - ako `ActiveTarget != null && CaptureTargetId == ActiveTarget.Id` → `state = "assigned"`, `orderNo = ActiveTarget.OrderNo`, `assignedTargetId`, `assignmentSource = "active_target"`;
    - inače → `state = "unassigned"`, `orderNo = null`, `reason = "no_active_target"` ili `"target_changed"`;
  - `Assign(photoId)` (admin/PC): zahteva `ActiveTarget != null`, označava postojeći (ne `uploading`) photo kao `assigned` na `ActiveTarget.OrderNo`, `assignmentSource = "pc_explicit"`;
  - `Status()` vraća `bridgeId`, `name`, `version "1.0.0-poc"`, `serverTime`, `activeTarget`;
  - `OpenTarget(orderNo)` generiše novi random `targetId` (12 bajtova hex) i čuva `ActiveTarget`; `CloseTarget()` briše; nema TTL/lease, nema veze sa stvarnim Ekspertiza nalogom — to su konzolne/admin simulacije;
  - `Concern`: `CompleteUpload` odmah označava `assigned` kada je capture target isto što i trenutni `ActiveTarget`, ali to još ne znači da je fotografija upisana u Ekspertiza IndexedDB.
- Postojeći testovi (`tests/BridgeIntegrationTests`, Phase 1/2) pokrivaju: QR payload/pairing, reuse/wrong token, nepoznat/odsutan klijentski cert, pogrešan server pin, mDNS paket, upload success/SHA/idempotency, nastavak posle restarta Bridge-a, target switch ne pridružuje pogrešnom nalogu, no-active-target čeka eksplicitno PC pridruživanje, 12MP limit na serveru, revoke uređaja, mDNS/admin ne izlaže admin.
- Ograničenja PoC-a relevantna za integraciju:
  - nema GUI, nema servisa/autostart-a, nema instalera;
  - admin API token je per-process/console (nije pogodan za automatski launcher ↔ Bridge bez dogovora);
  - nema delivery/ack sloja između Bridge-a i Ekspertize;
  - `ActiveTarget` se čuva u `state.json` i preživljava restart, bez TTL-a — za integraciju to može biti opasno (stari target posle restarta);
  - Android 1.0.0 ne poznaje novo stanje „primljeno, čeka upis u Ekspertizu“;
  - `photos` na Bridge-u i telefonu ostaju posle prenosa (nema brisanja sa Bridge-a);
  - Wi-Fi putanja nije testirana u Fazi 2 (samo USB tethering), APK je debug-potpisan, testiran jedan model telefona.

---

## 2. Dijagram komunikacije Android → Bridge → Ekspertiza

```mermaid
sequenceDiagram
    autonumber
    participant A as Android Ekspertiza Camera 1.0.0
    participant B as Windows Bridge (service/core + GUI)
    participant L as Ekspertiza Launcher (loopback API)
    participant P as Ekspertiza Web (ui/camera.js)
    participant D as IndexedDB ekspertiza-v5 / fotografije

    Note over P: Korisnik otvori sačuvan nalog u formi<br/>ui/camera.js izračuna active target
    P->>L: POST /api/camera/target {orderNo, orderInstanceId, revision}
    L->>B: POST /adapter/v1/target/acquire (loopback + adapter token)
    B-->>L: {targetId, leaseExpiresAt}
    L-->>P: targetId / lease

    loop heartbeat 5 s dok je nalog otvoren
        P->>L: POST /api/camera/target/heartbeat
        L->>B: POST /adapter/v1/target/heartbeat
    end

    A->>B: GET /v1/status (mTLS + pin)
    B-->>A: activeTarget {id, orderNo, openedAt}
    A->>A: pritisak okidača: captureTarget (samo svež status ≤5 s)
    A->>A: snimi original JPEG + SHA-256
    A->>B: POST /v1/uploads {photoId, size, sha256, w, h, targetId, orderNo}
    B-->>A: {offset}
    loop 512 KiB chunk
        A->>B: PUT /v1/uploads/{photoId}?offset=N (mTLS)
        B-->>A: {offset}
    end
    A->>B: POST /v1/uploads/{photoId}/complete
    B->>B: SHA-256 + JPEG provera; sačuvaj original
    alt capture target == važeći ActiveTarget
        B->>B: delivery = pending_delivery (za Ekspertizu);<br/>prema Androidu još nije finalno assigned
        B-->>A: state=unassigned, reason=awaiting_ekspertiza<br/>(Android 1.0.0: WAITING/Nedodeljene)
        L->>B: GET /adapter/v1/deliveries?status=pending
        B-->>L: delivery {deliveryId, orderNo, targetId, sha256, w, h}
        L->>P: poll /api/camera/pending
        P->>L: GET /api/camera/deliveries/{id}/content (tok kroz launcher)
        L->>B: claim + GET content (adapter token)
        B-->>L: original JPEG bytes
        L-->>P: original JPEG bytes
        P->>P: SHA-256 verifikacija bajtova
        P->>P: provera aktivnog naloga + target lease<br/>neposredno pre upisa
        P->>D: atomic append u fotografije/nalog:<broj>
        D-->>P: commit
        P->>L: POST /api/camera/deliveries/{id}/ack {orderNo, sha256, targetId}
        L->>B: POST /adapter/v1/deliveries/{id}/ack
        B->>B: photo.state=assigned, orderNo, assignmentSource=ekspertiza_active_order
        A->>B: GET /v1/photos (poll 2 s)
        B-->>A: state=assigned, orderNo
        A->>A: lokalno ASSIGNED + orderNo
    else target promenjen / nema aktivnog naloga / Ekspertiza nije dostupna
        B->>B: photo.state=unassigned, reason=target_changed/no_active_target/awaiting_ekspertiza
        B-->>A: state=unassigned (Nedodeljene)
        Note over B: Kasnije: korisnik u Bridge GUI ručno bira nalog<br/>→ manual delivery → adapter upiše → ack → assigned
    else neuspešan SHA/JPEG
        B-->>A: 422 sha256_mismatch / invalid_jpeg
    end
```

### 2.1 Granice i odgovornosti

| Komponenta | Odgovornost | Ne sme da radi |
|---|---|---|
| Android 1.0.0 | snimanje originala, mTLS upload sa SHA-256, lokalna evidencija, prikaz statusa | direktan pristup računaru/IndexedDB; automatsko pridruživanje bez targeta |
| Bridge | prijem i trajno čuvanje originala, mTLS/pairing/mDNS, SHA-256/JPEG provera, target lease, delivery queue, GUI, ručno pridruživanje | direktan pristup IndexedDB; automatsko upisivanje u Ekspertizu; slanje fotografije u nalog bez provere adaptera |
| Launcher adapter (`CameraIntegrationService`) | loopback API za stranicu, token/Host/Origin provere, prosleđivanje target/delivery poziva Bridge-u, stream originala ka stranici | otvaranje IndexedDB; odluka o aktivnom nalogu; izmišljanje ordera |
| Ekspertiza stranica (`ui/camera.js` + `js/storage.js`) | jedini vlasnik IndexedDB upisa; provera aktivnog naloga neposredno pre upisa; atomni append; render/PDF/backup integracija | direktno primanje mrežnog saobraćaja od telefona; poverenje targetu bez lokalne provere |
| Ekspertiza UI | otvoren nalog/dokument → target; refresh prikaza; korisničke poruke | automatsko preusmeravanje fotografije na drugi nalog |

---

## 3. Predlog API-ja između Bridge-a i adaptera

Postoje dva lokalna API sloja. Oba su **loopback-only**, JSON (osim binarnog sadržaja fotografije), sa konstantno-vremenskom proverom tokena i bez CORS-a.

### 3.1 Stranica (Ekspertiza) ↔ Launcher: `/api/camera/*`

- Origin: `http://127.0.0.1:<port>` (isti kao aplikacija); provere kao `MigrationService`: tačan `Host`, tačan `Origin` ako postoji, `X-Camera-Token` 32 nasumična bajta (hex) u konstantnom vremenu.
- Token se generiše po pokretanju launcher-a i dodaje se početnom URL-u kao fragment (`#camera=<token>`) ili na drugi način koji ne dospeva u server log; `ui/camera.js` ga čuva samo u memoriji (ne u localStorage). Token se ne loguje i ne šalje u query stringu.
- Service worker preskače `/api/` (već postoji pravilo); svi odgovori `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`; ne postoji CORS `Access-Control-Allow-Origin`.
- Predložene rute:

| Metoda i ruta | Telo / parametri | Odgovor | Svrha |
|---|---|---|---|
| `GET /api/camera/status` | — | `{ok, bridgeConnected, bridgeId, bridgeVersion, pairingOpen, devicesCount, activeTarget:{orderNo,targetId,leaseExpiresAt}|null, pendingCount, lastError}` | status za stranicu/dijagnostiku |
| `POST /api/camera/target` | `{clientId, orderNo, orderInstanceId, contextRevision, state:"open"}` ili `{state:"closed", reason}` | `{ok, targetId, orderNo, leaseExpiresAt}` ili `{ok:false, code}` | objava/opoziv aktivnog naloga; launcher prosleđuje Bridge-u `acquire`/`release` |
| `POST /api/camera/target/heartbeat` | `{targetId, orderNo}` | `{ok, leaseExpiresAt}` ili `409 target_mismatch` | produženje target lease-a (5 s interval, TTL 15 s) |
| `GET /api/camera/pending` | `?wait=1` (opciono kratki long-poll) | `{deliveries:[{deliveryId, photoId, deviceId, kind:"auto"|"manual", orderNo, targetId, attemptId?, sha256, width, height, size, expiresAt, attempts, lastError}]}` | lista delivery zadataka za stranicu |
| `POST /api/camera/deliveries/{deliveryId}/claim` | `{targetId, orderNo, clientId}` | `{attemptId, leaseExpiresAt, delivery:{...}}` ili `409` | rezervacija jednog pokušaja dostave (sprečava dupli rad) |
| `GET /api/camera/deliveries/{deliveryId}/content?attemptId=...` | — | `image/jpeg` binarni original (`Content-Length`, `X-Content-Sha256`, `Cache-Control:no-store`) | preuzimanje **originalnih JPEG bajtova** bez rekompresije |
| `POST /api/camera/deliveries/{deliveryId}/ack` | `{attemptId, orderNo, photoKey, sha256, alreadyPresent, storedAtUtc}` | `{ok, state:"assigned", orderNo}` ili `{ok:false, code}` | potvrda tek posle uspešnog IndexedDB commit-a + `flush()` |
| `POST /api/camera/deliveries/{deliveryId}/nack` | `{attemptId, reason, detail}` | `{ok}` | odbijanje/odlaganje (npr. `target_changed`, `no_open_order`, `order_missing`, `hash_mismatch`, `storage_error`) |
| `POST /api/camera/orders/sync` | `{revision, orders:[{orderNo, orderInstanceId, customer, model, updatedAt}]}` | `{ok}` | katalog sačuvanih naloga za Bridge GUI ručno pridruživanje; samo lokalno, bez cloud-a |

Napomena: `claim` preuzima delivery; ako stranica ne pošalje `ack`/`nack` pre isteka attempt lease-a (npr. WebView2 se zatvori), Bridge/launcher može ponovo ponuditi delivery sledećem ciklusu; idempotencija u IndexedDB i `alreadyPresent` sprečavaju duplikat.

### 3.2 Launcher (`CameraIntegrationService`) ↔ Bridge (`AdapterServer`)

- Bridge pokreće **poseban adapter listener samo na `127.0.0.1`** (predlog port `8444`, konfigurabilno), odvojen od LAN HTTPS listenera `8443` i mDNS-a. LAN listener ne izlaže `/adapter/*` ni `/admin/*`.
- Autentifikacija: 256-bitni adapter token; Bridge ga generiše/čuva per-user (npr. `adapter.token` zaštićen DPAPI CurrentUser + ACL trenutnog korisnika), launcher ga čita iz istog korisničkog profila; header `X-Bridge-Adapter-Token`, fixed-time provera; `Host`/loopback provera; nema CORS. Alternativa za kasnije pooštravanje: Windows named pipe sa DACL-om trenutnog korisnika (bez TCP porta); plan preporučuje loopback token kao minimalnu promenu u odnosu na postojeći ASP.NET PoC, uz napomenu da ista korisnička sesija može da pročita DPAPI token (threat model: lokalni korisnik/računar).
- Bridge interni GUI (u istom procesu) poziva `BridgeService` direktno, ne preko mreže.
- Predložene rute `/adapter/v1/*`:

| Metoda i ruta | Telo | Odgovor | Svrha |
|---|---|---|---|
| `GET /adapter/v1/status` | — | `{bridgeId, version, listen:{httpsPorts, hostAddresses}, mdns:{enabled,port}, devices:[...], activeTarget, deliveries:{pending,assigned,unassigned,rejected,errors}}` | health/status za launcher/GUI |
| `POST /adapter/v1/target/acquire` | `{clientId, orderNo, orderInstanceId, contextRevision}` | `{targetId, orderNo, orderInstanceId, leaseExpiresAt}` | otvara novi `targetId` (stari se zatvara/obaveštava kao `target_changed`); upisuje se u `ActiveTarget` bez menjanja Android protokola |
| `POST /adapter/v1/target/heartbeat` | `{targetId, orderNo, leaseSeconds}` | `{ok, leaseExpiresAt}` ili `409 target_mismatch` | produženje lease-a; Bridge ne prihvata heartbeat za zatvoren/stari target |
| `POST /adapter/v1/target/release` | `{targetId, reason}` | `{ok}` | eksplicitno zatvaranje (promena naloga, izlaz iz forme, zatvaranje WebView2) |
| `POST /adapter/v1/orders/catalog` | `{revision, orders:[...]}` | `{ok}` | cache kataloga naloga za GUI ručno pridruživanje (samo broj/instance/kupac/model/updatedAt) |
| `GET /adapter/v1/deliveries` | `?status=pending|unassigned|all` | `{deliveries:[...]}` | lista delivery zapisa (uključuje `kind`, `orderNo`, `targetId`, `orderInstanceId`, `photoId`, `deviceId`, `attempts`, `lastError`) |
| `POST /adapter/v1/deliveries/{deliveryId}/claim` | `{launcherId, targetId?}` | `{attemptId, expiresAt, delivery:{...}}` | claim; za auto delivery opciono zahteva trenutni `targetId` |
| `GET /adapter/v1/deliveries/{deliveryId}/content?attemptId=...` | — | originalni JPEG bajtovi (`Content-Length`, `X-Content-Sha256`) | stream originala iz `photos/<deviceId>/<photoId>.jpg` |
| `POST /adapter/v1/deliveries/{deliveryId}/ack` | `{attemptId, orderNo, orderInstanceId, photoKey, sha256, alreadyPresent, storedAtUtc}` | `{ok, state:"assigned", orderNo}` | validira attempt/order/target; za auto: `orderNo == delivery.orderNo` i `targetId == delivery.targetId`; za manual: `orderNo == delivery.orderNo`; zatim Bridge `PhotoRecord -> assigned` i Android vidi `assigned` |
| `POST /adapter/v1/deliveries/{deliveryId}/nack` | `{attemptId, reason, detail}` | `{ok}` | razlikuje trajno (`target_changed`/`order_missing` → unassigned/failed) od prolaznog (`storage_error` → ponovni pokušaj) |
| `POST /adapter/v1/photos/{photoId}/manual-assign` | `{orderNo, orderInstanceId?}` (ili interni GUI poziv `BridgeService.RequestManualAssignment`) | `{deliveryId, state:"pending_delivery"}` | eksplicitno ručno pridruživanje iz GUI-ja; **ne** upisuje u IndexedDB, samo pravi manual delivery |

### 3.3 Delivery zapis i pravila stanja

Predlog proširenja `PhotoRecord` (Bridge interni, backward-compatible JSON):

```text
PhotoRecord (postojeće) + delivery polja:
  deliveryId        = deviceId:photoId (stabilan idempotentni ključ)
  deliveryKind      = "auto" | "manual"
  deliveryState     = "none" | "pending_delivery" | "delivering" | "acknowledged" | "failed"
  proposedOrderNo   = orderNo iz capture targeta ili ručno izabran
  proposedOrderInstanceId = vreme/instanca naloga iz Ekspertize (za detekciju obrisanog/rekreiranog naloga)
  targetId          = target iz capture-a / traženog lease-a
  attemptId/expiresAt/attempts/lastError
  acknowledgedAt, storedAt (potvrda iz adaptera)
```

- **Android 1.0.0 kompatibilnost:** dok je `deliveryState=pending_delivery`, Bridge prema Androidu vraća `state="unassigned"` (sa npr. `reason="awaiting_ekspertiza"`), što Android 1.0.0 mapira u `WAITING`/„Nedodeljene“; tek posle adapter `ack` Bridge prelazi u `state="assigned"`, `orderNo=...`, `assignmentSource="ekspertiza_active_order"` ili `"ekspertiza_manual"`, i Android na sledećem poll-u (2 s) prikazuje `ASSIGNED` + nalog. Tako Android 1.0.0 **ne mora da se menja** za minimalnu integraciju; u fazi 4/opciono može se dodati eksplicitno stanje „Čeka upis u Ekspertizu“ i `deliveryState` u `/v1/photos` (uz novu verziju Android aplikacije i test).
- Ako foto bude odbijen pre upisa (npr. `order_missing` za manual), Bridge vraća `state="unassigned"`, `reason` i čuva ga u GUI listi za ručno/ponovno pridruživanje.
- `nack(target_changed/no_open_order)`: auto delivery se **ne preusmerava** na novi nalog; prelazi u trajno unassigned (Android WAITING) i čeka ručno pridruživanje. To je ključno pravilo „nikada automatski u pogrešan nalog“.
- `claim`/`attempt` lease (npr. 30 s) + `ack/nack` fixed-time token provere; svi prelazi stanja se atomski upisuju u `state.json` (`tmp` + move) kao i do sada.

---

## 4. Predlog bezbednog modela za proveru aktivnog naloga

### 4.1 Definicija aktivnog naloga (predlog za odobrenje)

Predlažem da se automatsko pridruživanje dozvoli **samo** kada je u Ekspertizi otvoren **sačuvan** nalog, po sledećem pravilu (jedna funkcija u novom `ui/camera.js`):

```text
activeOrder =
  VIEW === 'form'
  && nije u toku restore/reload/migracija
  && (
       (DOC !== 'NALOG' && f_id_br !== '' && Nal.peek(f_id_br) != null)
       ||
       (DOC === 'NALOG' && NAL_EDIT !== '' && f_id_br === NAL_EDIT && Nal.peek(NAL_EDIT) != null)
     )
  ? { orderNo, orderInstanceId: Nal.peek(orderNo).vreme, documentDoc: DOC }
  : null
```

- Novi, još nesačuvan `NALOG` (`NAL_EDIT === ''`, `f_id_br = nextBr()`) **nema** active target — fotografije ne smeju završiti pod privremenim brojem koji možda neće biti sačuvan.
- Dashboard (`VIEW='dash'`) i modal `dOrder` nemaju active target; ako korisnik otvori dokument iz chooser-a, `Hist.apply`/`showView('form')` aktivira target.
- Ako se u formi `NALOG` promeni broj (rename who još nije sačuvan), `f_id_br !== NAL_EDIT` → target se odmah opušta (release), dok se ne sačuva; `saveNalog()` prelazi na dashboard → release.
- Predlog: aktivni target se šalje Bridge-u na svaku promenu (`acquire` novi `targetId`, `release` stari) + heartbeat svakih 5 s; Bridge lease TTL 15 s; Android `captureTarget()` već zahteva status svež ≤ 5 s, tako da su oba prozora konzistentna. Ako stranica/WebView2 pukne, heartbeat prestaje, Bridge target ističe i `/v1/status` vraća `activeTarget=null`; nema automatskog upisa.
- Otvoreno pitanje: da li „otvoren nalog“ treba da bude i `NALOG` forma za izmenu sačuvanog naloga (predlog gore) ili strogo samo dokument (EKSPERTIZA/REVERS/...); predlažem gore navedeno uz obaveznu `NAL_EDIT` proveru.

### 4.2 Neposredna provera pre IndexedDB upisa

Redosled za jednu delivery stavku (u `ui/camera.js` + `js/storage.js`):

1. Stranica dobije pending delivery header (bez pisanja u bazu).
2. Proveri da li je `delivery.kind='auto'` i da li je `delivery.targetId` jednak trenutno objavljenom `targetId` i da `delivery.orderNo === activeOrder.orderNo`; za `manual` proveri da order postoji (i `orderInstanceId` ako je dat). Ako ne — `nack` bez preuzimanja sadržaja.
3. `claim` (launcher/Bridge izdaje `attemptId` sa kratkim lease-om).
4. Preuzme originalne bajtove preko launcher-a (`/api/camera/deliveries/{id}/content`), izračuna SHA-256 u WebCrypto i uporedi sa `delivery.sha256`; dimenzije iz headera/JPEG-a. Neuspeh → `nack(hash_mismatch)` bez upisa.
5. **Kritična sekcija:** pozove `EkspertizaDB.appendCameraPhoto(key, photo, guard)` (novi metod u `js/storage.js`, unutar istog serijalizovanog `enqueue` reda). Unutar queue callback-a:
   - sačeka da se baza otvori (`await open()`);
   - **sinhrono, bez `await`-a između**, pozove `guard()` koji ponovo izračuna `activeOrder` iz živog UI stanja i proveri:
     - za `auto`: `VIEW==='form'`, isti `orderNo`, isti `orderInstanceId`, `targetId` odgovara aktivnom targetu i lease nije istekao, `Nal.peek(orderNo)` postoji;
     - za `manual`: `Nal.peek(orderNo)` postoji i `vreme`/instance odgovara (ako je poslata);
   - ako guard ne prođe → odbije (bez otvaranja write transakcije), vrati `{ok:false, code:'target_changed'|'order_missing'}`;
   - ako prođe → **odmah** otvori `d.transaction('fotografije','readwrite')`, u istom krugu sinhrono pozove `store.get(key)` i u `onsuccess` (u istoj transakciji) proveri duplikat (`sourceId`/`sha256` ako postoje, ili ekvivalentan `d`), doda u niz i `store.put({key, photos, updated: Date.now()})`; sačeka `txDone`.
   - JavaScript je single-threaded: između `guard()` i kreiranja transakcije/`put`-a ne može da se izvrši drugi UI event (klik na drugi nalog); transakcija je vezana za `nalog:<broj>` koji je u tom trenutku bio proveren. Svaka promena naloga nakon toga menja target novim `targetId`/release-om i ne može preusmeriti već započetu transakciju na drugi ključ.
6. Posle `await txDone` i `await EkspertizaDB.flush()` (bez greške), stranica zove `ack` sa `{attemptId, orderNo, orderInstanceId, photoKey, sha256, alreadyPresent}`. Ako je `flush` pao → `nack(storage_error)`; Bridge zadržava pending (retry/backoff) i fotografija se ne proglašava uspešnom na Androidu.
7. Ako je `photoKey === key` (otvoren isti nalog), stranica ažurira `PHOTOS` (dodaje ako nije duplikat), zove `renderPhotos()` i `toast('Fotografija je dodata iz kamere.')`; ako je photo bio za otvoreni nalog, prikaz se osvežava odmah.
8. Bridge na `ack` validira attempt i `orderNo` (za auto i `targetId`), menja `PhotoRecord` u `assigned`/`orderNo`; Android na sledećem poll-u dobija `assigned`.

### 4.3 Inventar invarijanti

1. **Ista originalna slika:** nijedan sloj ne rekompresuje niti skalira JPEG; SHA-256 bajtova na Androidu == SHA-256 primljenih Bridge bajtova == SHA-256 bajtova dekodiranih iz `d` u IndexedDB == SHA-256 base64 sadržaja.
2. **Nema direktnog pristupa bazi iz Bridge-a:** Bridge ne zna putanju WebView2 profila niti IndexedDB API; jedini pisac je Ekspertiza stranica kroz `EkspertizaDB`.
3. **Nema upisa bez provere targeta:** `appendCameraPhoto` odbija upis ako `guard()` ne prođe sinhrono neposredno pre transakcije; nikakav „best effort“ upis nije dozvoljen.
4. **Nema automatskog preusmeravanja:** ako se nalog promeni pre upisa, foto ostaje `unassigned`; ne prelazi na novi nalog bez izričitog ručnog pridruživanja.
5. **Idempotencija:** isti `deviceId+photoId` je jedan Bridge photo; isti `deliveryId` se ne ack-uje dvaput sa različitim ishodom; IndexedDB dedupe po `sourceId`/`sha256` sprečava dvostruko dodavanje u isti nalog (uključujući gubitak ack-a/restart).
6. **Oporavak posle prekida:** Bridge `state.json` + `photos` + `deliveries` se pišu atomski; `.part` se skraćuje na durable offset; IndexedDB transakcija je atomska; pending delivery se ponovo nudi posle restarta; već upisana fotografija se prepoznaje (`alreadyPresent`) i samo se ack-uje.
7. **Bez promene šeme baze:** ostaje `ekspertiza-v5` verzija 1, store `fotografije` sa `keyPath: 'key'`, zapis `{key, photos:[{d,w,h,...}], updated}`; eventualna dodatna polja (`sha256`, `sourceId`, `source`, `addedAt`) su opciona i backward-compatible, ne menjaju `{d,w,h}` ni postojeće potrošače (PDF, backup, migracija, render).
8. **Bezbednost:** mTLS/pin ostaje za Android↔Bridge; `/api/camera/*` je same-origin + token + Host/Origin; `/adapter/v1/*` je loopback + DPAPI token; nema Cloud-a, korisničkih profila, organizacija ni spoljnih servisa.

---

## 5. Tokovi grešaka i oporavka

| Scenario | Ponašanje sistema | Stanje nakon događaja | Oporavak / sledeći korak |
|---|---|---|---|
| **Ekspertiza nije pokrenuta** | Bridge radi; Android i dalje može da snima i šalje; nema `ActiveTarget` (ili je istekao lease) | Photo u Bridge-u `unassigned` (`awaiting_ekspertiza`/`no_active_target`); Android `WAITING`/Nedodeljene; `EkspertizaDB` nije diran | Kada se Ekspertiza pokrene, ništa se ne uvozi automatski; korisnik u Bridge GUI ručno pridružuje foto postojećem nalogu; adapter tada upisuje i ack-uje |
| **Nema otvorenog naloga** (dashboard, novi nesačuvan nalog, prazna forma) | `ui/camera.js` ne objavljuje target; `release` šalje Bridge-u | Bridge `activeTarget=null`; Android `captureTarget()=null`; foto ide u `unassigned/no_active_target` | Kasnije ručno pridruživanje u Bridge GUI; nema automatskog upisa |
| **Korisnik promeni nalog tokom prenosa** (pre `complete`, tokom delivery-ja, tokom preuzimanja bajtova) | UI odmah `release`/`acquire` novi `targetId`; Bridge stari target zatvara/označava `target_changed`; page pre upisa ponovo proverava target i order | Stara foto: `unassigned` (`target_changed`), Android `WAITING`; nova foto ima novi target | Stara foto ostaje nedodeljena za ručno pridruživanje; ništa se ne preusmerava na novi nalog |
| **Korisnik promeni nalog tačno pre upisa** | Guard u `appendCameraPhoto` sinhrono vidi novi `activeOrder`/`targetId` i odbija upis; `nack(target_changed)` | Nema promene u IndexedDB; Bridge `unassigned`; Android `WAITING` | Ručno pridruživanje kasnije |
| **Bridge primi foto dok Ekspertiza nije dostupna** | Isto kao „Ekspertiza nije pokrenuta“; original se čuva u Bridge-u, SHA/JPEG validacija i dalje radi; `pending` delivery se ne obrađuje jer nema adaptera | Foto je u Bridge-u; Android `WAITING`; eventualno `target_changed` ako je lease istekao | Kad se Ekspertiza pokrene, ostaje u GUI listi za ručno pridruživanje (ne auto) |
| **Foto je već primljena, ack nije poslat** | Bridge drži `pending_delivery`/delivery zapis; page opet dobije isti `deliveryId`; `appendCameraPhoto` nađe isti `sourceId`/`sha256` u `nalog:<broj>` i vrati `alreadyPresent` bez novog dodavanja; ack se ponovo šalje | IndexedDB ostaje sa jednim primerkom; Bridge prelazi `assigned`; Android `ASSIGNED` | Idempotentno; ako page više nije na tom nalogu, vidi `alreadyPresent` u tom ključu (provera po `sourceId`/hash) i ack za originalni order; nikakav duplikat |
| **Restart računara / Bridge-a** | Na Bridge startu: `RecoverUploads()` već skraćuje `.part` na durable offset; **aktivni target se ne obnavlja kao važeći** (invalidira se/istekne lease); delivery zapisi se učitavaju; `.tmp` fajlovi se čiste; launcher/WebView2 ponovo objavljuje target kad se otvori nalog | Završeni originali i delivery queue preživljavaju; stari `targetId` više nije važeći; fotke u letu sa starim capture targetom postaju `unassigned`/`target_changed`; page/Android se resinhronizuju | Android ponovo šalje preostale delove od durable offseta; nove snimke vezuje za novi target; stare nedodeljene čekaju ručno pridruživanje |
| **Ista fotografija poslata više puta** (isti `photoId`/isti bajtovi; ili novi `photoId` sa istim bajtovima) | Bridge `InitUpload` po `deviceId+photoId` je idempotentan; za novi `photoId` sa istim SHA-256 u istom nalogu `appendCameraPhoto` detektuje duplikat po `sha256` (i `sourceId` ako postoji) i ne dodaje ponovo | Jedan zapis u `fotografije/nalog:<broj>`; Bridge i Android prikazuju jednu stavku (ili obe veze na isti fajl bez duplog upisa) | Ako korisnik želi istu sliku u drugom nalogu, to je izričito ručno pridruživanje; sistem prijavljuje već postoji |
| **Fotografija ostane nedodeljena, korisnik je kasnije pridruži** | Bridge GUI „Nedodeljene“ prikazuje thumbnail/metapodatke; korisnik bira sačuvan nalog iz kataloga (ili osveženog spiska); Bridge pravi `manual` delivery; page proverava da nalog postoji (`Nal.peek` + instance) i upisuje u `nalog:<orderNo>`; ack menja Bridge/Android u `ASSIGNED` | Upis u izabrani nalog, SHA original očuvan; Android dobija `ASSIGNED` + orderNo | Ako nalog ne postoji/obrisan/rename-ovan ili je Ekspertiza u međuvremenu zatvorena: `nack(order_missing)`/`storage_error`; GUI prikazuje grešku i foto ostaje u listi za ponovni izbor |
| **Nalog obrisan/renamed dok je delivery u toku** | Guard/order lookup u page-u ne nađe `Nal.peek(orderNo)` ili `orderInstanceId` se ne poklapa → `nack(order_missing)` pre upisa | Nema upisa u obrisani/novi nalog; foto `unassigned`/`failed` u Bridge GUI | Korisnik bira drugi nalog (ručno); rename postojećeg naloga pre upisa tretira se kao `order_missing` za stari identitet |
| **Neispravan JPEG / SHA mismatch** | Bridge `JpegInspector`/SHA vraća `422 invalid_jpeg`/`sha256_mismatch`; Android `FAILED` sa porukom; ne pravi se delivery | Bridge `rejected`/nema `photos` final; Android lokalni original ostaje, `FAILED` | Android „Pokušaj ponovo“ (npr. posle ispravke/novog snimka); nikad se ne upisuje u Ekspertizu |
| **Prekid veze/Wi-Fi/USB ili gašenje telefona tokom upload-a** | Android `UploadWorker` čuva offset; Bridge `.part` + durable offset; ponovni `InitUpload` vraća offset; nastavlja se od potvrđenog offseta | Nema izgubljenih originala; `FAILED`/`UPLOADING`/`PENDING` na telefonu; Bridge `uploading`/`unassigned` | Automatski retry/WorkManager backoff ili ručni retry; nakon `complete` ide normalan delivery tok |
| **Bridge/launcher/WebView2 restart u sredini IndexedDB transakcije** | IndexedDB transakcija je atomska (commit ili rollback); `.part`/.tmp fajlovi se čiste/recover; delivery attempt lease ističe; nema `ack` bez uspešnog commit-a | Ako transakcija nije commit-ovana: nema zapisa; ako jeste: zapis postoji i sledeći pokušaj ga detektuje kao `alreadyPresent` | Ponovni `claim`/`ack`; Beacon? nema dupliranja; target se mora ponovo objaviti jer stari više nije važeći |
| **Launcher/WebView2 zatvoren (nema target heartbeat-a)** | Bridge lease istekne (≤15 s), `activeTarget=null`; Android status vidi null; page više nema target | Nove fotke `unassigned/no_active_target`; foto u `pending_delivery` za stari target se nack-uje/označava `target_changed` | Ponovno pokretanje Ekspertize i ručno pridruživanje za nedodeljene; otvaranje naloga objavljuje novi targetId |
| **Ekspertiza update / migracija / restore backup-a** | Tokom update-a launcher pre pokretanja WebView2 zamenjuje app fajlove; stranica se restartuje → target lease ističe; novi `ui/camera.js` se inicijalizuje i traži novi token/target. `restoreFullBackup`/`importMigrationStores` menjaju store i rade reload; pre reload-a `ui/camera.js` opušta target i zaustavlja delivery | Nema upisa tokom restore-a; `fotografije` store se menja samo svrhovito restore/migracijom; target se resetuje | Posle reload-a korisnik ponovo otvara nalog; pending deliveries se validiraju prema novom stanju; stari `targetId` odbijen |
| **Neuspešan upis u IndexedDB (quota/StorageWriteError)** | `appendCameraPhoto`/`flush()` baca grešku; page šalje `nack(storage_error)`; nema `ack` | Bridge ostaje `pending_delivery`/greška; Android ne dobija `assigned`; original je i dalje na telefonu i Bridge-u | Bridge retry sa backoff-om; GUI prikazuje grešku; korisnik oslobađa prostor/ponavlja; nema lažnog uspeha |
| **Dva telefona / dva upload-a paralelno** | Bridge `_gate` serijalizuje state promene po `deviceId:photoId`; launcher/page serijalizuju IndexedDB kroz `enqueue`; delivery claim sprečava dupli rad na istoj stavci | Redosled je determinisan; svaka fotka ima svoj `deliveryId`; nema izgubljenih update-a `photos` zapisa | Ako su dva delivery-ja za isti nalog, `appendCameraPhoto` ih redom dodaje u isti niz (read-modify-write unutar jedne transakcije po pozivu); oba ack-uju |
| **Zlonamerna lokalna web stranica / drugi proces** | `/api/camera/*` traži token (u hash fragmentu, ne u query/logu), `Host`/`Origin` i fixed-time; nema CORS; `/adapter/*` je loopback + DPAPI token; mTLS za telefon; WebView2 `PermissionRequested=Deny`, bez host objekata/web message | Zahtevi bez tokena/foreign Origin → 403; Bridge LAN endpoint ne izlaže adapter; Android bez registrovanog certa → 401/403 | Security testovi u fazi 3/4; token rotacija po pokretanju; nikad ne logovati tajne |
| **Bridge/telefon van mreže ili firewall blokira** | mDNS ne nađe Bridge; keširani endpoint ne radi; Android `connectionLoop` ponavlja i traži mDNS; fotke ostaju na telefonu | Lokalna queue na telefonu; nema gubitka; Bridge ne dobija ništa | Kada se mreža/firewall popravi (TCP 8443, UDP 5353, private profile), Android nastavlja automatski |
| **Android obriše lokalnu kopiju posle upload-a** | Samo lokalno brisanje; Bridge original i Ekspertiza kopija ostaju; Bridge nema `delete` API | Original u Bridge/IndexedDB ostaje; Android red se briše | Očekivano ponašanje; eventualna politika čišćenja Bridge originala je odvojena odluka |

### 5.1 Ograničenje Android 1.0.0 za međustanje

Android 1.0.0 `applyTo()` prepoznaje samo `assigned` i `unassigned` iz Bridge-a. Zato plan koristi `state="unassigned"` + `reason="awaiting_ekspertiza"` kao privremeno stanje dok adapter ne upiše foto u IndexedDB. UI telefona će nakratko prikazati fotku u „Nedodeljene“ (WAITING) dok je upis u toku, a zatim u `ASSIGNED` za izabrani nalog. To je bezbedno i backward-compatible, ali nije idealno UX; u fazi 4/opciono može se dodati novo stanje npr. `pending_delivery`/`delivery_state` u Bridge response i Android mapiranje (nova verzija Android aplikacije). **Neće se menjati Android u ovoj fazi.**

---

## 6. Windows Bridge — budući GUI i pozadinska aplikacija

### 6.1 Preporuka: per-user pozadinska aplikacija (tray + glavni prozor), ne Windows servis

- Zadržati .NET 10 core (`BridgeService`, Kestrel, mDNS, QRCoder) i dodati Windows GUI sloj (npr. `net10.0-windows` WinForms/WPF ili postojeći WinForms obrazac; WinForms je najmanja zavisnost za .NET 10 Desktop).
- **Jedan proces** poseduje `BridgeService` + Kestrel + mDNS + GUI: nema posebnog IPC-a za GUI, manje pokretnih delova; konzolni headless režim (`--no-gui`) ostaje za testove/automatizaciju.
- Zašto ne Windows servis u prvoj integraciji: servis bi radio kao `LocalSystem`/drugi nalog, što bi otežalo per-user DPAPI/cert/ključeve i pristup `%LOCALAPPDATA%`, zahtevalo bi admin instalaciju i drugačiji pristup firewall-u; Ekspertiza i Android su već per-user. Ako kasnije zatreba prijem dok korisnik nije prijavljen, može se izdvojiti `BridgeCore` kao servis sa machine-level storage-om i API-jem kao posebna faza.
- Ponašanje: pokretanje na logon (opciono, Startup shortcut/task), radi u tray-u kada se prozor zatvori (eksplicitno „Izlaz“ zaustavlja listener/mDNS), single-instance mutex (sprečava dva Bridge-a na istim portovima/state dir-u), graceful shutdown čuva state; mDNS/portovi se konfigurišu u `BridgeOptions`; firewall: prikazati jasnu poruku/status i uputstvo za privatni profil (ne dodavati firewall pravila tiho bez korisnika).
- Data dir: ostaviti `%LOCALAPPDATA%\EkspertizaCameraBridge` (ili migrirati PoC `...BridgePoC` uz eksplicitnu odluku); čuvati `state.json`, `photos`, `uploads`, cert/DPAPI, `adapter.token` (DPAPI/ACL). Nema cloud-a, korisničkih profila ni eksternih naloga.

### 6.2 GUI sadržaj (obavezne sekcije)

1. **Status Bridge-a**: radi/ne radi, listening adrese/portovi, mDNS status, firewall upozorenje, `bridgeId`, kratak SPKI pin, broj uparenih telefona, adapter/Ekspertiza veza (target lease, pending delivery count, poslednja greška).
2. **QR uparivanje**: dugme „Prikaži QR za uparivanje“ → `CreatePairingOffer`; prikaz QR PNG + URI (ili samo QR + uputstvo, bez izlaganja tokena u logu), tajmer isteka (5 min), „Novi QR“; jasno uputstvo da telefon skenira QR u aplikaciji Camera; opcija kopiranja URI-ja (svesno).
3. **Povezani telefoni**: lista `deviceId`, naziv, `pairedAt`, poslednja aktivnost/poslednji uspešan status (dodati `lastSeenAt` u memoriji/state), dugme „Ukloni/revoke“ sa potvrdom.
4. **Prenos fotografija**: lista sa thumbnail-om (bezbedno dekodiranje JPEG-a sa limitom), photoId, uređaj, veličina/dimenzije, SHA-256 status (primljeno/provereno), upload offset/procenat, `capture target/orderNo`, `deliveryState` (čeka Ekspertizu / u toku / upisano / odbijeno), `reason/lastError`, vreme; filter po statusu; auto-refresh (event/poll 1 s).
5. **Nedodeljene / čekaju pridruživanje**: galerija/filter `unassigned` + `pending_delivery` sa thumbnail-om, vremenom, SHA-256, razlogom; dugme „Pridruži nalogu…“ → izbor sačuvanog naloga iz kataloga (broj, kupac, model; refresh iz Ekspertize), potvrda, pa status „čeka upis“; greške (order_missing, Ekspertiza nije pokrenuta) jasno prikazane; nema automatskog biranja naloga.
6. **Greške/dijagnostika**: lista poslednjih grešaka/warnova (bez tokena/ključeva), dugme „Kopiraj dijagnostiku“ (bez osetljivih podataka), prikaz lokacije loga/state foldera; opciono „Otvori folder podataka“.
7. **Katalog naloga** (za ručno pridruživanje): čuva se u Bridge memoriji iz `POST /adapter/v1/orders/catalog` (samo `orderNo`, `orderInstanceId`, `customer`, `model`, `updatedAt`); ako Ekspertiza nije povezana prikazati „katalog nije dostupan/poslednja sinhronizacija“ i onemogućiti ili jasno označiti rizično ručno pridruživanje (predlog: dozvoliti queue samo uz svež katalog, a validaciju uvek radi adapter pre upisa).

### 6.3 Predložene izmene Bridge projekta (buduće, ne u ovoj fazi)

- Izdvojiti `BridgeCore` (trenutni `Models`, `BridgeIdentity`, `BridgeOptions`, `JpegInspector`, `BridgeService`, `MdnsResponder`) da ga mogu koristiti i GUI i testovi; dodati:
  - `TargetLeaseManager` (TTL, heartbeat, invalidacija na startu/release; `ActiveTarget` se ne učitava kao važeći posle restarta);
  - `DeliveryQueue` / `DeliveryRecord` (pending/attempt/ack/nack, idempotencija, perzistencija u `state.json` ili odvojen `deliveries.json` atomski);
  - `AdapterServer` (loopback Kestrel ruta `/adapter/v1/*`, token/DPAPI, bez LAN izlaganja);
  - `OrderCatalogCache` (samo za GUI);
  - `BridgeGui` (WinForms tray/glavni prozor, QR render, liste, manual assign);
  - izmene `BridgeService.CompleteUpload` i `Assign`: ne postavljati `assigned` dok Ekspertiza ne potvrdi; praviti delivery zapis; za `manual` assignment praviti pending delivery umesto direktnog `assigned`;
  - `Program.cs`/build: konzolni headless ostaje za testove; GUI default za korisnika; single instance.
- Android 1.0.0 se ne menja za osnovni tok (vidi 5.1); opciona kasnija izmena Android-a za eksplicitno „čeka Ekspertizu“ stanje i bolji UX.

---

## 7. Plan implementacije po fazama

### Faza 0 — Analiza i integracioni dizajn (ova faza)

- **Izmene:** nema izmena postojećeg koda; samo novi `docs/CAMERA-INTEGRATION-PLAN.md`.
- **Obuhvaćeni fajlovi:** ovaj dokument.
- **Zavisnosti:** nema novih.
- **Rizici:** pretpostavke o „aktivnom nalogu“ i Android međustanju moraju biti odobrene pre faze 1+.
- **Testovi / PASS:** dokument pregledan i odobren; potvrđeno da nijedan postojeći fajl Ekspertize, Camera PoC-a, baze, release-a ni installera nije menjan; `git status` pokazuje samo novi dokument (i postojeći untracked `EkspertizaLauncher.exe` van ovog zadatka).

### Faza 1 — Windows Bridge GUI i stabilizacija servisa

- **Cilj:** stabilan per-user Bridge (tray/GUI) sa target lease-om, delivery queue-om, adapter API-jem i ručnim pridruživanjem, bez direktne veze sa Ekspertizom (adapter se može testirati mock-om).
- **Konkretne izmene:**
  - `bridge/EkspertizaCameraBridge` → `BridgeCore` + `BridgeGui` (novi GUI projekat/fajlovi, single-instance, tray, auto-start opcija);
  - `Models.cs`: `DeliveryRecord`, `DeliveryState`, `TargetLease`, `OrderCatalog`; proširenje `PhotoRecord`/`ActiveTarget`;
  - `BridgeService.cs`: target lease (ne učitavati kao validan posle restarta; `CompleteUpload` pravi `pending_delivery` umesto direktnog `assigned`; `Assign`/`RequestManualAssignment` pravi manual delivery; ack/nack metode; katalog i revoke/lastSeen);
  - novi `AdapterServer.cs` (loopback `127.0.0.1:8444`, `X-Bridge-Adapter-Token`, DPAPI/ACL token fajl, `/adapter/v1/*` rute iz sekcije 3.2);
  - `BridgeOptions.cs`/`Program.cs`: `--adapter-port`, `--adapter-token-file`/default DPAPI, GUI/headless režim, firewall/mDNS status;
  - `BridgeIdentity`/storage: token fajl zaštićen DPAPI, state/deliveries atomski upis, `RecoverUploads` i delivery recovery;
  - GUI fajlovi: `BridgeGui/Program.cs`, `MainForm.cs`, `QrForm.cs`/panel, `PhotosGrid.cs`, `DevicesPanel.cs`, `ManualAssignDialog.cs`, `ErrorLogPanel.cs` (imena predlog);
  - `BridgeIntegrationTests::Program.cs` proširiti testovima za target lease/expiry, delivery queue, ack/nack idempotenciju, adapter auth, manual assignment, restart recovery, GUI ne obavezno automatizovan.
- **Zavisnosti:** .NET 10 SDK/runtime i Windows Desktop runtime (ili self-contained publish), postojeći QRCoder 1.6.0, DPAPI; bez novih cloud servisa.
- **Rizici:** Windows firewall/mDNS port 5353 zauzet; GUI proces umesto servisa ne radi pre prijave korisnika; token fajl u istom korisničkom profilu; .NET 10 desktop runtime dostupnost na ciljnim mašinama.
- **Testovi / PASS:**
  - svi postojeći Bridge testovi prolaze + novi: target lease ističe bez heartbeat-a; restart Bridge-a ne reaktivira stari target; `CompleteUpload` sa važećim targetom daje `pending_delivery` (ne `assigned`) dok nema ack; `ack` → `assigned` + Android `/v1/photos`; `nack(target_changed)` → unassigned; manual assign queue; dupli `ack`/`claim` idempotentni; `/adapter/*` odbija non-loopback/nepostojeći token; `/v1/*` bez mTLS odbijen; GUI prikazuje QR/uređaje/foto/queue i može ručno da izabere nalog; mirovanje/port/mDNS rade.
  - Kriterijum: svi testovi PASS (0 fail), nijedan `assigned` bez ack-a, nema curenja tokena u logovima, Android 1.0.0 i dalje može da se upari/uploduje (mock/real).

### Faza 2 — Minimalni adapter u Ekspertizi

- **Cilj:** bezbedno dodavanje fotografije u postojeći nalog iz Ekspertiza stranice, bez Bridge-a (testira se injektovanim photos/izvorom kroz launcher test API ili lokalni fixture).
- **Konkretne izmene:**
  - `js/storage.js`: novi `appendCameraPhoto(key, photo, guard, meta)` unutar postojećeg `enqueue` reda (guard sinhrono pre transakcije; read-modify-write jednog `fotografije` zapisa; dedupe po `sourceId`/`sha256`; `updated` timestamp; `flush` integracija); po potrebi atomne `addPhotos`/`removePhoto` metode; bez promene DB_VERSION/STORES/keyPath;
  - `ui/camera.js` (novi): active order derivacija (`getActiveOrder`), target lifecycle (acquire/heartbeat/release), polling `/api/camera/pending`, preuzimanje bajtova iz launcher-a, SHA-256 verifikacija, `appendCameraPhoto` + guard, ack/nack, refresh prikaza/toast, order catalog sync (`/api/camera/orders/sync`), token iz hash fragmenta u memoriji, cleanup pri `pagehide` (release/beacon), pauza tokom restore/migracije;
  - `ui/photos.js`: usklađivanje `PHOTOS`/`PHOTO_KEY`/`renderPhotos` sa novim foto zapisima; sprečiti da `persistPhotos` pregazi istovremeno dodatu kameru fotografiju (atomne operacije ili sinhronizacija reda); thumbnail prikaz za velike 12MP slike (prikazni thumbnail bez promene sačuvanog originala, opciono u kasnijoj iteraciji);
  - `ui/form.js`, `ui/dashboard.js`, `orders/order-store.js`, `js/app.js`: hookovi za promenu `VIEW`/`DOC`/`f_id_br`/`NAL_EDIT`/`openOrder`/`newNalog`/`saveNalog`/`Nal.rename`/`Nal.remove`/`restore`/`load`; `ui/camera.js` init; bez izmene poslovne logike naloga;
  - `index.html`: uključiti `ui/camera.js` (i eventualno `sw.js` cache bump u implementacionoj fazi — ne sada);
  - `launcher/CameraIntegrationService.cs` (ili proširenje `MigrationService`/novi handler): `/api/camera/*` rute iz 3.1, token/Host/Origin, podrška za više handlera (`HttpStaticServer.ApiHandler` kompozit ili router); `LauncherApp`/`Program`/`WebView2Form` token injection (`#camera=...`) i release na zatvaranje; u fazi 2 može biti mock/delivery iz fajla za testiranje bez Bridge-a, ili pravi klijent spreman za fazu 3;
  - testovi: `tests/phase*/camera-integration.test.mjs` (ili proširenje `launcher.test.mjs` za port 8080) + jedinični storage testovi; sintetički JPEG (mali/12MP), provera SHA-256 originala, dimenzija, dedupe, guard race (simulirana promena naloga pre upisa), backup/restore/migracija sa novim poljima, PDF render.
- **Zavisnosti:** postojeći WebCrypto (SubtleCrypto) u WebView2, IndexedDB; nema novih JS biblioteka. Launcher .NET Framework 4.8 (bez novih NuGet paketa).
- **Rizici:** veliki base64 (12MP) memorija/IndexedDB quota; `persistPhotos` race; PDF/jsPDF performanse sa originalima; `sw.js` keš; aktivni target pogrešno definisan; dupliranje/izgubljen update; HTTP server API handler trenutno samo jedan (`MigrationService`).
- **Testovi / PASS:**
  - originalni JPEG bajtovi u `d` imaju isti SHA-256 i dimenzije; ručni `loadPhoto` resize se ne koristi za kameru;
  - guard odbija upis kada se nalog promeni pre transakcije; upis ide tačno u `nalog:<broj>`; nema upisa u `nacrt`/drugi nalog;
  - dupli poziv sa istim `sourceId`/`sha256` ne dodaje duplikat; `flush` greška vraća `storage_error` bez lažnog uspeha;
  - postojeći podaci (`{d,w,h}`) ostaju čitljivi; backup/restore/migracija/PDF rade; `ekspertiza-v5` ostaje verzija 1;
  - svi postojeći testovi (70) + golden 16/16 i fixture provere prolaze (ili eksplicitno odobren broj ako se dodaju novi testovi).

### Faza 3 — Povezivanje Bridge-a i Ekspertize

- **Cilj:** pravi end-to-end tok Android → Bridge → launcher → page → IndexedDB → ack → Bridge → Android.
- **Konkretne izmene:**
  - `launcher/CameraIntegrationService.cs`: HTTP klijent ka Bridge `/adapter/v1/*` (loopback + token), proxy/stream originala ka page-u, `claim`/`ack`/`nack`, target acquire/heartbeat/release, order catalog sync, health/status, timeout/retry/backoff, graceful shutdown; `HttpStaticServer` kompozitni API ruter; token injection kroz URL hash (kao migracija);
  - `ui/camera.js`: finalni polling loop, target heartbeat 5 s, delivery processing sa claim → content → SHA → guard/append → ack/nack, queue backoff; obradu `manual` delivery-ja; refresh UI; error/status indikator (opciono u status baru);
  - Bridge adapter API + target lease + delivery queue iz faze 1 (integracija);
  - Android: **bez obaveznih izmena** za 1.0.0; ako se odobri UX poboljšanje, opciona Android izmena za `deliveryState` i prikaz „Čeka upis u Ekspertizu“ (nova verzija/APK, test na telefonu) — odvojeno od minimalne integracije;
  - `BridgeGui` sync order kataloga i ručno pridruživanje.
- **Zavisnosti:** faze 1 i 2; loops/ports (8580? Ekspertiza 8080, Bridge LAN 8443, adapter 8444), DPAPI token; test uređaj/telefon (Xiaomi) za mTLS/upload; mDNS/firewall.
- **Rizici:** neusklađenost tokena/portova/startup redosleda (Bridge se pokreće pre/posle Ekspertize); loopback proxy ka Bridge-u; mrežni prekidi; Android 1.0.0 privremeno prikazuje WAITING; WebView2 reload/token promena; race između target change i delivery; mTLS cert pin problemi posle promene mreže; firewall prompt.
- **Testovi / PASS:**
  - uključiti stvarni Android 1.0.0 na Xiaomi (ako dostupan) ili tačan klijent koji reprodukuje protokol (mTLS, 512 KiB chunk, SHA, pairing) + realan Bridge + realan Ekspertiza launcher/WebView2;
  - skeniranje QR, pair, mDNS/ručni endpoint, upload 12MP JPEG, `assigned` tek posle IndexedDB upisa; provera SHA-256 originala u IndexedDB; PDF prikaz; Android prikaz `ASSIGNED` + orderNo;
  - svi error scenariji iz sekcije 5 u automatizovanom/e2e obliku gde je moguće (naročito: Ekspertiza zatvorena, nema naloga, promena naloga tokom upload-a i pre upisa, gubitak ack-a, dupli upload, restart Bridge/PC, ručno pridruživanje);
  - nijedan test ne sme proizvesti upis u pogrešan nalog; PASS = 0 wrong-order, 0 duplicate, 0 izgubljen original.

### Faza 4 — Testiranje svih tokova i oporavka od grešaka

- **Cilj:** sistematska verifikacija, performanse, bezbednost i regresija; nema novih funkcija osim ispravki nađenih problema.
- **Izmene:** samo bugfix-evi u `CameraIntegrationService`, `ui/camera.js`, `js/storage.js`, `BridgeCore`, `BridgeGui`, testovi; eventualno dodavanje telemetrije/dijagnostike bez sadržaja fotografija/tajni.
- **Test matrica (minimum):**
  1. srećan tok (mali JPEG, 12MP, 2 telefona, batch više fotki);
  2. svi scenariji iz tabele u sekciji 5 (svaki sa PASS kriterijumom);
  3. race/randomizovani test: nasumične promene naloga u različitim fazama (pre capture, posle capture pre complete, tokom chunk upload-a, pre claim, tokom download-a, neposredno pre guard-a, tokom transakcije) — 0 pogrešan nalog;
  4. restart testovi: kill Bridge u sredini upload-a, kill launcher/WebView2 pre/posle IndexedDB commit-a, kill pre ack-a, restart računara;
  5. storage testovi: IndexedDB quota/`StorageWriteError`, backup/restore, browser→WebView2 migracija sa kamerinim fotografijama, `Nal.rename`/`Nal.remove`, 12MP x N memorija/PDF vreme;
  6. security testovi: token bez/izmenjen, foreign Origin/Host, non-loopback adapter, neuparen/revokovan klijentski cert, wrong pin, mDNS admin exposure, fajl path traversal, preveliki/traženi payload, corrupted JPEG/SHA mismatch, logovi bez tajni, WebView2 permisije;
  7. mreža: USB tethering (postojeći scenario) + Wi-Fi (na mašini sa Wi-Fi adapterom), firewall uključen/isključen, bridge port promena/mDNS re-discovery;
  8. GUI testovi (ručno + automatizovano gde može): QR rok/regeneracija, lista uređaja/revoke, transfer status, nedodeljene, ručno pridruživanje, greške, restart tray aplikacije.
- **PASS kriterijumi:** svi obavezni testovi PASS; 0 pogrešnih naloga, 0 izgubljenih/izmenjenih originala, 0 duplikata u istom nalogu; svi postojeći Ekspertiza testovi + golden + fixture PASS; nema promene šeme baze; dokumentovani performansni pragovi (npr. vreme za 12MP foto na lokalnoj mreži, max memorija pri PDF-u — brojke se definišu pre testa i mere); nema curenja tajni.

### Faza 5 — Priprema zasebnog izdanja i instalacije

- **Cilj:** odobreno izdanje (Ekspertiza + Bridge) sa per-user instalacijom, bez uticaja na postojeće podatke.
- **Izmene (samostalno odobrenje, van sadašnjeg zadatka):**
  - verzija/releaseId/notes u `version.json` i release procedura po `RELEASE-POLICY.md` (novi commit/tag/GitHub Release tek posle testova i odobrenja);
  - `launcher` verifikacija/update putanja za novu verziju Ekspertize; `ui/camera.js` u package-u; `sw.js` cache bump;
  - Bridge packaging: `BridgeCore` + `BridgeGui` self-contained publish ili .NET 10 Desktop Runtime zahtev; per-user installer ili ručni paket sa jasnim uputstvom; firewall uputstvo/upozorenje; DPAPI token/state migracija iz PoC foldera ako je potrebno; start-with-Windows opcija;
  - eventualno Android release APK (release keystore, novi versionCode/Name, ista aplikacija 1.0.0 ili poboljšano međustanje) — odvojeno izdanje; trenutno je 1.0.0 debug APK;
  - dokumentacija korisnika (SR/EN), bezbednosna uputstva, backup/restore, troubleshooting.
- **Zavisnosti:** završene faze 1–4, odobrenje izdanja, eventualni code-signing sertifikati.
- **Rizici:** pakovanje .NET 10 runtime-a, potpisivanje, firewall/UAC, migracija korisničkih podataka, release policy, kompatibilnost sa postojećim instalacijama (ne dirati `Ekspertiza-Install`, `ekspertiza - work` release procedura).
- **PASS kriterijumi:** instalacija na čistoj mašini (uključujući Windows 10 22H2 ako je dostupno) + postojeća Ekspertiza 5.1.1 + Bridge PoC podaci; pair/upload/auto-add/ack; deinstalacija čuva korisničke podatke i Bridge originale; update Ekspertize ne remeti Bridge/integraciju; release paket bez tajni/test podataka; svi dokumentovani testovi PASS.

---

## 8. Otvorena tehnička pitanja (za odluku pre faze 1/2)

1. **Definicija „aktivnog naloga“:** predlog u 4.1 (dokument otvoren za sačuvan nalog; `NALOG` edit postojećeg opciono). Da li `NALOG` forma za izmenu sačuvanog naloga treba da bude aktivan target? Da li new unsaved order treba nikad da bude target (predlog: da, nikad)?
2. **Trenutak vezivanja:** potvrđuje se da foto pripada nalogu otvorenom u trenutku **pritiska okidača** (Android `targetId`), a ne nalogu otvorenom u trenutku kada stigne na PC? Predlog: da; ako se nalog promeni do upisa, foto je nedodeljena i ne preusmerava se.
3. **Android 1.0.0 međustanje:** prihvatamo li da foto nakratko bude u „Nedodeljene/WAITING“ dok traje upis u Ekspertizu (bez izmene Android-a), ili želimo novu Android verziju sa eksplicitnim stanjem „Čeka upis“ pre integracije?
4. **Dodatna polja u fotografiji:** dozvola za opciona polja u `photos[i]` (`sha256`, `sourceId`, `source:"camera"`, `addedAt`) radi idempotencije/audita, bez promene `{d,w,h}` i bez promene verzije/strukture IndexedDB? Alternativa je dedupe samo poređenjem sadržaja (sporije za 12MP).
5. **Ručno pridruživanje:** dozvoljeno za bilo koji sačuvan nalog iz kataloga (predlog) ili samo za trenutno otvoren nalog? Ako Ekspertiza nije pokrenuta, da li GUI sme da sačuva zahtev u queue uz katalog (validacija kasnije) ili da onemogući dugme?
6. **Katalog naloga u Bridge GUI-ju:** koja polja smeju da se prikazuju/keširaju lokalno (predlog: `orderNo`, `orderInstanceId`, `customer`, `model`, `updatedAt`)? Da li je prikaz kupca/modela prihvatljiv lokalno (podaci ostaju na računaru, bez cloud-a)?
7. **Bridge runtime/pakovanje:** .NET 10 GUI/tray aplikacija (self-contained vs instaliran runtime), per-user ili machine-wide, autostart; da li Bridge treba da radi i kada korisnik nije prijavljen (tada servis)?
8. **Lokalni kanal launcher ↔ Bridge:** loopback HTTP + DPAPI token (predlog) ili named pipe sa DACL-om; da li je prihvatljiv loopback port 8444?
9. **Foto cleanup/retention:** Bridge čuva originale i posle brisanja na telefonu; da li GUI treba ručno brisanje Bridge kopije (uz potvrdu) i da li brisanje u Ekspertizi treba da obaveštava Bridge? (Predlog: ne sinhronizovati brisanje automatski; samo ručna akcija/retention kasnije.)
10. **Više telefona / više Ekspertiza prozora:** jedan Bridge može više telefona (postojeći dizajn); Ekspertiza je single-instance (mutex/port 8080). Da li je jedan aktivan nalog po Ekspertizi dovoljan? Da li buduće više WebView2 prozora zahteva poseban `clientId`/target? (Predlog: jedan aktivan prozor/target u prvoj integraciji.)
11. **Performanse/limit:** očekivani broj 12MP fotografija po nalogu i ukupna veličina; PDF izvoz sa originalima može biti zahtevan — da li je dozvoljeno u PDF-u koristiti smanjenu kopiju za prikaz/štampu (original u IndexedDB ostaje netaknut) ili PDF mora da koristi originalne bajtove? Ovo zahteva testiranje i odluku bez kršenja „bez rekompresije“ za skladištenje.
12. **Bezbednost/DPAPI token:** prihvatljiv threat model (zaštita od mreže/drugih korisnika/weba, ne od zlonamernog procesa istog Windows korisnika)? Ako je potrebna jača izolacija, named pipe sa DACL-om/odvojen servis.
13. **Wi-Fi/mDNS/firewall:** potvrda da je Wi-Fi putanja (koja nije testirana u Fazi 2) obavezna pre izdanja; ko dodaje firewall pravilo (korisnik kroz GUI/dijalog ili installer)?
14. **Android release:** trenutni APK je debug; za distribuciju je potreban release keystore/potpis i odluka o applicationId/verziji; da li se Android menja u istoj fazi ili odvojeno?
15. **Podrška za Windows 10 22H2:** .NET 10/Bridge i Ekspertiza na Windows 10 22H2 nisu potvrđeni stvarnim testom; potrebna stvarna mašina/VM u fazi 4/5.

---

## 9. Kriterijumi prihvatanja integracije

Integracija se smatra prihvaćenom samo ako su svi naredni kriterijumi merljivo ispunjeni:

### 9.1 Funkcionalni tok

- Android 1.0.0 (ili tačan test klijent istog protokola) se upari QR-om, pronađe Bridge mDNS-om ili keširanim endpointom, pošalje originalni JPEG (uključujući 3000×4000, ~4 MB) preko mTLS-a, Bridge proveri SHA-256 i JPEG i sačuva original.
- Kada je u Ekspertizi otvoren sačuvan nalog, fotografija se automatski i tačno jednom upiše u `fotografije/nalog:<broj>` sa **identičnim SHA-256 bajtovima** originala, `w`/`h` tačnim, bez rekompresije/skaliranja; prikaz u `#thumbs` se osveži; PDF izvoz je uključuje.
- Android dobije `state=assigned` + tačan `orderNo` **tek nakon** uspešnog IndexedDB commit-a i `flush()`; pre toga nema lažnog `assigned` (prikazuje WAITING/pending shodno odluci iz 8.3).
- Ručno pridruživanje iz Bridge GUI-ja za nedodeljenu fotografiju upisuje je u izabrani sačuvan nalog i nakon ack-a Android je prikazuje kao `ASSIGNED` + orderNo.
- Backup/restore i browser→WebView2 migracija prenose i kamerine fotografije bez gubitka; postojeći ručno dodati `{d,w,h}` zapisi ostaju kompatibilni.

### 9.2 Bezbednost i zaštita od pogrešnog naloga (obavezno)

- Automatski testovi/randomizovani testovi sa promenom naloga u svim fazama (pre capture, posle capture, tokom upload-a, pre claim-a, tokom download-a, neposredno pre guard-a, u toku transakcije) daju **0 upisa u pogrešan nalog**.
- Guard u `appendCameraPhoto` se izvršava sinhrono neposredno pre otvaranja write transakcije; ako guard ne prođe, nema IndexedDB upisa.
- Gubitak ack-a/restart/dupli upload/dupli ack ne pravi duplikat u istom nalogu; `alreadyPresent` put vraća uspešan idempotentan ishod bez novog upisa.
- Bridge nikada ne pristupa IndexedDB/WebView2 profilu direktno; nema tajni u logovima/UI-ju; `/api/camera/*` odbija zahteve bez tokena/foreign Origin/Host; `/adapter/v1/*` odbija non-loopback i pogrešan token; Android mTLS/pin testovi i dalje prolaze; WebView2 permisije ostaju `Deny`.
- Originalni JPEG se ne menja ni u Bridge-u ni u IndexedDB; SHA-256 lanac (telefon → Bridge → IndexedDB `d`) je identičan i proveren u testovima.

### 9.3 Oporavak i robusnost

- Svi scenariji iz tabele u sekciji 5 imaju automatizovan (gde je izvodljivo) ili dokumentovan ručni test sa PASS ishodom: Ekspertiza nije pokrenuta, nema otvorenog naloga, promena naloga tokom prenosa, Bridge prima bez Ekspertize, ack izgubljen, restart Bridge-a/PC-a/WebView2, dupli upload, nedodeljena kasnije ručno pridružena, obrisan/renamed nalog, neispravan JPEG/SHA, prekid mreže, IndexedDB greška/quota, restore backup-a, firewall/mDNS.
- Nakon restarta Bridge-a nema važećeg starog target-a; nema automatskog upisa u nalog koji nije bio proveren; `.part`/delivery queue se oporavljaju bez gubitka originala.

### 9.4 Regresija, performanse i kvalitet

- Svi postojeći Ekspertiza testovi prolaze: **70/70** (ili dogovoreni novi ukupan broj sa novim testovima), golden **16/16**, fixture determinizam; nema promene `DB_VERSION=1`, `STORES`, `keyPath` niti formata `{d,w,h}`; nema migracije baze.
- Izmereni i dokumentovani pragovi za 12MP fotografije: vreme upload-a (USB/Wi-Fi), vreme od `complete` do `ack`, potrošnja memorije pri 10–30 fotografija i PDF izvozu; bez rušenja WebView2/launcher-a; IndexedDB quota greška se uredno prijavljuje i ne lažira uspeh.
- GUI Bridge-a zadovoljava sve stavke iz 6.2 (status, QR, uređaji, transferi, nedodeljene, ručno pridruživanje, greške), radi bez administratorskih prava u per-user režimu, nema cloud/profila/organizacija, i može se zatvoriti/restartovati bez gubitka podataka.
- Nema izmena postojećih podataka/korisničkih baza u testovima (sintetički podaci i izolovani profili/state).

### 9.5 Izdanje (faza 5, odvojeno odobrenje)

- Zasebno odobren release (Ekspertiza + Bridge; eventualno Android) po `RELEASE-POLICY.md`; svi testovi faze 4 PASS; instalacija/update/deinstalacija na čistoj mašini i uz postojeću Ekspertizu 5.1.1 čuva korisničke podatke i Bridge originale; Windows 10 22H2 je stvarno testiran ili je ograničenje jasno navedeno; nema objavljivanja bez eksplicitnog odobrenja.

---

## 10. Reference (provereni izvori u radnom prostoru)

- Ekspertiza: `ARCHITECTURE.md`, `index.html`, `js/app.js`, `js/storage.js`, `ui/photos.js`, `ui/form.js`, `ui/dashboard.js`, `ui/history.js`, `ui/migration.js`, `orders/order-store.js`, `documents/exporter.js`, `documents/batch-export.js`, `js/generator_pdf.js`, `js/pdf_vector.js`, `storage/backups.js`, `sw.js`.
- Launcher: `launcher/LauncherApp.cs`, `launcher/HttpStaticServer.cs`, `launcher/MigrationService.cs`, `launcher/WebView2Form.cs`, `launcher/Program.cs`.
- Camera PoC: `README.md`, `PHASE2-REPORT.md`, `docs/PHASE1-REPORT.md`, `bridge/EkspertizaCameraBridge/{Models.cs,BridgeOptions.cs,BridgeIdentity.cs,BridgeService.cs,JpegInspector.cs,MdnsResponder.cs,Program.cs}`, `tests/BridgeIntegrationTests/Program.cs`, `android/app/src/main/...` (`Models.kt`, `PhotoDatabase.kt`, `PhotoRepository.kt`, `BridgeApi.kt`, `PairingPayload.kt`, `DeviceIdentity.kt`, `Tls.kt`, `PairingStore.kt`, `MdnsDiscovery.kt`, `UploadWorker.kt`, `AppViewModel.kt`, `CameraSupport.kt`, `AndroidManifest.xml`), `artifacts/phase1`, `artifacts/phase2`.

> Napomena: u ovoj fazi je samo dodat ovaj dokument; svi navedeni postojeći fajlovi su čitani bez izmena.
