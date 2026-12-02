# Puts the desktop app on Windows: Electron (downloaded directly, no Node.js needed) and a
# "Coding Study" shortcut on the desktop. Run by `./start.sh install`.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest is very slow with the progress bar
$electron = '45.6.0'
$base = "$env:LOCALAPPDATA\CodingStudy"
$exe = "$base\electron\electron.exe"
New-Item -ItemType Directory -Force $base | Out-Null
if (-not (Test-Path $exe)) {
  Write-Host "Downloading the desktop window (Electron $electron, ~110 MB)..."
  $zip = "$base\electron.zip"
  Invoke-WebRequest "https://github.com/electron/electron/releases/download/v$electron/electron-v$electron-win32-x64.zip" -OutFile $zip -UseBasicParsing
  Expand-Archive $zip "$base\electron" -Force
  Remove-Item $zip
}
Copy-Item "$PSScriptRoot\..\icon.ico" "$base\icon.ico" -Force
$s = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\Coding Study.lnk")
$s.TargetPath = $exe
$s.Arguments = "`"$PSScriptRoot`""
$s.IconLocation = "$base\icon.ico"
$s.Save()
