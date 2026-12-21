#!/usr/bin/env bash
# GhostType Studio — first-run setup (macOS / Linux)
# Checks prerequisites, installs dependencies, and explains how to start.
set -euo pipefail
cd "$(dirname "$0")"

echo "============================================================"
echo "  GhostType Studio — first-run setup"
echo "============================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[X] Node.js was not found."
  echo "    Install the LTS from https://nodejs.org (or via your package"
  echo "    manager / brew), then run setup.sh again."
  exit 1
fi
echo "[OK] Node.js $(node --version)"

if ! command -v cargo >/dev/null 2>&1; then
  echo "[X] Rust was not found."
  echo "    Install it from https://rustup.rs, then run setup.sh again."
  exit 1
fi
echo "[OK] $(cargo --version)"

echo
echo "[..] Installing npm dependencies — 1 to 3 minutes, once…"
npm install

echo
echo "============================================================"
echo "  SETUP COMPLETE"
echo
echo "  Start the app:      npm run dev"
echo "  Build installer:    npm run build:app"
echo
echo "  First start takes 3–10 minutes (Rust compiles once)."
echo "  When you see the big \"GHOSTTYPE IS RUNNING\" banner,"
echo "  the app window is open and everything is built."
echo "============================================================"
