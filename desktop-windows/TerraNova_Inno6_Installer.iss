; ============================================================================
; TerraNova Intelligence™ — QGIS-Style Standalone Windows Installer
; Inno Setup 6 Script (64-bit x64 · Zero-Host · Offline-Ready Desktop GIS)
; Founded by Sospeter Mkombo
; ============================================================================
; Build prerequisites (automated by desktop-windows\build_windows_inno6.bat):
;   1. npm run build
;   2. node desktop-windows/bundle-server.mjs
;   3. npx electron-builder --config desktop-windows/electron-package.json --win dir
;   4. ISCC.exe desktop-windows\TerraNova_Inno6_Installer.iss
;
; Output Installer:
;   release-windows\TerraNova_Intelligence_4.3.0_Setup_x64.exe
; ============================================================================

#define MyAppName "TerraNova Intelligence"
#define MyAppVersion "4.3.0"
#define MyAppPublisher "TerraNova Intelligence (Sospeter Mkombo)"
#define MyAppExeName "TerraNova Intelligence.exe"
#define MyAppAssocExtGeo ".geojson"
#define MyAppAssocExtKml ".kml"
#define MyAppAssocExtGpx ".gpx"
#define MyAppAssocExtBak ".tnbackup"

[Setup]
AppId={{D9E6C1A4-5F3B-4A8E-9C12-7F4A0E8B2D61}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion} (64-bit Desktop GIS)
AppPublisher={#MyAppPublisher}
AppComments=Standalone Zero-Host Environmental GIS & Risk Intelligence Desktop Workstation
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=auto
AllowNoIcons=yes

; Allow per-user install (no admin needed) OR machine-wide install (like QGIS)
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog

; 64-bit Windows 10 / 11
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

; Output Setup EXE
OutputDir=..\release-windows
OutputBaseFilename=TerraNova_Intelligence_{#MyAppVersion}_Setup_x64

; Modern QGIS-caliber Wizard Branding
WizardStyle=modern
SetupIconFile=terranova.ico
WizardImageFile=wizard-sidebar.bmp
WizardSmallImageFile=wizard-header.bmp
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} {#MyAppVersion} (Desktop GIS)

; License & Architecture Info pages
LicenseFile=LICENSE.txt
InfoBeforeFile=INSTALL_INFO.txt

; High-ratio solid compression for clean single-file Setup.exe
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes

; Refresh Explorer file icons and close running instances safely on upgrade
ChangesAssociations=yes
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Components]
Name: "core"; Description: "TerraNova Intelligence Desktop GIS Core & Embedded Local Engine (Required)"; Types: full compact custom; Flags: fixed
Name: "shortcuts"; Description: "Windows Desktop & Start Menu Shortcuts"; Types: full compact custom
Name: "associations"; Description: "GIS Spatial File Associations (.geojson, .kml, .gpx, .tnbackup)"; Types: full custom

[Tasks]
Name: "desktopicon"; Description: "Create a &Desktop shortcut (QGIS-style quick launch)"; GroupDescription: "Desktop Shortcuts:"; Components: shortcuts
Name: "startmenuvault"; Description: "Add 'Open Local GIS Data Vault' shortcut to Start Menu"; GroupDescription: "Desktop Shortcuts:"; Components: shortcuts
Name: "assoc_geojson"; Description: "Associate .geojson files with TerraNova Intelligence"; GroupDescription: "GIS File Associations:"; Components: associations
Name: "assoc_kml"; Description: "Associate .kml files with TerraNova Intelligence"; GroupDescription: "GIS File Associations:"; Components: associations
Name: "assoc_gpx"; Description: "Associate .gpx GPS track files with TerraNova Intelligence"; GroupDescription: "GIS File Associations:"; Components: associations
Name: "assoc_tnbackup"; Description: "Associate .tnbackup encrypted vault backups with TerraNova Intelligence"; GroupDescription: "GIS File Associations:"; Components: associations

[Dirs]
Name: "{localappdata}\TerraNova Intelligence\data"; Permissions: users-modify
Name: "{userdocs}\TerraNova GIS Projects"; Permissions: users-modify

[Files]
; Full standalone unpacked Electron + embedded local 127.0.0.1 server + production GIS UI
Source: "..\release-windows\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Components: core
Source: "terranova.ico"; DestDir: "{app}"; Flags: ignoreversion; Components: core
Source: "LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion; Components: core

[Icons]
; Start Menu Group
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\terranova.ico"; Comment: "Launch TerraNova Intelligence Standalone Desktop GIS"; Components: shortcuts
Name: "{group}\Open Local GIS Data Vault"; Filename: "{localappdata}\TerraNova Intelligence\data"; Comment: "Open local encrypted GIS database and shapefiles folder"; Tasks: startmenuvault
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"; Components: shortcuts

; Desktop Icon (like QGIS Desktop)
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\terranova.ico"; Comment: "TerraNova Intelligence Standalone Desktop GIS (Zero Host)"; Tasks: desktopicon

[Registry]
; .geojson file association
Root: HKA; Subkey: "Software\Classes\{#MyAppAssocExtGeo}"; ValueType: string; ValueName: ""; ValueData: "TerraNova.GeoJSON"; Flags: uninsdeletevalue; Tasks: assoc_geojson
Root: HKA; Subkey: "Software\Classes\TerraNova.GeoJSON"; ValueType: string; ValueName: ""; ValueData: "TerraNova GeoJSON Spatial Layer"; Flags: uninsdeletekey; Tasks: assoc_geojson
Root: HKA; Subkey: "Software\Classes\TerraNova.GeoJSON\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\terranova.ico,0"; Tasks: assoc_geojson
Root: HKA; Subkey: "Software\Classes\TerraNova.GeoJSON\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" ""%1"""; Tasks: assoc_geojson

; .kml file association
Root: HKA; Subkey: "Software\Classes\{#MyAppAssocExtKml}"; ValueType: string; ValueName: ""; ValueData: "TerraNova.KML"; Flags: uninsdeletevalue; Tasks: assoc_kml
Root: HKA; Subkey: "Software\Classes\TerraNova.KML"; ValueType: string; ValueName: ""; ValueData: "TerraNova KML Geospatial File"; Flags: uninsdeletekey; Tasks: assoc_kml
Root: HKA; Subkey: "Software\Classes\TerraNova.KML\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\terranova.ico,0"; Tasks: assoc_kml
Root: HKA; Subkey: "Software\Classes\TerraNova.KML\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" ""%1"""; Tasks: assoc_kml

; .gpx file association
Root: HKA; Subkey: "Software\Classes\{#MyAppAssocExtGpx}"; ValueType: string; ValueName: ""; ValueData: "TerraNova.GPX"; Flags: uninsdeletevalue; Tasks: assoc_gpx
Root: HKA; Subkey: "Software\Classes\TerraNova.GPX"; ValueType: string; ValueName: ""; ValueData: "TerraNova GPX Field Waypoints"; Flags: uninsdeletekey; Tasks: assoc_gpx
Root: HKA; Subkey: "Software\Classes\TerraNova.GPX\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\terranova.ico,0"; Tasks: assoc_gpx
Root: HKA; Subkey: "Software\Classes\TerraNova.GPX\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" ""%1"""; Tasks: assoc_gpx

; .tnbackup encrypted vault file association
Root: HKA; Subkey: "Software\Classes\{#MyAppAssocExtBak}"; ValueType: string; ValueName: ""; ValueData: "TerraNova.VaultBackup"; Flags: uninsdeletevalue; Tasks: assoc_tnbackup
Root: HKA; Subkey: "Software\Classes\TerraNova.VaultBackup"; ValueType: string; ValueName: ""; ValueData: "TerraNova Encrypted GIS Vault Backup"; Flags: uninsdeletekey; Tasks: assoc_tnbackup
Root: HKA; Subkey: "Software\Classes\TerraNova.VaultBackup\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\terranova.ico,0"; Tasks: assoc_tnbackup
Root: HKA; Subkey: "Software\Classes\TerraNova.VaultBackup\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" ""%1"""; Tasks: assoc_tnbackup

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName} Desktop GIS now"; Flags: nowait postinstall skipifsilent

[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataPath: string;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataPath := ExpandConstant('{localappdata}\TerraNova Intelligence');
    if DirExists(DataPath) then
    begin
      if MsgBox(
        'Do you also want to delete your local TerraNova GIS database, shapefiles, and encrypted backups stored in:' + #13#10 +
        DataPath + #13#10#13#10 +
        'Select NO (Recommended) to keep your GIS data safe for future reinstalls or upgrades.',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      begin
        DelTree(DataPath, True, True, True);
      end;
    end;
  end;
end;
