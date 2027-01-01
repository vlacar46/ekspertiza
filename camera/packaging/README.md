# Camera packaging sources

These sources build the local Windows installers and archive/Android release outputs. They are
kept outside the application runtime and must not contain private keys, local configuration or
customer/test data.

| File | Purpose |
|---|---|
| `build-release.ps1` | Builds launcher and self-contained Bridge, prepares a clean staging copy, compiles both Inno Setup installers, creates Bridge/app ZIPs and a SHA-256 manifest. Refuses to overwrite existing staging/output directories. |
| `prepare-staging.mjs` | Collects the allowlisted production web app files, launcher/WebView2 files, Bridge publish output and packaging sources into staging. |
| `Ekspertiza-5.4.1.iss` | Inno Setup 7.1.1 script for the combined per-user installer (Ekspertiza + Bridge; optional HKCU Run autostart and Desktop shortcut). |
| `EkspertizaCameraBridge-1.1.0.iss` | Inno Setup script for the standalone Bridge installer. |
| `test-installers.ps1` | Safely tests install/autostart/repair/uninstall using temporary test-AppId copies; never runs the production AppId installers or touches existing user data. |
| `sign-release-apk.ps1`, `SIGNING-README.txt` | Signs an unsigned Android release APK with a user-provided production keystore kept outside the repository. |
| `UPUTSTVO-ZA-INSTALACIJU.txt`, `README-RELEASE.txt` | User installation, pairing, upgrade, uninstall and security instructions. |

## Requirements

- Windows 10 22H2 x64 (build 19045)+ or Windows 11 x64
- .NET 10 SDK (tested 10.0.405); Inno Setup 7.1.1 x64 (`ISCC.exe` under `%LOCALAPPDATA%\Programs\Inno Setup 7`)
- Node.js (tested v26.15.0)
- For Android artifacts: JDK 17+ and Android SDK platform/build-tools 35.0.0. APKs are not built by `build-release.ps1`; build them first with `camera/android/gradlew.bat assembleDebug assembleRelease --no-daemon`. The release script reads `android/app/build/outputs/apk/debug/app-debug.apk` and `android/app/build/outputs/apk/release/app-release-unsigned.apk`; if those files are absent it fails rather than using any local artifact folder.

## Usage

Run from the repository root (defaults are repository-relative; output/staging default to new
directories under `%TEMP%` and can be redirected with parameters):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File camera\packaging\build-release.ps1 `
  -StageDir "<new-staging-dir-outside-repo>" `
  -OutDir "<new-release-output-dir-outside-repo>"
```

The script builds `launcher/bin/EkspertizaLauncher.exe` (tracked build artifact in this repo's
existing convention), publishes Bridge from `camera/bridge`, compiles both installers from a
clean staging copy, copies the synthetic Android release/debug APKs to the release output and
writes `SHA256SUMS.txt`. It does not publish to GitHub, does not run installed applications and
does not touch `%LOCALAPPDATA%\EkspertizaLauncher`, `%LOCALAPPDATA%\EkspertizaCameraBridgePoC`
or any existing installation.

Release packages, signing keys and updater metadata (`latest.json`, `latest.json.sig`,
`release-info.json`) are release assets built from a clean approved checkpoint using the
repository's release policy; they are never committed to Git. The production installer/signing
keys are not part of this tree. Before creating production packages, sanitize/check any local
paths in generated reports and never copy `camera/artifacts/` into a package.
