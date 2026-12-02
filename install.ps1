# Coding Study installer for Windows 10/11. Safe to run again: it only adds what's missing, updates, and opens the app.
#   PowerShell:  irm https://raw.githubusercontent.com/XL9610/coding-study-machine/stable/install.ps1 | iex
#   or double-click setup.cmd
$env:WSL_UTF8 = '1'
$repo = 'https://github.com/XL9610/coding-study-machine'
$self = 'https://raw.githubusercontent.com/XL9610/coding-study-machine/stable/install.ps1'
function Say($t) { Write-Host "`n==> $t" -ForegroundColor Green }
function Test-Ubuntu { ((wsl.exe -l -q) -split "`r?`n" | ForEach-Object { $_.Trim() }) -contains 'Ubuntu' }

# 1. WSL + Ubuntu. The first time needs admin rights and one restart; setup then continues by itself.
if (-not (Test-Ubuntu)) {
  Say 'Installing WSL and Ubuntu (Windows will ask for admin rights)...'
  Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce' 'CodingStudySetup' `
    "powershell -NoProfile -ExecutionPolicy Bypass -Command `"irm $self | iex`""
  Start-Process wsl.exe '--install -d Ubuntu' -Verb RunAs -Wait
  $ready = $false
  if (Test-Ubuntu) { wsl.exe -d Ubuntu -- true | Out-Null; $ready = $LASTEXITCODE -eq 0 }
  if (-not $ready) {
    Write-Host "`nRestart your computer. After the restart Ubuntu asks for a username and password (anything you like);"
    Write-Host 'then this setup continues by itself.' -ForegroundColor Yellow
    return
  }
  Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce' 'CodingStudySetup' -ErrorAction SilentlyContinue
}

# 2. The app inside Ubuntu: download or update it, then tools, dependencies, desktop window, shortcut.
Say 'Installing Coding Study inside Ubuntu (the first time takes a few minutes)...'
wsl.exe -d Ubuntu --cd ~ -- bash -c "set -e; if [ -d coding-study/app/.git ]; then git -C coding-study/app pull -q --ff-only origin stable || true; else mkdir -p coding-study; git clone -q -b stable $repo coding-study/app; fi; coding-study/app/start.sh install"
if ($LASTEXITCODE) { throw 'Setup inside Ubuntu failed (see the messages above). Run the installer again to retry.' }

# 3. Open it.
Say 'Done. Opening Coding Study - it walks you through the rest.'
Start-Process "$([Environment]::GetFolderPath('Desktop'))\Coding Study.lnk"
