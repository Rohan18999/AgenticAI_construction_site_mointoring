"""Build the 10-class env_v2 dataset from the clean 8-class split + external data.

The clean 8-class dataset (``construction-ohmdj-clean-v1``) supplies classes 0-7.
Two new classes are added from independently sourced, CC BY 4.0 Roboflow
Universe datasets staged in ``datasets/external``:

* ``tangled_cables`` (id 8): explicit ``tangled-wires`` / ``wires`` boxes from
  two tangle datasets.
* ``exposed_panel_wiring`` (id 9): ``Electrical-Cabinet-Open`` boxes. Closed
  cabinets are kept as hard negatives.

The electrical-panel thermal dataset (``electrical_panel_aiadc``) is deliberately
**not** used: it is thermal IR, while M1 deployment uses RGB cameras, and its
``hotspot`` class is not the same hazard as exposed panel wiring.

The script never edits its inputs. It writes a new ``construction-ohmdj-v2``
directory with 10-class labels, grouped splits, per-source attribution and
statistics.

Usage:
    ./.venv/bin/python scripts/build_env_v2_dataset.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from collections import Counter, defaultdict
from pathlib import Path

import cv2
import numpy as np
import yaml
from PIL import Image

SERVICE_ROOT = Path(__file__).resolve().parents[1]
CLEAN_ROOT = SERVICE_ROOT / "datasets" / "construction-ohmdj-clean-v1"
EXTERNAL_ROOT = SERVICE_ROOT / "datasets" / "external"
DEFAULT_OUTPUT = SERVICE_ROOT / "datasets" / "construction-ohmdj-v2"

CANONICAL_NAMES = [
    "damped_surface",
    "debris",
    "exposed_rebar",
    "exposed_wires",
    "incomplete_finishes",
    "rusted_steel",
    "segregated_material",
    "water_ponding",
    "tangled_cables",
    "exposed_panel_wiring",
]

# Each source maps external class ids to canonical ids. ``negatives`` are class
# ids that mark an image as a hard negative (kept with an empty label file).
SOURCES = [
    {
        "name": "tangled_wires_v6",
        "class_map": {3: 8},  # tangled-wires -> tangled_cables
        "negatives": {4},     # untangled-wires
        "max_area": 0.8,
        "max_aspect": 6.0,
        "attribution": "Tangled Wires (tangled-wire), CC BY 4.0, Roboflow Universe",
    },
    {
        "name": "tanglet_wires_supriya",
        "class_map": {0: 8},  # wires (tangle scenes) -> tangled_cables
        "negatives": set(),
        "max_area": 0.8,
        "max_aspect": 6.0,
        "attribution": "tangled-wires (supriya-4gcwm), CC BY 4.0, Roboflow Universe",
    },
    {
        "name": "electrical_cabinet_open",
        "class_map": {1: 9},  # Electrical-Cabinet-Open -> exposed_panel_wiring
        "negatives": {0},     # Electrical-Cabinet-Closed
        "max_area": 0.45,
        "max_aspect": 4.0,
        "attribution": "Electrical Cabinet - Open/Closed (gdp-51two), CC BY 4.0, Roboflow Universe",
    },
]

SPLIT_MAP = {"train": "train", "valid": "valid", "test": "test_new"}


def _read_labels(path: Path) -> list[list[float]]:
    rows = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        parts = line.split()
        if len(parts) >= 5:
            try:
                rows.append([int(float(parts[0])), *map(float, parts[1:5])])
            except ValueError:
                continue
    return rows


def _write_labels(path: Path, rows: list[list[float]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        f"{int(c)} {x:.8f} {y:.8f} {w:.8f} {h:.8f}"
        for c, x, y, w, h in rows
    ]
    path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")


def _plausible(row: list[float], max_area: float, max_aspect: float) -> bool:
    _, _, _, w, h = row
    if w <= 0 or h <= 0:
        return False
    if w * h > max_area:
        return False
    if max(w / h, h / w) > max_aspect:
        return False
    return True


def _link_or_copy(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        return
    try:
        destination.hardlink_to(source)
    except OSError:
        shutil.copy2(source, destination)


def _copy_clean_split(split: str, output: Path) -> int:
    images = CLEAN_ROOT / split / "images"
    labels = CLEAN_ROOT / split / "labels"
    count = 0
    for image_path in sorted(images.iterdir()):
        _link_or_copy(image_path, output / split / "images" / image_path.name)
        label_path = labels / f"{image_path.stem}.txt"
        _write_labels(
            output / split / "labels" / f"{image_path.stem}.txt",
            _read_labels(label_path),
        )
        count += 1
    return count


def _merge_source(source: dict, output: Path, reports: dict) -> None:
    root = EXTERNAL_ROOT / source["name"]
    if not root.is_dir():
        reports[source["name"]] = {"status": "missing"}
        return
    report = Counter()
    for external_split, output_split in SPLIT_MAP.items():
        image_dir = root / external_split / "images"
        label_dir = root / external_split / "labels"
        if not image_dir.is_dir():
            continue
        for image_path in sorted(image_dir.iterdir()):
            if image_path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".bmp", ".webp"}:
                continue
            rows = _read_labels(label_dir / f"{image_path.stem}.txt")
            kept = [
                [source["class_map"][int(row[0])], *row[1:5]]
                for row in rows
                if int(row[0]) in source["class_map"]
                and _plausible(row, source["max_area"], source["max_aspect"])
            ]
            is_negative = any(int(row[0]) in source["negatives"] for row in rows)
            if not kept and not is_negative:
                report["skipped"] += 1
                continue
            stem = f"ext_{source['name']}_{hashlib.md5(image_path.stem.encode()).hexdigest()[:12]}"
            _link_or_copy(image_path, output / output_split / "images" / f"{stem}{image_path.suffix.lower()}")
            _write_labels(output / output_split / "labels" / f"{stem}.txt", kept)
            report[f"{output_split}_images"] += 1
            report[f"{output_split}_boxes"] += len(kept)
            report["boxes_added"] += len(kept)
            report["negatives"] += 1 if not kept else 0
    reports[source["name"]] = dict(report)


def _stats(output: Path) -> dict:
    names = CANONICAL_NAMES
    stats = {"splits": {}, "classes": names}
    for split_dir in sorted(p for p in output.iterdir() if (p / "labels").is_dir()):
        boxes = Counter()
        presence = Counter()
        images = 0
        backgrounds = 0
        for label_path in (split_dir / "labels").glob("*.txt"):
            images += 1
            rows = _read_labels(label_path)
            if not rows:
                backgrounds += 1
            for row in rows:
                boxes[int(row[0])] += 1
            for class_id in {int(row[0]) for row in rows}:
                presence[class_id] += 1
        stats["splits"][split_dir.name] = {
            "images": images,
            "boxes": sum(boxes.values()),
            "backgrounds": backgrounds,
            "per_class": {
                name: {"boxes": boxes[i], "images": presence[i]}
                for i, name in enumerate(names)
            },
        }
    return stats


def _write_yaml(output: Path, test_split: str, filename: str) -> None:
    config = {
        "path": str(output),
        "train": "train/images",
        "val": "valid/images",
        "test": f"{test_split}/images",
        "nc": len(CANONICAL_NAMES),
        "names": CANONICAL_NAMES,
    }
    (output / filename).write_text(yaml.safe_dump(config, sort_keys=False), encoding="utf-8")


def main() -> None:
    global CLEAN_ROOT, EXTERNAL_ROOT
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clean", type=Path, default=CLEAN_ROOT)
    parser.add_argument("--external", type=Path, default=EXTERNAL_ROOT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args()

    CLEAN_ROOT = args.clean.resolve()
    EXTERNAL_ROOT = args.external.resolve()
    output = args.output.resolve()
    if output.exists():
        if not args.overwrite:
            raise SystemExit(f"Refusing to overwrite existing output: {output}")
        shutil.rmtree(output)

    reports: dict = {}
    for split in ("train", "valid", "test_clean", "test_v1"):
        reports[split] = {"images": _copy_clean_split(split, output)}
    for source in SOURCES:
        _merge_source(source, output, reports)

    _write_yaml(output, "test_clean", "data.yaml")
    _write_yaml(output, "test_v1", "data_test_v1.yaml")
    _write_yaml(output, "test_new", "data_test_new.yaml")

    stats = _stats(output)
    stats["sources"] = reports
    stats["attribution"] = [s["attribution"] for s in SOURCES]
    (output / "stats.json").write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")

    lines = ["# env_v2 dataset (10 classes)", ""]
    for split, values in stats["splits"].items():
        lines += [
            f"## {split}",
            "",
            f"- Images: **{values['images']}**",
            f"- Boxes: **{values['boxes']}**",
            f"- Background images: **{values['backgrounds']}**",
            "",
            "| Class | Boxes | Images |",
            "|---|---:|---:|",
        ]
        for name, counts in values["per_class"].items():
            lines.append(f"| {name} | {counts['boxes']} | {counts['images']} |")
        lines.append("")
    lines += ["## Attribution", ""] + [f"- {a}" for a in stats["attribution"]]
    (output / "stats.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(json.dumps({"splits": {k: v["images"] for k, v in stats["splits"].items()}, "sources": reports}, indent=2))


if __name__ == "__main__":
    main()
