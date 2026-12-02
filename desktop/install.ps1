# Installs Electron on the Windows side and puts a "Coding Study" shortcut on the desktop.
# Run by `./start.sh install`. Needs Node.js on Windows.
$ErrorActionPreference = 'Stop'
$base = "$env:LOCALAPPDATA\CodingStudy"
New-Item -ItemType Directory -Force $base | Out-Null
$exe = "$base\node_modules\electron\dist\electron.exe"
if (-not (Test-Path $exe)) {
  npm install --prefix $base electron --no-audit --no-fund --loglevel=error
  Push-Location "$base\node_modules\electron"; node install.js; Pop-Location  # npm may skip this download step
}
Copy-Item "$PSScriptRoot\..\icon.ico" "$base\icon.ico" -Force
$s = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\Coding Study.lnk")
$s.TargetPath = $exe
$s.Arguments = "`"$PSScriptRoot`""
$s.IconLocation = "$base\icon.ico"
$s.Save()
