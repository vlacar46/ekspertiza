# Builds EkspertizaLauncher.exe with the built-in .NET Framework C# compiler (no SDK required).
# The launcher uses C# 4/5-compatible syntax and .NET Framework 4.8 (included in Windows 10/11).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'csc.exe (.NET Framework 4.x) not found.' }
$outDir = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Force $outDir | Out-Null
$out = Join-Path $outDir 'EkspertizaLauncher.exe'
$manifest = Join-Path $PSScriptRoot 'app.manifest'
if (-not (Test-Path -LiteralPath $manifest)) { throw "Missing launcher manifest: $manifest" }
$webViewLib = Join-Path $PSScriptRoot 'lib\webview2'
$coreDll = Join-Path $webViewLib 'Microsoft.Web.WebView2.Core.dll'
$winFormsDll = Join-Path $webViewLib 'Microsoft.Web.WebView2.WinForms.dll'
$loaderDll = Join-Path $webViewLib 'WebView2Loader.dll'
foreach ($p in @($coreDll, $winFormsDll, $loaderDll)) {
  if (-not (Test-Path -LiteralPath $p)) { throw "Missing WebView2 SDK/runtime file: $p" }
}
$src = @(
  'MiniJson.cs','Models.cs','TrustedPublicKey.cs','LauncherCore.cs','HttpStaticServer.cs','MigrationService.cs','CameraIntegrationService.cs','ArchiveService.cs','BackupService.cs','LauncherUi.cs','UpdateService.cs','LauncherApp.cs','WebView2Form.cs','DesktopShortcut.cs','Program.cs'
) | ForEach-Object { Join-Path $PSScriptRoot $_ }
& $csc /nologo /target:winexe /optimize+ /codepage:65001 "/win32manifest:$manifest" "/out:$out" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
  /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Security.dll `
  "/reference:$coreDll" "/reference:$winFormsDll" @src
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
foreach ($name in @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','LICENSE.txt','NOTICE.txt')) {
  Copy-Item -LiteralPath (Join-Path $webViewLib $name) -Destination (Join-Path $outDir $name) -Force
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'EkspertizaLauncher.exe.config') -Destination (Join-Path $outDir 'EkspertizaLauncher.exe.config') -Force
Write-Host "Built $out ($((Get-Item $out).Length) bytes)"
