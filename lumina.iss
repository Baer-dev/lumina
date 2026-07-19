; ============================================================================
;  Lumina - Inno Setup installer script (Hill C, per-user, no admin)
;
;  What this does today:
;    - installs the frozen backend\dist\Lumina folder into the user's own
;      AppData (NO admin prompt, ever)
;    - creates Start Menu + optional desktop shortcuts, wearing the orb icon
;    - registers a clean uninstaller that NEVER touches the user's YourAI data
;
;  What we add next (later passes):
;    - detect/install Ollama if missing
;    - the narrated first-run "give it a brain" wizard
;
;  To build: open this file in Inno Setup Compiler, press F9 (Compile).
;  Output: Lumina-Setup-v1.x.x.exe in the Output\ folder.
; ============================================================================

#define MyAppName "Lumina"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "baer-dev"
#define MyAppExeName "Lumina.exe"

[Setup]
AppId={{7A6C1E2F-9B4D-4C8A-BE31-2F0D5E8A1C77}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}

; --- PER-USER INSTALL: no admin required ---
; lowest = run as the normal user, no elevation prompt.
PrivilegesRequired=lowest
; Install into the user's own app folder instead of Program Files.
DefaultDirName={userappdata}\..\Local\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}

; The filename derives from MyAppVersion above: bump once, both agree.
OutputBaseFilename=Lumina-Setup-v{#MyAppVersion}
OutputDir=Output
Compression=lzma2/max
SolidCompression=yes
SetupIconFile=assets\lumina.ico
WizardStyle=modern
DisableProgramGroupPage=yes
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible

; --- UPGRADES OVER A RUNNING LUMINA ---
; Our lights-off watchdog keeps the backend alive ~60-90s after the window
; closes, so "quit and immediately run the updater" meets a live process.
; CloseApplications makes the installer detect and close it cleanly instead
; of failing on locked files; no auto-restart -- the post-install checkbox
; handles the relaunch.
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
; The payload: the entire frozen app (Lumina.exe + _internal).
Source: "backend\dist\Lumina\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; The icon, shipped into the install folder so shortcuts can point at it.
Source: "assets\lumina.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\lumina.ico"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\lumina.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[Code]
{ The uninstall receipt: said at the exact moment it matters. ASCII only --
  this file is ANSI-encoded, so fancy dashes would garble in the message box.
  Paragraph two records two DELIBERATE leftovers (decided 7/10): the model
  caches stay (expensive to re-download; keeps the wizard's "happens once"
  promise true across reinstalls), and a browser-app shortcut, if the person
  made one, is the browser's to remove -- announced, not engineered around. }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    MsgBox('Lumina has been removed. Your conversations, memories, and notes'
      + ' are still in the YourAI folder in your user directory - untouched.'
      + ' Removing her never removes you. If you want those gone too, delete'
      + ' that folder yourself.'#13#10#13#10
      + 'Also staying, on purpose: her downloaded voice files (in the'
      + ' .cache folder) and Ollama with its brains - so a reinstall skips'
      + ' the big downloads. Delete those yourself if you want the space'
      + ' back. And if you added Lumina as a browser app, that shortcut is'
      + ' removed from inside the browser.', mbInformation, MB_OK);
end;
