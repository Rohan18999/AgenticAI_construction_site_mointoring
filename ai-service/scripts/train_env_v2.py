"""Train env_v2 and evaluate it on the clean and legacy test splits.

This is the Phase 5 runbook. It is deliberately cautious:

* it never overwrites ``env_v1.pt`` or ``ppe_v1.pt``;
* it only installs the result as ``models/env_v2.pt`` when ``--install`` is
  passed *and* the unbiased ``test_clean`` mAP50 clears ``--min-map50``;
* it always reports ``test_clean`` and ``test_v1`` side by side, because
  ``test_v1`` contains near-duplicate leakage.

Example (CUDA host):

    ./.venv/bin/python scripts/train_env_v2.py \
        --data datasets/construction-ohmdj-v2/data.yaml \
        --weights yolov8s.pt --imgsz 960 --epochs 150 --batch 16 \
        --device 0 --name env_v2_s_960 --install

Apple Silicon smoke test (slow, not the final run):

    ./.venv/bin/python scripts/train_env_v2.py \
        --data datasets/construction-ohmdj-clean-v1/data.yaml \
        --weights yolov8n.pt --imgsz 640 --epochs 1 --batch 8 \
        --device mps --name env_v2_smoke
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import torch
from ultralytics import YOLO

SERVICE_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA = SERVICE_ROOT / "datasets" / "construction-ohmdj-clean-v1"
MODEL_DIR = SERVICE_ROOT / "models"
PROTECTED = {"env_v1.pt", "ppe_v1.pt"}


def _evaluate(best: Path, data_yaml: Path, split_key: str, imgsz: int, device: str) -> dict:
    metrics = YOLO(str(best)).val(
        data=str(data_yaml),
        split=split_key,
        imgsz=imgsz,
        device=device,
        plots=False,
        verbose=False,
    )
    return {
        "precision": float(metrics.box.mp),
        "recall": float(metrics.box.mr),
        "map50": float(metrics.box.map50),
        "map50_95": float(metrics.box.map),
        "per_class_ap50": {
            metrics.names[index]: float(metrics.box.ap50[index])
            for index in range(len(metrics.names))
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA)
    parser.add_argument("--weights", default="yolov8s.pt")
    parser.add_argument("--imgsz", type=int, default=960)
    parser.add_argument("--epochs", type=int, default=150)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--patience", type=int, default=35)
    parser.add_argument("--device", default=None)
    parser.add_argument("--name", default="env_v2")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--cache", default=None, help="ram, disk, or None")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--install", action="store_true", help="Copy best weights to models/env_v2.pt")
    parser.add_argument("--min-map50", type=float, default=0.40, help="test_clean mAP50 gate for --install")
    args = parser.parse_args()

    data = args.data.resolve()
    data_yaml = data if data.is_file() else data / "data.yaml"
    if not data_yaml.is_file():
        raise SystemExit(f"Dataset YAML not found: {data_yaml}")
    data_test_v1 = data_yaml.parent / "data_test_v1.yaml"
    data_test_new = data_yaml.parent / "data_test_new.yaml"
    device = args.device or ("0" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu")

    model = YOLO(args.weights)
    model.train(
        data=str(data_yaml),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        patience=args.patience,
        device=device,
        workers=args.workers,
        cache=args.cache,
        optimizer="auto",
        cos_lr=True,
        mosaic=0.2,
        copy_paste=0.1,
        degrees=0.0,
        fliplr=0.5,
        hsv_h=0.015,
        hsv_s=0.4,
        hsv_v=0.4,
        project=str(SERVICE_ROOT / "runs" / "environment"),
        name=args.name,
        exist_ok=False,
        seed=args.seed,
        amp=device != "cpu",
    )

    best = Path(model.trainer.save_dir) / "weights" / "best.pt"
    if not best.is_file():
        raise FileNotFoundError(f"Training finished without a best checkpoint: {best}")

    clean = _evaluate(best, data_yaml, "test", args.imgsz, device)
    legacy = _evaluate(best, data_test_v1, "test", args.imgsz, device)
    new = (
        _evaluate(best, data_test_new, "test", args.imgsz, device)
        if data_test_new.is_file()
        else None
    )

    print("\n=== test_clean (unbiased) ===")
    print(clean)
    print("\n=== test_v1 (leaked) ===")
    print(legacy)
    if new is not None:
        print("\n=== test_new (new classes, independent) ===")
        print(new)

    summary = {
        "best": str(best),
        "data": str(data_yaml),
        "imgsz": args.imgsz,
        "epochs": args.epochs,
        "device": device,
        "test_clean": clean,
        "test_v1": legacy,
        "test_new": new,
    }
    summary_path = Path(model.trainer.save_dir) / "evaluation.json"
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"\nSummary written to {summary_path}")

    if args.install:
        if clean["map50"] < args.min_map50:
            raise SystemExit(
                f"Refusing to install: test_clean mAP50 {clean['map50']:.4f} "
                f"< gate {args.min_map50:.4f}"
            )
        target = MODEL_DIR / "env_v2.pt"
        if target.name in PROTECTED:
            raise SystemExit("Refusing to overwrite a protected checkpoint")
        MODEL_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copy2(best, target)
        print(f"Installed {target} (test_clean mAP50 {clean['map50']:.4f})")


if __name__ == "__main__":
    main()
