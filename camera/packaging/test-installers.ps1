#requires -Version 5.1
<#
Safely tests the installer technology and payload using temporary installer copies with unique
test AppIds and unique HKCU Run value names. The shipped production installers (same AppId as
Ekspertiza 5.1.1) are NEVER executed by this script and no user data folders are touched.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$StageDir,
    [Parameter(Mandatory = $true)][string]$LogDir
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Fail([string]$m) { throw $m }
function Sha([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }

$iscc = Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 7\ISCC.exe'
if (-not (Test-Path -LiteralPath $iscc -PathType Leaf)) { Fail "ISCC not found: $iscc" }
if (-not (Test-Path -LiteralPath $StageDir -PathType Container)) { Fail "StageDir missing: $StageDir" }
if (-not (Test-Path -LiteralPath $LogDir -PathType Container)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }

$work = Join-Path $env:TEMP ('ekp-installer-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
$summary = [ordered]@{ startedAt = (Get-Date).ToString('o'); checks = @(); ok = $false }

# Snapshot read-only state that must not change (existing real installation & data folders).
$realAppRoot = Join-Path $env:LOCALAPPDATA 'Programs\Ekspertiza'
$realLauncher = Join-Path $realAppRoot 'EkspertizaLauncher.exe'
$realLauncherHashBefore = if (Test-Path -LiteralPath $realLauncher -PathType Leaf) { Sha $realLauncher } else { '' }
$dataA = Join-Path $env:LOCALAPPDATA 'EkspertizaLauncher'
$dataB = Join-Path $env:LOCALAPPDATA 'EkspertizaCameraBridgePoC'
$listA = if (Test-Path -LiteralPath $dataA) { @(Get-ChildItem -LiteralPath $dataA -Force | Select-Object -ExpandProperty Name) -join '|' } else { '<missing>' }
$listB = if (Test-Path -LiteralPath $dataB) { @(Get-ChildItem -LiteralPath $dataB -Force | Select-Object -ExpandProperty Name) -join '|' } else { '<missing>' }

function Get-UninstallRecord([string]$key) {
    $p = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$key"
    if (Test-Path -LiteralPath $p) {
        $v = Get-ItemProperty -LiteralPath $p
        return [ordered]@{ exists = $true; displayName = $v.DisplayName; displayVersion = $v.DisplayVersion; installLocation = $v.InstallLocation }
    }
    return [ordered]@{ exists = $false }
}
$realUninstallBefore = Get-UninstallRecord '{A4AE88B7-92A1-47CD-9371-C7DA28BB97F2}_is1'

function Invoke-Proc([string]$file, [string[]]$arguments, [int]$timeoutSec = 180) {
    $p = Start-Process -FilePath $file -ArgumentList $arguments -PassThru -WindowStyle Hidden
    if (-not $p.WaitForExit($timeoutSec * 1000)) { try { & taskkill /PID $p.Id /T /F | Out-Null } catch {}; Fail "Process timed out: $file $($arguments -join ' ')" }
    return $p.ExitCode
}

function Get-ItemPropertyValueSafe([string]$path, [string]$name) {
    $item = Get-ItemProperty -LiteralPath $path -ErrorAction SilentlyContinue
    if (-not $item) { return $null }
    $p = $item.PSObject.Properties[$name]
    if ($p) { return $p.Value }
    return $null
}

function Test-InstallerVariant {
    param([string]$Name, [string]$IssSource, [string]$OldAppId, [string]$NewAppId, [string]$OldOut, [string]$NewOut, [string]$OldRun, [string]$NewRun,
          [string[]]$RequiredFiles, [string]$ExpectedVersion)
    $res = [ordered]@{ name = $Name; steps = @(); ok = $false }
    $runNameMatch = [regex]::Match($NewRun, 'ValueName:\s*"([^"]+)"')
    if (-not $runNameMatch.Success) { Fail "Cannot parse Run value name from: $NewRun" }
    $runName = $runNameMatch.Groups[1].Value
    $src = Get-Content -LiteralPath $IssSource -Raw -Encoding UTF8
    if (-not $src.Contains($OldAppId)) { Fail "AppId not found in $IssSource" }
    $src = $src.Replace($OldAppId, $NewAppId).Replace($OldOut, $NewOut).Replace($OldRun, $NewRun)
    $issTest = Join-Path $StageDir ("__test-" + $Name + ".iss")
    $outTemp = Join-Path $work ("out-" + $Name)
    New-Item -ItemType Directory -Path $outTemp -Force | Out-Null
    $installDir = Join-Path $work ("install-" + $Name)
    try {
        [System.IO.File]::WriteAllText($issTest, $src, (New-Object System.Text.UTF8Encoding($false)))
        Push-Location $StageDir
        try { & $iscc /Q "/O$outTemp" "/F$NewOut" $issTest | Out-Host; if ($LASTEXITCODE -ne 0) { Fail "ISCC failed for test variant $Name ($LASTEXITCODE)" } }
        finally { Pop-Location }
        $setup = Join-Path $outTemp ($NewOut + '.exe')
        if (-not (Test-Path -LiteralPath $setup -PathType Leaf)) { Fail "Test setup not produced: $setup" }
        $res.steps += "compiled $setup"

        $installLog = Join-Path $LogDir ("installer-test-$Name-install.log")
        $code = Invoke-Proc $setup @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/NOICONS', '/MERGETASKS=autostart', "/DIR=`"$installDir`"", "/LOG=`"$installLog`"")
        if ($code -ne 0) { Fail "Silent install failed for $Name ($code), log: $installLog" }
        foreach ($rel in $RequiredFiles) {
            $p = Join-Path $installDir ($rel -replace '/', '\')
            if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { Fail "Required installed file missing ($Name): $rel" }
        }
        if ($ExpectedVersion) {
            $v = Get-Content -LiteralPath (Join-Path $installDir 'app\version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($v.version -ne $ExpectedVersion) { Fail "Installed version mismatch: $($v.version) != $ExpectedVersion" }
            if ($v.releaseId -ne '2026.12.26-retention-archives') { Fail "releaseId mismatch: $($v.releaseId)" }
        }
        $res.steps += "installed to $installDir; required files verified"

        $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
        $runVal = Get-ItemPropertyValueSafe $runKey $runName
        if (-not $runVal) { Fail "Expected autostart Run value $runName was not created" }
        if ($runVal -notmatch [regex]::Escape($installDir)) { Fail "Run value does not point to test install dir: $runVal" }
        $res.steps += "HKCU Run autostart verified ($runName -> test install dir)"

        # Repair/upgrade in place (same test AppId) must succeed and preserve payload.
        $repairLog = Join-Path $LogDir ("installer-test-$Name-repair.log")
        $code2 = Invoke-Proc $setup @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/NOICONS', '/MERGETASKS=autostart', "/DIR=`"$installDir`"", "/LOG=`"$repairLog`"")
        if ($code2 -ne 0) { Fail "Silent repair/upgrade failed for $Name ($code2), log: $repairLog" }
        foreach ($rel in $RequiredFiles) { if (-not (Test-Path -LiteralPath (Join-Path $installDir ($rel -replace '/', '\')) -PathType Leaf)) { Fail "Required file missing after repair ($Name): $rel" } }
        $res.steps += "repair/upgrade-in-place verified"

        $unins = Join-Path $installDir 'unins000.exe'
        if (-not (Test-Path -LiteralPath $unins -PathType Leaf)) { Fail "Uninstaller missing: $unins" }
        $unLog = Join-Path $LogDir ("installer-test-$Name-uninstall.log")
        $code3 = Invoke-Proc $unins @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$unLog`"")
        if ($code3 -ne 0) { Fail "Uninstall failed for $Name ($code3), log: $unLog" }
        Start-Sleep -Milliseconds 500
        if (Test-Path -LiteralPath (Join-Path $installDir 'EkspertizaLauncher.exe')) { Fail "Launcher still present after uninstall ($Name)" }
        if (Test-Path -LiteralPath (Join-Path $installDir 'EkspertizaCameraBridge.exe')) { Fail "Bridge still present after uninstall ($Name)" }
        $afterRun = Get-ItemPropertyValueSafe $runKey $runName
        if ($afterRun) { Fail "Run value not removed after uninstall ($Name): $afterRun" }
        $res.steps += "uninstall verified (program files and test Run value removed)"
        $res.ok = $true
        return $res
    } finally {
        if (Test-Path -LiteralPath $issTest) { Remove-Item -LiteralPath $issTest -Force -ErrorAction SilentlyContinue }
        try {
            $rk = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
            $rv = Get-ItemPropertyValueSafe $rk $runName
            if ($rv -and ($rv -match [regex]::Escape($installDir) -or $rv -match 'ekp-installer-test-')) { Remove-ItemProperty -LiteralPath $rk -Name $runName -ErrorAction SilentlyContinue }
        } catch {}
        try {
            $tk = $NewAppId.TrimStart('{').TrimEnd('}') + '_is1'
            $uk = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$tk"
            if (Test-Path -LiteralPath $uk) { Remove-Item -LiteralPath $uk -Recurse -Force -ErrorAction SilentlyContinue }
        } catch {}
        Get-ChildItem -LiteralPath $work -Directory -Filter ("install-" + $Name + "*") -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    }
}

try {
    $guid1 = [Guid]::NewGuid().ToString().ToUpperInvariant()
    $guid2 = [Guid]::NewGuid().ToString().ToUpperInvariant()
    $tests = @(
        @{
            Name = 'combined'; IssSource = (Join-Path $StageDir 'Ekspertiza-5.4.0.iss');
            OldAppId = '{{A4AE88B7-92A1-47CD-9371-C7DA28BB97F2}'; NewAppId = ('{{' + $guid1 + '}');
            OldOut = 'OutputBaseFilename=Ekspertiza-5.4.0-Setup'; NewOut = 'OutputBaseFilename=Ekspertiza-InstallerTest-Setup';
            OldRun = 'ValueName: "EkspertizaCameraBridge"'; NewRun = 'ValueName: "EkspertizaCameraBridgeInstallerTest"';
            RequiredFiles = @('EkspertizaLauncher.exe', 'app\index.html', 'app\version.json', 'app\js\app.js', 'app\js\storage.js', 'app\ui\camera.js', 'app\ui\migration.js', 'app\sw.js', 'app\style.css', 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll', 'launcher.config.json', 'Bridge\EkspertizaCameraBridge.exe', 'Bridge\README.txt', 'Bridge\assets\ekspertiza_logo.png');
            ExpectedVersion = '5.4.0'
        },
        @{
            Name = 'bridge'; IssSource = (Join-Path $StageDir 'EkspertizaCameraBridge-1.1.0.iss');
            OldAppId = '{{B7C1F2E4-8E31-4D7A-9E44-2A5D6C8F7A11}'; NewAppId = ('{{' + $guid2 + '}');
            OldOut = 'OutputBaseFilename=EkspertizaCameraBridge-1.1.0-Setup'; NewOut = 'OutputBaseFilename=EkspertizaCameraBridge-InstallerTest-Setup';
            OldRun = 'ValueName: "EkspertizaCameraBridge"'; NewRun = 'ValueName: "EkspertizaCameraBridgeInstallerTestBridge"';
            RequiredFiles = @('EkspertizaCameraBridge.exe', 'README.txt', 'assets\ekspertiza_logo.png', 'assets\app.ico');
            ExpectedVersion = ''
        }
    )
    foreach ($t in $tests) {
        $r = Test-InstallerVariant @t
        $summary.checks += $r
        Write-Host ("PASS installer test: {0} ({1} steps)" -f $r.name, $r.steps.Count)
        # clean leftover test uninstall entry if any
        $testKey = $t.NewAppId.TrimStart('{').TrimEnd('}') + '_is1'
        $uk = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$testKey"
        if (Test-Path -LiteralPath $uk) { Remove-Item -LiteralPath $uk -Recurse -Force -ErrorAction SilentlyContinue }
    }

    $realLauncherHashAfter = if (Test-Path -LiteralPath $realLauncher -PathType Leaf) { Sha $realLauncher } else { '' }
    if ($realLauncherHashAfter -ne $realLauncherHashBefore) { Fail 'Existing real Ekspertiza installation launcher hash changed during installer test!' }
    $realUninstallAfter = Get-UninstallRecord '{A4AE88B7-92A1-47CD-9371-C7DA28BB97F2}_is1'
    if (($realUninstallBefore | ConvertTo-Json -Compress) -ne ($realUninstallAfter | ConvertTo-Json -Compress)) { Fail 'Existing real Ekspertiza uninstall record changed during installer test!' }
    $listAAfter = if (Test-Path -LiteralPath $dataA) { @(Get-ChildItem -LiteralPath $dataA -Force | Select-Object -ExpandProperty Name) -join '|' } else { '<missing>' }
    $listBAfter = if (Test-Path -LiteralPath $dataB) { @(Get-ChildItem -LiteralPath $dataB -Force | Select-Object -ExpandProperty Name) -join '|' } else { '<missing>' }
    if ($listA -ne $listAAfter) { Fail 'EkspertizaLauncher data folder listing changed during installer test!' }
    if ($listB -ne $listBAfter) { Fail 'Bridge data folder listing changed during installer test!' }
    $summary.checks += [ordered]@{ name = 'real-install-and-data-untouched'; ok = $true; steps = @('existing Ekspertiza launcher hash unchanged', 'existing uninstall record unchanged', 'EkspertizaLauncher/Bridge data folder listings unchanged') }
    Write-Host 'PASS: existing real installation and user data folders untouched'
    $summary.ok = $true
} finally {
    $summary.finishedAt = (Get-Date).ToString('o')
    $summary | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $LogDir 'installer-test-summary.json') -Encoding UTF8
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
if (-not $summary.ok) { exit 1 }
Write-Host 'INSTALLER TEST OK'
