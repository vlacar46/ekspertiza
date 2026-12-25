; Ekspertiza Camera Bridge 1.1.0 — standalone per-user Windows installer.
; Compiled by packaging/build-release.ps1 with pinned Inno Setup 7.1.1 x64 from a clean staging copy.
#define MyAppName "Ekspertiza Camera Bridge"
#define MyAppVersion "1.1.0"

[Setup]
AppId={{B7C1F2E4-8E31-4D7A-9E44-2A5D6C8F7A11}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher=Ekspertiza
AppPublisherURL=https://github.com/vlacar46/ekspertiza
AppSupportURL=https://github.com/vlacar46/ekspertiza
AppUpdatesURL=https://github.com/vlacar46/ekspertiza/releases
VersionInfoCompany=Ekspertiza
VersionInfoDescription=Ekspertiza Camera Bridge 1.1.0 Setup
VersionInfoProductName=Ekspertiza Camera Bridge
VersionInfoProductVersion=1.1.0
VersionInfoVersion=1.1.0.0
DefaultDirName={localappdata}\Programs\EkspertizaCameraBridge
DefaultGroupName=Ekspertiza Camera Bridge {#MyAppVersion}
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupArchitecture=x64
MinVersion=10.0.19045
OutputDir=out
OutputBaseFilename=EkspertizaCameraBridge-{#MyAppVersion}-Setup
SetupIconFile=Bridge\assets\app.ico
UninstallDisplayIcon={app}\EkspertizaCameraBridge.exe
UninstallDisplayName=Ekspertiza Camera Bridge {#MyAppVersion}
LicenseFile=assets\THIRD-PARTY-LICENSES.txt
InfoBeforeFile=assets\APP-INFO.txt
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no
CloseApplications=yes
RestartApplications=no
SetupLogging=yes

[Languages]
Name: "default"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Kreiraj Desktop precicu za Ekspertiza Camera Bridge"; GroupDescription: "Dodatne precice:"; Flags: unchecked
Name: "autostart"; Description: "Automatski pokreni Bridge pri prijavi korisnika"; GroupDescription: "Pokretanje:"; Flags: checkedonce

[Files]
Source: "Bridge\EkspertizaCameraBridge.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "Bridge\assets\*"; DestDir: "{app}\assets"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "Bridge\README.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\THIRD-PARTY-LICENSES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\APP-INFO.txt"; DestDir: "{app}"; DestName: "Informacije-o-aplikaciji.txt"; Flags: ignoreversion

[Icons]
Name: "{group}\Ekspertiza Camera Bridge {#MyAppVersion}"; Filename: "{app}\EkspertizaCameraBridge.exe"; WorkingDir: "{app}"; IconFilename: "{app}\EkspertizaCameraBridge.exe"; Comment: "Ekspertiza Camera Bridge {#MyAppVersion}"
Name: "{userdesktop}\Ekspertiza Camera Bridge {#MyAppVersion}"; Filename: "{app}\EkspertizaCameraBridge.exe"; WorkingDir: "{app}"; IconFilename: "{app}\EkspertizaCameraBridge.exe"; Comment: "Ekspertiza Camera Bridge {#MyAppVersion}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "EkspertizaCameraBridge"; ValueData: """{app}\EkspertizaCameraBridge.exe"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\EkspertizaCameraBridge.exe"; Description: "Pokreni Ekspertiza Camera Bridge sada"; Flags: nowait postinstall skipifsilent unchecked

[UninstallDelete]
; User data (%LOCALAPPDATA%\EkspertizaCameraBridgePoC) is outside {app} and is never deleted automatically.

[Messages]
ButtonBack=< &Nazad
ButtonNext=Napred &>
ButtonCancel=Otkazi
ButtonInstall=&Instaliraj
ButtonFinish=&Zavrsi
WizardLicense=Licence i obavestenja trecih strana
LicenseLabel=Procitajte obavestenja o licencama trecih strana pre nastavka.
LicenseLabel3=Instalacija sadrzi komponente trecih strana. Ekspertiza Camera Bridge nema poseban EULA dokument. Prihvatom nastavljate instalaciju.
LicenseAccepted=Prihvatam licencu i obavestenja trecih strana
LicenseNotAccepted=Ne prihvatam
WizardInfoBefore=Informacije o aplikaciji
InfoBeforeLabel=Procitajte informacije o aplikaciji pre nastavka.
InfoBeforeClickLabel=Kada ste spremni, kliknite Napred.
WizardSelectDir=Izbor instalacionog foldera
SelectDirDesc=Gde zelite da se instalira Ekspertiza Camera Bridge {#MyAppVersion}?
SelectDirLabel3=Instalacija ce staviti Ekspertiza Camera Bridge {#MyAppVersion} u sledeci folder.
SelectDirBrowseLabel=Za nastavak kliknite Napred. Za drugi folder kliknite Pregledaj.
WizardSelectTasks=Izbor dodatnih zadataka
SelectTasksDesc=Koje dodatne zadatke zelite da izvrsi instalacija?
SelectTasksLabel2=Izaberite dodatne zadatke za instalaciju, pa kliknite Napred.
WizardReady=Spremno za instalaciju
ReadyLabel1=Instalacija je spremna da instalira Ekspertiza Camera Bridge {#MyAppVersion}.
ReadyLabel2a=Kliknite Instaliraj za nastavak ili Nazad za izmenu podesavanja.
ReadyLabel2b=Kliknite Instaliraj za nastavak.
WizardInstalling=Instalacija u toku
InstallingLabel=Sacekajte dok se Bridge instalira.
FinishedHeadingLabel=Instalacija je zavrsena
FinishedLabel=Instalacija Ekspertiza Camera Bridge {#MyAppVersion} je uspesno zavrsena.%n%nKorisnicki podaci i fotografije u %LOCALAPPDATA%\EkspertizaCameraBridgePoC nisu dirani.

[Code]
const
  DIR_EMPTY = 0;
  DIR_OURS = 1;
  DIR_FOREIGN = 3;
  MIN_FREE_BYTES = 230686720; // ~220 MB

var
  AllowNonEmpty: Boolean;

function HasCmdParam(const Param: String): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
  begin
    if Lowercase(ParamStr(I)) = Lowercase('/' + Param) then
    begin
      Result := True;
      Exit;
    end;
  end;
end;

function IsDirEmpty(const Dir: String): Boolean;
var
  FindRec: TFindRec;
begin
  Result := True;
  if not DirExists(Dir) then Exit;
  if FindFirst(Dir + '\*', FindRec) then
  begin
    try
      repeat
        if (FindRec.Name <> '.') and (FindRec.Name <> '..') then
        begin
          Result := False;
          Exit;
        end;
      until not FindNext(FindRec);
    finally
      FindClose(FindRec);
    end;
  end;
end;

function ClassifyDir(const Dir: String): Integer;
begin
  if (not DirExists(Dir)) or IsDirEmpty(Dir) then
  begin
    Result := DIR_EMPTY;
    Exit;
  end;
  if FileExists(Dir + '\EkspertizaCameraBridge.exe') and FileExists(Dir + '\assets\ekspertiza_logo.png') then
  begin
    Result := DIR_OURS;
    Exit;
  end;
  Result := DIR_FOREIGN;
end;

function InitializeSetup(): Boolean;
var
  WinVer: TWindowsVersion;
  FreeBytes, TotalBytes: Int64;
  OldWindows: Boolean;
begin
  Result := True;
  AllowNonEmpty := HasCmdParam('ALLOWNONEMPTY=1');
  GetWindowsVersionEx(WinVer);
  OldWindows := (WinVer.Major < 10) or ((WinVer.Major = 10) and (WinVer.Build < 19045));
  Log('Preflight: Windows ' + IntToStr(WinVer.Major) + '.' + IntToStr(WinVer.Minor) + ' build ' + IntToStr(WinVer.Build));
  if OldWindows then
  begin
    SuppressibleMsgBox('Ekspertiza Camera Bridge 1.1.0 zahteva Windows 10 22H2 x64 (build 19045) ili noviji, odnosno Windows 11 x64. Instalacija se prekida.', mbCriticalError, MB_OK, IDOK);
    Result := False;
    Exit;
  end;
  FreeBytes := 0;
  TotalBytes := 0;
  if (not GetSpaceOnDisk64(ExpandConstant('{localappdata}'), FreeBytes, TotalBytes)) or (FreeBytes < MIN_FREE_BYTES) then
  begin
    SuppressibleMsgBox('Nema dovoljno slobodnog prostora u %LOCALAPPDATA% (potrebno je najmanje 220 MB).', mbCriticalError, MB_OK, IDOK);
    Result := False;
    Exit;
  end;
  Log('Preflight: disk freeBytes=' + IntToStr(FreeBytes));
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Dir: String;
  C: Integer;
begin
  Result := True;
  if CurPageID = wpSelectDir then
  begin
    Dir := WizardDirValue;
    C := ClassifyDir(Dir);
    if C = DIR_FOREIGN then
    begin
      if AllowNonEmpty then
        Log('Preflight: non-empty unknown folder allowed by /ALLOWNONEMPTY=1: ' + Dir)
      else if WizardSilent then
      begin
        Result := False;
        Exit;
      end
      else
      begin
        if SuppressibleMsgBox('Folder nije prazan i ne sadrzi postojecu Ekspertiza Camera Bridge instalaciju.' #13#10#13#10 + 'Instalacija u taj folder nece obrisati nepoznate fajlove, ali postojeci fajlovi sa istim imenima mogu biti zamenjeni. Zelite li da nastavite?', mbConfirmation, MB_YESNO, IDNO) <> IDYES then
        begin
          Result := False;
          Exit;
        end;
      end;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Dir: String;
  C: Integer;
  FreeBytes, TotalBytes: Int64;
begin
  Result := '';
  NeedsRestart := False;
  Dir := WizardDirValue;
  C := ClassifyDir(Dir);
  if (C = DIR_FOREIGN) and (not AllowNonEmpty) and WizardSilent then
  begin
    Result := 'Folder nije prazan. U tihom rezimu instalacija u nepoznat neprazan folder nije dozvoljena bez /ALLOWNONEMPTY=1.';
    Exit;
  end;
  FreeBytes := 0;
  TotalBytes := 0;
  if (not GetSpaceOnDisk64(ExpandConstant('{localappdata}'), FreeBytes, TotalBytes)) or (FreeBytes < MIN_FREE_BYTES) then
  begin
    Result := 'Nema dovoljno slobodnog prostora (potrebno je najmanje 220 MB).';
    Exit;
  end;
end;
