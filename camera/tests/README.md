# Camera test harnesses

## .NET Bridge tests

These are black-box tests that start the real Bridge process in `--headless` mode and exercise
the HTTPS/mTLS protocol, pairing, uploads, SHA-256/JPEG validation, target lease, delivery queue,
mock adapter and adapter API.

```powershell
$dotnet = if (Test-Path "$env:USERPROFILE\.dotnet\dotnet.exe") { "$env:USERPROFILE\.dotnet\dotnet.exe" } else { "dotnet" }
& $dotnet build camera/tests/Phase1BridgeTests/Phase1BridgeTests.csproj -c Release
& $dotnet build camera/tests/BridgeIntegrationTests/BridgeIntegrationTests.csproj -c Release
& $dotnet camera/tests/Phase1BridgeTests/bin/Release/net10.0/Phase1BridgeTests.dll
& $dotnet camera/tests/BridgeIntegrationTests/bin/Release/net10.0/BridgeIntegrationTests.dll
```

Expected: `Phase1BridgeTests` 14/14 PASS and `BridgeIntegrationTests` 12/12 PASS. Test outputs
and JSON/PNG/SHA evidence are written under `camera/artifacts/` (ignored by Git), and temporary
Bridge data folders are created under the OS temp directory and removed by the tests.

`mdns_probe.py` is a small manual UDP mDNS probe: `python camera/tests/mdns_probe.py <interface-ip> [port]`.

## Real-device E2E (manual, physical Android required)

`real-phone-e2e.mjs` drives the real Android 1.0.0 app through adb (home -> camera -> shutter),
a real Bridge 1.1.0, the real Ekspertiza launcher/page and IndexedDB, then checks the original
SHA-256 on phone, Bridge and IndexedDB. It requires a connected, already-paired test device and
a local copy of Phase 2 bridge-data; those files contain test-only pairing state/private key
material and must stay outside Git.

Required environment variables:

- `ANDROID_SERIAL` (or `EKS_TEST_SERIAL`) — adb serial of the test device
- `CAMERA_TEST_HOST` — private host/IP the phone contacts (for example USB RNDIS PC address)
- `CAMERA_PHASE2_BRIDGE_DATA` — path to a local copy of Phase 2 `bridge-data`

Optional: `CAMERA_TEST_PORT` (9443), `CAMERA_TEST_ADAPTER_PORT` (port + 100),
`CAMERA_E2E_EVIDENCE` (`camera/artifacts/real-phone-e2e`, ignored), `DOTNET_EXE`, `ADB_EXE`.
Run from the repository root after stopping other launcher tests:

```powershell
$env:ANDROID_SERIAL = "<adb-serial>"
$env:CAMERA_TEST_HOST = "<private-pc-ip>"
$env:CAMERA_PHASE2_BRIDGE_DATA = "<local-phase2-bridge-data-copy>"
node camera/tests/real-phone-e2e.mjs
```

Never commit `camera/artifacts/` or a Phase 2 bridge-data folder. Screenshots/manifest XML and
SHA proof are written only to the ignored evidence directory.

Ekspertiza web/launcher Phase 4 tests live in the repository root `tests/phase4/` and run with
`node --test --test-concurrency=1 tests/phase4/*.test.mjs` after building the launcher and
Bridge; see the root `FINAL-CAMERA-REPORT.md`.
