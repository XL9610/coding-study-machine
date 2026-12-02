#!/usr/bin/env bash
# Start everything: backend on :8787, frontend on :5173. Open http://localhost:5173 in your Windows browser.
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/go/bin:$HOME/.local/node/bin:$PATH"
cd "$(dirname "$0")"
[ -d frontend/node_modules ] || (cd frontend && npm install)
trap 'kill 0' EXIT
(cd backend && uv run --quiet uvicorn app:app --host 127.0.0.1 --port 8787) &
cd frontend && npx vite
