"""Computer-vision pipeline for DriveHub (REQ-3.4, REQ-4.1..4.7, NFR-P2).

Combines:
- OpenCV image quality gate (resolution, brightness, Laplacian sharpness)
- OpenCV privacy blurring for faces and license-plate-like regions (REQ-4.7)
- Ultralytics YOLOv8 vehicle localisation
- A trained damage detector when its weights are present, otherwise an OpenCV contour heuristic
"""

from __future__ import annotations

import base64
import os
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

HEURISTIC_VERSION = "opencv-heuristic-v1"
DEFAULT_DAMAGE_MODEL = Path(__file__).resolve().parent.parent / "models" / "drivehub-damage-v2.pt"

# Class names used by CarDD and compatible datasets, mapped to the platform's damage types
CLASS_TYPES = {
    "dent": "DENT",
    "scratch": "SCRATCH",
    "crack": "CRACK",
    "glass shatter": "GLASS_SHATTER",
    "lamp broken": "BROKEN_LIGHT",
    "tire flat": "TIRE_FLAT",
}

DEDUCTIONS_GBP = {
    "DENT": 300,
    "SCRATCH": 180,
    "CRACK": 260,
    "GLASS_SHATTER": 380,
    "BROKEN_LIGHT": 220,
    "TIRE_FLAT": 150,
}

_yolo_model: Any = None
_yolo_attempted = False
_damage_model: Any = None
_damage_attempted = False


def _warm_up(model: Any) -> None:
    """The first prediction is several times slower; pay for it at load time (NFR-P2)."""
    model.predict(np.zeros((640, 640, 3), dtype=np.uint8), verbose=False, imgsz=640)


def get_yolo_model() -> tuple[Any, str]:
    """Lazily load Ultralytics YOLOv8n if weights/runtime are available."""
    global _yolo_model, _yolo_attempted
    if not _yolo_attempted:
        _yolo_attempted = True
        try:
            import torch
            from ultralytics import YOLO

            device = "cuda" if torch.cuda.is_available() else "cpu"
            model = YOLO("yolov8n.pt")
            _warm_up(model)
            _yolo_model = (model, device)
        except Exception:
            _yolo_model = (None, "cpu")
    return _yolo_model if _yolo_model else (None, "cpu")


def get_damage_model() -> tuple[Any, str]:
    """Load the trained damage detector if its weights exist; returns (model, version)."""
    global _damage_model, _damage_attempted
    if not _damage_attempted:
        _damage_attempted = True
        path = Path(os.environ.get("DAMAGE_MODEL_PATH") or DEFAULT_DAMAGE_MODEL)
        if path.is_file():
            try:
                from ultralytics import YOLO

                model = YOLO(str(path))
                _warm_up(model)
                _damage_model = (model, path.stem)
            except Exception:
                _damage_model = None
    return _damage_model if _damage_model else (None, HEURISTIC_VERSION)


def model_version() -> str:
    return get_damage_model()[1]


def panel_for(angle: str, damage_type: str, cx: float, cy: float) -> str:
    """Name the panel from the photo angle and the box centre (percentages of the frame)."""
    end = "Front" if angle.startswith("front") else "Rear"

    if angle in ("left", "right"):
        # The nose points to the left of the frame in a left-side photo and to the right otherwise
        along = cx if angle == "left" else 100.0 - cx
        side = f"{angle} side"
        if damage_type == "TIRE_FLAT":
            return f"{'Front' if along < 50 else 'Rear'} wheel, {side}"
        if damage_type == "GLASS_SHATTER":
            return f"Side window, {side}"
        if along < 25:
            return f"Front fender, {side}"
        if along < 50:
            return f"Front door, {side}"
        if along < 75:
            return f"Rear door, {side}"
        return f"Rear quarter panel, {side}"

    corner = angle.split("-", 1)[1] if "-" in angle else ""
    if not corner:
        # Facing the front of the car, the left of the frame is the car's right-hand side
        frame_left, frame_right = ("right", "left") if angle == "front" else ("left", "right")
        corner = frame_left if cx < 33 else frame_right if cx > 67 else ""
    suffix = f", {corner} side" if corner else ""

    if damage_type == "TIRE_FLAT":
        return f"{end} wheel{suffix}"
    if damage_type == "BROKEN_LIGHT":
        return f"{'Headlamp' if end == 'Front' else 'Tail lamp'}{suffix}"
    if damage_type == "GLASS_SHATTER":
        return f"{'Windscreen' if end == 'Front' else 'Rear window'}{suffix}"
    if cy >= 62:
        return f"{end} bumper{suffix}"
    if cy <= 38:
        return f"{'Bonnet' if end == 'Front' else 'Boot lid'}{suffix}"
    return f"{end} panel{suffix}"


def _finding(
    number: int,
    angle: str,
    damage_type: str,
    confidence: float,
    box: tuple[float, float, float, float],
    frame: tuple[int, int],
) -> dict[str, Any]:
    x1, y1, x2, y2 = box
    width, height = frame
    bbox = {
        "x": round(x1 / width * 100.0, 1),
        "y": round(y1 / height * 100.0, 1),
        "width": round((x2 - x1) / width * 100.0, 1),
        "height": round((y2 - y1) / height * 100.0, 1),
    }
    return {
        "id": f"ai-dmg-{number}",
        "angle": angle,
        "panel": panel_for(
            angle, damage_type, bbox["x"] + bbox["width"] / 2, bbox["y"] + bbox["height"] / 2
        ),
        "type": damage_type,
        "confidence": round(confidence, 2),
        "bbox": bbox,
        "source": "AI",
        "confirmedByInspector": None,
        "estimatedDeductionGbp": DEDUCTIONS_GBP[damage_type],
    }


def _model_damages(
    model: Any, img: np.ndarray, angle: str, confidence_threshold: float
) -> list[dict[str, Any]]:
    height, width = img.shape[:2]
    found: list[dict[str, Any]] = []
    for result in model.predict(img, verbose=False, conf=confidence_threshold, imgsz=640):
        for box in result.boxes:
            name = str(result.names[int(box.cls[0])]).lower().replace("_", " ").replace("-", " ")
            damage_type = CLASS_TYPES.get(name)
            if damage_type is None:
                continue
            corners = tuple(float(v) for v in box.xyxy[0].tolist())
            found.append(
                _finding(
                    len(found) + 1, angle, damage_type, float(box.conf[0]), corners,
                    (width, height),
                )
            )
    return found


def decode_image_bytes(raw: bytes) -> np.ndarray:
    """Decode raw image bytes into a BGR OpenCV ndarray."""
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Unable to decode image bytes (supported: JPEG, PNG, WebP).")
    return img


def check_image_quality(img: np.ndarray) -> dict[str, Any]:
    """Evaluate image resolution, brightness, and focus sharpness (REQ-3.4)."""
    height, width = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    brightness = float(np.mean(gray))
    blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())

    warnings: list[str] = []
    if width < 640 or height < 480:
        warnings.append(f"Low resolution ({width}x{height}); 1920x1080 recommended.")
    if brightness < 35.0:
        warnings.append("Image is too dark; retake in brighter light.")
    elif brightness > 230.0:
        warnings.append("Image is overexposed.")
    if blur_score < 20.0:
        warnings.append("Image appears blurred; hold camera steady.")

    return {
        "width": int(width),
        "height": int(height),
        "brightness": round(brightness, 1),
        "sharpnessScore": round(blur_score, 1),
        "passed": len(warnings) == 0,
        "warnings": warnings,
    }


def apply_privacy_blur(img: np.ndarray) -> tuple[np.ndarray, int]:
    """Blur human faces and rectangular license-plate candidates (REQ-4.7)."""
    out = img.copy()
    height, width = out.shape[:2]
    gray = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
    blurred_regions = 0

    # 1. Face detection via built-in OpenCV Haar cascade
    try:
        cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        face_cascade = cv2.CascadeClassifier(cascade_path)
        faces = face_cascade.detectMultiScale(
            gray, scaleFactor=1.15, minNeighbors=4, minSize=(24, 24)
        )
        for (x, y, w, h) in faces:
            roi = out[y:y + h, x:x + w]
            out[y:y + h, x:x + w] = cv2.GaussianBlur(roi, (31, 31), 0)
            blurred_regions += 1
    except Exception:
        pass

    # 2. License-plate-shaped high-contrast contour detector in lower 60% of frame
    edges = cv2.Canny(cv2.bilateralFilter(gray, 9, 50, 50), 60, 180)
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    for cnt in contours:
        x, y, w, h = cv2.boundingRect(cnt)
        if h == 0:
            continue
        aspect = w / float(h)
        area_ratio = (w * h) / float(max(1, width * height))
        if 2.2 <= aspect <= 5.5 and 0.004 <= area_ratio <= 0.08 and y >= int(height * 0.4):
            roi = out[y:y + h, x:x + w]
            out[y:y + h, x:x + w] = cv2.GaussianBlur(roi, (31, 31), 0)
            blurred_regions += 1

    return out, blurred_regions


def _heuristic_damages(
    img: np.ndarray,
    angle: str,
    confidence_threshold: float,
    vehicle_box: tuple[int, int, int, int],
) -> list[dict[str, Any]]:
    """Contour-based candidates, used until trained damage weights are installed."""
    height, width = img.shape[:2]
    roi_x1, roi_y1, roi_x2, roi_y2 = vehicle_box
    roi = img[max(0, roi_y1):min(height, roi_y2), max(0, roi_x1):min(width, roi_x2)]
    if roi.size == 0:
        return []

    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 75, 190)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    found: list[dict[str, Any]] = []
    roi_area = float(max(1, roi.shape[0] * roi.shape[1]))
    for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:6]:
        ratio = cv2.contourArea(contour) / roi_area
        if ratio < 0.008 or ratio > 0.28:
            continue
        x, y, w, h = cv2.boundingRect(contour)
        damage_type = "SCRATCH" if w / float(max(1, h)) > 1.85 else "DENT"
        confidence = min(0.96, 0.72 + min(0.22, ratio * 2.4))
        if confidence < confidence_threshold:
            continue
        box = (roi_x1 + x, roi_y1 + y, roi_x1 + x + w, roi_y1 + y + h)
        found.append(
            _finding(len(found) + 1, angle, damage_type, confidence, box, (width, height))
        )
        if len(found) >= 3:
            break
    return found


def detect_exterior_damages(
    img: np.ndarray,
    angle: str = "right",
    confidence_threshold: float = 0.50,
    plate_blur: bool = True,
) -> dict[str, Any]:
    """Localise the vehicle, then find exterior damage with the model or the heuristic."""
    # Loading happens once and is not part of a photo's inference time
    model, device = get_yolo_model()
    damage_model, version = get_damage_model()
    t0 = time.perf_counter()
    quality = check_image_quality(img)
    height, width = img.shape[:2]

    working = img.copy()
    blurred_regions = 0
    if plate_blur:
        working, blurred_regions = apply_privacy_blur(working)

    # Run YOLOv8 object detection to localize the vehicle ROI (class 2=car, 5=bus, 7=truck)
    roi_x1, roi_y1, roi_x2, roi_y2 = (
        int(width * 0.1),
        int(height * 0.2),
        int(width * 0.9),
        int(height * 0.85),
    )
    vehicle_detected = False
    if model is not None:
        try:
            results = model.predict(working, verbose=False, conf=0.25, imgsz=640)
            for res in results:
                for box in res.boxes:
                    cls_id = int(box.cls[0])
                    if cls_id in (2, 5, 7):
                        x1, y1, x2, y2 = [int(v) for v in box.xyxy[0].tolist()]
                        roi_x1, roi_y1, roi_x2, roi_y2 = x1, y1, x2, y2
                        vehicle_detected = True
                        break
                if vehicle_detected:
                    break
        except Exception:
            pass

    damages: list[dict[str, Any]] = []
    if damage_model is not None:
        damages = _model_damages(damage_model, working, angle, confidence_threshold)
    else:
        damages = _heuristic_damages(
            working, angle, confidence_threshold, (roi_x1, roi_y1, roi_x2, roi_y2)
        )

    # Draw annotated bounding boxes on output image (REQ-4.4)
    annotated = working.copy()
    for d in damages:
        bx = int((d["bbox"]["x"] / 100.0) * width)
        by = int((d["bbox"]["y"] / 100.0) * height)
        bw = int((d["bbox"]["width"] / 100.0) * width)
        bh = int((d["bbox"]["height"] / 100.0) * height)
        color = (5, 138, 220) if d["type"] == "SCRATCH" else (32, 45, 217)
        cv2.rectangle(annotated, (bx, by), (bx + bw, by + bh), color, 2)
        label = f"{d['type']} {int(d['confidence'] * 100)}%"
        cv2.putText(
            annotated,
            label,
            (bx, max(16, by - 6)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            color,
            2,
            cv2.LINE_AA,
        )

    ok, encoded = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 84])
    annotated_b64 = (
        "data:image/jpeg;base64," + base64.b64encode(encoded.tobytes()).decode("ascii")
        if ok
        else ""
    )

    elapsed_sec = round(time.perf_counter() - t0, 3)

    return {
        "modelVersion": version,
        "device": device,
        "vehicleDetected": vehicle_detected,
        "inferenceTimeSec": elapsed_sec,
        "plateBlurApplied": plate_blur,
        "blurredRegions": blurred_regions,
        "quality": quality,
        "damages": damages,
        "annotatedImageBase64": annotated_b64,
    }
