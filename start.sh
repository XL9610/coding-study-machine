#!/usr/bin/env bash
# Starts backend (:8787) + frontend (:5173). Normally run by the desktop app (desktop/main.js).
#   ./start.sh install   first-time setup: tools, dependencies, desktop shortcut
#   ./start.sh stop      stop a running instance
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/go/bin:$HOME/.local/node/bin:$PATH"
URL=http://localhost:5173
cd "$(dirname "$0")"

if [ "${1:-}" = stop ]; then pkill -f 'vite --strictPort' || true; pkill -f 'uvicorn app:app' || true; exit 0; fi
curl -s -o /dev/null "$URL" && { echo "Already running: $URL"; exit 0; }

# Missing tools go into ~/.local (no sudo, shell config untouched).
mkdir -p ~/.local
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | UV_NO_MODIFY_PATH=1 sh
command -v go >/dev/null || curl -sL "https://go.dev/dl/$(curl -s 'https://go.dev/VERSION?m=text' | head -1).linux-amd64.tar.gz" | tar -xz -C ~/.local
command -v node >/dev/null || { mkdir -p ~/.local/node; curl -sL https://nodejs.org/dist/v26.14.0/node-v26.14.0-linux-x64.tar.xz | tar -xJ -C ~/.local/node --strip-components=1; }
[ -d frontend/node_modules ] || (cd frontend && npm install)

if [ "${1:-}" = install ]; then
  (cd backend && uv sync --quiet)
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w desktop/install.ps1)"
  echo "Done. Double-click \"Coding Study\" on your desktop."
  exit 0
fi

trap 'kill 0' EXIT
(cd backend && uv run --quiet uvicorn app:app --host 127.0.0.1 --port 8787) &
cd frontend && npx vite --strictPort
