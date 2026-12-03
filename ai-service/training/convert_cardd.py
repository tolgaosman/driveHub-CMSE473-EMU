"""Convert the CarDD COCO release into the YOLO layout used for training.

Usage:
    python convert_cardd.py <CarDD_release/CarDD_COCO> <output folder>

The output folder receives images/{train,val,test}, labels/{train,val,test} and data.yaml.
"""

from __future__ import annotations

import json
import shutil
import sys
from collections import defaultdict
from pathlib import Path

CLASSES = ["dent", "scratch", "crack", "glass shatter", "lamp broken", "tire flat"]
SPLITS = {"train": "train2017", "val": "val2017", "test": "test2017"}


def yolo_line(class_id: int, bbox: list[float], width: int, height: int) -> str | None:
    """COCO [x, y, w, h] in pixels to a normalised YOLO line, clipped to the image."""
    x1 = max(0.0, bbox[0])
    y1 = max(0.0, bbox[1])
    x2 = min(float(width), bbox[0] + bbox[2])
    y2 = min(float(height), bbox[1] + bbox[3])
    if x2 <= x1 or y2 <= y1:
        return None
    return (
        f"{class_id} {(x1 + x2) / 2 / width:.6f} {(y1 + y2) / 2 / height:.6f} "
        f"{(x2 - x1) / width:.6f} {(y2 - y1) / height:.6f}"
    )


def convert_split(source: Path, target: Path, split: str, folder: str) -> int:
    annotations = json.loads(
        (source / "annotations" / f"instances_{folder}.json").read_text(encoding="utf-8")
    )
    class_of = {}
    for category in annotations["categories"]:
        name = category["name"].lower().replace("_", " ")
        class_of[category["id"]] = CLASSES.index(name)

    boxes = defaultdict(list)
    for item in annotations["annotations"]:
        boxes[item["image_id"]].append(item)

    images = target / "images" / split
    labels = target / "labels" / split
    images.mkdir(parents=True, exist_ok=True)
    labels.mkdir(parents=True, exist_ok=True)
    for image in annotations["images"]:
        name = Path(image["file_name"]).name
        shutil.copy2(source / folder / name, images / name)
        lines = [
            yolo_line(class_of[b["category_id"]], b["bbox"], image["width"], image["height"])
            for b in boxes[image["id"]]
        ]
        (labels / f"{Path(name).stem}.txt").write_text(
            "\n".join(line for line in lines if line), encoding="utf-8"
        )
    return len(annotations["images"])


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    source, target = Path(sys.argv[1]), Path(sys.argv[2]).resolve()
    for split, folder in SPLITS.items():
        print(f"{split}: {convert_split(source, target, split, folder)} images")
    names = "\n".join(f"  {i}: {name}" for i, name in enumerate(CLASSES))
    (target / "data.yaml").write_text(
        f"path: {target.as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test\n"
        f"names:\n{names}\n",
        encoding="utf-8",
    )
    print(f"Wrote {target / 'data.yaml'}")


if __name__ == "__main__":
    main()
