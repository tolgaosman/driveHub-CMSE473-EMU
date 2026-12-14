"""FastAPI / ASGI server for DriveHub AI Damage Inspection & Dynamic Valuation."""

from __future__ import annotations

import base64
import io
import json
from contextlib import asynccontextmanager
from typing import Any

import cv2

from app.vision import (
    apply_privacy_blur,
    check_image_quality,
    decode_image_bytes,
    detect_exterior_damages,
    get_yolo_model,
    model_version,
)


def blur_image_payload(raw: bytes) -> dict[str, Any]:
    """Apply GDPR face and license-plate Gaussian blur without drawing damage overlays (REQ-4.7)."""
    img = decode_image_bytes(raw)
    blurred, regions = apply_privacy_blur(img)
    ok, encoded = cv2.imencode(".jpg", blurred, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    if not ok:
        raise ValueError("Unable to encode blurred JPEG.")
    return {
        "blurredRegions": regions,
        "blurredImageBase64": base64.b64encode(encoded.tobytes()).decode("ascii"),
    }


def compute_valuation(payload: dict[str, Any]) -> dict[str, Any]:
    make = str(payload.get("make", "Volkswagen"))
    year = int(payload.get("year", 2020))
    mileage_km = int(payload.get("mileageKm", 60000))
    damages = payload.get("damages") or []

    premium_makes = {"BMW", "Mercedes-Benz", "Audi", "Mazda"}
    base_by_age = max(3800, 15500 - (2026 - year) * 780)
    brand_bonus = 3400 if make in premium_makes else 1200
    base_market = int(round((base_by_age + brand_bonus) / 50) * 50)

    expected_km = max(15000, (2026 - year) * 14000)
    mileage_adj = int(round((-(mileage_km - expected_km) * 0.015) / 50) * 50)

    factors: list[dict[str, Any]] = [
        {
            "label": f"KKTC market baseline ({make} {year})",
            "deltaGbp": base_market,
            "category": "BASE",
        }
    ]
    if mileage_adj != 0:
        factors.append(
            {
                "label": f"Mileage index ({mileage_km:,} km)",
                "deltaGbp": mileage_adj,
                "category": "MILEAGE",
            }
        )

    damage_total = 0
    for dmg in damages:
        confirmed = dmg.get("confirmedByInspector", True) if isinstance(dmg, dict) else True
        if confirmed is False:
            continue
        deduction = int(dmg.get("estimatedDeductionGbp", 200)) if isinstance(dmg, dict) else 200
        panel = str(dmg.get("panel", "Exterior panel")) if isinstance(dmg, dict) else "Exterior"
        dtype = str(dmg.get("type", "SCRATCH")) if isinstance(dmg, dict) else "SCRATCH"
        conf = float(dmg.get("confidence", 0.85)) if isinstance(dmg, dict) else 0.85

        damage_total -= deduction
        label_type = dtype.lower().replace("_", " ")
        factors.append(
            {
                "label": f"{panel} {label_type} ({int(round(conf * 100))}%)",
                "deltaGbp": -deduction,
                "category": "DAMAGE",
            }
        )

    raw_suggested = max(2500, base_market + mileage_adj + damage_total)
    suggested_price = int(round(raw_suggested / 50) * 50)
    spread = max(250, int(round((suggested_price * 0.045) / 50) * 50))

    return {
        "suggestedPrice": suggested_price,
        "minPrice": suggested_price - spread,
        "maxPrice": suggested_price + spread,
        "modelVersion": "valuation-v1.3",
        "factors": factors,
    }


def health_payload() -> dict[str, Any]:
    _, device = get_yolo_model()
    return {
        "status": "ok",
        "service": "drivehub-ai-vision",
        "modelVersion": model_version(),
        "device": device,
        "targetInferenceSec": 4.0,
    }


try:
    from fastapi import FastAPI, File, Form, HTTPException, UploadFile
    from fastapi.middleware.cors import CORSMiddleware
    from pydantic import BaseModel, Field

    @asynccontextmanager
    async def lifespan(_: Any) -> Any:
        # Load and warm the models before the first photo arrives (NFR-P2)
        get_yolo_model()
        model_version()
        yield

    app: Any = FastAPI(
        lifespan=lifespan,
        title="DriveHub AI Vision & Valuation Microservice",
        version="1.4.0",
        description=(
            "Standalone Python FastAPI + Ultralytics YOLOv8 + OpenCV compute node "
            "implementing REQ-3.4, REQ-4.1..4.7, REQ-5.1..5.2, and NFR-P2 (<= 4 s/image)."
        ),
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    class ValuationDamageItem(BaseModel):
        panel: str = "Exterior panel"
        type: str = "SCRATCH"
        confidence: float = 0.85
        confirmedByInspector: bool | None = True
        estimatedDeductionGbp: int = 200

    class ValuationRequest(BaseModel):
        make: str
        year: int = Field(ge=1990, le=2027)
        mileageKm: int = Field(ge=0)
        damages: list[ValuationDamageItem] = Field(default_factory=list)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return health_payload()

    @app.post("/v1/quality-check")
    async def quality_check(file: UploadFile = File(...)) -> dict[str, Any]:
        raw = await file.read()
        try:
            img = decode_image_bytes(raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return check_image_quality(img)

    @app.post("/v1/blur")
    async def blur_photo(file: UploadFile = File(...)) -> dict[str, Any]:
        raw = await file.read()
        if len(raw) == 0:
            raise HTTPException(status_code=400, detail="Empty image upload.")
        try:
            return blur_image_payload(raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/v1/inspect")
    async def inspect_photo(
        file: UploadFile = File(...),
        angle: str = Form("right"),
        confidence_threshold: float = Form(0.50),
        plate_blur: bool = Form(True),
    ) -> dict[str, Any]:
        raw = await file.read()
        if len(raw) == 0:
            raise HTTPException(status_code=400, detail="Empty image upload.")
        try:
            img = decode_image_bytes(raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        return detect_exterior_damages(
            img=img,
            angle=angle,
            confidence_threshold=confidence_threshold,
            plate_blur=plate_blur,
        )

    @app.post("/v1/valuate")
    def valuate_vehicle(req: ValuationRequest) -> dict[str, Any]:
        return compute_valuation(req.model_dump())

except ImportError:
    from werkzeug.formparser import parse_form_data

    async def _read_body(receive: Any) -> bytes:
        chunks: list[bytes] = []
        while True:
            msg = await receive()
            chunks.append(msg.get("body", b""))
            if not msg.get("more_body", False):
                break
        return b"".join(chunks)

    async def _send_json(send: Any, status: int, data: dict[str, Any]) -> None:
        raw = json.dumps(data).encode("utf-8")
        headers = [
            (b"content-type", b"application/json"),
            (b"access-control-allow-origin", b"*"),
            (b"access-control-allow-methods", b"*"),
            (b"access-control-allow-headers", b"*"),
        ]
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": raw})

    def _parse_multipart(headers: dict[str, str], body: bytes) -> tuple[dict[str, str], bytes]:
        environ = {
            "REQUEST_METHOD": "POST",
            "CONTENT_TYPE": headers.get("content-type", ""),
            "CONTENT_LENGTH": str(len(body)),
            "wsgi.input": io.BytesIO(body),
        }
        _, form, files = parse_form_data(environ)
        file_obj = files.get("file") or next(iter(files.values()), None)
        file_bytes = file_obj.read() if file_obj is not None else b""
        return dict(form), file_bytes

    async def app(scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            return
        method = scope.get("method", "GET").upper()
        path = scope.get("path", "/")
        hdrs = {k.decode("latin1").lower(): v.decode("latin1") for k, v in scope.get("headers", [])}

        if method == "OPTIONS":
            await _send_json(send, 200, {"ok": True})
            return

        if method == "GET" and path == "/health":
            await _send_json(send, 200, health_payload())
            return

        body = await _read_body(receive)

        if method == "POST" and path == "/v1/quality-check":
            _, file_bytes = _parse_multipart(hdrs, body)
            try:
                img = decode_image_bytes(file_bytes)
            except ValueError as exc:
                await _send_json(send, 400, {"detail": str(exc)})
                return
            await _send_json(send, 200, check_image_quality(img))
            return

        if method == "POST" and path == "/v1/blur":
            _, file_bytes = _parse_multipart(hdrs, body)
            if not file_bytes:
                await _send_json(send, 400, {"detail": "Empty image upload."})
                return
            try:
                await _send_json(send, 200, blur_image_payload(file_bytes))
            except ValueError as exc:
                await _send_json(send, 400, {"detail": str(exc)})
            return

        if method == "POST" and path == "/v1/inspect":
            form, file_bytes = _parse_multipart(hdrs, body)
            if not file_bytes:
                await _send_json(send, 400, {"detail": "Empty image upload."})
                return
            try:
                img = decode_image_bytes(file_bytes)
            except ValueError as exc:
                await _send_json(send, 400, {"detail": str(exc)})
                return
            p_blur = str(form.get("plate_blur", "true")).lower() in ("true", "1", "yes")
            conf_t = float(form.get("confidence_threshold", "0.50"))
            res = detect_exterior_damages(
                img=img,
                angle=form.get("angle", "right"),
                confidence_threshold=conf_t,
                plate_blur=p_blur,
            )
            await _send_json(send, 200, res)
            return

        if method == "POST" and path == "/v1/valuate":
            payload = json.loads(body.decode("utf-8") or "{}")
            await _send_json(send, 200, compute_valuation(payload))
            return

        await _send_json(send, 404, {"detail": "Not found"})
