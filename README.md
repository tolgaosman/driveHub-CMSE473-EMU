# DriveHub — Omni-Channel Vehicle Lifecycle, Auction & AI-Valuation Platform

**Course:** CMSE473 Software Engineering · **Group 17 · Project #15** (Eastern Mediterranean University)
**Team:** Tolga Osman Falay · Davut İnanlar · Safa Burak Şenbahar · Eren Manavoğlu

DriveHub is a multi-tenant B2B vehicle inspection, computer-vision damage valuation, and real-time lightning auction platform engineered for Northern Cyprus (KKTC) automotive galleries, supporting dual-currency (`GBP £` / `TRY ₺`) pricing and bilingual (`TR` / `EN`) operations.

---

## Repository Architecture

| Directory | Stack | Responsibility |
|---|---|---|
| `frontend/` | **Next.js 15 (App Router)**, React 19, TypeScript, Tailwind CSS, Framer Motion | Multi-role web platform (`/`, `/inventory`, `/live-room`, `/schedule`, `/inspector`, `/reports`, `/team`, `/admin`), shared domain contracts (`src/shared/`), 8-angle interactive `VehicleStage`, Reverb WebSocket + polling live auction room, direct A4 PDF export |
| `backend/` | **Laravel 13 (PHP 8.4)**, Eloquent ORM, **Laravel Reverb**, SQLite (WAL) | Multi-tenant RBAC + JWT + RFC 6238 2FA TOTP, `AtomicAuctionService` (`lockForUpdate()` bid sequencer + `+30 s` anti-sniping), Reverb WebSocket broadcaster (`:8080`), scheduler (`auctions:tick`, `vehicles:archive-sold`, `drivehub:backup`, `vin:redecode`), resumable signed chunked uploads, NHTSA vPIC + `vin_caches`, `AiVisionClient` |
| `ai-service/` | **Python 3.12**, FastAPI / Uvicorn, Ultralytics **YOLOv8**, **OpenCV**, PyTorch | Standalone CV microservice (`:8001`): image quality gate (`REQ-3.4`), GDPR face & license-plate Gaussian blur (`/v1/blur` & `/v1/inspect`, `REQ-4.7`), exterior damage detection (`<= 4.0 s`), dynamic valuation (`/v1/valuate`) |
| `mobile/` | **React Native (Expo 52)**, TypeScript, `AsyncStorage`, `react-native-svg` | Cross-platform iOS/Android Field Inspector app (`<= 3` screens, `>= 44 px` touch targets, offline yard queue + resumable signed chunk sync) |
| `tests/load/` | **Python + Locust** | Headless multi-dealer load test (`locustfile.py`) and automated live benchmark suite (`run_benchmarks.py`) |
| `scripts/` | PowerShell | One-command localhost startup (`start-all.ps1`) and cleanup (`stop-all.ps1`) |
| `documents/` | Markdown, DOCX, PDF, PPTX | SRS, PPM, diagrams, `DriveHub_Final_Report_Gr17.docx`, `WP4_Benchmark_and_Test_Report.md`, `USER_GUIDE_TR_EN.md` |

---

## Quick Start (Localhost Demo)

```powershell
.\scripts\start-all.ps1
```
Opens:
- **Web App:** `http://localhost:3000`
- **Laravel API:** `http://127.0.0.1:8000/api/health` (the start script listens on all interfaces so a phone on the same network can reach it; demo mode allows passwordless sign-in, so use a trusted network only)
- **Laravel Reverb WebSocket:** `ws://127.0.0.1:8080`
- **Laravel Scheduler:** background `php artisan schedule:work` (`auctions:tick`, `vehicles:archive-sold`, `drivehub:backup`, `vin:redecode`)
- **Python AI Vision Service:** `http://127.0.0.1:8001/health`

To stop all local services (`:3000`, `:8000`, `:8001`, `:8080`, scheduler):
```powershell
.\scripts\stop-all.ps1
```

---

## Verification & Automated Testing

```powershell
# 1. Python AI Service Lint & Unit Tests (flake8 + pytest)
cd ai-service
.\.venv\Scripts\flake8.exe app tests --max-line-length=100
.\.venv\Scripts\pytest.exe -q

# 2. Laravel 13 Migrations, Seed & Feature Suite
cd ..\backend
php artisan migrate:fresh --seed --force
php artisan test

# 3. Frontend & Mobile TypeScript Verification
cd ..\frontend
npx tsc --noEmit
npm run build

# 4. Live Multi-Dealer Concurrency & 8-Angle AI Benchmark Suite
..\ai-service\.venv\Scripts\python.exe ..\tests\load\run_benchmarks.py
```

---

## Documentation Index
- [WP4 Benchmark & Verification Report](documents/WP4_Benchmark_and_Test_Report.md)
- [Bilingual User Guide (TR / EN)](documents/USER_GUIDE_TR_EN.md)
- [Software Requirements Specification (SRS)](documents/DriveHub_SRS_Gr17.docx)
- [Project Planning & Management (PPM)](documents/473%20PPM%20Gr17.docx)
