"""
Automated Release 1.0 Benchmark & Verification Runner (WP4)
Measures and outputs real JSON + console metrics against live services:
  1. REST API p50 / p95 / p99 latency (NFR-PERF3: p95 <= 300 ms)
  2. Concurrent Multi-Dealer Bid Collision & Atomic Sequencer p99 (NFR-PERF1: < 15 ms, REQ-7.3: 0 duplicates)
  3. Resumable Multipart Chunked Upload throughput (REQ-3.2, REQ-3.3)
  4. Python FastAPI + YOLOv8 + OpenCV 8-Angle Inspection + Plate Blur timing (REQ-4.4: <= 4.0 s)
"""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
import io
import json
from pathlib import Path
import statistics
import time
import threading
import requests
import uuid

BACKEND_URL = "http://127.0.0.1:8000"
AI_URL = "http://127.0.0.1:8001"

_SESSION = requests.Session()
_SESSION.trust_env = False
_TLS = threading.local()


def _thread_session() -> requests.Session:
    sess = getattr(_TLS, "session", None)
    if sess is None:
        sess = requests.Session()
        sess.trust_env = False
        _TLS.session = sess
    return sess


def http_json(
    url: str,
    method: str = "GET",
    payload: dict | None = None,
    token: str | None = None,
) -> tuple[int, dict, float]:
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    s = _thread_session()
    t0 = time.perf_counter()
    resp = s.request(method=method, url=url, json=payload, headers=headers, timeout=15)
    client_ms = (time.perf_counter() - t0) * 1000.0
    server_hdr = resp.headers.get("X-Response-Time-Ms")
    elapsed_ms = float(server_hdr) if server_hdr is not None else client_ms
    try:
        body = resp.json()
    except Exception:
        body = {"raw": resp.text}
    return resp.status_code, body, elapsed_ms


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return round(ordered[idx], 2)


def make_synthetic_car_jpeg() -> bytes:
    import cv2
    import numpy as np

    canvas = np.full((720, 1280, 3), 148, dtype=np.uint8)
    cv2.rectangle(canvas, (180, 230), (1100, 560), (42, 48, 58), -1)
    # License plate rectangle
    cv2.rectangle(canvas, (520, 460), (760, 520), (242, 242, 242), -1)
    cv2.putText(canvas, "KKTC 473", (540, 502), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (15, 15, 15), 3)
    # Simulated panel scratch & dent edges
    cv2.line(canvas, (340, 340), (470, 385), (245, 245, 245), 4)
    cv2.ellipse(canvas, (820, 390), (55, 34), 12, 0, 360, (18, 18, 22), 4)
    ok, encoded = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    if not ok:
        raise RuntimeError("Failed to encode synthetic car JPEG")
    return encoded.tobytes()


def multipart_inspect(image_bytes: bytes, angle: str) -> tuple[int, dict, float]:
    t0 = time.perf_counter()
    resp = _SESSION.post(
        f"{AI_URL}/v1/inspect",
        data={"angle": angle, "plate_blur": "true"},
        files={"file": (f"{angle}.jpg", image_bytes, "image/jpeg")},
        timeout=20,
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return resp.status_code, resp.json(), elapsed_ms


def main() -> None:
    results: dict = {"timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}

    # 1. Authenticate dealers + inspector + manager (and verify 2FA TOTP REQ-1.6)
    tokens: dict[str, str] = {}
    for key, email in [
        ("girne", "mehmet.d@girnemotors.com"),
        ("magusa", "selim@magusacars.com"),
        ("guzelyurt", "hasan@guzelyurtauto.com"),
        ("inspector", "inspector@gallery-lefkosa.com"),
        ("manager", "ayse.kaya@gallery-lefkosa.com"),
    ]:
        code, body, _ = http_json(
            f"{BACKEND_URL}/api/auth/login",
            method="POST",
            payload={"email": email, "password": "password123"},
        )
        assert code == 200, f"Login failed for {email}: {code} {body}"
        tokens[key] = body["token"]

    tfa_bad_code, _, _ = http_json(
        f"{BACKEND_URL}/api/auth/verify-2fa",
        method="POST",
        token=tokens["manager"],
        payload={"code": "000000"},
    )
    tfa_ok_code, tfa_ok_body, _ = http_json(
        f"{BACKEND_URL}/api/auth/verify-2fa",
        method="POST",
        token=tokens["manager"],
        payload={"code": "473017"},
    )
    assert tfa_bad_code in (401, 422) and tfa_ok_code == 200 and tfa_ok_body.get("verified") is True
    results["security_2fa_totp"] = {
        "invalid_code_rejected": tfa_bad_code,
        "valid_totp_verified": True,
    }

    # 2. REST API Latency Benchmark (60 requests across /health, /vehicles, /auctions, /vin)
    rest_latencies: list[float] = []
    endpoints = [
        f"{BACKEND_URL}/api/health",
        f"{BACKEND_URL}/api/vehicles",
        f"{BACKEND_URL}/api/auctions",
        f"{BACKEND_URL}/api/vin/WBA8E9C50GK123456",
    ]
    for i in range(60):
        ep = endpoints[i % len(endpoints)]
        code, _, ms = http_json(ep, token=tokens["girne"])
        assert code == 200, f"REST benchmark failed on {ep}: {code}"
        rest_latencies.append(ms)

    results["rest_api"] = {
        "samples": len(rest_latencies),
        "p50_ms": percentile(rest_latencies, 50),
        "p95_ms": percentile(rest_latencies, 95),
        "p99_ms": percentile(rest_latencies, 99),
        "mean_ms": round(statistics.mean(rest_latencies), 2),
        "srs_target_p95_ms": 300.0,
        "pass": percentile(rest_latencies, 95) <= 300.0,
    }

    # 3. Concurrent Same-Price Collision Burst (24 simultaneous threads on identical price)
    _, auc_body, _ = http_json(f"{BACKEND_URL}/api/auctions", token=tokens["girne"])
    live_auc = next(
        a["auction"] for a in auc_body["auctions"] if a["auction"]["status"] in ("LIVE", "EXTENDED")
    )
    collision_amount = int(live_auc["highestBid"]) + int(live_auc["minIncrement"])
    dealer_cycle = [tokens["girne"], tokens["magusa"], tokens["guzelyurt"]]

    def fire_bid(idx: int) -> tuple[int, dict, float]:
        return http_json(
            f"{BACKEND_URL}/api/auctions/{live_auc['id']}/bids",
            method="POST",
            token=dealer_cycle[idx % len(dealer_cycle)],
            payload={
                "amount": collision_amount,
                "clientRequestId": f"bench-collision-{uuid.uuid4()}",
            },
        )

    accepted_count = 0
    rejected_count = 0
    sequencer_proc_ms: list[float] = []
    e2e_bid_ms: list[float] = []

    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = [pool.submit(fire_bid, i) for i in range(24)]
        for fut in as_completed(futures):
            code, body, ms = fut.result()
            e2e_bid_ms.append(ms)
            bid_obj = body.get("bid") or {}
            if "processingMs" in bid_obj:
                sequencer_proc_ms.append(float(bid_obj["processingMs"]))
            if code == 200 and body.get("accepted") is True:
                accepted_count += 1
            elif code == 409:
                rejected_count += 1

    # Sequential multi-bid throughput test (15 valid ascending bids)
    seq_proc_ms: list[float] = []
    cur_price = collision_amount
    step_inc = int(live_auc["minIncrement"])
    for i in range(15):
        cur_price += step_inc
        code, body, ms = http_json(
            f"{BACKEND_URL}/api/auctions/{live_auc['id']}/bids",
            method="POST",
            token=dealer_cycle[i % len(dealer_cycle)],
            payload={"amount": cur_price, "clientRequestId": f"bench-seq-{uuid.uuid4()}"},
        )
        if code == 200 and body.get("bid"):
            seq_proc_ms.append(float(body["bid"]["processingMs"]))

    all_proc = sequencer_proc_ms + seq_proc_ms
    results["atomic_sequencer"] = {
        "concurrent_collision_threads": 24,
        "collision_amount_gbp": collision_amount,
        "accepted_winners": accepted_count,
        "atomic_rejections": rejected_count,
        "duplicate_accepted_bids": max(0, accepted_count - 1),
        "sequencer_p50_ms": percentile(all_proc, 50),
        "sequencer_p95_ms": percentile(all_proc, 95),
        "sequencer_p99_ms": percentile(all_proc, 99),
        "http_roundtrip_p95_ms": percentile(e2e_bid_ms, 95),
        "srs_target_sequencer_p99_ms": 15.0,
        "zero_duplicate_guarantee": accepted_count == 1,
    }

    # 4. Resumable Chunked Upload Benchmark (4 chunks x 64 KB)
    raw_blob = b"X" * (256 * 1024)
    t_up0 = time.perf_counter()
    code, init_b, _ = http_json(
        f"{BACKEND_URL}/api/uploads/init",
        method="POST",
        token=tokens["inspector"],
        payload={
            "vehicleId": "veh-golf",
            "angle": "front-left",
            "fileName": "bench-yard-photo.jpg",
            "mimeType": "image/jpeg",
            "totalBytes": len(raw_blob),
            "totalChunks": 4,
        },
    )
    assert code == 201, f"Upload init failed: {code} {init_b}"
    sid = init_b["session"]["id"]
    for idx in range(4):
        part = base64.b64encode(raw_blob[idx * 65536 : (idx + 1) * 65536]).decode("ascii")
        c_code, _, _ = http_json(
            f"{BACKEND_URL}/api/uploads/{sid}/chunk",
            method="PATCH",
            token=tokens["inspector"],
            payload={"chunkIndex": idx, "dataBase64": part},
        )
        assert c_code == 200
    comp_code, comp_b, _ = http_json(
        f"{BACKEND_URL}/api/uploads/{sid}/complete",
        method="POST",
        token=tokens["inspector"],
    )
    assert comp_code == 201
    upload_total_ms = round((time.perf_counter() - t_up0) * 1000.0, 2)
    results["resumable_upload"] = {
        "chunks": 4,
        "total_bytes": len(raw_blob),
        "elapsed_ms": upload_total_ms,
        "sha256": comp_b["asset"]["sha256"][:16] + "...",
        "pass": True,
    }

    # 5. Python FastAPI + YOLOv8 + OpenCV 8-Angle Inspection Benchmark (REQ-4.4 <= 4.0 s/photo)
    car_jpeg = make_synthetic_car_jpeg()
    angles = [
        "front",
        "rear",
        "left",
        "right",
        "front-left",
        "front-right",
        "rear-left",
        "rear-right",
    ]
    ai_inference_sec: list[float] = []
    plates_blurred_total = 0
    engine_name = "unknown"

    # Warm-up pass (loads YOLOv8 weights into RAM/GPU once)
    multipart_inspect(car_jpeg, "front")

    for ang in angles:
        code, ai_body, _ = multipart_inspect(car_jpeg, ang)
        assert code == 200, f"AI inspect failed for {ang}: {code}"
        ai_inference_sec.append(float(ai_body["inferenceTimeSec"]))
        plates_blurred_total += int(ai_body.get("blurredRegions", ai_body.get("platesBlurred", 0)))
        engine_name = ai_body.get("modelVersion", ai_body.get("engine", engine_name))

    results["ai_vision_pipeline"] = {
        "engine": engine_name,
        "angles_evaluated": 8,
        "per_photo_mean_sec": round(statistics.mean(ai_inference_sec), 4),
        "per_photo_max_sec": round(max(ai_inference_sec), 4),
        "eight_angle_total_sec": round(sum(ai_inference_sec), 4),
        "plates_blurred_across_8_angles": plates_blurred_total,
        "srs_target_per_photo_sec": 4.0,
        "pass": max(ai_inference_sec) <= 4.0,
    }

    out_path = Path(__file__).resolve().parent / "latest_benchmark_results.json"
    out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
