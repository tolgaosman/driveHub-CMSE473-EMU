$ErrorActionPreference = "SilentlyContinue"
Write-Host "==> Stopping DriveHub local processes (:3000, :8000, :8001)..." -ForegroundColor Cyan

foreach ($port in @(3000, 8000, 8001)) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        if ($c.OwningProcess -gt 4) {
            Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
            Write-Host "  [STOPPED] Port :$port (PID $($c.OwningProcess))" -ForegroundColor Green
        }
    }
}

Write-Host "All DriveHub local ports are clear." -ForegroundColor Yellow
