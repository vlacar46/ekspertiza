# Ekspertiza Camera Bridge 1.1.0

Windows desktop/tray Bridge (WinForms GUI + headless Core) for the Camera integration. The
projects target .NET 10 (`net10.0` Core with `Microsoft.AspNetCore.App`, `net10.0-windows` GUI).
No cloud services, accounts or external data stores are used.

## Projects

- `EkspertizaCameraBridge.Core/` — bridge identity/TLS, LAN HTTPS + mTLS v1 API, mDNS, upload and
  SHA-256/JPEG validation, target lease, durable delivery queue, loopback Adapter API and the
  optional development mock adapter.
- `EkspertizaCameraBridge/` — Windows GUI/tray application and `--headless` mode. It references
  Core and embeds `assets/ekspertiza_logo.png` and `assets/app.ico`.

## Build

Prerequisites: .NET 10 SDK (validated with SDK 10.0.405 and runtime 10.0.16).

```powershell
$dotnet = if (Test-Path "$env:USERPROFILE\.dotnet\dotnet.exe") { "$env:USERPROFILE\.dotnet\dotnet.exe" } else { "dotnet" }
& $dotnet build camera/bridge/EkspertizaCameraBridge/EkspertizaCameraBridge.csproj -c Release
```

Run from source (GUI, starts the local mock adapter only when `--mock-adapter` is passed; in the
integrated product the real Ekspertiza launcher is the adapter):

```powershell
& $dotnet run --project camera/bridge/EkspertizaCameraBridge/EkspertizaCameraBridge.csproj -c Release -- --port 8443 --adapter-port 8444
```

Headless mode for tests/diagnostics:

```powershell
& $dotnet camera/bridge/EkspertizaCameraBridge/bin/Release/net10.0-windows/EkspertizaCameraBridge.dll --headless --data-dir "<temp-data-dir>" --port 8443 --adapter-port 8444 --host 127.0.0.1 --no-mdns --admin-token "<test-token>"
```

Self-contained publish (same settings used for the release asset):

```powershell
& $dotnet publish camera/bridge/EkspertizaCameraBridge/EkspertizaCameraBridge.csproj -c Release -r win-x64 --self-contained true `
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None -p:DebugSymbols=false -o "<publish-dir>"
```

Runtime data defaults to `%LOCALAPPDATA%\EkspertizaCameraBridgePoC` and is never part of this
source tree. The adapter token is protected with DPAPI (`CurrentUser`) in `adapter.token`.
Ports: LAN HTTPS/mTLS TCP 8443, loopback-only Adapter API TCP 8444 (not exposed on LAN), mDNS UDP
5353. `--host <ip,ip>` selects explicit LAN addresses for USB RNDIS or a private network.

## Tests

Tests live in `camera/tests/`; see [`../tests/README.md`](../tests/README.md).
