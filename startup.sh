#!/usr/bin/env bash
set -e

export PYTHONPATH="/home/site/wwwroot/backend:${PYTHONPATH}"
export PDFX_SESSION_DIR="/tmp/pdfx_sessions"
mkdir -p "$PDFX_SESSION_DIR"

exec python -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
