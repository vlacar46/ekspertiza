# Preostale stavke i ograničenja

Datum: 2027-01-01. Sve P0/P1/P2 stavke iz audita su obrađene; ovde su preostali rizici, namerno neizmenjene stavke i fizički testovi koji nisu izvodljivi u ovom okruženju.

## 1. Namerno nije menjano

- **C-01** (`<title>BATTERY SERVIS</title>` i mešovita dijakritika): nije traženo u P0/P1/P2 popravkama; postojeći WebView2 test proverava naslov `BATTERY SERVIS`. Ako se menja u budućnosti, potrebno je ažurirati WebView2 test i proveriti sve naslove/print zaglavlja.
- **Verzija 5.4.0** nije podignuta; nije rađen commit, tag, push, release build, potpisivanje ni instalacija. Release mora ići iz `C:\Users\Mihic\Desktop\ekspertiza - release` po `RELEASE-POLICY.md` i uz eksplicitno odobrenje.
- Camera Bridge, `.iss`/packaging logika, generatori dokumenata, golden fajlovi i šema IndexedDB nisu menjani u okviru ovih popravki (postojeće prethodne necommitovane izmene u worktree-ju su sačuvane).
- Stvarni korisnički podaci, `Ekspertiza-Install`, `ekspertiza - release`, legacy `ekspertiza` folder i stvarni browser profili nisu dirani.

## 2. Fizički / OS testovi - `NIJE TESTIRANO`

- Windows scaling 125/150/200% i multi-monitor mixed-DPI na realnom ekranu (H-02 je pokriven geometrijskim proračunom i CDP emulacijom, ne fizičkim DPI-jem).
- Stvarni PDF „Sačuvaj kao PDF” iz Windows print dijaloga, vizuelni izgled strana/fontova/fotografija/Reversa (testovi stubuju `print`).
- Stvarni mail klijent, clipboard i OS download dijalog.
- Stvarni WebView2 prozor na fizičkom DPI-ju (resize/minimize/restore/ProcessFailed je pokriven WebView2 testovima, ali ne na fizičkom desktopu).
- Instalacija/update/rollback na čistoj Windows mašini, UAC/AV, tray na realnom desktopu.
- NVDA/Narrator/High Contrast, touch/pen.
- Stvarni legacy Brave/Chrome/Edge/Chromium profil i pravi prenos kroz `ui/migration.html` (svi testovi su na sintetičkim temp root-ovima; detekcija je read-only).
- Stvarni disk-full / realna IndexedDB kvota i prekid napajanja usred IDB upisa (simulirani su `QuotaExceededError`, `AbortError` i clone greška).
- Stvarna kamera/telefon i Camera Bridge (van obima; nisu menjani).
- GAUS: nije prisutan u kodu (samo tekstualni pomen u dokumentima).

## 3. Poznati rezidualni rizici u kodu

- **H-01:** stvarni I/O kvar kvote/disk-full nije moguće reprodukovati bez fizičkog ograničenja prostora; logika je pokrivena simuliranim exception-ima kroz sve pogođene tokove. Ako browser vrati grešku koja nije `QuotaExceededError`/`AbortError`, `describeStorageError` prikazuje njenu poruku.
- **L-07:** detekcija namerno traži origin za **konfigurisani port** (`127.0.0.1_<port>` / `localhost_<port>`). Ako je stara aplikacija radila na drugom portu, neće biti automatski detektovana; potrebno je isti port ili odgovarajući origin. Ovo sprečava uvoz sa pogrešnog lokalnog servera. Standardni browser root-ovi se čitaju read-only pri startu kada postoji auto-skip marker, što na sporim/mrežnim profilima može potrajati.
- **S-01:** limit je po pojedinačnom ručnom fajlu (25 MB), nema ukupnog limita po nalogu, kompresije ni pre-add `navigator.storage.estimate()` provere. Postojeće velike fotografije ostaju nedirnute (namerno).
- **L-06:** 50k scenario je sintetički; nije rađen soak test sa desetinama hiljada fotografija niti realnim sporim diskom.
- **Offline:** proveren je SW keš, 0 eksternih zahteva i vendor biblioteke; nije dodat novi E2E test sa potpuno ugašenim serverom i reload-om (postojeći offline probe i phase3 offline startup test prolaze).
- **Pristupačnost:** nije dodavan axe-core (nova zavisnost nije uvođena); provereni su konkretni nalazi audita.
- **Dva test-only race-a van audit nalaza:** `ui/camera.js` čisti `published` pre nego što `POST /api/camera/target close` stigne do Bridge-a, a `ui/backup-agent.js` koalescira heartbeat dok je prethodni u toku. Testovi su stabilizovani čekanjem; produkcijski kod nije menjan jer nije deo audit nalaza i camera/bridge je van obima.
- **Prethodne necommitovane izmene:** worktree je pre ove sesije imao izmene za DPI/offline/startup/migraciju/vendor; one su sačuvane. Pre bilo kakvog release-a treba pažljivo pregledati kompletan diff i napraviti odobren commit/tag.

## 4. Preporučeni sledeći koraci (van ove sesije)

1. Fizička verifikacija na ciljnoj Windows mašini: 100/125/150/200% DPI, multi-monitor, backup dijalog, WebView2 prozor, instalacija/update/rollback.
2. Ručna provera PDF štampe, mail klijenta i prenosa iz stvarnog legacy profila (na kopiji profila, ne na originalu).
3. Razmotriti ukupni limit fotografija po nalogu i pre-add procenu kvote ako korisnici često dodaju velike slike.
4. Po eksplicitnom odobrenju: commit/tag iz `-release` checkout-a i release procedura iz `RELEASE-POLICY.md`.
