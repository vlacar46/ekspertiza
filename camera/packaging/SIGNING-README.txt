ANDROID RELEASE APK — POTPISIVANJE
==================================

U ovom izdanju se nalaze:
- EkspertizaCamera-1.0.0-release-unsigned.apk
  Release build (Gradle assembleRelease), NIJE potpisan. Ne moze se instalirati dok se ne potpise.
- EkspertizaCamera-1.0.0-debug-installable.apk
  Postojeci debug APK (isti kao artifacts/phase2/EkspertizaCamera-1.0.0-debug.apk), potpisan
  postojecim Android debug kljucem. Instalabilan za testiranje, NIJE za produkcijsku distribuciju.

Produkcijski release keystore NIJE pronaden u projektu i nije napravljen nikakav izmisljeni
produkcijski kljuc. Postojeci %USERPROFILE%\.android\debug.keystore je debug kljuc i ne sme se
koristiti kao produkcijski release potpis.

POSTUPAK FINALNOG POTPISIVANJA (radi korisnik koji cuva produkcijski kljuc)
--------------------------------------------------------------------------
1. Napravite ili nabavite produkcijski keystore (JKS/PKCS12) van repozitorijuma, npr.:
   C:\Users\<korisnik>\ekspertiza-camera-keys\ekspertiza-camera-release.jks
   keytool -genkeypair -v -keystore "C:\...\ekspertiza-camera-release.jks" ^
     -alias ekspertiza-camera -keyalg RSA -keysize 4096 -validity 10000 ^
     -dname "CN=Ekspertiza Camera, O=Ekspertiza"
   Sacuvajte lozinke i vise kopija kljuca na bezbednom mestu. Kljuc NIKADA ne stavljajte u Git,
   u release ZIP niti u ovaj folder.

2. Potpisite release APK (skripta trazi lozinke interaktivno, ne loguje ih; potreban je JDK 17+
   i postavljen JAVA_HOME ili JDK na podrazumevanoj lokaciji .jdks\openjdk-23.0.2):
   powershell -ExecutionPolicy Bypass -File .\sign-release-apk.ps1 `
     -KeystorePath "C:\Users\<korisnik>\ekspertiza-camera-keys\ekspertiza-camera-release.jks" `
     -KeyAlias "ekspertiza-camera" `
     -InputApk ".\EkspertizaCamera-1.0.0-release-unsigned.apk" `
     -OutputApk ".\EkspertizaCamera-1.0.0-release.apk"

3. Proverite potpis i SHA-256:
   "%LOCALAPPDATA%\Android\Sdk\build-tools\35.0.0\apksigner.bat" verify --verbose --print-certs ".\EkspertizaCamera-1.0.0-release.apk"
   Get-FileHash ".\EkspertizaCamera-1.0.0-release.apk" -Algorithm SHA256

4. Instalacija na uredjaj (Xiaomi/MIUI: jednom odobrite "Install via USB"):
   adb install -r ".\EkspertizaCamera-1.0.0-release.apk"

Napomena: aplikacija je ostala na verziji 1.0.0 (versionCode 2) i nije menjan Android izvorni kod;
release build je isti funkcionalni tok kao testirani debug APK (Android 1.0.0 protokol).
Za produkcijsku distribuciju preporuceno je povecati versionCode/versionName i sacuvati isti
release keystore za sve buduce nadogradnje (Android zahteva isti potpis za update).
