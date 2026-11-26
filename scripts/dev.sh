#!/usr/bin/env bash
# Start the AI service, the API and the Vite dev server against MongoDB Atlas.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! -f backend/.env ]] || ! grep -q '^MONGODB_URI=mongodb' backend/.env; then
  echo "MONGODB_URI is not configured." >&2
  echo "Add your MongoDB Atlas connection string to backend/.env (see backend/.env.example)." >&2
  exit 1
fi

if [[ ! -x ai-service/.venv/bin/uvicorn ]]; then
  echo "AI venv missing. Run: cd ai-service && python3.13 -m venv .venv && ./.venv/bin/pip install -r requirements.txt" >&2
  exit 1
fi

trap 'kill 0' EXIT INT TERM
(cd ai-service && ./.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload) &
(cd backend && npm run dev) &
(cd frontend && npm run dev) &
wait
