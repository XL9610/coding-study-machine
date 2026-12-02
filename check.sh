#!/usr/bin/env bash
# Backend self-check (real tokenizer course + tester).
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/go/bin:$HOME/.local/node/bin:$PATH"
cd "$(dirname "$0")/backend"
uv run --quiet --with httpx python test_app.py
