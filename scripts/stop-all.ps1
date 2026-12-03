$ErrorActionPreference = "SilentlyContinue"
Write-Host "==> Stopping DriveHub local processes (:3000, :8000, :8001, :8080, scheduler)..." -ForegroundColor Cyan

foreach ($port in @(3000, 8000, 8001, 8080)) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        if ($c.OwningProcess -gt 4) {
            Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
            Write-Host "  [STOPPED] Port :$port (PID $($c.OwningProcess))" -ForegroundColor Green
        }
    }
}

# The scheduler has no port, so find it by its command line
Get-CimInstance Win32_Process -Filter "Name = 'php.exe'" |
    Where-Object { $_.CommandLine -like "*artisan*schedule:work*" } |
    ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Host "  [STOPPED] Scheduler (PID $($_.ProcessId))" -ForegroundColor Green
    }

Write-Host "All DriveHub local services are stopped." -ForegroundColor Yellow
