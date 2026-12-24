# Phase 3 — Windows launcher, secure updates, keyboard shortcuts

Scope completed: Windows launcher (`launcher/`), signed static-feed updater with staging/rollback/recovery, authoritative
`version.json`, keyboard shortcuts (`ui/shortcuts.js`), tests and release tooling. No UI redesign, no business-logic/
document-generator/database-schema changes. `x.bat` is preserved unchanged for transition/testing.

## Startup and storage audit (before Phase 3)

- Existing production startup: `x.bat` starts `python -m http.server 8080` in the project root and opens
  `http://127.0.0.1:8080/`. `x.bat bench` opens `http://localhost:8080/tests/bench/benchmark.html` (isolated origin).
- The app is served over HTTP from loopback, not `file://`. IndexedDB `ekspertiza-v5` (version 1, stores `podaci`,
  `fotografije`, `rezervne_kopije`) is scoped to origin `http://127.0.0.1:8080`; `x.bat bench` intentionally uses
  `localhost` for a separate origin.
- Service worker `sw.js` caches app assets + CDN libraries for offline use (cache `ekspertiza-v60-20261224-phase3`
  after Phase 3; version.json included).
- **Origin is never changed by the launcher**: it binds exclusively to `127.0.0.1:8080`. Changing scheme/host/port would
  make existing browser IndexedDB inaccessible; therefore port conflicts fail with a clear error instead of silently
  choosing another port. Existing `x.bat` server at the same origin is detected and reused (no duplicate server).

## Launcher architecture (`launcher/`)

| File | Purpose |
| --- | --- |
| `EkspertizaLauncher.exe` (`bin/`) | Compiled C# WinForms launcher (`.NET Framework 4.x`, built-in Windows compiler, ~100 KB) |
| `Program.cs` | CLI modes + startup/mutex/port resolution + GUI entry |
| `LauncherApp.cs` | WinForms UI: installed/available version, status, last check, notes, buttons Open/Check/Download+Install/Postpone/Rollback, periodic checks, background download, confirm before install, safe server stop/restart; does not open browser automatically |
| `DesktopShortcut.cs` | First-start creation of `%Desktop%\Ekspertiza.lnk` via Windows Script Host `WScript.Shell`; saves to a unique temporary `.lnk` in the same Desktop folder and publishes with non-overwriting `File.Move`; leaves existing shortcut untouched, resolves icon as `<exeDir>\app\icon.ico` first then development project-root `icon.ico` (nearest ancestor with `index.html`), warns if both are missing, logs failures without blocking startup, cleans temp files in `finally` |
| `HttpStaticServer.cs` | Minimal loopback-only static HTTP server (TcpListener on `127.0.0.1`, no admin/URL-ACL), MIME types, path traversal guard, GET/HEAD only |
| `LauncherCore.cs` | TLS/hash/files/HTTP helpers, `RSACryptoServiceProvider` manifest signature verification, logger |
| `UpdateService.cs` | Version check, staging/download/verification, ZIP validation/extraction, atomic install/rollback/recovery |
| `Models.cs`, `MiniJson.cs` | Dependency-free JSON parser/writer, semver compare, manifest/config validation |
| `TrustedPublicKey.cs` | Embedded production RSA-3072 public key XML (private key kept outside repository) |
| `build.ps1` | Rebuilds exe with `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` (no SDK/NuGet) |
| `release.mjs`, `release-lib.mjs` | Release ZIP builder (deterministic deflate ZIP, production-only files) + RSA PKCS#1 v1.5 SHA-256 signing of exact `latest.json` bytes |
| `keygen.mjs` | Generates RSA release keypair outside repository; optional public key C# output |
| `launcher.config.example.json` | Example config (`UpdateManifestUrl`, port, intervals, optional key override; `AutoOpenBrowser: false`, legacy `true` ignored) |

Technology/dependencies: C#/.NET Framework built-ins (`System`, `System.Core`, `System.Windows.Forms`, `System.Drawing`,
`System.IO.Compression`, `System.IO.Compression.FileSystem`) + Node.js built-ins for release tooling/tests. No Electron,
no npm packages, no paid services, no server/backend. True self-contained single-file .NET publish was not practical in this
environment because no .NET SDK was installed (only built-in csc/.NET Framework runtime); the exe requires only the standard
Windows 10/11 .NET Framework 4.x runtime (no manual runtime install by user). A source `.cs` build script is provided.

Launcher modes:
- No args (GUI): starts server on `127.0.0.1:8080`, does NOT open a browser automatically (browser is opened only via
  the explicit "Otvori aplikaciju" button), creates `Ekspertiza.lnk` on the actual Windows Desktop known folder if
  missing (existing shortcut left untouched; failures logged without blocking startup), checks updates in background,
  downloads/verifies in background, notifies ready, allows postpone/install/rollback.
- `--serve` (headless static server; used by tests/automation; keeps running until killed)
- `--check-update [--download]` (verifies signed manifest; optional stage/download)
- `--install-update` (check → download → verify → backup → stage → swap → verify → start/health-check → active; rollback on failure)
- `--rollback` (restore latest pre-update backup for this app root)
- `--status` (installed version, launcher/port state; also recovers interrupted installation)
- Common options: `--root <app folder>`, `--state <state folder>`, `--config <json>`, `--port <n>` (default 8080),
  `--manifest-url`, `--public-key`, `--allow-downgrade`, `--simulate-failure <phase>`, `--simulate-crash <phase>`,
  `--desktop-dir <folder>`, `--no-desktop-shortcut`, `--browser-probe <file>`, `--shortcut-test-delay-ms <n>`
  (test hooks), `--result <json>` (machine-readable result).
- `AutoOpenBrowser` is deprecated/ignored: the example/default is `false`, and an older config with `true` logs a
  warning and still does not open a browser automatically on startup, install completion or rollback.
- Default layout: exe directory contains `app/` (web application files) and `launcher.config.json`; state defaults to
  `%LOCALAPPDATA%\EkspertizaLauncher` (logs/updates/backups; writable without admin). Development fallback: if no `app/`
  directory exists but exe directory contains `index.html`, that folder is served (`--root` overrides for tests).

## Version management

- Authoritative version: root `version.json` (`schema`, `app:"ekspertiza"`, `version` semver, `releaseId`,
  `releaseDate`, optional `notes`). No duplicate app version in launcher/config; installed version is read from
  `<appRoot>/version.json`; release tool copies/validates it; package verification requires package `version.json` to
  equal signed manifest `version`.
- Current version: **5.1.0** (`releaseId` `2026.12.24-phase3.2`, `releaseDate` `2026-12-24`).
- Update manifest (`latest.json`, signed) schema:
  `{schema:1, app:"ekspertiza", version, releaseId, releaseDate, notes, package:{url, filename, size, sha256}}`.
- Semver comparison: newer only installs updates; equal is "up-to-date"; older is rejected unless explicit
  `--allow-downgrade`/`--allow-rollback` (manual rollback command is separate explicit authorization).

## Update source and privacy

- Static HTTPS/HTTP feed configurable by `launcher.config.json` `UpdateManifestUrl` (e.g. GitHub Releases
  `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`). No backend/database required.
- Launcher performs only GET requests for `latest.json`, `latest.json.sig`, and the signed package URL. It never opens
  browser profiles, IndexedDB, `data/`, customer records, photos or backups and contains no API keys/passwords/signing
  secrets. Verified by automated request-log test (only those paths, GET, no query data).

## Release signing and cryptographic verification

- Production signing keypair generated outside the repository at
  `C:\Users\Mihic\Desktop\ekspertiza-phase3-keys\` (`release-private-key.pem`, `release-public-key.pem`).
  **Private key must be backed up offline, kept secret, and never copied into the project/repository/package.**
  Only public key (`launcher/TrustedPublicKey.cs`) is embedded in launcher. `launcher/keygen.mjs` can generate a
  replacement keypair outside repo.
- Signature: detached `latest.json.sig` (base64 RSA PKCS#1 v1.5 SHA-256 over exact `latest.json` bytes), verified with
  .NET `RSACryptoServiceProvider.VerifyData` before parsing; trusted public key comes from embedded XML or config
  `TrustedPublicKeyPath` (test/custom keys). Invalid signature → `signature-invalid`, no download/install.
- Package: downloaded to staging `.part` streamed through SHA-256; exact size + SHA-256 must match signed manifest;
  otherwise stage deleted and app untouched (`sha256-mismatch`/`size-mismatch`/`download-failed`).
- ZIP validation before extraction: relative paths only, rejects `.`/`..`/absolute/drive/backslash/NUL, rejects entries
  starting with dot, rejects `tests/`, `launcher/`, `launcher-state/`, `dist/`, `__MACOSX/`, rejects duplicate paths,
  allows only static web extensions (html/htm/css/js/json/png/jpg/jpeg/gif/svg/ico/ttf/woff/woff2/txt/md), limits entries
  (5,000)/entry size (120 MB)/total uncompressed (500 MB); extracts manually with canonical-path containment check,
  then requires critical files (`index.html`, `version.json`, `js/app.js`, `js/storage.js`, `sw.js`, `style.css`),
  validates `version.json` version equals manifest, and verifies every local `src`/`href` referenced by `index.html`
  exists in package. Never executes anything from package.

## Installation, rollback and recovery

State directory `.../updates/`: `staging/<version>/`, `backups/<timestamp>-v<version>-<id>/{files,backup-meta.json}`,
`install-progress.json`, `last-install.json`, `last-check.json`; logs in `logs/launcher.log` (no customer data).

Sequence (`UpdateService.InstallStaged`):
1. Verify manifest signature + staged SHA-256/version/critical files again; refuse older without explicit
   `--allow-downgrade`; refuse equal (`already-installed`); refuse source-root-like app folder (`unsafe-app-root` when
   `tests/`/`x.bat`/launcher exe present); require port free (close app/server first).
2. Check free disk space (app backup+swap and state backup; configurable reserve `MinFreeSpaceReserveBytes`).
3. Create verified backup of current app root + metadata (`kind`, `version`, source path) before touching files.
4. Copy verified staged files to sibling temp dir on same volume; verify; write progress phase `staged`.
5. `Directory.Move(appRoot, oldDir)` → phase `old-moved`.
6. `Directory.Move(newDir, appRoot)` → phase `new-moved`.
7. Verify critical files/version → phase `verified`.
8. Health check (HTTP GET `/index.html` + `/version.json` from new version on port 8080; CLI temp server; GUI keeps
   server running). Failure triggers automatic rollback.
9. Finalize: delete old temp dir, write `last-install.json`, remove progress, prune backups to latest 3; staged temp
   removed; previous backup retained.
On any failure after swap: old dir restored (or backup copy if old dir missing); logs + error result
(`install-failed`, message "... Prethodna verzija je vraćena."); app otherwise untouched.
Crash/interruption recovery (on next launcher start/status/install/rollback): reads `install-progress.json`:
- `staged` → delete new sibling dir; app untouched;
- `old-moved` → restore old dir to app root; delete new dir (rollback);
- `new-moved`/`verified` → if app root passes version/critical verification, complete (delete old dir, mark
  `last-install.json result=recovered-completed`), otherwise rollback from old dir/backup;
- last-resort: if app root missing and `.ekspertiza-old-*` sibling exists with `index.html`, restore newest.
`--rollback`: finds newest backup for this app root, swaps it back safely (current moved aside, restore, verify, delete
temp), logs `rolled-back`. `--simulate-crash`/`--simulate-failure` test hooks were used to verify all phases.

## User data protection

- Updates replace only the dedicated `app/` directory files; they never access browser profile, IndexedDB, service
  worker caches, `%LOCALAPPDATA%` browser data, or any state outside launcher state. Origin/port stay
  `http://127.0.0.1:8080`. Automatic browser test created an order, signature, settings, photos and backup in
  IndexedDB, ran real install 5.0.0 → 5.1.0 with launcher, restarted and reloaded: origin, DB schema
  (`ekspertiza-v5`, version 1, 3 stores), order, signature, settings, photos and backup snapshot all remained intact.
- Normal update never asks user to restore backup. Backups in `state/updates/backups` are only for upgrade rollback.

## Keyboard shortcuts

Implemented in `ui/shortcuts.js`; reference table in `tests/docs/KEYBOARD-SHORTCUTS.md`, tooltips updated in
`index.html`. Existing Ctrl+S, Ctrl+E, Ctrl+Shift+P, Esc/Enter behavior preserved. New: Ctrl+Alt+N new order,
Ctrl+Alt+F / `/` focus dashboard search, Ctrl+Alt+H history, Ctrl+Alt+D dashboard, Ctrl+Alt+O settings, Ctrl+Alt+1..6 form
sections; ignored in editable fields/open dialogs/repeat; Esc explicitly closes active non-mandatory dialog without
falling through to dashboard; setup wizard Esc-protected.

## Creating and publishing the first release

1. Bump `version.json` (`version`, `releaseId`, `releaseDate`, `notes`) in the project root; run tests.
2. Rebuild launcher if `TrustedPublicKey.cs`/launcher changed: `powershell -File launcher/build.ps1`.
3. Build signed release (private key outside repo):
   ```powershell
   node launcher/release.mjs `
     --key "C:\Users\Mihic\Desktop\ekspertiza-phase3-keys\release-private-key.pem" `
     --base-url "https://github.com/<OWNER>/<REPO>/releases/download/v5.0.0" `
     --out "dist\releases\5.0.0"
   ```
   Produces `Ekspertiza-5.0.0.zip`, `latest.json`, `latest.json.sig`, `release-info.json`.
4. Create/publish GitHub Release tag `v5.0.0` containing all three files (ZIP, latest.json, latest.json.sig).
5. Set `launcher.config.json` next to `EkspertizaLauncher.exe`:
   `UpdateManifestUrl` = `https://github.com/<OWNER>/<REPO>/releases/latest/download/latest.json` (or
   `.../releases/download/vX.Y.Z/latest.json`), `Port`: 8080, `StateDir` optional. For future releases use a new
   `version.json`, new `--base-url .../download/vX.Y.Z`, upload package + latest.json + latest.json.sig together.
6. Never upload the private key. Keep backups of the key and release assets.

## Clean Windows computer installation procedure (manual)

1. Copy `EkspertizaLauncher.exe` + a real `launcher.config.json` into a user-writable folder (e.g.
   `C:\Users\<user>\Ekspertiza\`); create `app\` next to it and extract `Ekspertiza-5.1.0.zip` into `app\`.
   Close any old `x.bat`/Python server first (port 8080 must be free). No admin rights needed; only built-in
   .NET Framework 4.8 (present on Windows 10/11) is required.
2. Double-click `EkspertizaLauncher.exe`: GUI shows installed version 5.1.0 and starts the local server on
   `http://127.0.0.1:8080/`; no browser is opened automatically. On first run the actual Windows Desktop folder
   (`DesktopDirectory`, including redirected OneDrive Desktop) gets `Ekspertiza.lnk` targeting the running exe with
   working directory = exe folder and icon `app\icon.ico`; if `Ekspertiza.lnk` already exists it is left untouched.
   Click "Otvori aplikaciju" (or open `http://127.0.0.1:8080/` manually) and verify existing data on that origin; if
   migrating from `x.bat`, it is the same origin (close `x.bat` first). An older config with `AutoOpenBrowser: true`
   must still not open a browser automatically.
3. With internet + configured feed: GUI checks updates; if newer signed release exists, status shows available version,
   downloads in background, reports ready; click "Preuzmi i instaliraj" (or postpone). For install, save work/close
   other app tabs, confirm; launcher stops server, swaps files, health-checks, restarts server (no browser auto-open;
   click "Otvori aplikaciju" or refresh old tab).
4. Offline check: disconnect internet (or leave feed unreachable) and start launcher — old installed version starts
   locally; same IndexedDB data remains.
5. Rollback: stop launcher; run `EkspertizaLauncher.exe --rollback --result rollback.json` from that folder (or use
   GUI button) to restore previous backup.

**Second physical computer test status:** NOT performed — this environment has one machine and no clean second Windows
PC was available. The procedure above is reproducible; automated tests on this machine cover launcher, updater,
crypto, rollback/recovery and real-browser IndexedDB preservation. Do not treat second-computer verification as done
until actually executed there.

## Tests executed (Phase 3 final)

- `tests/phase3/launcher.test.mjs` — 13 tests: stable origin/duplicate/port conflict/startup failure; no-update,
  stage (postponed), install, offline start, rollback; security invalid signature/SHA/corrupt ZIP/path traversal/
  insufficient space; failed install rollback + interrupted `old-moved` rollback recovery + `new-moved` roll-forward
  recovery + rollback; interrupted download + privacy request log; real browser IndexedDB/order/signature/settings/
  photos/backup preservation across 5.0.0 → 5.1.0 update; launcher UX shortcut tests (created from copied running
  exe with dynamic target/working dir/icon, existing unrelated shortcut left byte-identical, creation failure logged
  while server stays up); GUI startup with legacy `AutoOpenBrowser=true` starts server, creates shortcut and does not
  invoke browser (`--browser-probe`); example config has `AutoOpenBrowser: false`; Phase 3.1 atomic shortcut tests
  (missing icon warning still creates shortcut; failed final move preserves blocker and cleans temp; failed temp save
  logs without final; two concurrent creations with `--shortcut-test-delay-ms` produce one final and no temp files;
  oversized declared package rejected before download; streamed data over `MaxPackageBytes` aborted and cleaned;
  Phase 3.2 icon priority — `app\icon.ico` wins when both exist, development root `icon.ico` fallback when app icon
  absent, both missing warns and still creates shortcut/starts server). **All passed.**
- `tests/phase3/shortcuts.test.mjs` — 5 tests: dashboard shortcuts/dialog handling/repeat; Escape closes dialogs
  (setup protected); new order confirm/dashboard/form; input/textarea/contenteditable protection, sections,
  dashboard/search, existing Ctrl+S once; tooltips. **All passed.**
- `tests/phase3/release.test.mjs` — 2 tests: release ZIP/signature/verify/production-only contents; key-inside-repo
  refusal. **All passed.**
- Existing characterization 01–06 (30) + Phase 2 tests (9) rerun after Phase 3 changes: **39 passed.**
- `node tests/golden/capture.mjs --verify`: **16 outputs match** (12 byte-exact, 4 canonicalized).
- Fixture determinism check: passed (small/1000/6000/10000 hashes unchanged).
- Offline SW startup/reload/order-save check after updating `sw.js` cache (`ekspertiza-v60-20261224-phase3`,
  `ui/shortcuts.js`, `version.json` added): passed.
- GUI smoke: actual `EkspertizaLauncher.exe` launched in GUI mode (no mode flag) in a temp layout; GUI server listened
  on 8080, HTTP 200 for `index.html`, missing desktop shortcut created in the temp Desktop folder, no browser invocation
  (`--browser-probe` stayed absent), legacy `AutoOpenBrowser=true` warning logged. GUI interactive button clicks/install/
  postpone flows were NOT driven by OS UI automation; core install/postpone semantics covered via CLI/unit tests. Manual
  GUI checklist remains for manual test.

## Known limitations / remaining work

- Second-computer test pending; GUI button-level automation not automated (manual/possible future UI automation).
- Launcher targets built-in .NET Framework 4.8 rather than self-contained .NET SDK single-file exe (SDK absent here).
  Windows 10/11 ship .NET Framework 4.8; machines with broken/disabled Framework will fail to start exe.
- Update manifest/package URL uses http(s); HTTPS strongly recommended for GitHub; signature+hash provide integrity
  authentication regardless of transport. No certificate pinning/replay prevention beyond version comparison (older
  manifests rejected unless explicit `--allow-downgrade`).
- Only one signed manifest/package is installed at a time; two concurrent app/browser tabs are expected to be closed
  for update install (GUI warns; HTTP server stops during swap; open old tab must reload F5 to load new version).
- Version 5.1.0 fixture used by tests is synthetic; real first release should use version.json/current production files
  and private key outside repo. Private production key stored outside repo at the path above — losing it prevents
  updates until public key/launcher is replaced.
- Static server serves files under app root only; no directory listing/range/caching headers beyond no-cache; adequate
  for local app.
- `x.bat` intentionally preserved; users must not run x.bat simultaneously with launcher on port 8080 (launcher detects
  an existing app server and does not start a duplicate; it does not open a browser automatically and cannot update
  while an external server holds files/port).
- Desktop shortcut is created only if missing and is never updated/replaced afterwards (by design); moving the
  launcher folder later requires manually deleting/recreating the shortcut. Shortcut creation uses Windows Script Host
  `WScript.Shell`; if it fails (e.g. WSH disabled/policy or Desktop unavailable) the error is logged and the server
  still starts.
