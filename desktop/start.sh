#!/bin/sh
cd "$(dirname "$0")/.."
export HOST=127.0.0.1
export PORT="${PORT:-3000}"
npm start &
sleep 1
xdg-open "http://127.0.0.1:${PORT}" >/dev/null 2>&1 || true
wait
