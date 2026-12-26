# GITHUB-RELEASE-VERIFICATION-REPORT — Ekspertiza v5.3.0

Datum provere: 2026-12-25T23:26:15Z (2026-12-26 lokalno, Europe/Belgrade)
Repozitorijum: `https://github.com/vlacar46/ekspertiza`
Release URL: **https://github.com/vlacar46/ekspertiza/releases/tag/v5.3.0**
GitHub release ID: `497818173`
Tag: **`v5.3.0`** (annotated tag objekat `2a3d2b4d5f276044fa51ef243389d251a1019d18`)
Tag/commit: **`13756384cee29740e61e459259c6d8c7c6a613d2`**
Verzija: **`5.3.0`**, releaseId **`2026.12.25-backup1`**, releaseDate `2026-12-25`
Release name: `Ekspertiza v5.3.0`
Release state: `draft=false`, `prerelease=false`, `target_commitish=main`
Published at (GitHub): `2026-12-25T23:14:21Z` (created `2026-12-25T22:39:43Z`)
Release notes: objavljene u GitHub release body-ju (4.333 znaka); poklapaju se sa pripremljenim
`release-notes-v5.3.0.md` (trim poređenje).

## 1. Zaključak

**RELEASED — uspešno objavljeno i verifikovano.** Sve pre-publish i post-release provere su prošle:
- 94/94 provera u post-release skripti, 0 fail;
- svih **15/15** artefakata prisutno na GitHub Release-u, `state=uploaded`, sa odgovarajućim
  veličinama i SHA-256 digest-ima;
- svih **15/15** objavljenih artefakata skinuto sa GitHub release URL-ova i SHA-256 se poklapa
  sa lokalnim pripremljenim artefaktima;
- `latest.json` i `latest.json.sig` objavljeni; RSA potpis verifikovan ugrađenim javnim ključem
  (`launcher/TrustedPublicKey.cs`) i produkcijskim javnim PEM-om;
- prethodni release **v5.2.0 je netaknut** (identičan pre/posle snapshot-u: 15 asseta, ID-jevi,
  veličine, `updated_at`, digest-i, body i published metadata);
- `main` nije menjan (`75fc578b3a44dc55b103194c0843d56d3d9b4406`); push-ovan je isključivo tag
  `v5.3.0`;
- postojeća instalacija, podešavanja, korisnički podaci, baze i produkcijski Bridge nisu dirani;
  instalacija/upgrade nove verzije nije pokrenuta.

## 2. Pre objave — obavezne provere

| Provera | Rezultat | Dokaz |
|---|---|---|
| Lokalni tag pokazuje na odobreni commit | PASS | `v5.3.0` → `13756384cee29740e61e459259c6d8c7c6a613d2` |
| Lokalni HEAD = tag commit | PASS | `13756384…` |
| `origin` je očekivani repozitorijum | PASS | `https://github.com/vlacar46/ekspertiza.git` |
| Remote tag `v5.3.0` ne postoji pre objave | PASS | API git ref 404 i `git ls-remote` prazan |
| Remote release `v5.3.0` ne postoji pre objave | PASS | GitHub API 404 |
| `main` na originu nepromenjen | PASS | `75fc578b3a44dc55b103194c0843d56d3d9b4406` |
| 15 lokalnih artefakata i SHA-256 | PASS | 15 fajlova; `SHA256SUMS.txt` ima 14 stavki + sopstveni fajl; svih 14 hash-eva provereno |
| Bez privatnih ključeva/tokena/upute/customer podataka u artefaktima | PASS | nema `.pem/.key/.p12/.pfx/.env/.db/.log/launcher.config.json`; tekstualni artefakti bez PEM privatnog ključa i GitHub token patterna; ZIP 87 fajlova = allowlist `collectAppFiles` iz clean commita; nema test/backup arhiva |
| `latest.json` i potpis pre objave | PASS | manifest SHA-256 `2c686f…7aa1c`; RSA potpis validan ugrađenim i produkcijskim javnim ključem |
| v5.2.0 snapshot pre objave | PASS | 15 asseta; snimljen pre/posle snapshot za poređenje |

Nijedna pre-publish provera nije pala, pa je objava nastavljena u skladu sa odobrenjem.

## 3. Tok objave

1. Push-ovan je **isključivo tag**:
   `git push origin refs/tags/v5.3.0:refs/tags/v5.3.0`
   → `[new tag] v5.3.0 -> v5.3.0`; remote tag objekat
   `2a3d2b4d5f276044fa51ef243389d251a1019d18`, peeled commit
   `13756384cee29740e61e459259c6d8c7c6a613d2`. Grana `main` nije push-ovana.
2. GitHub Release `Ekspertiza v5.3.0` je kreiran za tag `v5.3.0` sa pripremljenim release notes;
   ID `497818173`, URL `https://github.com/vlacar46/ekspertiza/releases/tag/v5.3.0`.
3. Artefakti su uploadovani iz
   `C:\Users\Mihic\Desktop\Ekspertiza-v5.3.0-Release-Artifacts` bez izmene sadržaja.
   - **Napomena o transportu:** prvi upload `EkspertizaCameraBridge-1.1.0-win-x64.zip` (58 MB)
     prekinut je mrežnim `fetch failed`-om, pri čemu je GitHub ostavio nekompletan asset
     `943279495` u stanju `starter` (bez digest-a). Taj sopstveni nekompletni upload je uklonjen
     preko GitHub API-ja, a zatim je isti fajl ponovo uploadovan streaming metodom. Finalni
     asset je `uploaded`, veličina 58.201.043 B, SHA-256
     `36bffb0c79fe56c9e9e79bda18c7401e6fef33540196f33a624b75f7e556604f`.
     Sadržaj nijednog artefakta nije menjan.
   - GitHub prikazuje fajlove iz lokalnog `android/` podfoldera pod njihovim baznim imenima
     (kao i u v5.2.0 release-u); bajtovi i SHA-256 su identični lokalnim fajlovima.

## 4. Objavljenih 15 artefakata i SHA-256

Svi su na GitHub-u u stanju `uploaded`; svi su skinuti sa objavljenih URL-ova i hash-evi su
upoređeni sa lokalnim artefaktima (rezultat: **15/15 PASS**).

| # | GitHub asset | Veličina (B) | SHA-256 (objavljeno = lokalno) |
|---:|---|---:|---|
| 1 | `Ekspertiza-5.3.0-Setup.exe` | 46.063.817 | `93a5bd4f4c07877e1adbc1492773f74893426700fa77d7bd07c7aa7f0a73816c` |
| 2 | `Ekspertiza-5.3.0.zip` | 1.326.160 | `a1e25c390aa816b76210b414aa3d6eb7d6fea10e3a3f868a6a10f459d1490066` |
| 3 | `EkspertizaCameraBridge-1.1.0-Setup.exe` | 44.500.470 | `e2374b5a0f466dfc6135009b0348bdc5467cfbb926b08d74b8ca9115e4b24d38` |
| 4 | `EkspertizaCameraBridge-1.1.0-win-x64.zip` | 58.201.043 | `36bffb0c79fe56c9e9e79bda18c7401e6fef33540196f33a624b75f7e556604f` |
| 5 | `EkspertizaCamera-1.0.0-debug-installable.apk` | 17.011.278 | `80ac6d8b60438c28e40f082088a6a9602b008a6c4e58cef964daff5653b726fc` |
| 6 | `EkspertizaCamera-1.0.0-release-unsigned.apk` | 12.904.658 | `acbd8b008800b895ef14612d79022cfee493b19c1ffdfe7b4e9bb804248ef761` |
| 7 | `FINAL-CAMERA-REPORT.md` | 34.685 | `f603f446c5169ce388ffdde86189cc324e205ef6fb52d87ed926f4ebfa7555ef` |
| 8 | `latest.json` | 769 | `2c686f2ed185b45062729b3620274b357ee685cd463f698a2273e5ff4367aa1c` |
| 9 | `latest.json.sig` | 513 | `5fbaf76774c269b78305c26a8ac234535b88a55f456e03b1f0bb500ef923d00f` |
| 10 | `README-RELEASE.txt` | 1.318 | `381adce30f53257d9d3b24f5356004da57d1e5ace4bb90e442c3aa70c23dcbf6` |
| 11 | `release-info.json` | 332 | `d87f0e9e4fb2fbe00e3b1ff19a8dd544fc5eeff704e77e6712cddd739621a9f5` |
| 12 | `SHA256SUMS.txt` | 1.329 | `492a9e9b7d1b0416355f46501918a6e53ea78b4dd684dc921e8ed789b25a2ad4` |
| 13 | `SIGNING-README.txt` | 2.605 | `1e163e098e3b06633e9d55666577c04c99250303e904617722b2a894fc9bedb3` |
| 14 | `sign-release-apk.ps1` | 3.310 | `f8ed7e0d21b10104094d41aa212b6bf8f766cc4a328a44bcdd507ac9f3752e55` |
| 15 | `UPUTSTVO-ZA-INSTALACIJU.txt` | 7.668 | `ecc1939563fd53d14c463a899359c899db08677a49b76dbc21edcf20023c6972` |

## 5. Verifikacija sadržaja, potpisa i manifesta

- **Release page:** HTTP 200 na `https://github.com/vlacar46/ekspertiza/releases/tag/v5.3.0`;
  stranica sadrži naslov `Ekspertiza v5.3.0`.
- **Tag / commit:** GitHub git ref tag `v5.3.0` → tag objekat → commit
  `13756384cee29740e61e459259c6d8c7c6a613d2`.
- **Verzija:** `latest.json` i ZIP `version.json` = `5.3.0`; `releaseId` =
  `2026.12.25-backup1`; `latest.json.package.filename` = `Ekspertiza-5.3.0.zip`;
  `url` = `https://github.com/vlacar46/ekspertiza/releases/download/v5.3.0/Ekspertiza-5.3.0.zip`.
- **ZIP:** 87 produkcijskih fajlova, identično `collectAppFiles` iz clean checkout-a
  (`1375638…`), bez `tests/`, `launcher/`, `dist/`, dotfiles, privatnih fajlova ili backup arhiva;
  `Ekspertiza-5.3.0.zip` SHA-256 odgovara `latest.json` i `release-info.json`.
- **Potpis:** skinuti `latest.json` (769 B) i `latest.json.sig` (513 B); `verifyManifestBytes`
  vraća `true` i sa javnim ključem ugrađenim u `TrustedPublicKey.cs` i sa produkcijskim
  `release-public-key.pem`; izmenjen manifest vraća `false`; hash `.sig` fajla odgovara
  lokalnom `5fbaf767…d00f`.
- **Svi asseti:** GitHub API `state=uploaded` za svih 15; `digest=sha256:<hash>` prisutan i
  odgovara lokalnom SHA-256 za svih 15; preuzimanje sa `browser_download_url` ponovo dalo isti
  SHA-256 i veličinu za svih 15. Ukupno 94/94 provere u post-release skripti.
- **Release notes:** body na GitHub-u identičan pripremljenim notes (trim compare, 4.333 znaka).

## 6. Prethodni release v5.2.0

- Pre objave snimljen je GitHub API snapshot release-a `v5.2.0` (ID, tag, ime, body,
  published metadata i 15 asseta: ID, naziv, veličina, state, `updated_at`, `digest`, URL).
- Posle objave ponovo je učitan `v5.2.0` i poređen je sa snapshot-om: **identičan** (15/15
  asseta, svi ID-jevi/veličine/`updated_at`/digest-i/body nepromenjeni).
- Postojeći assety `v5.2.0` nisu menjani niti zamenjeni; novi release je zaseban tag `v5.3.0`.

## 7. Bezbednost i podaci

- Objavljeni artefakti su provereni pre upload-a: nema privatnih ključeva, tokena, lokalnih
  konfiguracija, baza, logova, customer podataka ni test backup arhiva.
- Produkcijski privatni ključ nije napuštao svoju lokaciju van repozitorijuma, nije bio u
  artefaktima, logovima ni u release-u.
- Instalacija nove verzije nije izvršena; `Ekspertiza-Install`, postojeća aplikacija, korisnički
  podaci i produkcijski Camera Bridge nisu dirani. Instalateri nisu komercijalno Authenticode
  potpisani; integritet se proverava SHA-256 vrednostima iz `SHA256SUMS.txt`.
- `main` grana na GitHub-u ostaje na prethodnom release commitu
  `75fc578b3a44dc55b103194c0843d56d3d9b4406`; objavljen je samo tag `v5.3.0`.

## 8. Konačni status

**RELEASED — uspešno objavljeno i verifikovano.**

- Release URL: <https://github.com/vlacar46/ekspertiza/releases/tag/v5.3.0>
- Tag: `v5.3.0` → `13756384cee29740e61e459259c6d8c7c6a613d2`
- Artefakti: **15/15** objavljeno, preuzeto i SHA-256 verifikovano
- Potpis manifesta: **validan** (ugrađeni i produkcijski javni ključ)
- v5.2.0: **netaknut**
- Finalni objedinjeni izveštaj: `EKSPERTIZA-FINAL-RELEASE-REPORT.md` (ažuriran na `RELEASED`)
