// Builds a clean release staging copy of the Ekspertiza web app + launcher glue and verifies it.
// Usage: node prepare-staging.mjs --work <work repo> --staging <new staging dir> --version <version>
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

function arg(name, def = null) {
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--' + name) return a[i + 1] ?? def;
    if (a[i].startsWith('--' + name + '=')) return a[i].slice(name.length + 3);
  }
  return def;
}

const work = path.resolve(arg('work'));
const staging = path.resolve(arg('staging'));
const bridgePublish = arg('bridge') ? path.resolve(arg('bridge')) : null;
const packDir = path.dirname(fileURLToPath(import.meta.url));
if (!arg('work') || !arg('staging')) { console.error('Usage: node prepare-staging.mjs --work <dir> --staging <new dir> [--bridge <published bridge dir>]'); process.exit(1); }
if (fs.existsSync(staging)) { console.error('Refusing to reuse existing staging directory: ' + staging); process.exit(1); }

const releaseLib = await import(pathToFileURL(path.join(work, 'launcher', 'release-lib.mjs')).href);
const version = releaseLib.readVersion(work);
const files = releaseLib.collectAppFiles(work);

const appOut = path.join(staging, 'Ekspertiza', 'app');
const bridgeOut = path.join(staging, 'Bridge');
const assetsOut = path.join(staging, 'assets');
await fsp.mkdir(appOut, { recursive: true });
await fsp.mkdir(bridgeOut, { recursive: true });
await fsp.mkdir(assetsOut, { recursive: true });

for (const f of files) {
  const dest = path.join(appOut, f.name.split('/').join(path.sep));
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.writeFile(dest, f.data);
}

// Launcher EXE + WebView2 SDK files + public launcher config (no secrets, no state).
const launcherOut = path.join(staging, 'Ekspertiza');
const launcherFiles = [
  [path.join(work, 'launcher', 'bin', 'EkspertizaLauncher.exe'), 'EkspertizaLauncher.exe'],
  [path.join(work, 'launcher', 'bin', 'EkspertizaLauncher.exe.config'), 'EkspertizaLauncher.exe.config'],
  [path.join(work, 'launcher', 'lib', 'webview2', 'Microsoft.Web.WebView2.Core.dll'), 'Microsoft.Web.WebView2.Core.dll'],
  [path.join(work, 'launcher', 'lib', 'webview2', 'Microsoft.Web.WebView2.WinForms.dll'), 'Microsoft.Web.WebView2.WinForms.dll'],
  [path.join(work, 'launcher', 'lib', 'webview2', 'WebView2Loader.dll'), 'WebView2Loader.dll'],
  [path.join(work, 'launcher', 'lib', 'webview2', 'LICENSE.txt'), 'LICENSE.txt'],
  [path.join(work, 'launcher', 'lib', 'webview2', 'NOTICE.txt'), 'NOTICE.txt'],
];
for (const [src, name] of launcherFiles) {
  if (!fs.existsSync(src)) throw new Error('Missing launcher input: ' + src);
  await fsp.copyFile(src, path.join(launcherOut, name));
}
const publicConfig = {
  UpdateManifestUrl: 'https://github.com/vlacar46/ekspertiza/releases/latest/download/latest.json',
  CheckIntervalHours: 6,
  Port: 8080,
  TrustedPublicKeyPath: '',
  MinFreeSpaceReserveBytes: 268435456,
  MaxPackageBytes: 209715200,
  HttpTimeoutSeconds: 30,
  AutoDownloadUpdates: true,
  AutoOpenBrowser: false,
  StateDir: '',
  BridgeUrl: 'http://127.0.0.1:8444',
  BridgeDataDir: '',
  BackupDirectory: '',
  AutoBackup: true,
  BackupKeep: 30,
  BackupIncludePhotos: true,
  BackupAutoRotate: true,
  ArchiveV54: true,
};
await fsp.writeFile(path.join(launcherOut, 'launcher.config.json'), JSON.stringify(publicConfig, null, 2) + '\n', 'utf8');

const info = `EKSPERTIZA ${version.version} + EKSPERTIZA CAMERA BRIDGE — INFORMACIJE O INSTALACIJI
=====================================================================

Verzija Ekspertize: ${version.version}
Release ID:          ${version.releaseId}
Datum izdanja:       ${version.releaseDate}
Web aplikacija:      ${files.length} produkcijskih fajlova (folder app\\)
Bridge:              EkspertizaCameraBridge 1.1.0 (self-contained Windows x64)

STA SE INSTALIRA
----------------
- Ekspertiza ${version.version} (launcher, WebView2 SDK DLL-ovi, app\\ web aplikacija)
- Ekspertiza Camera Bridge 1.1.0 (Windows tray/GUI aplikacija, self-contained; ne trazi .NET runtime)
- Produkcijski launcher.config.json (bez tajni; javna update adresa + lokalni Bridge URL)
- Precice u Start meniju za Ekspertizu i Ekspertiza Camera Bridge
- Opciono: precica na Desktopu i automatsko pokretanje Bridge-a pri prijavi korisnika (HKCU Run)

AUTOMATSKI BACKUP I ARHIVA (v5.4 .ekpz)
----------------------------------------
- Launcher v5.4 pravi komprimovane .ekpz backup-e po kategorijama: dnevni (bez fotografija, cuva se 30),
  nedeljni sa fotografijama (4), mesecni (12), godisnji (5 godina/expiry), rucni i safety (bez automatske rotacije).
- ARHIVA cuva zatvorene naloge starijih godina u <backupDir>\\Archives\\<YYYY>\\Ekspertiza-archive-YYYY[-pNN].ekpz;
  prvi rollover trazi pregled i potvrdu, kasniji se rade automatski; arhiva je immutable.
- Vracanje radi za legacy v5 JSON i .ekpz (ceo backup, jedan nalog ili MERGE godisnje arhive) uz obaveznu
  sigurnosnu kopiju; konflikti se podrazumevano preskacu uz eksplicitnu potvrdu za zamenu.
- EXPIRED arhive se nikada ne brisu automatski; dostupni su izvoz kopije i eksplicitno brisanje uz potvrdu i audit.
- Podrazumevani folder: %LOCALAPPDATA%\\EkspertizaBackups; podesava se u launcher-u.
- Bez launcher-a (x.bat/offline) i dalje radi legacy in-page v5 JSON izvoz/uvoz.

PODRAZUMEVANE LOKACIJE
----------------------
Programi:        %LOCALAPPDATA%\\Programs\\Ekspertiza
Bridge:          %LOCALAPPDATA%\\Programs\\Ekspertiza\\Bridge
Ekspertiza podaci: %LOCALAPPDATA%\\EkspertizaLauncher (ukljucujuci WebView2 profil)
Bridge podaci:   %LOCALAPPDATA%\\EkspertizaCameraBridgePoC (fotografije, state.json, adapter.token, sertifikat)

Instalacija je per-user (bez administratorskih prava). Korisnicki podaci se ne nalaze u
folderu programa i ne brisu se instalacijom, nadogradnjom niti deinstalacijom.

SISTEMSKI ZAHTEVI
-----------------
- Windows 10 22H2 x64 (build 19045) ili noviji, ili Windows 11 x64
- Microsoft .NET Framework 4.8 (za Ekspertizu launcher; proverava se pre instalacije)
- Microsoft Edge WebView2 Runtime (preporucen; ako nedostaje, launcher nudi instalaciju ili fallback)
- Najmanje 250 MB slobodnog prostora za instalaciju
- Bridge je self-contained i ne zahteva posebno instaliran .NET runtime

BEZBEDNOST I PODACI
-------------------
- Bridge LAN HTTPS/mTLS je na TCP 8443; loopback adapter API je samo na 127.0.0.1:8444 sa
  tokenom zasticenim Windows DPAPI (CurrentUser). LAN listener ne izlaze /adapter niti /admin.
- Ekspertiza /api/camera/* je loopback-only, sa jednokratnim tokenom po pokretanju launcher-a
  (u URL fragmentu, van logova) i Host/Origin proverama. Bridge ne pristupa IndexedDB bazi.
- Fotografija se upisuje u IndexedDB tek kroz stranicu Ekspertize; status "assigned" se salje telefonu
  tek nakon uspesnog upisa i ACK-a. Originalni JPEG i SHA-256 se cuvaju bez rekompresije.
- Deinstalacija uklanja samo programske fajlove, precice i svoj uninstall zapis. Korisnicke
  fotografije, IndexedDB, backup-i, Bridge originali, adapter.token i konfiguracija ostaju.
  Za brisanje podataka korisnik mora rucno obrisati data foldere (nema automatskog brisanja).

NADOGRADNJA
-----------
- Instalacija preko postojece Ekspertize (ukljucujuci 5.1.1) u isti folder zamenjuje programske
  fajlove; %LOCALAPPDATA%\\EkspertizaLauncher i %LOCALAPPDATA%\\EkspertizaCameraBridgePoC ostaju.
- Preporuceno je zatvoriti Ekspertizu i Bridge pre instalacije nove verzije.
- Postojece instalacije u drugim folderima (npr. Ekspertiza-Install) se ne diraju.
`;
await fsp.writeFile(path.join(assetsOut, 'APP-INFO.txt'), info, 'utf8');

const notices = `THIRD-PARTY NOTICES
===================

Microsoft Edge WebView2 SDK (Microsoft.Web.WebView2.Core.dll, Microsoft.Web.WebView2.WinForms.dll, WebView2Loader.dll)
  Copyright (c) Microsoft Corporation. Distributed under the Microsoft WebView2 SDK license
  (see LICENSE.txt and NOTICE.txt in the application folder).

.NET 10 runtime and ASP.NET Core (bundled inside self-contained EkspertizaCameraBridge.exe)
  Copyright (c) .NET Foundation and Contributors. Licensed under the MIT License.

QRCoder 1.6.0 (https://github.com/codebude/QRCoder)
  Copyright (c) Raffael Herrmann. Licensed under the MIT License.

System.Security.Cryptography.ProtectedData 10.0.0
  Copyright (c) .NET Foundation and Contributors. Licensed under the MIT License.

Lucide icons (SVG paths embedded in the Bridge UI)
  ISC License. Copyright (c) Lucide Contributors.

Ekspertiza and Ekspertiza Camera are local/offline applications. No cloud service, central server,
user accounts or organizations are used.
`;
await fsp.writeFile(path.join(assetsOut, 'THIRD-PARTY-LICENSES.txt'), notices, 'utf8');

// Copy packaging scripts/assets that installer compilation needs (compiled from the staging root).
for (const n of ['Ekspertiza-' + version.version + '.iss', 'EkspertizaCameraBridge-1.1.0.iss']) {
  await fsp.copyFile(path.join(packDir, n), path.join(staging, n));
}

// Self-contained Bridge publish output + public README (no data/state/tokens/certificates).
if (bridgePublish) {
  const bridgeFiles = [];
  async function walkBridge(dir, rel = '') {
    for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) await walkBridge(abs, r);
      else if (ent.isFile()) bridgeFiles.push({ abs, r });
    }
  }
  await walkBridge(bridgePublish);
  for (const f of bridgeFiles) {
    if (/\.(pdb|pfx|token|log)$/i.test(f.r) || /(^|\/)(state\.json|adapter\.token)$/i.test(f.r)) throw new Error('Unexpected file in Bridge publish: ' + f.r);
    const dest = path.join(bridgeOut, f.r.split('/').join(path.sep));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(f.abs, dest);
  }
  const srcAppIco = path.resolve(packDir, '..', 'bridge', 'EkspertizaCameraBridge', 'assets', 'app.ico');
  if (!fs.existsSync(srcAppIco)) throw new Error('Missing app.ico for installer icon: ' + srcAppIco);
  await fsp.mkdir(path.join(bridgeOut, 'assets'), { recursive: true });
  await fsp.copyFile(srcAppIco, path.join(bridgeOut, 'assets', 'app.ico'));
  const bridgeReadme = `Ekspertiza Camera Bridge 1.1.0 (Windows x64, self-contained single-file)
====================================================================

Pokretanje:
  EkspertizaCameraBridge.exe

Podrazumevani lokalni podaci (bez cloud-a):
  %LOCALAPPDATA%\\EkspertizaCameraBridgePoC

Portovi:
  LAN HTTPS + mTLS : 8443 (telefoni; privatne mreze)
  Loopback adapter : 8444 (samo 127.0.0.1 + X-Bridge-Adapter-Token)
  mDNS             : UDP 5353

Adapter token se cuva DPAPI-zasticen (CurrentUser) u adapter.token u data folderu.
Ekspertiza launcher cita isti token preko DPAPI-ja i komunicira sa Bridge-om isključivo
preko loopback adapter API-ja. Bridge ne pristupa IndexedDB bazi Ekspertize.

Mock adapter je razvojna opcija (--mock-adapter); u integrisanom izdanju podrazumevano
nije ukljucen. Originalne fotografije se cuvaju u data\\photos\\<deviceId>\\<photoId>.jpg
dok ih Ekspertiza ne potvrdi (ACK) i ostaju sacuvane i posle brisanja na telefonu.

Korisne CLI opcije:
  --data-dir <putanja>     drugi lokalni data folder
  --port <port>            LAN HTTPS port (podrazumevano 8443)
  --adapter-port <port>    loopback adapter port (podrazumevano 8444)
  --host <ip,ip>           eksplicitne adrese za LAN listener (npr. RNDIS + 127.0.0.1)
  --no-mdns                iskljuci mDNS
  --headless               bez GUI-ja (dijagnostika i testovi)
  --mock-adapter           ukljuci razvojni mock adapter (nije za produkciju)

Deinstalacija ne brise %LOCALAPPDATA%\\EkspertizaCameraBridgePoC (fotografije, state,
sertifikat, token). Za brisanje tih podataka potrebna je izricita korisnicka akcija.
`;
  await fsp.writeFile(path.join(bridgeOut, 'README.txt'), bridgeReadme, 'utf8');
}

// Deterministic app-only web ZIP (same allowlist as release builder; no tests/launcher/state).
const zipBuf = releaseLib.buildZipBuffer(files, version.releaseDate);
const zipName = `Ekspertiza-${version.version}.zip`;
await fsp.writeFile(path.join(staging, zipName), zipBuf);

// Manifest of staged files and safety checks.
const stagedFiles = [];
async function walk(dir, relBase = '') {
  for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    const rel = relBase ? relBase + '/' + ent.name : ent.name;
    if (ent.isDirectory()) await walk(abs, rel);
    else if (ent.isFile()) stagedFiles.push({ rel, abs, size: fs.statSync(abs).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex') });
  }
}
await walk(staging);
const forbidden = stagedFiles.filter((f) => /(^|\/)(launcher\.config\.json|state\.json|adapter\.token|.*\.(pfx|pem|key|p12|db|sqlite|sqlite3|ldb|log))$/i.test(f.rel) && !/^Ekspertiza\/launcher\.config\.json$/.test(f.rel));
if (forbidden.length) throw new Error('Forbidden files in staging: ' + forbidden.map((f) => f.rel).join(', '));
const appFilesOnDisk = [];
await (async function walkApp(dir, rel = '') {
  for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    const r = rel ? rel + '/' + ent.name : ent.name;
    if (ent.isDirectory()) await walkApp(abs, r); else if (ent.isFile()) appFilesOnDisk.push(r);
  }
})(appOut);
await fsp.writeFile(path.join(staging, 'STAGING-MANIFEST.json'), JSON.stringify({
  stagingVersion: version.version, releaseId: version.releaseId, releaseDate: version.releaseDate,
  appFileCount: files.length, appFilesOnDisk: appFilesOnDisk.length, zipName, zipSha256: releaseLib.sha256(zipBuf), zipSize: zipBuf.length,
  files: stagedFiles.map((f) => ({ path: f.rel, size: f.size, sha256: f.sha256 })),
}, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ staging, version: version.version, appFiles: files.length, zipName, zipSize: zipBuf.length, zipSha256: releaseLib.sha256(zipBuf), stagedFiles: stagedFiles.length }, null, 2));
