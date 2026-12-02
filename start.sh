#!/usr/bin/env bash
# Starts backend (:8787) + frontend (:5173). Normally run by the desktop app (desktop/main.js).
#   ./start.sh install   first-time setup: tools, dependencies, sync, desktop shortcut
#   ./start.sh stop      stop a running instance (and push your data)
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/go/bin:$HOME/.local/node/bin:$PATH"
URL=http://localhost:5173
cd "$(dirname "$0")"
sync() { (cd backend && timeout 60 uv run --quiet python -c 'import app; print("sync:", app.sync()["message"])') || true; }

if [ "${1:-}" = stop ]; then pkill -f 'vite --strictPort' || true; pkill -f 'uvicorn app:app' || true; sync; exit 0; fi
curl -s -o /dev/null "$URL" && { echo "Already running: $URL"; exit 0; }

# Missing tools go into ~/.local (no sudo, shell config untouched).
mkdir -p ~/.local/bin
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | UV_NO_MODIFY_PATH=1 sh
command -v go >/dev/null || curl -sL "https://go.dev/dl/$(curl -s 'https://go.dev/VERSION?m=text' | head -1).linux-amd64.tar.gz" | tar -xz -C ~/.local
command -v node >/dev/null || { mkdir -p ~/.local/node; curl -sL https://nodejs.org/dist/v26.14.0/node-v26.14.0-linux-x64.tar.xz | tar -xJ -C ~/.local/node --strip-components=1; }
[ -d frontend/node_modules ] || (cd frontend && npm install)

if [ "${1:-}" = install ]; then
  (cd backend && uv sync --quiet)
  # Sync across devices through a private GitHub repo (gh); skipping it keeps everything on this device.
  if ! command -v gh >/dev/null; then
    v=$(curl -s https://api.github.com/repos/cli/cli/releases/latest | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p')
    curl -sL "https://github.com/cli/cli/releases/download/v$v/gh_${v}_linux_amd64.tar.gz" | tar -xz -C ~/.local
    ln -sf ~/.local/gh_${v}_linux_amd64/bin/gh ~/.local/bin/gh
  fi
  if ! gh auth status >/dev/null 2>&1; then
    read -rp "登录 GitHub，让学习数据跨设备同步？[Y/n] " a
    [ "${a:-y}" = n ] || gh auth login || true
  fi
  if gh auth status >/dev/null 2>&1; then
    (cd backend && uv run --quiet python -c 'import app; app.connect_remote(); print("sync:", app.sync()["message"])') || echo "同步没连上，数据先存在本机；可以之后在设置页连接。"
  fi
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w desktop/install.ps1)"
  echo "Done. Double-click \"Coding Study\" on your desktop."
  exit 0
fi

sync  # get what you did on your other devices before starting
trap 'kill 0' EXIT
(cd backend && uv run --quiet uvicorn app:app --host 127.0.0.1 --port 8787) &
cd frontend && npx vite --strictPort
