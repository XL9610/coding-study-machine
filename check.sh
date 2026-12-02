#!/usr/bin/env bash
# Backend self-check (real tokenizer course + tester, fake AI):   ./check.sh
# Tutor exam with your real AI settings (costs a little):          ./check.sh ai [name words…]
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/go/bin:$HOME/.local/node/bin:$PATH"
cd "$(dirname "$0")/backend"
if [ "${1:-}" = ai ]; then shift; exec uv run --quiet --with httpx python evals.py "$@"; fi
uv run --quiet --with httpx python test_app.py
