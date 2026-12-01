"""Evaluate an environment checkpoint on both clean and legacy test splits.

The clean dataset produced by ``build_clean_environment_dataset.py`` ships two
test sets:

* ``test_clean`` — grouped by near-duplicate component, no leakage into train.
* ``test_v1``    — the original Construction-OHMDJ test split, preserved for
  V1/V2 comparability. It contains near-duplicate leakage, so its metrics are
  optimistic and must be reported alongside ``test_clean``.

This script never trains or modifies checkpoints. It prints a per-class table
for each split and writes a JSON report, so V1 and V2 can be compared with the
same command.

Usage:
    ./.venv/bin/python scripts/evaluate_environment_model.py
    ./.venv/bin/python scripts/evaluate_environment_model.py \
        --weights models/env_v2.pt --imgsz 960
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from ultralytics import YOLO

SERVICE_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA = SERVICE_ROOT / "datasets" / "construction-ohmdj-clean-v1"
DEFAULT_WEIGHTS = SERVICE_ROOT / "models" / "env_v1.pt"

SPLITS = {
    "test_clean": "data.yaml",
    "test_v1": "data_test_v1.yaml",
    "test_new": "data_test_new.yaml",
}


def _per_class(metrics) -> list[dict]:
    box = metrics.box
    names = metrics.names
    return [
        {
            "class_id": index,
            "class": names[index],
            "precision": float(box.p[index]),
            "recall": float(box.r[index]),
            "ap50": float(box.ap50[index]),
            "ap50_95": float(box.ap[index]),
        }
        for index in range(len(names))
    ]


def evaluate(
    weights: Path, data: Path, split: str, imgsz: int, device: str, conf: float
) -> dict | None:
    model = YOLO(str(weights))
    yaml_path = data / SPLITS[split]
    if not yaml_path.is_file():
        print(f"Skipping {split}: {yaml_path.name} not found")
        return None
    # test_new labels use class ids 8/9; an 8-class checkpoint cannot score them.
    if split == "test_new" and len(model.names) < 10:
        print("Skipping test_new: checkpoint has fewer than 10 classes")
        return None
    metrics = model.val(
        data=str(yaml_path),
        split="test",
        imgsz=imgsz,
        device=device,
        conf=conf,
        plots=False,
        verbose=False,
    )
    summary = {
        "split": split,
        "images": int(metrics.box.nc) if hasattr(metrics.box, "nc") else None,
        "precision": float(metrics.box.mp),
        "recall": float(metrics.box.mr),
        "map50": float(metrics.box.map50),
        "map50_95": float(metrics.box.map),
        "per_class": _per_class(metrics),
    }
    return summary


def print_table(report: dict) -> None:
    print(f"\n=== {report['split']} ===")
    print(
        f"overall  P={report['precision']:.4f}  R={report['recall']:.4f}  "
        f"mAP50={report['map50']:.4f}  mAP50-95={report['map50_95']:.4f}"
    )
    print(f"{'class':22s} {'P':>7s} {'R':>7s} {'AP50':>7s} {'AP50-95':>8s}")
    for row in report["per_class"]:
        print(
            f"{row['class']:22s} {row['precision']:7.4f} {row['recall']:7.4f} "
            f"{row['ap50']:7.4f} {row['ap50_95']:8.4f}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weights", type=Path, default=DEFAULT_WEIGHTS)
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--conf", type=float, default=0.001)
    parser.add_argument("--device", default=None)
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()

    import torch

    device = args.device or ("mps" if torch.backends.mps.is_available() else "cpu")
    reports = {
        split: evaluate(args.weights.resolve(), args.data.resolve(), split, args.imgsz, device, args.conf)
        for split in SPLITS
    }
    reports = {split: report for split, report in reports.items() if report is not None}

    for report in reports.values():
        print_table(report)

    clean, legacy = reports["test_clean"], reports["test_v1"]
    print("\n=== leakage impact (legacy - clean) ===")
    print(f"mAP50     {legacy['map50'] - clean['map50']:+.4f}")
    print(f"mAP50-95  {legacy['map50_95'] - clean['map50_95']:+.4f}")
    print("\nPer-class AP50 delta (legacy - clean):")
    for clean_row, legacy_row in zip(clean["per_class"], legacy["per_class"]):
        print(f"  {clean_row['class']:22s} {legacy_row['ap50'] - clean_row['ap50']:+.4f}")

    payload = {
        "weights": str(args.weights.resolve()),
        "imgsz": args.imgsz,
        "conf": args.conf,
        "device": device,
        "reports": reports,
    }
    output = args.output or (SERVICE_ROOT / "runs" / "evaluation" / f"{args.weights.stem}_test_report.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"\nReport written to {output}")


if __name__ == "__main__":
    main()
