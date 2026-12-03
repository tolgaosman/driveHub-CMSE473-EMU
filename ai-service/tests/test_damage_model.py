"""Damage class mapping, panel naming and model fallback."""

from __future__ import annotations

from typing import Any

import numpy as np

from app import vision


class _Values(list):
    def tolist(self) -> list[float]:
        return list(self)


class _Box:
    def __init__(self, class_id: int, confidence: float) -> None:
        self.cls = [class_id]
        self.conf = [confidence]
        self.xyxy = [_Values([100.0, 500.0, 300.0, 650.0])]


class _Result:
    names = {0: "lamp_broken", 1: "tire flat", 2: "unknown thing"}
    boxes = [_Box(0, 0.9), _Box(1, 0.8), _Box(2, 0.99)]


class _Model:
    def predict(self, *_: Any, **__: Any) -> list[_Result]:
        return [_Result()]


def test_model_classes_map_to_platform_types(monkeypatch: Any) -> None:
    monkeypatch.setattr(vision, "get_damage_model", lambda: (_Model(), "drivehub-damage-test"))
    result = vision.detect_exterior_damages(
        np.full((720, 1280, 3), 140, dtype=np.uint8), angle="front", plate_blur=False
    )
    assert result["modelVersion"] == "drivehub-damage-test"
    assert [d["type"] for d in result["damages"]] == ["BROKEN_LIGHT", "TIRE_FLAT"]
    assert result["damages"][0]["panel"] == "Headlamp, right side"


def test_missing_weights_fall_back_to_heuristic(monkeypatch: Any, tmp_path: Any) -> None:
    monkeypatch.setenv("DAMAGE_MODEL_PATH", str(tmp_path / "absent.pt"))
    monkeypatch.setattr(vision, "_damage_model", None)
    monkeypatch.setattr(vision, "_damage_attempted", False)
    assert vision.model_version() == vision.HEURISTIC_VERSION


def test_panel_names_follow_angle_and_position() -> None:
    assert vision.panel_for("left", "DENT", 10, 50) == "Front fender, left side"
    assert vision.panel_for("right", "DENT", 10, 50) == "Rear quarter panel, right side"
    assert vision.panel_for("rear-left", "SCRATCH", 50, 80) == "Rear bumper, left side"
    assert vision.panel_for("front", "GLASS_SHATTER", 50, 30) == "Windscreen"
