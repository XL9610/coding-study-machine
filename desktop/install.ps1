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
  $name = "electron-v$electron-win32-x64.zip"
  # curl.exe (built into Windows) resumes where a dropped connection left off; GitHub downloads
  # get reset on some networks, so after a few tries fall back to the npmmirror copy.
  $urls = "https://github.com/electron/electron/releases/download/v$electron/$name",
          "https://cdn.npmmirror.com/binaries/electron/$electron/$name"
  $done = $false
  # curl is given a plain relative file name: some curl builds can't open a full path that contains
  # a non-English Windows user name (e.g. Chinese characters in C:\Users\<name>).
  Push-Location $base
  [Environment]::CurrentDirectory = $base
  foreach ($url in $urls) {
    foreach ($try in 1..3) {
      curl.exe -fL --progress-bar --connect-timeout 15 --retry 3 -C - -o electron.zip $url
      if ($LASTEXITCODE -eq 0) { $done = $true; break }
      Write-Host "Download interrupted, retrying..."
    }
    if ($done) { break }
  }
  Pop-Location
  if (-not $done) { throw "Couldn't download Electron. Check the internet connection and run the installer again." }
  try { Expand-Archive $zip "$base\electron" -Force }
  catch { Remove-Item $zip; throw "The Electron download was damaged. Run the installer again." }
  Remove-Item $zip
}
Copy-Item "$PSScriptRoot\..\icon.ico" "$base\icon.ico" -Force
$s = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\Coding Study.lnk")
$s.TargetPath = $exe
$s.Arguments = "`"$PSScriptRoot`""
$s.IconLocation = "$base\icon.ico"
$s.Save()
