# PDFX Studio Launcher (Windows PowerShell)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting PDFX Precision Engine (FastAPI + PyMuPDF) on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$BackendProc = Start-Process -FilePath "$Root\backend\.venv\Scripts\python.exe" `
  -ArgumentList "-m uvicorn app.main:app --host 127.0.0.1 --port 8000" `
  -WorkingDirectory "$Root\backend" `
  -PassThru

Write-Host "Starting PDFX Studio UI (Vite + React) on http://localhost:5173 ..." -ForegroundColor Green
try {
  Set-Location "$Root\frontend"
  npm run dev
} finally {
  if ($BackendProc -and -not $BackendProc.HasExited) {
    Stop-Process -Id $BackendProc.Id -Force
  }
}
