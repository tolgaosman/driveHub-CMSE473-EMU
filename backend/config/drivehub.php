<?php

return [
    // Presentation shortcuts (passwordless persona switch, Demo Director, data reset)
    'demo_mode' => (bool) env('DEMO_MODE', true),

    // REQ-1.1: short-lived access token + rotating refresh token
    'access_ttl' => (int) env('JWT_ACCESS_TTL', 900),
    'refresh_ttl_days' => (int) env('JWT_REFRESH_TTL_DAYS', 7),

    // NFR-SEC4 / NFR-SEC5 rate limits (requests per minute)
    'login_rate_per_minute' => (int) env('LOGIN_RATE_PER_MINUTE', 5),
    'bid_rate_per_minute' => (int) env('BID_RATE_PER_MINUTE', 60),
    'api_rate_per_minute' => (int) env('API_RATE_PER_MINUTE', 240),
    'upload_rate_per_minute' => (int) env('UPLOAD_RATE_PER_MINUTE', 600),

    // REQ-3.2: resumable upload chunk size
    'upload_chunk_bytes' => (int) env('UPLOAD_CHUNK_BYTES', 5 * 1024 * 1024),

    'vin_live_lookup' => (bool) env('VIN_LIVE_LOOKUP', true),

    'damage_model_version' => env('DAMAGE_MODEL_VERSION', 'opencv-heuristic-v1'),

    // Used to build links inside e-mails
    'web_url' => rtrim((string) env('WEB_URL', 'http://localhost:3000'), '/'),
];
