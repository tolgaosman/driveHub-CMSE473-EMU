# -Lan also exposes the API to the local network so a phone can reach it
param([switch]$Lan)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "==> Starting DriveHub Release 1.1 Services..." -ForegroundColor Cyan

# Add any settings from .env.example that the local .env files do not have yet
function Add-MissingSettings($examplePath, $targetPath) {
    if (-not (Test-Path $targetPath)) { Copy-Item $examplePath $targetPath; return }
    $have = Get-Content $targetPath -Encoding UTF8 | ForEach-Object { ($_ -split '=', 2)[0].Trim() }
    # Case-sensitive operators: under a Turkish locale -match does not accept "I" as part of [A-Z]
    $missing = Get-Content $examplePath -Encoding UTF8 | Where-Object { $_ -cmatch '^[A-Z0-9_]+=' -and ($have -cnotcontains ($_ -split '=', 2)[0]) }
    if ($missing) { Add-Content -Path $targetPath -Value (@("") + $missing) -Encoding UTF8 }
}

# 1. Prepare & start Laravel Backend (:8000), scheduler and Reverb WebSocket server (:8080)
Push-Location "$root\backend"
Add-MissingSettings "$root\backend\.env.example" "$root\backend\.env"
Add-MissingSettings "$root\frontend\.env.example" "$root\frontend\.env.local"
if (-not (Select-String -Path ".env" -Pattern '^APP_KEY=base64:' -Quiet)) { php artisan key:generate --force | Out-Null }
if (-not (Test-Path "database\database.sqlite")) {
    New-Item -ItemType File -Path "database\database.sqlite" -Force | Out-Null
}
php artisan migrate --seed --force | Out-Null
# Localhost only by default: demo mode allows passwordless sign-in and data reset
$apiHost = if ($Lan) { "0.0.0.0" } else { "127.0.0.1" }
# Camera photos are larger than PHP's 2 MB default upload limit
Start-Process -FilePath "php" -ArgumentList "-d", "upload_max_filesize=20M", "-d", "post_max_size=25M", "-d", "opcache.enable=1", "-d", "opcache.enable_cli=1", "-S", "${apiHost}:8000", "-t", "public", "public/index.php" -WorkingDirectory "$root\backend" -WindowStyle Hidden
Start-Process -FilePath "php" -ArgumentList "artisan", "reverb:start" -WorkingDirectory "$root\backend" -WindowStyle Hidden
Start-Process -FilePath "php" -ArgumentList "artisan", "schedule:work" -WorkingDirectory "$root\backend" -WindowStyle Hidden
Pop-Location
Write-Host "  [OK] Laravel Backend listening on http://127.0.0.1:8000" -ForegroundColor Green
Write-Host "  [OK] Reverb WebSocket server on ws://127.0.0.1:8080" -ForegroundColor Green
Write-Host "  [OK] Scheduler running (auction open/close, VIN re-decode, backups)" -ForegroundColor Green

# 2. Start Python FastAPI + AI Microservice (:8001)
$venvPy = "$root\ai-service\.venv\Scripts\python.exe"
$pyBin = if (Test-Path $venvPy) { $venvPy } else { "python" }
Start-Process -FilePath $pyBin -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8001" -WorkingDirectory "$root\ai-service" -WindowStyle Hidden
Write-Host "  [OK] FastAPI AI Service listening on http://127.0.0.1:8001" -ForegroundColor Green

# 3. Start Next.js 15 Frontend (:3000)
Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm run dev" -WorkingDirectory "$root\frontend" -WindowStyle Hidden
Write-Host "  [OK] Next.js 15 Web App starting on http://localhost:3000" -ForegroundColor Green

Write-Host "`nAll services started! Run .\scripts\stop-all.ps1 to stop them." -ForegroundColor Yellow
