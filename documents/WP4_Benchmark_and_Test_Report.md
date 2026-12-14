# DriveHub Release 1.1 — WP4 Benchmark, Concurrency & Verification Report

**Course:** CMSE473 Software Engineering · **Group 17 · Project #15** (Eastern Mediterranean University)
**Team:** Tolga Osman Falay · Davut İnanlar · Safa Burak Şenbahar · Eren Manavoğlu
**Execution Timestamp (UTC):** `2026-12-14T13:04:17Z`
**Raw Measurement Artifact:** `tests/load/latest_benchmark_results.json`

---

## 1. Test Environment

| Layer | Runtime / Specification |
|---|---|
| **Host OS & GPU** | Windows 11 x64 · NVIDIA GeForce GTX 1650 (4 GB VRAM) |
| **Backend API, Reverb & Sequencer** | PHP `8.4.25` · Laravel `13` · Laravel Reverb (`ws://127.0.0.1:8080`) · SQLite WAL (`PRAGMA journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`) |
| **AI Vision Node** | Python `3.12` (`.venv`) · FastAPI / Uvicorn · OpenCV · PyTorch · YOLOv8n vehicle localisation + `opencv-heuristic-v1` fallback |
| **Web & Mobile Clients** | Next.js `15.5.29` App Router + React `19` (`frontend/`) · React Native Expo `52` (`mobile/`) · TypeScript `5` |
| **Load & Benchmark Harness** | Locust (`tests/load/locustfile.py`) & Multi-Threaded Live Runner (`tests/load/run_benchmarks.py`) |

---

## 2. Live Measured Performance Results vs. SRS Non-Functional Requirements

All measurements below were captured against live running instances of the Laravel 13 API (`127.0.0.1:8000`), Reverb WebSocket server (`127.0.0.1:8080`), scheduler (`schedule:work`), and the standalone Python Vision Microservice (`127.0.0.1:8001`).

| SRS Requirement | Metric Evaluated | SRS Target | Measured Result | Verdict |
|---|---|---|---|---|
| **NFR-PERF1** | Atomic Bid Sequencer Processing Time (`p50` / `p95` / `p99`) | `p99 < 15.0 ms` | **`p50 = 3.36 ms` · `p95 = 6.66 ms` · `p99 = 8.74 ms`** (`http_roundtrip_p95 = 37.07 ms`) | **PASS** |
| **REQ-7.3 / BR-4** | 24-Thread Simultaneous Same-Price Collision (`£13,000`) | Exactly `1` accepted, `0` duplicates | **`1` Accepted · `23` Rejected (`409`) · `0` Duplicates** | **PASS** |
| **NFR-PERF3** | Authenticated REST API Kernel Latency (`60` samples across `/health`, `/vehicles`, `/auctions`, `/vin`) | `p95 <= 300.0 ms` | **`p50 = 14.30 ms` · `p95 = 104.44 ms` · `p99 = 112.70 ms`** (`mean = 25.95 ms`) | **PASS** |
| **REQ-4.4 / NFR-P2** | Per-Photo Exterior Damage & Plate Blur Inference (`1280×720` JPEG, 8 angles, `opencv-heuristic-v1`) | `<= 4.0 s` / photo | **`Mean = 0.135 s` · `Max = 0.153 s`** (`1.08 s` total for 8 angles) | **PASS** |
| **REQ-4.7** | Automatic GDPR Face & License-Plate Gaussian Blur (`8` angles + stored original `/v1/blur`) | Auto-blur enabled | **`32` candidate regions blurred across `8` frames**; stored originals blurred on `/uploads/{id}/complete` when AI online | **PASS** |
| **REQ-3.2 / REQ-3.3** | Resumable Multipart Chunked Upload (`4 × 64 KB` chunks + `/status` + SHA-256 assembly) | Zero data corruption | **`262,144 bytes` assembled in `397.92 ms` · SHA-256 `ce025cafda7f72a1...`** | **PASS** |
| **REQ-1.6 / B004** | Manager / Admin RFC 6238 6-Digit TOTP 2FA Verification | Reject invalid, accept valid | **Invalid `000000` -> `422` · Valid TOTP -> `200 OK`** (enforced at login when `DEMO_MODE=false`) | **PASS** |
| **B014** | 20 Consecutive Live Demo Resets + Manual `migrate:fresh --seed` under WAL + Active Services | `PRAGMA integrity_check = ok` | **`20 / 20` resets `ok` · manual `migrate:fresh --seed` `ok`** | **PASS** |

---

## 3. Automated Test & Static Analysis Summary

| Suite | Command | Measured Result |
|---|---|---|
| **Python Vision Linter** | `ai-service\.venv\Scripts\flake8.exe app tests --max-line-length=100` | **0 warnings / 0 errors** |
| **Python Vision Unit & API Tests** | `ai-service\.venv\Scripts\python.exe -m pytest -q` | **8 / 8 passed (`8.63 s`)** |
| **Laravel SRS & Security Feature Suite** | `cd backend && php artisan test` | **48 / 48 passed (`395` assertions, 14.12.2026)** |
| **Next.js 15 TypeScript & Production Build** | `cd frontend && npx tsc --noEmit && npm run build` | **0 TypeScript errors · 14/14 routes compiled cleanly** |
| **Mobile Expo TypeScript Check** | `cd mobile && npm run typecheck` | **0 TypeScript errors** *(physical device/emulator E2E unverified)* |

---

## 4. Engineering Fixes Verified in This Pass

1. **B014 SQLite WAL Corruption Fixed (`DemoResetService.php`, `SafeSQLiteBuilder.php`):**
   Laravel's default `SQLiteBuilder::dropAllTables()` truncated `database.sqlite` via raw `file_put_contents($path, '')` while `-wal` and `-shm` remained open across `php -S`, `reverb:start`, and `schedule:work`. Replacing `demoReset` with a locked single-transaction table rebuild + `SafeSQLiteBuilder` SQL table drop resolved both web resets (`20/20 integrity_check=ok`) and manual `migrate:fresh --seed`.
2. **BR-6 90-Day Sold Vehicle Archiving (`ArchiveSoldVehicles.php`):**
   Daily scheduled command `vehicles:archive-sold` transitions `SOLD` vehicles whose `sales.sold_at <= now()->subDays(90)` to `ARCHIVED` idempotently with `VEHICLE_ARCHIVED` audit logs, leaving reports and seeded history intact.
3. **REQ-1.6 / B004 RFC 6238 2FA at Login (`TotpService.php`, `AuthController.php`, `LoginPage.tsx`, `AppShell.tsx`, `mobile/App.tsx`):**
   Replaced predictable user-ID TOTP derivation with per-user encrypted 160-bit Base32 secrets, `otpauth://` setup flow, and mandatory two-step login for `GALLERY_MANAGER` and `PLATFORM_ADMIN` when `DEMO_MODE=false` (while keeping `DEMO_MODE=true` shortcuts and `"473017"` demo code intact).
4. **REQ-4.7 Stored Original Photo Blurring (`/v1/blur`, `UploadController::complete`):**
   Uploaded originals are now privacy-blurred via `/v1/blur` before writing to `tenants/{tenant}/media/`, updating `size_bytes` and `sha256` to match the blurred file while preserving uploads without loss if the AI node is offline.
5. **NFR-SEC5 General API & Upload Rate Limiting (`AppServiceProvider.php`, `routes/api.php`):**
   Added per-user/IP `throttle:api` (`240/min`) across remaining API routes and `throttle:uploads` (`600/min`) for resumable chunked uploads so live-room fallback polling (`900 ms`) and 8-photo chunk bursts never receive `429`.

---

## 5. Reproducing Benchmarks & Load Tests

```powershell
# Automated end-to-end benchmark runner (outputs JSON to tests/load/latest_benchmark_results.json)
.\ai-service\.venv\Scripts\python.exe .\tests\load\run_benchmarks.py

# Interactive or headless Locust multi-dealer load test (50 concurrent dealers)
.\ai-service\.venv\Scripts\locust.exe -f .\tests\load\locustfile.py --headless -u 50 -r 10 -t 20s --host http://127.0.0.1:8000
```
