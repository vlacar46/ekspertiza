#requires -Version 5.1
<#
Signs the unsigned Android release APK with a production keystore chosen by the user.
The keystore and passwords are never stored or logged by this script.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$KeystorePath,
    [Parameter(Mandatory = $true)][string]$KeyAlias,
    [Parameter(Mandatory = $true)][string]$InputApk,
    [Parameter(Mandatory = $true)][string]$OutputApk,
    [string]$BuildToolsDir = ''
)

$ErrorActionPreference = 'Continue'
foreach ($p in @($KeystorePath, $InputApk)) {
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "Required file not found: $p" }
}
if (-not $BuildToolsDir) {
    $sdk = $env:ANDROID_HOME
    if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
    $BuildToolsDir = Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $BuildToolsDir -or -not (Test-Path -LiteralPath (Join-Path $BuildToolsDir 'apksigner.bat'))) {
    throw 'apksigner.bat not found. Set ANDROID_HOME or pass -BuildToolsDir.'
}
$apksigner = Join-Path $BuildToolsDir 'apksigner.bat'
if (-not $env:JAVA_HOME) {
    $fallbackJdk = Join-Path $env:USERPROFILE '.jdks\openjdk-23.0.2'
    if (Test-Path -LiteralPath (Join-Path $fallbackJdk 'bin\java.exe')) { $env:JAVA_HOME = $fallbackJdk }
    else { throw 'JAVA_HOME nije postavljen. Instalirajte JDK 17+ i postavite JAVA_HOME pre pokretanja apksigner-a.' }
}
$inFull = (Resolve-Path -LiteralPath $InputApk).Path
$outFull = [System.IO.Path]::GetFullPath($OutputApk)
$outDir = Split-Path -Parent $outFull
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
if (Test-Path -LiteralPath $outFull) { throw "Output APK already exists: $outFull" }

$ksPass = Read-Host 'Keystore password' -AsSecureString
$keyPassSec = Read-Host 'Key password (press Enter if same as keystore password)' -AsSecureString
if ($keyPassSec.Length -eq 0) { $keyPassSec = $ksPass }
$bstr1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ksPass)
$bstr2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($keyPassSec)
try {
    $ksPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr1)
    $keyPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr2)
    $env:EKP_KS_PASS = $ksPlain
    $env:EKP_KEY_PASS = $keyPlain
    & $apksigner sign --ks $KeystorePath --ks-key-alias $KeyAlias --ks-pass 'env:EKP_KS_PASS' --key-pass 'env:EKP_KEY_PASS' --out $outFull $inFull
    if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed ($LASTEXITCODE)" }
} finally {
    Remove-Item Env:EKP_KS_PASS -ErrorAction SilentlyContinue
    Remove-Item Env:EKP_KEY_PASS -ErrorAction SilentlyContinue
    if ($bstr1 -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr1) }
    if ($bstr2 -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr2) }
}
& $apksigner verify --verbose --print-certs $outFull
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed ($LASTEXITCODE)" }
$hash = (Get-FileHash -LiteralPath $outFull -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Host "Signed APK: $outFull"
Write-Host "SHA-256:    $hash"
