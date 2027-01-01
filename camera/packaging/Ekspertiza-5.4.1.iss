; Ekspertiza 5.4.1 + Ekspertiza Camera Bridge 1.1.0 — combined per-user Windows installer.
; Compiled by packaging/build-release.ps1 with pinned Inno Setup 7.1.1 x64 from a clean staging copy.
#define MyAppName "Ekspertiza"
#define MyAppVersion "5.4.1"
#define MyReleaseId "2027.01.01-ui-ux-fixes"
#define MyBridgeVersion "1.1.0"

[Setup]
AppId={{A4AE88B7-92A1-47CD-9371-C7DA28BB97F2}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion} + Ekspertiza Camera Bridge {#MyBridgeVersion}
AppPublisher=Ekspertiza
AppPublisherURL=https://github.com/vlacar46/ekspertiza
AppSupportURL=https://github.com/vlacar46/ekspertiza
AppUpdatesURL=https://github.com/vlacar46/ekspertiza/releases
VersionInfoCompany=Ekspertiza
VersionInfoDescription=Ekspertiza 5.4.1 + Ekspertiza Camera Bridge 1.1.0 Setup
VersionInfoProductName=Ekspertiza
VersionInfoProductVersion=5.4.1
VersionInfoVersion=5.4.1.0
DefaultDirName={localappdata}\Programs\Ekspertiza
DefaultGroupName=Ekspertiza {#MyAppVersion}
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupArchitecture=x64
MinVersion=10.0.19045
OutputDir=out
OutputBaseFilename=Ekspertiza-{#MyAppVersion}-Setup
SetupIconFile=Ekspertiza\app\icon.ico
UninstallDisplayIcon={app}\app\icon.ico
UninstallDisplayName=Ekspertiza {#MyAppVersion} + Ekspertiza Camera Bridge {#MyBridgeVersion}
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
Name: "desktopicon"; Description: "Kreiraj Desktop precicu za Ekspertizu"; GroupDescription: "Dodatne precice:"; Flags: unchecked
Name: "autostart"; Description: "Automatski pokreni Ekspertiza Camera Bridge pri prijavi korisnika"; GroupDescription: "Pokretanje:"; Flags: checkedonce

[Files]
Source: "Ekspertiza\EkspertizaLauncher.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\EkspertizaLauncher.exe.config"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\Microsoft.Web.WebView2.Core.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\Microsoft.Web.WebView2.WinForms.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\NOTICE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\launcher.config.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "Ekspertiza\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "Bridge\EkspertizaCameraBridge.exe"; DestDir: "{app}\Bridge"; Flags: ignoreversion
Source: "Bridge\assets\*"; DestDir: "{app}\Bridge\assets"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "Bridge\README.txt"; DestDir: "{app}\Bridge"; Flags: ignoreversion
Source: "assets\THIRD-PARTY-LICENSES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\APP-INFO.txt"; DestDir: "{app}"; DestName: "Informacije-o-aplikaciji.txt"; Flags: ignoreversion

[Icons]
Name: "{group}\Ekspertiza {#MyAppVersion}"; Filename: "{app}\EkspertizaLauncher.exe"; WorkingDir: "{app}"; IconFilename: "{app}\app\icon.ico"; Comment: "Ekspertiza {#MyAppVersion}"
Name: "{group}\Ekspertiza Camera Bridge {#MyBridgeVersion}"; Filename: "{app}\Bridge\EkspertizaCameraBridge.exe"; WorkingDir: "{app}\Bridge"; IconFilename: "{app}\Bridge\EkspertizaCameraBridge.exe"; Comment: "Ekspertiza Camera Bridge {#MyBridgeVersion}"
Name: "{userdesktop}\Ekspertiza {#MyAppVersion}"; Filename: "{app}\EkspertizaLauncher.exe"; WorkingDir: "{app}"; IconFilename: "{app}\app\icon.ico"; Comment: "Ekspertiza {#MyAppVersion}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "EkspertizaCameraBridge"; ValueData: """{app}\Bridge\EkspertizaCameraBridge.exe"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\Bridge\EkspertizaCameraBridge.exe"; Description: "Pokreni Ekspertiza Camera Bridge sada"; Flags: nowait postinstall skipifsilent unchecked

[UninstallDelete]
; No user data is stored under {app}. Uninstaller removes only files/shortcuts/Run value it installed.

[Messages]
ButtonBack=< &Nazad
ButtonNext=Napred &>
ButtonCancel=Otkazi
ButtonInstall=&Instaliraj
ButtonFinish=&Zavrsi
WizardLicense=Licence i obavestenja trecih strana
LicenseLabel=Procitajte obavestenja o licencama trecih strana pre nastavka.
LicenseLabel3=Instalacija sadrzi komponente trecih strana. Ekspertiza nema poseban EULA dokument. Prihvatom nastavljate instalaciju.
LicenseAccepted=Prihvatam licencu i obavestenja trecih strana
LicenseNotAccepted=Ne prihvatam
WizardInfoBefore=Informacije o aplikaciji
InfoBeforeLabel=Procitajte informacije o aplikaciji pre nastavka.
InfoBeforeClickLabel=Kada ste spremni, kliknite Napred.
WizardSelectDir=Izbor instalacionog foldera
SelectDirDesc=Gde zelite da se instalira Ekspertiza {#MyAppVersion} + Camera Bridge?
SelectDirLabel3=Instalacija ce staviti Ekspertizu {#MyAppVersion} i Ekspertiza Camera Bridge {#MyBridgeVersion} u sledeci folder.
SelectDirBrowseLabel=Za nastavak kliknite Napred. Za drugi folder kliknite Pregledaj.
WizardSelectTasks=Izbor dodatnih zadataka
SelectTasksDesc=Koje dodatne zadatke zelite da izvrsi instalacija?
SelectTasksLabel2=Izaberite dodatne zadatke za instalaciju, pa kliknite Napred.
WizardReady=Spremno za instalaciju
ReadyLabel1=Instalacija je spremna da instalira Ekspertizu {#MyAppVersion} i Ekspertiza Camera Bridge {#MyBridgeVersion}.
ReadyLabel2a=Kliknite Instaliraj za nastavak ili Nazad za izmenu podesavanja.
ReadyLabel2b=Kliknite Instaliraj za nastavak.
WizardInstalling=Instalacija u toku
InstallingLabel=Sacekajte dok se aplikacije instaliraju.
FinishedHeadingLabel=Instalacija je zavrsena
FinishedLabel=Instalacija Ekspertize {#MyAppVersion} i Ekspertiza Camera Bridge {#MyBridgeVersion} je uspesno zavrsena.%n%nKorisnicki podaci, fotografije i IndexedDB nisu dirani. Bridge se moze pokrenuti iz Start menija ili automatski pri prijavi ako je opcija izabrana.

[Code]
const
  DIR_EMPTY = 0;
  DIR_OURS = 1;
  DIR_OTHER_EKS = 2;
  DIR_FOREIGN = 3;
  MIN_FREE_BYTES = 262144000; // ~250 MB (self-contained Bridge + app)

var
  AllowNonEmpty: Boolean;
  DotNetOk: Boolean;
  WebView2Ok: Boolean;
  DiskOk: Boolean;
  DetectedDotNetRelease: Cardinal;
  DetectedFreeBytes: Int64;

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

function DetectDotNet48(var Release: Cardinal): Boolean;
var
  R: Cardinal;
begin
  Release := 0;
  if RegQueryDWordValue(HKLM, 'SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full', 'Release', R) then
    Release := R
  else if RegQueryDWordValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\NET Framework Setup\NDP\v4\Full', 'Release', R) then
    Release := R;
  Result := (Release >= 528040);
end;

function WebView2VersionUsable(const S: String): Boolean;
begin
  Result := (S <> '') and (S <> '0.0.0.0');
end;

function DetectWebView2(var Version: String): Boolean;
var
  Pv: String;
begin
  Version := '';
  Result := False;
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Pv) and WebView2VersionUsable(Pv) then
  begin
    Version := Pv;
    Result := True;
  end
  else if RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Pv) and WebView2VersionUsable(Pv) then
  begin
    Version := Pv;
    Result := True;
  end
  else if RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Pv) and WebView2VersionUsable(Pv) then
  begin
    Version := Pv;
    Result := True;
  end;
end;

function JsonGetString(const Json, Key: String; var Value: String): Boolean;
var
  P: Integer;
  Rest: String;
begin
  Result := False;
  Value := '';
  P := Pos('"' + Key + '"', Json);
  if P = 0 then Exit;
  Rest := Copy(Json, P + Length(Key) + 2, Length(Json));
  P := Pos(':', Rest);
  if P = 0 then Exit;
  Rest := Copy(Rest, P + 1, Length(Rest));
  P := Pos('"', Rest);
  if P = 0 then Exit;
  Rest := Copy(Rest, P + 1, Length(Rest));
  P := Pos('"', Rest);
  if P = 0 then Exit;
  Value := Copy(Rest, 1, P - 1);
  Result := True;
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
var
  Json, App, VPath: String;
  JsonRaw: AnsiString;
begin
  Result := DIR_FOREIGN;
  if (not DirExists(Dir)) or IsDirEmpty(Dir) then
  begin
    Result := DIR_EMPTY;
    Exit;
  end;

  // Never install into the app folder itself.
  VPath := Dir + '\version.json';
  if FileExists(VPath) and LoadStringFromFile(VPath, JsonRaw) then
  begin
    Json := String(JsonRaw);
    if JsonGetString(Json, 'app', App) and (Lowercase(App) = 'ekspertiza') then
    begin
      Result := DIR_OTHER_EKS;
      Exit;
    end;
  end;

  VPath := Dir + '\app\version.json';
  if FileExists(VPath) and LoadStringFromFile(VPath, JsonRaw) then
  begin
    Json := String(JsonRaw);
    if JsonGetString(Json, 'app', App) and (Lowercase(App) = 'ekspertiza') then
    begin
      // Existing Ekspertiza installation (with its launcher): safe in-place upgrade/repair.
      if FileExists(Dir + '\EkspertizaLauncher.exe') then
        Result := DIR_OURS
      else
        Result := DIR_OTHER_EKS;
      Exit;
    end;
  end;

  if FileExists(Dir + '\EkspertizaLauncher.exe') or FileExists(Dir + '\app\index.html') then
    Result := DIR_OTHER_EKS;
end;

function InitializeSetup(): Boolean;
var
  WinVer: TWindowsVersion;
  Release: Cardinal;
  WVVersion: String;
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
    SuppressibleMsgBox('Ekspertiza 5.4.1 zahteva Windows 10 22H2 x64 (build 19045) ili noviji, odnosno Windows 11 x64. Instalacija se prekida.', mbCriticalError, MB_OK, IDOK);
    Result := False;
    Exit;
  end;

  DotNetOk := DetectDotNet48(Release);
  DetectedDotNetRelease := Release;
  Log('Preflight: .NET Framework 4.8 ok=' + IntToStr(Ord(DotNetOk)) + ' release=' + IntToStr(Release));
  if not DotNetOk then
  begin
    SuppressibleMsgBox('Ekspertiza 5.4.1 zahteva Microsoft .NET Framework 4.8, koji nije pronaden na ovom racunaru.' #13#10#13#10 + 'Instalirajte .NET Framework 4.8 sa https://dotnet.microsoft.com/download/dotnet-framework/net48, pa pokrenite instalaciju ponovo. Ekspertiza Camera Bridge je self-contained i ne zavisi od .NET Framework-a.', mbCriticalError, MB_OK, IDOK);
    Result := False;
    Exit;
  end;

  WebView2Ok := DetectWebView2(WVVersion);
  Log('Preflight: WebView2 ok=' + IntToStr(Ord(WebView2Ok)) + ' version=' + WVVersion);
  if not WebView2Ok then
    SuppressibleMsgBox('Microsoft Edge WebView2 Runtime nije pronaden. Ekspertiza moze da nastavi instalaciju, ali ce pri pokretanju traziti Runtime ili ponuditi podrazumevani pregledac.' #13#10#13#10 + 'Preporuceno: instalirajte WebView2 Runtime sa https://developer.microsoft.com/microsoft-edge/webview2/', mbInformation, MB_OK, IDOK);

  FreeBytes := 0;
  TotalBytes := 0;
  DiskOk := GetSpaceOnDisk64(ExpandConstant('{localappdata}'), FreeBytes, TotalBytes) and (FreeBytes >= MIN_FREE_BYTES);
  DetectedFreeBytes := FreeBytes;
  Log('Preflight: disk ok=' + IntToStr(Ord(DiskOk)) + ' freeBytes=' + IntToStr(FreeBytes));
  if not DiskOk then
  begin
    SuppressibleMsgBox('Nema dovoljno slobodnog prostora u %LOCALAPPDATA% (potrebno je najmanje 250 MB).', mbCriticalError, MB_OK, IDOK);
    Result := False;
    Exit;
  end;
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
    if C = DIR_OTHER_EKS then
    begin
      Log('Preflight: blocked directory (other Ekspertiza part or app folder): ' + Dir);
      SuppressibleMsgBox('Izabrani folder vec sadrzi drugu Ekspertiza instalaciju bez launcher-a, deo aplikacije ili je sam folder aplikacije. Izaberite drugi folder.', mbError, MB_OK, IDOK);
      Result := False;
      Exit;
    end;
    if C = DIR_FOREIGN then
    begin
      if AllowNonEmpty then
        Log('Preflight: non-empty unknown folder allowed by /ALLOWNONEMPTY=1: ' + Dir)
      else if WizardSilent then
      begin
        Log('Preflight: non-empty unknown folder blocked in silent mode: ' + Dir);
        Result := False;
        Exit;
      end
      else
      begin
        if SuppressibleMsgBox('Folder nije prazan i ne sadrzi postojecu Ekspertiza instalaciju.' #13#10#13#10 + 'Instalacija u taj folder nece obrisati nepoznate fajlove, ali postojeci fajlovi sa istim imenima mogu biti zamenjeni. Zelite li da nastavite?', mbConfirmation, MB_YESNO, IDNO) <> IDYES then
        begin
          Result := False;
          Exit;
        end;
      end;
    end
    else if C = DIR_OURS then
      Log('Preflight: existing Ekspertiza installation detected (upgrade/repair): ' + Dir)
    else
      Log('Preflight: new/empty folder: ' + Dir);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Dir, DiskPath: String;
  C: Integer;
  FreeBytes, TotalBytes: Int64;
begin
  Result := '';
  NeedsRestart := False;
  Dir := WizardDirValue;
  C := ClassifyDir(Dir);
  if C = DIR_OTHER_EKS then
  begin
    Result := 'Instalacija je blokirana: izabrani folder sadrzi deo druge Ekspertiza instalacije ili app folder. Izaberite drugi folder.';
    Exit;
  end;
  if (C = DIR_FOREIGN) and (not AllowNonEmpty) and WizardSilent then
  begin
    Result := 'Folder nije prazan. U tihom rezimu instalacija u nepoznat neprazan folder nije dozvoljena bez /ALLOWNONEMPTY=1.';
    Exit;
  end;
  DiskPath := ExpandConstant('{localappdata}');
  FreeBytes := 0;
  TotalBytes := 0;
  if (not GetSpaceOnDisk64(DiskPath, FreeBytes, TotalBytes)) or (FreeBytes < MIN_FREE_BYTES) then
  begin
    Result := 'Nema dovoljno slobodnog prostora (potrebno je najmanje 250 MB).';
    Exit;
  end;
end;
