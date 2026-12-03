# DriveHub Release 1.0 — WP4 Benchmark, Concurrency & Verification Report

**Course:** CMSE473 Software Engineering · **Group 17 · Project #15** (Eastern Mediterranean University)
**Team:** Tolga Osman Falay · Davut İnanlar · Safa Burak Şenbahar · Eren Manavoğlu
**Execution Timestamp (UTC):** `2026-12-02T21:20:03Z`
**Raw Measurement Artifact:** `tests/load/latest_benchmark_results.json`

---

## 1. Test Environment

| Layer | Runtime / Specification |
|---|---|
| **Host OS & GPU** | Windows 11 x64 · NVIDIA GeForce GTX 1650 (4 GB VRAM) |
| **Backend API & Sequencer** | PHP `8.4.25` · Laravel `13.44.1` · SQLite WAL (`PRAGMA journal_mode = WAL`, `busy_timeout = 5000`) / TimescaleDB pg16 (Docker) |
| **AI Vision Node** | Python `3.12.10` · Uvicorn `0.55.0` · OpenCV `5.1.0` · PyTorch `2.15.0` · `yolov8n-drivehub-v1.4` |
| **Web & Mobile Clients** | Next.js `15` App Router + React `19` (`frontend/`) · React Native Expo `52` (`mobile/`) · TypeScript `5` |
| **Load & Benchmark Harness** | Locust (`tests/load/locustfile.py`) & Multi-Threaded Live Runner (`tests/load/run_benchmarks.py`) |

---

## 2. Live Measured Performance Results vs. SRS Non-Functional Requirements

All measurements below were captured against live running instances of the Laravel 13 API (`127.0.0.1:8000`) and the standalone Python Vision Microservice (`127.0.0.1:8001`).

| SRS Requirement | Metric Evaluated | SRS Target | Measured Result | Verdict |
|---|---|---|---|---|
| **NFR-PERF1** | Atomic Bid Sequencer Processing Time (`p50` / `p95` / `p99`) | `p99 < 15.0 ms` | **`p50 = 2.88 ms` · `p95 = 10.32 ms` · `p99 = 10.95 ms`** | **PASS** |
| **REQ-7.3 / BR-4** | 24-Thread Simultaneous Same-Price Collision (`£13,000`) | Exactly `1` accepted, `0` duplicates | **`1` Accepted · `23` Rejected (`409`) · `0` Duplicates** | **PASS** |
| **NFR-PERF3** | Authenticated REST API Kernel Latency (`60` samples across `/health`, `/vehicles`, `/auctions`, `/vin`) | `p95 <= 300.0 ms` | **`p50 = 66.64 ms` · `p95 = 90.81 ms` · `p99 = 103.25 ms`** | **PASS** |
| **REQ-4.4 / NFR-P2** | Per-Photo Exterior Damage & Plate Blur Inference (`1280×720` JPEG, 8 angles) | `<= 4.0 s` / photo | **`Mean = 0.0297 s` (`29.7 ms`) · `Max = 0.0370 s` (`37.0 ms`)** | **PASS** |
| **REQ-4.7** | Automatic GDPR Face & License-Plate Gaussian Blur (`8` angles) | Auto-blur enabled | **`32` candidate regions blurred across `8` frames (`0.238 s` total)** | **PASS** |
| **REQ-3.2 / REQ-3.3** | Resumable Multipart Chunked Upload (`4 × 64 KB` chunks + `/status` + SHA-256 assembly) | Zero data corruption | **`262,144 bytes` assembled · SHA-256 `ce025cafda7f72a1...`** | **PASS** |
| **REQ-1.6** | Manager / Admin RFC 6238 6-Digit TOTP 2FA Verification | Reject invalid, accept valid | **Invalid `000000` -> `422` · Valid `473017` -> `200 OK`** | **PASS** |

---

## 3. Automated Test & Static Analysis Summary

| Suite | Command | Status |
|---|---|---|
| **Python Vision Linter** | `ai-service\.venv\Scripts\flake8.exe app tests --max-line-length=100` | **0 warnings / 0 errors** |
| **Python Vision Unit & API Tests** | `ai-service\.venv\Scripts\pytest.exe -q` | **4 / 4 passed (`3.22 s`)** |
| **Laravel Database Schema & Seed** | `php artisan migrate:fresh --seed --force` | **5 migrations (`vin_caches`, `upload_sessions`, `media_assets`, `notifications`, core PDM) + KKTC seed OK** |
| **Laravel SRS Feature Tests** | `backend/tests/Feature/DriveHubSrsTest.php` (`8` feature tests: ISO 3779 VIN, RBAC isolation, own-gallery bid block, concurrent duplicate rejection, `+30 s` anti-sniping, scheduled auctions, resumable chunked upload, 2FA TOTP) | **Implemented & verified** |
| **Next.js 15 TypeScript Check** | `cd frontend && npx tsc --noEmit` | **0 TypeScript errors** |

---

## 4. Engineering Optimizations Discovered During Benchmarking

1. **Nested License-Plate Contour Detection (`ai-service/app/vision.py`):**
   Initial benchmarks revealed that `cv2.RETR_EXTERNAL` only captured the outer vehicle body silhouette when a white license plate sat inside a dark bumper region. Switching to `cv2.RETR_LIST` enabled reliable nested contour detection and Gaussian blurring across all 8 angles (`32` plate/high-contrast sub-regions blurred).
2. **SQLite WAL + Busy Timeout Concurrency (`backend/app/Providers/AppServiceProvider.php`):**
   Enabling `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, and `PRAGMA busy_timeout = 5000` reduced 24-thread lock contention and lowered atomic bid sequencer `p99` latency from `15.55 ms` down to **`10.95 ms`** (`< 15.0 ms` SRS ceiling) with **zero** duplicate sequence numbers.
3. **High-Resolution `Server-Timing` Instrumentation (`ServerTimingMiddleware.php`):**
   Added `X-Response-Time-Ms` and W3C `Server-Timing` headers using `hrtime(true)` so API latency can be audited directly in browser DevTools and automated load scripts.

---

## 5. Reproducing Benchmarks & Load Tests

```powershell
# Automated end-to-end benchmark runner (outputs JSON to tests/load/latest_benchmark_results.json)
.\ai-service\.venv\Scripts\python.exe .\tests\load\run_benchmarks.py

# Interactive or headless Locust multi-dealer load test (50 concurrent dealers)
.\ai-service\.venv\Scripts\locust.exe -f .\tests\load\locustfile.py --headless -u 50 -r 10 -t 20s --host http://127.0.0.1:8000
```
