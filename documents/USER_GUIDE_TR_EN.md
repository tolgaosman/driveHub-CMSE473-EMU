# DriveHub — Kullanım Kılavuzu & User Guide (TR / EN)

**CMSE473 · Group 17 · Project #15** — Eastern Mediterranean University (EMU)
**Team:** Tolga Osman Falay · Davut İnanlar · Safa Burak Şenbahar · Eren Manavoğlu

---

## Bölüm 1 — Türkçe Kullanım Kılavuzu

### 1. Hızlı Başlangıç (Tek Komutla Çalıştırma)

#### Windows (Yerel Geliştirme / Sınıf Demosu)
```powershell
.\scripts\start-all.ps1
```
Bu komut 3 servisi arka planda ayağa kaldırır:
- **Laravel 13 API & Atomik İhale Motoru:** `http://127.0.0.1:8000`
- **Python FastAPI + YOLOv8 + OpenCV AI Servisi:** `http://127.0.0.1:8001`
- **Next.js 15 Web Platformu:** `http://localhost:3000`

Tüm servisleri kapatmak için:
```powershell
.\scripts\stop-all.ps1
```

#### Docker Compose (Linux / Üretim / Konteyner Ortamı)
```bash
docker compose up --build -d
```
Servisler: `postgres (TimescaleDB pg16)`, `redis:7-alpine`, `ai-service`, `backend`, `frontend`, `nginx (:80)`.

---

### 2. Hazır Demo Hesapları (Şifre: `password123`)

| Rol | Ad Soyad | Galeri (Kiracı / Tenant) | E-posta | 2FA Kodu |
|---|---|---|---|---|
| **Galeri Yöneticisi** | Ayşe Kaya | Lefkoşa Auto Gallery | `ayse.kaya@gallery-lefkosa.com` | `473017` |
| **Saha Eksperi** | Kemal Arslan | Lefkoşa Auto Gallery | `inspector@gallery-lefkosa.com` | — |
| **Onaylı Galeri (Alıcı)** | Mehmet Demir | Girne Motors | `mehmet.d@girnemotors.com` | `473017` |
| **Onaylı Galeri (Alıcı)** | Selim Öztürk | Mağusa Cars | `selim@magusacars.com` | — |
| **Onaylı Galeri (Alıcı)** | Hasan Çelik | Güzelyurt Auto | `hasan@guzelyurtauto.com` | — |
| **Platform Yöneticisi** | Tolga O. Falay | DriveHub Platform Ops | `admin@drivehub.com.cy` | `473017` |

> **İpucu:** Üst bardaki hesap seçiciden tek tıkla roller arasında geçiş yaparak çok-kiracılı veri izolasyonunu (`REQ-1.3`) ve kendi aracına teklif verememe kuralını (`BR-3`) canlı test edebilirsiniz.

---

### 3. Rol Bazlı İş Akışları

1. **Saha Eksperi (`/inspector` veya `mobile/` Expo Uygulaması):**
   - **Adım 1 (VIN Okutma):** 17 haneli ISO 3779 şasi numarasını girin (`I`, `O`, `Q` harfleri anında reddedilir). Sistem önce yerel `vin_caches` tablosunu, ardından canlı NHTSA vPIC servisini sorgular.
   - **Adım 2 (8 Zorunlu Dış Açı & Kesintiye Dayanıklı Yükleme):** 8 dış açıyı tamamlayın veya **"Upload Real Car Photo (Live YOLOv8 + Chunked API)"** düğmesiyle gerçek bir araç fotoğrafı yükleyin. Zayıf 3G / çevrimdışı modda parçalar (`chunks`) kuyruğa alınır ve bağlantı geldiğinde kaldığı yerden devam eder (`REQ-3.2`, `REQ-3.3`).
   - **Adım 3 (YOLOv8 Hasar İncelemesi & Plaka Bulanıklaştırma):** AI tarafından bulunan göçük (`DENT`) ve çizikleri (`SCRATCH`) inceleyin, hatalı tespitleri (`✕`) işaretleyerek anlık fiyat güncellenmesini (`REQ-5.4`) gözlemleyin ve raporu onaylayın.
2. **Galeri Yöneticisi (`/inventory` & `/schedule`):**
   - Ekspertizi tamamlanan araçların AI değerleme kırılımını (`GBP £` / `TRY ₺`) inceleyin.
   - Başlangıç fiyatı, gizli rezerv fiyat, minimum artış tutarı ve ihale başlangıç zamanını belirleyerek B2B yıldırım ihale başlatın.
3. **Onaylı Galeri Alıcısı (`/live-room`):**
   - Girne Motors veya Mağusa Cars hesabına geçerek canlı ihaleye katılın.
   - Son 30 saniye içinde gelen geçerli teklifler süreyi otomatik olarak `+30 sn` uzatır (**Anti-Sniping**, en fazla 10 uzatma — `REQ-6.4`).
   - İhale `SOLD` olarak kapandığında **SHA-256 imzalı Teslimat Sertifikası (PDF)** doğrudan indirilebilir (`UC18`).
4. **Platform Yöneticisi (`/admin`):**
   - Galeri doğrulama durumlarını (`Verified Dealer`) ve değiştirilemez denetim kayıtlarını (`Audit Log`) izleyin.

---

## Part 2 — English User Guide

### 1. Quick Start

#### Windows Native (1-Command Demo)
```powershell
.\scripts\start-all.ps1
# Stop all local ports (:3000, :8000, :8001):
.\scripts\stop-all.ps1
```

#### React Native (Expo) Field Inspector App (`mobile/`)
```bash
cd mobile
npm install
npx expo start
```
Set the API Endpoint in the sign-in screen (`http://10.0.2.2:8000` for Android Emulator or your PC LAN IP for physical iOS/Android devices) and sign in as `inspector@gallery-lefkosa.com` (`password123`).

---

### 2. Core End-to-End Scenarios

- **ISO 3779 VIN & NHTSA Cache (`REQ-2.1`, `REQ-2.2`):** Query `/api/vin/{vin}` or use Step 1 in Field Inspection. Valid 17-char VINs decode Make/Model/Year/Body and cache results in `vin_caches`.
- **Resumable Chunked Photo Upload (`REQ-3.2`, `REQ-3.3`, `NFR-SEC6`):** Large photos are split into chunks via `POST /api/uploads/init` -> `PATCH /api/uploads/{id}/chunk` -> `GET /api/uploads/{id}/status` -> `POST /api/uploads/{id}/complete` with 15-minute HMAC expiry and SHA-256 verification.
- **YOLOv8 + OpenCV Vision & GDPR Blur (`REQ-4.1`–`REQ-4.7`):** Faces and license plates are blurred automatically with OpenCV Gaussian filters while exterior dents and scratches are localized with normalized bounding boxes in `<= 4.0 s` per photo.
- **Zero-Duplicate Atomic Auction Sequencer (`REQ-7.2`–`REQ-7.6`):** Concurrent bids at identical amounts are serialized under row-level locks (`SELECT ... FOR UPDATE`); exactly one dealer wins the sequence slot and competing identical bids receive deterministic `409 Conflict` rejections.
