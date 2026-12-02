// Desktop window (Electron). Starts the WSL server if needed, shows the app in a frameless window
// whose title bar is the app's own header, and stops the server on close if it started it.
const { app, BrowserWindow, shell } = require('electron')
const { spawn, spawnSync } = require('child_process')
const path = require('path')

const URL = 'http://127.0.0.1:5173'
const WSL = ['-d', 'Ubuntu', '--cd', '~', '--', 'bash', 'coding-study/app/start.sh']
const BAR = { dark: { color: '#0B0C0E', symbolColor: '#EDEEF0' }, light: { color: '#FFFFFF', symbolColor: '#111315' } }
let startedServer = false

const up = () => fetch(URL).then(() => true, () => false)

if (!app.requestSingleInstanceLock()) app.quit()
app.setAppUserModelId('CodingStudy')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1440, height: 900, title: 'Coding Study', backgroundColor: BAR.dark.color,
    icon: path.join(__dirname, '..', 'icon.ico'),
    titleBarStyle: 'hidden', titleBarOverlay: { ...BAR.dark, height: 47 }, // 47: leaves the workspace header's 1px border visible
  })
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' } })  // links open in your browser
  // The page sets <meta name="theme-color"> from its theme; follow it.
  win.webContents.on('did-change-theme-color', (_, c) => win.setTitleBarOverlay(c?.toUpperCase() === BAR.light.color ? BAR.light : BAR.dark))
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus() })

  if (!(await up())) {
    startedServer = true
    // Auto-update: stable only moves after the self-check passes (GitHub Actions). Offline? Just skip.
    spawnSync('wsl.exe', ['-d', 'Ubuntu', '--cd', '~', '--', 'git', '-C', 'coding-study/app', 'pull', '-q', '--ff-only', 'origin', 'stable'], { windowsHide: true, timeout: 20000 })
    spawn('wsl.exe', WSL, { windowsHide: true, stdio: 'ignore' })
    while (!(await up())) await new Promise((r) => setTimeout(r, 300))
  }
  win.loadURL(URL)
})

app.on('window-all-closed', () => {
  if (startedServer) spawnSync('wsl.exe', [...WSL, 'stop'], { windowsHide: true })
  app.quit()
})
