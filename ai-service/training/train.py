"""Train the DriveHub damage detector and record its evaluation.

Usage (from ai-service/training, inside .venv-train):
    python train.py <data.yaml> [--epochs 60] [--no-amp]

Accepts any YOLO-format dataset whose class names are listed in app/vision.CLASS_TYPES
(CarDD after convert_cardd.py, or a compatible export). The best weights are copied to
ai-service/models/ and the metrics to documents/ai_model_eval/.
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from ultralytics import YOLO

SERVICE = Path(__file__).resolve().parent.parent
WEIGHTS = SERVICE / "models" / "drivehub-damage-v2.pt"
REPORT = SERVICE.parent / "documents" / "ai_model_eval"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--epochs", type=int, default=60)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--no-amp", action="store_true", help="use if the loss turns NaN")
    args = parser.parse_args()

    runs = SERVICE / "runs"
    model = YOLO("yolov8n.pt")
    model.train(
        data=str(args.data.resolve()),
        imgsz=640,
        epochs=args.epochs,
        batch=args.batch,
        workers=2,
        patience=15,
        seed=473,
        amp=not args.no_amp,
        project=str(runs),
        name="damage",
        exist_ok=True,
    )

    best = runs / "damage" / "weights" / "best.pt"
    WEIGHTS.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(best, WEIGHTS)

    split = "test" if "test:" in args.data.read_text(encoding="utf-8") else "val"
    metrics = YOLO(str(best)).val(
        data=str(args.data.resolve()), split=split, project=str(runs), name="eval", exist_ok=True
    )
    REPORT.mkdir(parents=True, exist_ok=True)
    summary = {
        "weights": WEIGHTS.name,
        "split": split,
        "epochsRequested": args.epochs,
        "mAP50": round(float(metrics.box.map50), 4),
        "mAP50_95": round(float(metrics.box.map), 4),
        "precision": round(float(metrics.box.mp), 4),
        "recall": round(float(metrics.box.mr), 4),
        "perClass": {
            metrics.names[int(c)]: {
                "precision": round(float(metrics.box.p[i]), 4),
                "recall": round(float(metrics.box.r[i]), 4),
                "mAP50": round(float(metrics.box.ap50[i]), 4),
            }
            for i, c in enumerate(metrics.box.ap_class_index)
        },
    }
    (REPORT / "metrics.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    for pattern in ("confusion_matrix*.png", "*PR_curve.png"):
        for plot in (runs / "eval").glob(pattern):
            shutil.copy2(plot, REPORT / plot.name)
    shutil.copy2(runs / "damage" / "results.csv", REPORT / "training_curve.csv")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
