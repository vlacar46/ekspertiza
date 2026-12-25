# Ekspertiza Camera — source snapshot

This directory contains the reproducible source for the Camera components released with
Ekspertiza **v5.3.0** (releaseId `2026.12.25-backup1`); Camera components unchanged from v5.2.0 (originally released with `2026.12.25-camera1`):

| Component | Version | Location |
|---|---|---|
| Windows Bridge | **1.1.0** (self-contained Windows x64) | `camera/bridge/` |
| Android Ekspertiza Camera | **1.0.0** (`versionCode 2`, `com.ekspertizacamera.poc`) | `camera/android/` |
| Packaging and installers | 5.3.0 / 1.1.0 | `camera/packaging/` |
| Bridge and real-device test harnesses | — | `camera/tests/` |
| Synthetic test fixtures | — | `camera/testdata/` |

The Ekspertiza application source and launcher integration remain in the repository root.
`ui/camera.js`, `launcher/CameraIntegrationService.cs` and `/api/camera/*` implement the
Ekspertiza side of the loopback integration. The detailed development report is
[`../FINAL-CAMERA-REPORT.md`](../FINAL-CAMERA-REPORT.md); earlier Camera reports are under
[`docs/`](docs/).

## Quick verification from the repository root

Use the SDK versions documented in the component READMEs. No production keys, installed
application data or customer records are required for build and unit/integration tests.

```powershell
$dotnet = if (Test-Path "$env:USERPROFILE\.dotnet\dotnet.exe") { "$env:USERPROFILE\.dotnet\dotnet.exe" } else { "dotnet" }

# 1) Windows Bridge 1.1.0
& $dotnet build camera/bridge/EkspertizaCameraBridge/EkspertizaCameraBridge.csproj -c Release

# 2) Bridge tests (write only to git-ignored camera/artifacts and temp folders)
& $dotnet build camera/tests/Phase1BridgeTests/Phase1BridgeTests.csproj -c Release
& $dotnet build camera/tests/BridgeIntegrationTests/BridgeIntegrationTests.csproj -c Release
& $dotnet camera/tests/Phase1BridgeTests/bin/Release/net10.0/Phase1BridgeTests.dll
& $dotnet camera/tests/BridgeIntegrationTests/bin/Release/net10.0/BridgeIntegrationTests.dll

# 3) Android unit tests and release build (see camera/android/README.md for SDK/JDK env)
Push-Location camera/android
& .\gradlew.bat testDebugUnitTest lintDebug assembleDebug assembleRelease --no-daemon
Pop-Location

# 4) Ekspertiza launcher and web app tests
powershell -NoProfile -ExecutionPolicy Bypass -File launcher\build.ps1
node --test --test-concurrency=1 tests/characterization/*.test.mjs tests/phase2/*.test.mjs tests/phase3/*.test.mjs tests/phase4/*.test.mjs
```

Build outputs (`bin/`, `obj/`, `build/`, `.gradle/`, `artifacts/`, APK/ZIP files) are ignored by
[`camera/.gitignore`](.gitignore) and must not be committed. Release packages are built outside
the repository from a clean checkout; see [`packaging/README.md`](packaging/README.md).

## Security rules

- No private keys, keystores, certificates, DPAPI blobs, tokens, local configuration, logs,
  databases, customer data or real photos belong in this tree.
- Android `local.properties`, build outputs and APKs are excluded.
- The real-device test harness is parameterized through environment variables; its Phase 2
  bridge-data input and evidence output are local-only and ignored by Git.
- `testdata/test-photo-12mp.jpg`, `test-photo-13mp.jpg`, `test-photo-320x240.jpg` and
  `test-photo-320x240-b.jpg` are synthetic fixtures generated for tests.
