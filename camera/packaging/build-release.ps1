#requires -Version 5.1
<#
Builds the local Ekspertiza 5.3.0 + Ekspertiza Camera Bridge 1.1.0 release artifacts
from a clean staging copy. Does NOT publish to GitHub, does NOT touch any installed
Ekspertiza/Bridge data folder and never runs the installed applications.
#>
[CmdletBinding()]
param(
    [string]$WorkDir = '',
    [string]$CameraDir = '',
    [string]$StageDir = '',
    [string]$OutDir = '',
    [string]$ReportPath = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Fail([string]$m) { throw $m }
function Get-Sha256([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }

# Defaults are repository-relative; release outputs go outside the repository unless explicitly overridden.
if ([string]::IsNullOrWhiteSpace($WorkDir)) { $WorkDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
if ([string]::IsNullOrWhiteSpace($CameraDir)) { $CameraDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path }
if ([string]::IsNullOrWhiteSpace($StageDir)) { $StageDir = Join-Path ([IO.Path]::GetTempPath()) 'Ekspertiza-Camera-5.3.0-Staging' }
if ([string]::IsNullOrWhiteSpace($OutDir)) { $OutDir = Join-Path ([IO.Path]::GetTempPath()) 'Ekspertiza-Camera-5.3.0-Release' }

$dotnet = Join-Path $env:USERPROFILE '.dotnet\dotnet.exe'
if (-not (Test-Path -LiteralPath $dotnet -PathType Leaf)) { Fail "dotnet SDK not found: $dotnet" }
$iscc = Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 7\ISCC.exe'
if (-not (Test-Path -LiteralPath $iscc -PathType Leaf)) { Fail "Inno Setup 7 ISCC not found: $iscc" }
foreach ($p in @($WorkDir, $CameraDir)) { if (-not (Test-Path -LiteralPath $p -PathType Container)) { Fail "Missing path: $p" } }
if (Test-Path -LiteralPath $StageDir) { Fail "Staging directory already exists (refusing to reuse/overwrite): $StageDir" }
if (Test-Path -LiteralPath $OutDir) { Fail "Release output directory already exists (refusing to overwrite): $OutDir" }

Write-Host '=== Build release staging ==='
Write-Host "Work:     $WorkDir"
Write-Host "Camera:   $CameraDir"
Write-Host "Staging:  $StageDir"
Write-Host "Output:   $OutDir"

# 1) Build launcher EXE from development sources into work/launcher/bin (ignored build output).
Write-Host 'Building EkspertizaLauncher.exe...'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $WorkDir 'launcher\build.ps1')
if ($LASTEXITCODE -ne 0) { Fail "Launcher build failed ($LASTEXITCODE)" }

# 2) Build self-contained single-file Bridge into a temp publish dir (never copy bin/obj).
Write-Host 'Publishing EkspertizaCameraBridge (win-x64, self-contained)...'
$tmpPublish = Join-Path $env:TEMP ('ekp-bridge-publish-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmpPublish -Force | Out-Null
try {
    Push-Location (Join-Path $CameraDir 'bridge\EkspertizaCameraBridge')
    try {
        & $dotnet publish 'EkspertizaCameraBridge.csproj' -c Release -r win-x64 --self-contained true `
            -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None -p:DebugSymbols=false `
            -o $tmpPublish --nologo 2>&1 | Select-Object -Last 12
        if ($LASTEXITCODE -ne 0) { Fail "Bridge publish failed ($LASTEXITCODE)" }
    } finally { Pop-Location }
    if (-not (Test-Path -LiteralPath (Join-Path $tmpPublish 'EkspertizaCameraBridge.exe') -PathType Leaf)) { Fail 'Bridge publish did not produce EXE.' }

    # 3) Clean staging: allowlist production web files + launcher files + Bridge publish + installers.
    Write-Host 'Preparing clean release staging copy...'
    & node (Join-Path $CameraDir 'packaging\prepare-staging.mjs') --work $WorkDir --staging $StageDir --bridge $tmpPublish
    if ($LASTEXITCODE -ne 0) { Fail "Staging preparation failed ($LASTEXITCODE)" }
} finally {
    if (Test-Path -LiteralPath $tmpPublish) { Remove-Item -LiteralPath $tmpPublish -Recurse -Force -ErrorAction SilentlyContinue }
}

# 4) Compile Windows installers with pinned Inno Setup (never execute them here).
Write-Host 'Compiling installers...'
Push-Location $StageDir
try {
    & $iscc /Q (Join-Path $StageDir 'Ekspertiza-5.3.0.iss') | Out-Host
    if ($LASTEXITCODE -ne 0) { Fail "Combined installer compile failed ($LASTEXITCODE)" }
    & $iscc /Q (Join-Path $StageDir 'EkspertizaCameraBridge-1.1.0.iss') | Out-Host
    if ($LASTEXITCODE -ne 0) { Fail "Bridge installer compile failed ($LASTEXITCODE)" }
} finally { Pop-Location }

$combinedSetup = Join-Path $StageDir 'out\Ekspertiza-5.3.0-Setup.exe'
$bridgeSetup = Join-Path $StageDir 'out\EkspertizaCameraBridge-1.1.0-Setup.exe'
foreach ($p in @($combinedSetup, $bridgeSetup)) { if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { Fail "Expected installer missing: $p" } }

# 5) Assemble release folder.
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
Copy-Item -LiteralPath $combinedSetup -Destination (Join-Path $OutDir 'Ekspertiza-5.3.0-Setup.exe')
Copy-Item -LiteralPath $bridgeSetup -Destination (Join-Path $OutDir 'EkspertizaCameraBridge-1.1.0-Setup.exe')
Copy-Item -LiteralPath (Join-Path $StageDir 'Ekspertiza-5.3.0.zip') -Destination (Join-Path $OutDir 'Ekspertiza-5.3.0.zip')

# Standalone Bridge portable ZIP with a top-level folder.
$tmpZipRoot = Join-Path $env:TEMP ('ekp-bridge-zip-' + [Guid]::NewGuid().ToString('N'))
try {
    $bridgeTop = Join-Path $tmpZipRoot 'EkspertizaCameraBridge-1.1.0-win-x64'
    Copy-Item -LiteralPath (Join-Path $StageDir 'Bridge') -Destination $bridgeTop -Recurse
    Compress-Archive -Path $bridgeTop -DestinationPath (Join-Path $OutDir 'EkspertizaCameraBridge-1.1.0-win-x64.zip') -CompressionLevel Optimal
} finally {
    if (Test-Path -LiteralPath $tmpZipRoot) { Remove-Item -LiteralPath $tmpZipRoot -Recurse -Force -ErrorAction SilentlyContinue }
}

# Android artifacts (release unsigned + existing installable debug APK).
$androidDir = Join-Path $OutDir 'android'
New-Item -ItemType Directory -Path $androidDir -Force | Out-Null
$releaseApk = Join-Path $CameraDir 'android\app\build\outputs\apk\release\app-release-unsigned.apk'
if (-not (Test-Path -LiteralPath $releaseApk -PathType Leaf)) { Fail "Android release build not found: $releaseApk (run gradlew assembleRelease first)" }
$debugApk = Join-Path $CameraDir 'android\app\build\outputs\apk\debug\app-debug.apk'
if (-not (Test-Path -LiteralPath $debugApk -PathType Leaf)) { Fail "Android debug APK not found: $debugApk" }
Copy-Item -LiteralPath $releaseApk -Destination (Join-Path $androidDir 'EkspertizaCamera-1.0.0-release-unsigned.apk')
Copy-Item -LiteralPath $debugApk -Destination (Join-Path $androidDir 'EkspertizaCamera-1.0.0-debug-installable.apk')
foreach ($copy in @('SIGNING-README.txt', 'sign-release-apk.ps1')) {
    $src = Join-Path $CameraDir ('packaging\' + $copy)
    if (Test-Path -LiteralPath $src -PathType Leaf) { Copy-Item -LiteralPath $src -Destination (Join-Path $androidDir $copy) }
}

# Documentation / instructions.
foreach ($n in @('UPUTSTVO-ZA-INSTALACIJU.txt', 'README-RELEASE.txt')) {
    $src = Join-Path $CameraDir ('packaging\' + $n)
    if (Test-Path -LiteralPath $src -PathType Leaf) { Copy-Item -LiteralPath $src -Destination (Join-Path $OutDir $n) }
}
$report = if ([string]::IsNullOrEmpty($ReportPath)) { Join-Path $WorkDir 'FINAL-CAMERA-REPORT.md' } else { $ReportPath }
if (Test-Path -LiteralPath $report -PathType Leaf) { Copy-Item -LiteralPath $report -Destination (Join-Path $OutDir 'FINAL-CAMERA-REPORT.md') }

# 6) SHA-256 manifest of all release files.
$sums = @()
Get-ChildItem -LiteralPath $OutDir -Recurse -File | Where-Object { $_.Name -ne 'SHA256SUMS.txt' } | Sort-Object FullName | ForEach-Object {
    $rel = $_.FullName.Substring($OutDir.Length + 1).Replace('\', '/')
    $sums += ('{0}  {1}' -f (Get-Sha256 $_.FullName), $rel)
}
$sums | Set-Content -LiteralPath (Join-Path $OutDir 'SHA256SUMS.txt') -Encoding ASCII

Write-Host ''
Write-Host 'BUILD RELEASE OK'
Get-ChildItem -LiteralPath $OutDir -Recurse -File | Sort-Object FullName | ForEach-Object {
    '{0,12}  {1}' -f $_.Length, $_.FullName.Substring($OutDir.Length + 1)
}
