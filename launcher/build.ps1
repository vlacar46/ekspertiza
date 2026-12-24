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
$src = @(
  'MiniJson.cs','Models.cs','TrustedPublicKey.cs','LauncherCore.cs','HttpStaticServer.cs','UpdateService.cs','LauncherApp.cs','DesktopShortcut.cs','Program.cs'
) | ForEach-Object { Join-Path $PSScriptRoot $_ }
& $csc /nologo /target:winexe /optimize+ "/out:$out" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
  /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll @src
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
Write-Host "Built $out ($((Get-Item $out).Length) bytes)"
