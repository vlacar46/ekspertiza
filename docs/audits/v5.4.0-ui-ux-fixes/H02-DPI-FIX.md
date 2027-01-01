# H-02 - BackupSettingsDialog DPI i responzivnost

Status: **Resolved u kodu i geometrijskim proverama**. Fizički multi-monitor i Windows scaling 125/150/200% na realnom ekranu: **NIJE TESTIRANO**.
Dokazi: `EVIDENCE/test-core-after.txt`, `EVIDENCE/test-phase3-launcher-after2.txt`, `EVIDENCE/test-release-milestone-after2.txt`, nova provera u `tests/v541/launcher-h02-migration.test.mjs`.

## 1. Problem u auditu

`BackupSettingsDialog` je bio fiksni 640x540 sa `AutoScaleMode.Dpi` i apsolutnim pozicijama. Na 150%/200% DPI prozor je prevazilazio `Screen.WorkingArea`, dugmad Save/Cancel su bila van ekrana, a sadržaj nije imao skrol.

## 2. Popravka (`launcher/LauncherApp.cs`)

- Uveden je čist, testabilan proračun `BackupDialogLayout.Compute(workingWidth, workingHeight, dpi, chromeW, chromeH)`:
  - skalira marginu, chrome, `desiredW/H`, padding i veličinu dugmadi po `dpi/96`;
  - klampuje `clientW/H` na radnu površinu (`availW/H`);
  - izračunava fiksni footer i `scrollNeeded = contentBottom > contentHeight`;
  - računa `saveX`/`cancelX`/`buttonY`, proverava da dugmad ne preklapaju i da staju u klijentsku površinu;
  - `ToJson()` daje `buttonsVisible`, `buttonsNoOverlap`, `fitsWorkingArea`.
- `BackupSettingsDialog` je prepisan:
  - `AutoScaleMode = AutoScaleMode.None` (sprečava dvostruko skaliranje WinForms-a);
  - `scrollHost` panel sa `AutoScroll = true` za sadržaj kartice;
  - fiksni footer panel sa Save/Cancel dugmadima van skrolujuće oblasti;
  - `ApplyResponsiveLayout()` na `Load`, `Shown` i `DpiChanged`; prozor se klampuje na `Screen.WorkingArea` (multi-monitor radna površina).
- Dodata je CLI dijagnostika `--backup-layout-probe <WxH@dpi,...>` koja ispisuje JSON geometriju bez otvaranja prozora.

Ponovno je izgrađen `launcher/bin/EkspertizaLauncher.exe` (426496 B) kroz `launcher/build.ps1`.

## 3. Rezultati probe (`--backup-layout-probe`)

Provereni scenario-i (svi `buttonsVisible=true`, `buttonsNoOverlap=true`, `fitsWorkingArea=true`):

| Radna površina @ DPI | Scale | Client | ScrollNeeded | Button visina |
|---|---:|---|---|---|
| 1366x728 @ 144 | 1.5 | 960x584 | true | 57 |
| 1920x1040 @ 192 | 2.0 | 1280x848 | true | 76 |
| 1280x680 @ 120 | 1.25 | 800x560 | true | 48 |
| 800x560 @ 144 | 1.5 | 704x416 | true | 57 |
| 1366x728 @ 96 | 1.0 | 640x540 | false | 38 |
| 1920x1040 @ 96 | 1.0 | 640x540 | false | 38 |

Za svaki scenario važi i `buttonY >= contentHeight`, `buttonY + buttonHeight <= clientHeight` i `buttonY + buttonHeight <= workingHeight`.

## 4. Testovi

`tests/v541/launcher-h02-migration.test.mjs` - test „H-02 launcher probe...” prolazi za svih 6 scenarija (ukupno 4/4 testa u fajlu).
Launcher testovi (`tests/phase3/launcher.test.mjs` 26/26) potvrđuju da je exe izgrađen i da GUI/WebView2 i dalje rade; `tests/phase4/launcher-milestone-c.test.mjs` 6/6 takođe prolazi.

## 5. Ograničenja

- Fizički multi-monitor mixed-DPI (npr. 100% + 150% ekrani), Windows per-monitor scaling 125/150/200%, promena DPI tokom rada i čitanje stvarnog `Screen.WorkingArea` na fizičkom displeju **NIJE TESTIRANO** (okruženje ima jedan 1920x1080 ekran na 100%).
- Provera pokriva geometriju proračuna i izgradnju dijaloga; vizuelni izgled na fizičkom DPI-ju treba potvrditi na ciljnoj mašini.
