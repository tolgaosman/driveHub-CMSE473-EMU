$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "==> Starting DriveHub Release 1.0 Services..." -ForegroundColor Cyan

# 1. Prepare & start Laravel 13 Backend (:8000)
Push-Location "$root\backend"
if (-not (Test-Path "database\database.sqlite")) {
    New-Item -ItemType File -Path "database\database.sqlite" -Force | Out-Null
}
php artisan migrate --seed --force | Out-Null
Start-Process -FilePath "php" -ArgumentList "-d", "opcache.enable=1", "-d", "opcache.enable_cli=1", "-S", "127.0.0.1:8000", "-t", "public", "public/index.php" -WorkingDirectory "$root\backend" -WindowStyle Hidden
Pop-Location
Write-Host "  [OK] Laravel 13 Backend listening on http://127.0.0.1:8000" -ForegroundColor Green

# 2. Start Python FastAPI + YOLOv8 AI Microservice (:8001)
$venvPy = "$root\ai-service\.venv\Scripts\python.exe"
$pyBin = if (Test-Path $venvPy) { $venvPy } else { "python" }
Start-Process -FilePath $pyBin -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8001" -WorkingDirectory "$root\ai-service" -WindowStyle Hidden
Write-Host "  [OK] FastAPI YOLOv8 AI Service listening on http://127.0.0.1:8001" -ForegroundColor Green

# 3. Start Next.js 15 Frontend (:3000)
Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm run dev" -WorkingDirectory "$root\frontend" -WindowStyle Hidden
Write-Host "  [OK] Next.js 15 Web App starting on http://localhost:3000" -ForegroundColor Green

Write-Host "`nAll services started! Run .\scripts\stop-all.ps1 to stop them." -ForegroundColor Yellow
