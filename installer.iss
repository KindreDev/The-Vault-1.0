; Inno Setup 6 script for The Vault
; Requires: PyInstaller output at dist\vault\
; Output:   dist\VaultSetup.exe

#define AppName      "The Vault"
#define AppVersion   "2.1.0"
#define AppPublisher "The Vault"
#define AppURL       "https://vault-app.site"
#define AppExeName   "vault.exe"

#if !FileExists(AddBackslash(SourcePath) + "dist\vault\vault.exe")
  #error "Build the 2.0 app with build.bat before compiling this installer."
#elif GetVersionNumbersString(AddBackslash(SourcePath) + "dist\vault\vault.exe") != AppVersion + ".0"
  #error "The packaged vault.exe is stale. Rebuild with build.bat before compiling this installer."
#endif

[Setup]
; The Vault's own AppId. Never change it again: Windows and the updater use it
; to recognise existing installs. Releases up to 2.1.x used the placeholder
; {A1B2C3D4-E5F6-7890-ABCD-EF1234567890}, which other apps share; [Code] below
; adopts and retires those installs.
AppId={{A07A8E33-E06F-47C6-ADAA-457BB58C81A5}
AppName={#AppName}
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}
VersionInfoProductVersion={#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
AppUpdatesURL={#AppURL}
DefaultDirName={code:GetDefaultDir}
DefaultGroupName={#AppName}
; Don't require admin — installs to user's AppData\Local if user-mode
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=dist
OutputBaseFilename=VaultSetup
SetupIconFile=frontend\public\favicon.ico
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
DisableDirPage=no
; Allow non-admin install
PrivilegesRequired=lowest
UninstallDisplayName={#AppName}
; DisableWelcomePage=no
LicenseFile=
; The app writes data to %APPDATA%\TheVault, not the install dir
; so the install dir itself can be read-only (Program Files)

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Additional icons:"

[Files]
; Copy the entire PyInstaller output directory
Source: "dist\vault\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; Start Menu
Name: "{group}\{#AppName}";           Filename: "{app}\{#AppExeName}"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
; Desktop (optional, user-selectable)
Name: "{userdesktop}\{#AppName}";     Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Registry]
; Register in Add/Remove Programs with an "Open" verb
Root: HKCU; Subkey: "Software\TheVault"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Flags: uninsdeletekey

[Run]
; Rebuild VLC's plugin cache against the installed files. Setup rounds file
; timestamps to 2 seconds, which invalidates entries in the cache built by
; build.bat; VLC would then rescan those plugins on the first video. Runs
; before either launch entry, in interactive and silent installs.
Filename: "{app}\_internal\vlc\vlc-cache-gen.exe"; \
  Parameters: """{app}\_internal\vlc\plugins"""; \
  Flags: runhidden waituntilterminated
; Offer to launch the app when the installer finishes (interactive installs)
Filename: "{app}\{#AppExeName}"; \
  Description: "Launch {#AppName} now"; \
  Flags: nowait postinstall skipifsilent
; Auto-relaunch after a silent auto-update (the running app exits itself, so
; /RESTARTAPPLICATIONS can't bring it back — start it explicitly here instead)
Filename: "{app}\{#AppExeName}"; Flags: nowait; Check: WizardSilent

[UninstallRun]
; Nothing special on uninstall — user data stays in %APPDATA%\TheVault

[Code]
const
  UninstallRoot = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\';
  LegacyAppKey  = '{A1B2C3D4-E5F6-7890-ABCD-EF1234567890}_is1';

var
  LegacyFound: Boolean;
  LegacyRoot: Integer;
  LegacyDir: String;

// An install made under the old placeholder AppId. Other apps use that same
// placeholder, so it only counts when it is named The Vault and its folder
// still holds vault.exe.
function ReadLegacyInstall(Root: Integer): Boolean;
var
  Name, Dir: String;
begin
  Result := False;
  if RegQueryStringValue(Root, UninstallRoot + LegacyAppKey, 'DisplayName', Name) and
     (CompareText(Name, '{#AppName}') = 0) and
     RegQueryStringValue(Root, UninstallRoot + LegacyAppKey, 'InstallLocation', Dir) and
     FileExists(AddBackslash(Dir) + '{#AppExeName}') then
  begin
    LegacyRoot := Root;
    LegacyDir := RemoveBackslashUnlessRoot(Dir);
    Result := True;
  end;
end;

function InitializeSetup(): Boolean;
begin
  LegacyFound := ReadLegacyInstall(HKCU) or ReadLegacyInstall(HKLM);
  Result := True;
end;

// Upgrades from the old AppId install into the same folder as before.
function GetDefaultDir(Param: String): String;
begin
  if LegacyFound then
    Result := LegacyDir
  else
    Result := ExpandConstant('{autopf}\TheVault');
end;

// Once this version is installed over the old one, remove the old Add/Remove
// Programs entry and its uninstaller so only one The Vault is listed. An old
// install in a different folder is left alone so it can still be uninstalled.
procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and LegacyFound and
     (CompareText(AddBackslash(LegacyDir), AddBackslash(ExpandConstant('{app}'))) = 0) then
  begin
    RegDeleteKeyIncludingSubkeys(LegacyRoot, UninstallRoot + LegacyAppKey);
    if CompareText(ExpandConstant('{uninstallexe}'),
                   AddBackslash(LegacyDir) + 'unins000.exe') <> 0 then
    begin
      DeleteFile(AddBackslash(LegacyDir) + 'unins000.exe');
      DeleteFile(AddBackslash(LegacyDir) + 'unins000.dat');
    end;
  end;
end;

// Show a note about user data after uninstall
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    MsgBox('The Vault has been uninstalled.' + #13#10 + #13#10 +
           'Your library data (database + thumbnails) is kept at:' + #13#10 +
           ExpandConstant('{userappdata}') + '\TheVault\' + #13#10 + #13#10 +
           'Delete that folder manually if you want to remove all data.',
           mbInformation, MB_OK);
end;
