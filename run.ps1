# One-click start: creates the virtual environment on first run, then launches the app.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "Creating virtual environment..." -ForegroundColor Cyan
    py -3 -m venv .venv
    .\.venv\Scripts\python.exe -m pip install --upgrade pip
    .\.venv\Scripts\python.exe -m pip install -r requirements.txt
}
if (-not (Test-Path ".env")) { Copy-Item ".env.example" ".env" }

Write-Host "Marginalia running at http://127.0.0.1:8765  (Ctrl+C to stop)" -ForegroundColor Green
Start-Process "http://127.0.0.1:8765"
.\.venv\Scripts\python.exe -m uvicorn app:app --app-dir backend --port 8765
