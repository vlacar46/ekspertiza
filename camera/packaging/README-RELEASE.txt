EKSPERTIZA 5.2.0 + EKSPERTIZA CAMERA BRIDGE 1.1.0 — RELEASE PAKET
================================================================

Ovo je lokalno pripremljeno izdanje (nije objavljeno na GitHub). Sadrzi:
- Ekspertiza-5.2.0-Setup.exe (preporuceno; Ekspertiza + Bridge, per-user)
- EkspertizaCameraBridge-1.1.0-Setup.exe (samo Bridge)
- EkspertizaCameraBridge-1.1.0-win-x64.zip (portable Bridge)
- Ekspertiza-5.2.0.zip (web aplikacija Ekspertize, allowlist produkcijskih fajlova)
- android\ (installable debug APK + unsigned release APK + uputstvo/skripta za potpisivanje)
- UPUTSTVO-ZA-INSTALACIJU.txt (detaljno uputstvo i prvo uparivanje)
- FINAL-CAMERA-REPORT.md (arhitektura, izmene, testovi, ogranicenja, SHA-256)
- SHA256SUMS.txt (SHA-256 svih fajlova u ovom folderu)

Brzi pocetak:
1) Pokrenite Ekspertiza-5.2.0-Setup.exe i zavrsite instalaciju (ostavite autostart Bridge-a).
2) Pokrenite Ekspertiza 5.2.0 iz Start menija.
3) U Bridge-u otvorite "Uparivanje" i skenirajte QR kod aplikacijom Ekspertiza Camera 1.0.0.
4) U Ekspertizi otvorite sacuvan nalog, fotografisite telefonom; fotografija se automatski
   upisuje tek posle provere SHA-256 i IndexedDB upisa, pa tek onda telefon dobije ASSIGNED.

Podaci se cuvaju u %LOCALAPPDATA%\EkspertizaLauncher i %LOCALAPPDATA%\EkspertizaCameraBridgePoC;
instalacija, nadogradnja i deinstalacija ih ne brisu automatski.
