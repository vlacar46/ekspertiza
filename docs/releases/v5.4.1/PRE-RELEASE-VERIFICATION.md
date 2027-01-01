# Ekspertiza v5.4.1 - pre-release verification

Datum: 2027-01-01
Odobrenje: korisnik je eksplicitno odobrio pripremu, commit, tag, push i objavu GitHub Release-a `v5.4.1`.
Baseline: v5.4.0 tag/commit `ea1de8a5935fddcc8864a7b2bfd0d34c84a52fe3` (istorija se ne menja).

## 1. Nezavisni audit

Folder `docs/audits/v5.4.1-independent-review/` **ne postoji** u trenutku pripreme. Nezavisni audit nije urađen i ovim dokumentom se ne tvrdi da jeste. Urađene su dostupne sopstvene provere iz `docs/audits/v5.4.0-ui-ux-fixes/` i release checklist iz `RELEASE-POLICY.md`; stavke koje nisu nezavisno potvrđene su navedene u finalnom izveštaju i release napomenama.

## 2. Verzija i metapodaci

Ažurirano na `5.4.1`, releaseId `2027.01.01-ui-ux-fixes`, releaseDate `2027-01-01`:
- `version.json`
- `launcher/LauncherCore.cs` (`LauncherVersion = "5.4.1"`) i `launcher/bin/EkspertizaLauncher.exe` (rebuild kroz `launcher/build.ps1`; `--help` ispisuje `EkspertizaLauncher 5.4.1`)
- `sw.js` cache `ekspertiza-v70-20270101-v5.4.1` i odgovarajuća provera u `tests/phase3/webview2-cases.mjs`; `sw.js` ima 82/82 jedinstvena asseta i svi postoje na disku
- `storage/annual.js` (`appVersion: '5.4.1'`), `ui/backup-agent.js` fallback `appVersion`
- `camera/packaging/Ekspertiza-5.4.1.iss` (preimenovan iz 5.4.0), `build-release.ps1`, `test-installers.ps1`, `README.md`, `README-RELEASE.txt`, `UPUTSTVO-ZA-INSTALACIJU.txt`
- `README.md`

## 3. Bezbednost sadržaja i granice

- IndexedDB schema (`ekspertiza-v5`, v1, 3 store-a) i backup format v5 nisu menjani; nema destruktivne migracije podataka.
- Nisu dirani: produkcioni Camera Bridge, `C:\Users\Mihic\Desktop\ekspertiza - release`, `C:\Users\Mihic\Desktop\Ekspertiza-Install`, legacy `C:\Users\Mihic\Desktop\ekspertiza`, stvarni korisnički podaci/profili, v5.4.0 GitHub Release (`id=498996188`, 15 asseta).
- Instalirana aplikacija (`%LOCALAPPDATA%\Programs\Ekspertiza`) je pre release sesije bila `5.4.0`; nije pokretana, menjana niti nadograđivana.
- U worktree-u nema privatnih ključeva/tokena/lozinki, korisničkih baza, fotografija, backup JSON-a, lokalne `launcher.config.json`, `.env`, logova niti test profila u izmenama koje se commit-uju. Vendor biblioteke (`js/vendor_*`) su allowlist produkcijski fajlovi potrebni za offline rad.
- Pre-release provera `collectAppFiles` (worktree): **93** produkcijska fajla, 0 zabranjenih putanja/ekstenzija; `version.json` u paketu je `5.4.1`.
- Signing ključ je van repozitorijuma (`C:\Users\Mihic\Desktop\ekspertiza-phase3-keys\release-private-key.pem`); javni ključ odgovara `launcher/TrustedPublicKey.cs`; privatni ključ se ne kopira, ne loguje i ne pakuje.

## 4. Testovi (worktree, konačno stanje pre commit-a)

Kompletan `node --test --test-concurrency=1` nad svim `tests/**/*.test.mjs` (159 testova) pokrenut je iz `C:\Users\Mihic\Desktop\ekspertiza - work`; rezultat: **158/159 PASS**, uz jedan neuspeh `P5 UI penalties/warnings...` (prazan `archRetentionYears`). Uzrok je stvarni race u `ui/archives.js`: `refresh()` je odbacivao konkurentski poziv dok je drugi refresh u toku, pa je `open()` mogao završiti pre popunjavanja retention polja. Popravljeno je koalesciranjem refresh poziva i obaveznim svežim ponovnim refresh-om; `tests/phase5/p3-rollover.test.mjs`, `p4-restore.test.mjs`, `p5-expiry.test.mjs` ponovo pokrenuti **8/8 PASS**. Ostalih 151 testova je prošlo u istom kompletnom prolazu.

- Fixture determinism: **4/4 PASS**.
- Golden: **16/16 PASS** (12 byte-exact, 4 canonicalized binary).
- 24 nova v541 testa: **24/24 PASS** u kompletnom prolazu; H-01 testovi (10) pokrivaju Quota/Abort/clone, sve UI tokove, `exportDoc`/`#bSnap` i retry.
- Offline/cache i clean-checkout ponavljanje biće dokumentovani u finalnom release izveštaju; full suite će biti ponovljen iz čistog checkout-a taga `v5.4.1` pre objave.

## 5. Clean release checkout i paket

Paket se gradi isključivo iz novog čistog klona taga `v5.4.1` (ne iz `-work` i ne iz postojećeg `-release` foldera), po proceduri iz `RELEASE-POLICY.md` i prethodnog v5.4.0 izdanja; rezultati i SHA-256 svih artefakata biće u finalnom release izveštaju.
