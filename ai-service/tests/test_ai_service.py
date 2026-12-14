"""Automated pytest verification for DriveHub AI Vision & Valuation service."""

from __future__ import annotations

import asyncio
import io
import json
from typing import Any
import uuid

import cv2
import numpy as np

from app.main import app


class _AsgiResponse:
    def __init__(self, status_code: int, body: bytes) -> None:
        self.status_code = status_code
        self._body = body

    def json(self) -> Any:
        return json.loads(self._body.decode("utf-8"))


class _FallbackAsgiClient:
    def _invoke(
        self, method: str, path: str, headers: list[tuple[bytes, bytes]], body: bytes = b""
    ) -> _AsgiResponse:
        sent_status = 500
        chunks: list[bytes] = []
        delivered = False

        async def receive() -> dict[str, Any]:
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": body, "more_body": False}
            return {"type": "http.disconnect"}

        async def send(msg: dict[str, Any]) -> None:
            nonlocal sent_status
            if msg["type"] == "http.response.start":
                sent_status = int(msg["status"])
            elif msg["type"] == "http.response.body":
                chunks.append(msg.get("body", b""))

        scope = {"type": "http", "method": method, "path": path, "headers": headers}
        asyncio.run(app(scope, receive, send))
        return _AsgiResponse(sent_status, b"".join(chunks))

    def get(self, path: str) -> _AsgiResponse:
        return self._invoke("GET", path, [])

    def post(
        self,
        path: str,
        files: dict[str, tuple[str, bytes, str]] | None = None,
        data: dict[str, str] | None = None,
        json: dict[str, Any] | None = None,
    ) -> _AsgiResponse:
        if json is not None:
            import json as _json

            raw = _json.dumps(json).encode("utf-8")
            hdrs = [(b"content-type", b"application/json")]
            return self._invoke("POST", path, hdrs, raw)

        boundary = f"----PytestBoundary{uuid.uuid4().hex}"
        buf = io.BytesIO()
        for k, v in (data or {}).items():
            buf.write(f"--{boundary}\r\n".encode())
            buf.write(f'Content-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        for field, (fname, fbytes, ctype) in (files or {}).items():
            buf.write(f"--{boundary}\r\n".encode())
            buf.write(
                f'Content-Disposition: form-data; name="{field}"; filename="{fname}"\r\n'
                f"Content-Type: {ctype}\r\n\r\n".encode()
            )
            buf.write(fbytes)
            buf.write(b"\r\n")
        buf.write(f"--{boundary}--\r\n".encode())
        hdrs = [(b"content-type", f"multipart/form-data; boundary={boundary}".encode())]
        return self._invoke("POST", path, hdrs, buf.getvalue())


try:
    from fastapi.testclient import TestClient

    client: Any = TestClient(app)
except ImportError:
    client = _FallbackAsgiClient()


def _make_sample_car_jpeg(width: int = 1280, height: int = 720, dark: bool = False) -> bytes:
    bg = 15 if dark else 140
    img = np.full((height, width, 3), bg, dtype=np.uint8)
    cv2.rectangle(img, (220, 260), (1060, 560), (70, 82, 96), -1)
    cv2.rectangle(img, (360, 180), (880, 290), (160, 175, 190), -1)
    cv2.line(img, (420, 380), (620, 392), (240, 240, 240), 4)
    cv2.ellipse(img, (810, 420), (48, 30), 0, 0, 360, (25, 25, 25), -1)
    cv2.rectangle(img, (540, 490), (740, 540), (245, 245, 245), -1)
    cv2.putText(img, "KKTC 473", (555, 525), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (20, 20, 20), 2)
    if dark:
        img = (img.astype(np.float32) * 0.22).astype(np.uint8)
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return buf.tobytes()


def test_health_endpoint() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["targetInferenceSec"] == 4.0


def test_quality_check_flags_dark_image() -> None:
    dark_jpg = _make_sample_car_jpeg(dark=True)
    res = client.post("/v1/quality-check", files={"file": ("dark.jpg", dark_jpg, "image/jpeg")})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is False
    assert any("dark" in w.lower() for w in body["warnings"])


def test_inspect_meets_nfr_p2_latency_and_returns_annotated_image() -> None:
    jpg = _make_sample_car_jpeg(dark=False)
    res = client.post(
        "/v1/inspect",
        files={"file": ("right.jpg", jpg, "image/jpeg")},
        data={"angle": "right", "confidence_threshold": "0.50", "plate_blur": "true"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["inferenceTimeSec"] <= 4.0
    assert body["plateBlurApplied"] is True
    assert body["annotatedImageBase64"].startswith("data:image/jpeg;base64,")
    for dmg in body["damages"]:
        assert 0.0 <= dmg["bbox"]["x"] <= 100.0
        assert 0.0 <= dmg["bbox"]["y"] <= 100.0
        assert dmg["confidence"] >= 0.50


def test_valuation_recalculates_without_false_positives() -> None:
    res_with = client.post(
        "/v1/valuate",
        json={
            "make": "BMW",
            "year": 2016,
            "mileageKm": 132000,
            "damages": [
                {
                    "panel": "Front door",
                    "type": "DENT",
                    "confidence": 0.91,
                    "confirmedByInspector": True,
                    "estimatedDeductionGbp": 350,
                }
            ],
        },
    ).json()
    res_fp = client.post(
        "/v1/valuate",
        json={
            "make": "BMW",
            "year": 2016,
            "mileageKm": 132000,
            "damages": [
                {
                    "panel": "Front door",
                    "type": "DENT",
                    "confidence": 0.91,
                    "confirmedByInspector": False,
                    "estimatedDeductionGbp": 350,
                }
            ],
        },
    ).json()
    assert res_fp["suggestedPrice"] > res_with["suggestedPrice"]


def test_blur_endpoint_returns_privacy_blurred_jpeg() -> None:
    jpg = _make_sample_car_jpeg(dark=False)
    res = client.post("/v1/blur", files={"file": ("front.jpg", jpg, "image/jpeg")})
    assert res.status_code == 200
    body = res.json()
    assert body["blurredRegions"] >= 1
    assert isinstance(body["blurredImageBase64"], str)
    assert len(body["blurredImageBase64"]) > 100
