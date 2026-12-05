#ifndef PayloadDir
  #error PayloadDir must point to the prepared self-contained app
#endif
#ifndef AppVersion
  #error AppVersion must match package.json
#endif
#ifndef OutputPath
  #error OutputPath must point to the release output folder
#endif

[Setup]
AppId={{B37015C8-4C39-4E53-B310-07D1B1C16D6E}
AppName=Persian Books-OCR
AppVersion={#AppVersion}
AppVerName=Persian Books-OCR V{#AppVersion}
AppPublisher=aramoj
AppPublisherURL=https://github.com/aramoj/Persian-Books-OCR
AppSupportURL=https://github.com/aramoj/Persian-Books-OCR/issues
DefaultDirName={localappdata}\Programs\Persian Books-OCR
DefaultGroupName=Persian Books-OCR
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0
OutputDir={#OutputPath}
OutputBaseFilename=Persian-Books-OCR-V{#AppVersion}-Setup-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Persian Books-OCR V{#AppVersion}
UninstallDisplayIcon={app}\runtime\node.exe
LicenseFile={#PayloadDir}\LICENSE
InfoBeforeFile={#PayloadDir}\INSTALL.txt
AppMutex=Local\PersianBooksOCR-3001
CloseApplications=no
RestartApplications=no
SetupLogging=yes

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Persian Books-OCR"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\scripts\launch.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\runtime\node.exe"
Name: "{autodesktop}\Persian Books-OCR"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\scripts\launch.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\runtime\node.exe"; Tasks: desktopicon
Name: "{group}\Uninstall Persian Books-OCR"; Filename: "{uninstallexe}"

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\scripts\launch.vbs"""; Description: "Launch Persian Books-OCR"; Flags: nowait postinstall skipifsilent
[Code]
procedure StopInstalledApp();
var
  ResultCode: Integer;
  PowerShellPath: String;
  Command: String;
begin
  PowerShellPath := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  Command := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' +
    'Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like ''*' + ExpandConstant('{localappdata}') + '\Programs\Persian Books-OCR\*'' } | Stop-Process -Force -ErrorAction SilentlyContinue; ' +
    'Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like ''*Persian Books-OCR\scripts\desktop.ps1*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"';

  if FileExists(PowerShellPath) then
    Exec(PowerShellPath, Command, '', SW_HIDE, ewWaitUntilTerminated, ResultCode)
  else
    Exec(ExpandConstant('{cmd}'), '/c powershell.exe ' + Command, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

  Sleep(500);
end;

function InitializeSetup(): Boolean;
begin
  StopInstalledApp();
  Result := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopInstalledApp();
  Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  StopInstalledApp();
  Result := True;
end;
