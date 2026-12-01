from __future__ import annotations

import argparse
import os
import random
import shutil
from pathlib import Path
from typing import Any

import torch
import yaml
from dotenv import load_dotenv
from ultralytics import YOLO

SERVICE_ROOT = Path(__file__).resolve().parents[1]
DATASET_ROOT = SERVICE_ROOT / "datasets" / "construction-ohmdj-v1"
MODEL_OUTPUT = SERVICE_ROOT / "models" / "env_v1.pt"
ROBOFLOW_WORKSPACE = "aipoweredsafetyhazardandqualityanomalydetection"
ROBOFLOW_PROJECT = "construction-ohmdj"
REQUIRED_CLASSES = {
    "debris",
    "damped_surfaces",
    "exposed_wires",
    "exposed_rebar",
    "incomplete_finishes",
    "rusted_steel",
    "segregated_material",
    "water_ponding",
}
IMAGE_SUFFIXES = {".bmp", ".jpeg", ".jpg", ".png", ".tif", ".tiff", ".webp"}


def _normalise_class(name: str) -> str:
    normalized = name.strip().lower().replace("-", "_").replace(" ", "_")
    return {"exposed_rebers": "exposed_rebar"}.get(normalized, normalized)


def validate_dataset_config(path: Path) -> dict[str, Any]:
    config = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(config, dict):
        raise ValueError(f"Dataset config must be a YAML mapping: {path}")

    names = config.get("names")
    if isinstance(names, dict):
        ordered_names = [
            name for _, name in sorted(names.items(), key=lambda item: int(item[0]))
        ]
    elif isinstance(names, list):
        ordered_names = names
    else:
        raise ValueError("Dataset config must define class names as a list or mapping")

    actual_classes = {_normalise_class(str(name)) for name in ordered_names}
    missing = REQUIRED_CLASSES - actual_classes
    if missing:
        raise ValueError(
            "Dataset is missing required M1 environment/electrical classes: "
            + ", ".join(sorted(missing))
        )

    if not config.get("train"):
        raise ValueError("Dataset config must define the 'train' split")

    return config


def _class_names(config: dict[str, Any]) -> list[str]:
    names = config["names"]
    if isinstance(names, dict):
        return [
            str(name)
            for _, name in sorted(names.items(), key=lambda item: int(item[0]))
        ]
    return [str(name) for name in names]


def _resolve_split_images(data_yaml: Path, config: dict[str, Any], split: str) -> Path | None:
    value = config.get(split)
    if not value:
        return None

    relative_path = Path(value)
    candidates = []
    if relative_path.is_absolute():
        candidates.append(relative_path)
    else:
        configured_root = config.get("path")
        if configured_root:
            root = Path(configured_root)
            if not root.is_absolute():
                root = data_yaml.parent / root
            candidates.append(root / relative_path)
        candidates.append(data_yaml.parent / relative_path)
        cleaned_path = Path(*(part for part in relative_path.parts if part not in {".", ".."}))
        candidates.append(data_yaml.parent / cleaned_path)

    return next((candidate.resolve() for candidate in candidates if candidate.is_dir()), None)


def _split_images(
    class_presence: dict[Path, set[int]],
    class_ids: set[int],
    seed: int = 42,
) -> dict[str, list[Path]]:
    images = list(class_presence)
    if len(images) < 10:
        raise ValueError("At least 10 labelled images are required to create train/val/test splits")

    class_counts = {
        class_id: sum(class_id in labels for labels in class_presence.values())
        for class_id in class_ids
    }
    rare_classes = [class_id for class_id, count in class_counts.items() if count < 3]
    if rare_classes:
        raise ValueError(
            "Cannot place every class in train/val/test; fewer than 3 images contain "
            f"class id(s): {', '.join(map(str, sorted(rare_classes)))}"
        )

    val_count = max(1, round(len(images) * 0.1))
    test_count = max(1, round(len(images) * 0.1))
    for attempt_seed in range(seed, seed + 1000):
        shuffled = images.copy()
        random.Random(attempt_seed).shuffle(shuffled)
        splits = {
            "train": shuffled[: len(images) - val_count - test_count],
            "valid": shuffled[len(images) - val_count - test_count : len(images) - test_count],
            "test": shuffled[len(images) - test_count :],
        }
        if all(
            class_ids.issubset(
                set().union(*(class_presence[image] for image in split_images))
            )
            for split_images in splits.values()
        ):
            return splits

    raise ValueError("Could not create deterministic splits containing every class in each split")


def prepare_training_dataset(data_yaml: Path) -> Path:
    config = validate_dataset_config(data_yaml)
    names = _class_names(config)
    required_ids = {
        index
        for index, name in enumerate(names)
        if _normalise_class(name) in REQUIRED_CLASSES
    }

    train_images = _resolve_split_images(data_yaml, config, "train")
    if train_images is None:
        raise ValueError(f"Could not find the training images declared by {data_yaml}")

    val_images = _resolve_split_images(data_yaml, config, "val")
    test_images = _resolve_split_images(data_yaml, config, "test")
    if val_images is not None:
        normalized_config = dict(config)
        normalized_config["train"] = str(train_images)
        normalized_config["val"] = str(val_images)
        if test_images is not None:
            normalized_config["test"] = str(test_images)
        else:
            normalized_config.pop("test", None)
        normalized_yaml = data_yaml.parent / "m1_training_data.yaml"
        normalized_yaml.write_text(
            yaml.safe_dump(normalized_config, sort_keys=False),
            encoding="utf-8",
        )
        return normalized_yaml

    label_dir = train_images.parent / "labels"
    image_files = sorted(
        image
        for image in train_images.iterdir()
        if image.is_file() and image.suffix.lower() in IMAGE_SUFFIXES
    )
    class_presence: dict[Path, set[int]] = {}
    for image in image_files:
        label_file = label_dir / f"{image.stem}.txt"
        labels: set[int] = set()
        if label_file.is_file():
            for line in label_file.read_text(encoding="utf-8").splitlines():
                parts = line.split()
                if parts:
                    class_id = int(parts[0])
                    if class_id < 0 or class_id >= len(names):
                        raise ValueError(f"Invalid class id {class_id} in {label_file}")
                    labels.add(class_id)
        class_presence[image] = labels

    observed_classes = set().union(*class_presence.values()) if class_presence else set()
    missing_required = required_ids - observed_classes
    if missing_required:
        raise ValueError(
            "Dataset has no annotated examples for required class id(s): "
            + ", ".join(map(str, sorted(missing_required)))
        )

    splits = _split_images(class_presence, observed_classes)
    split_root = data_yaml.parent / "m1_training_splits"
    for split_name, split_files in splits.items():
        images_dir = split_root / split_name / "images"
        labels_dir = split_root / split_name / "labels"
        images_dir.mkdir(parents=True, exist_ok=True)
        labels_dir.mkdir(parents=True, exist_ok=True)
        for image in split_files:
            label_file = label_dir / f"{image.stem}.txt"
            for source, destination in (
                (image, images_dir / image.name),
                (label_file, labels_dir / label_file.name),
            ):
                if not source.is_file() or destination.exists():
                    continue
                try:
                    os.link(source, destination)
                except OSError:
                    shutil.copy2(source, destination)

    split_config = {
        "path": str(split_root.resolve()),
        "train": "train/images",
        "val": "valid/images",
        "test": "test/images",
        "nc": len(names),
        "names": names,
    }
    split_yaml = split_root / "data.yaml"
    split_yaml.write_text(yaml.safe_dump(split_config, sort_keys=False), encoding="utf-8")
    return split_yaml


def download_dataset() -> Path:
    data_yaml = DATASET_ROOT / "data.yaml"
    if data_yaml.is_file():
        return data_yaml

    api_key = os.getenv("ROBOFLOW_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError(
            "Set ROBOFLOW_API_KEY in ai-service/.env or provide a local dataset with --data."
        )

    from roboflow import Roboflow

    project = (
        Roboflow(api_key=api_key)
        .workspace(ROBOFLOW_WORKSPACE)
        .project(ROBOFLOW_PROJECT)
    )
    dataset = project.version(1).download(
        "yolov8",
        location=str(DATASET_ROOT),
        overwrite=False,
    )
    return Path(dataset.location) / "data.yaml"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Train the M1 environment/electrical hazard detection model."
    )
    parser.add_argument(
        "--data",
        type=Path,
        help="Path to an existing YOLO dataset data.yaml; otherwise download Construction-OHMDJ.",
    )
    parser.add_argument(
        "--weights", default="yolov8n.pt", help="Ultralytics starting checkpoint."
    )
    parser.add_argument("--epochs", type=int, default=80)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--patience", type=int, default=80)
    parser.add_argument(
        "--device",
        help="Training device, e.g. mps or cpu. Defaults to MPS when available.",
    )
    return parser.parse_args()


def main() -> None:
    load_dotenv(SERVICE_ROOT / ".env")
    os.chdir(SERVICE_ROOT)
    args = parse_args()

    source_yaml = args.data.expanduser().resolve() if args.data else download_dataset()
    data_yaml = prepare_training_dataset(source_yaml)

    device = args.device or ("mps" if torch.backends.mps.is_available() else "cpu")
    model = YOLO(args.weights)
    model.train(
        data=str(data_yaml),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        patience=args.patience,
        device=device,
        workers=0,
        project=str(SERVICE_ROOT / "runs" / "environment"),
        name="train",
        exist_ok=False,
        seed=42,
    )

    best_checkpoint = Path(model.trainer.save_dir) / "weights" / "best.pt"
    if not best_checkpoint.is_file():
        raise FileNotFoundError(f"Training completed without a best checkpoint: {best_checkpoint}")

    if yaml.safe_load(data_yaml.read_text(encoding="utf-8")).get("test"):
        test_metrics = YOLO(str(best_checkpoint)).val(
            data=str(data_yaml),
            split="test",
            imgsz=args.imgsz,
            device=device,
            plots=True,
        )
        print("Held-out test metrics:", test_metrics.results_dict)
    else:
        print("Dataset has no test split; held-out test evaluation was skipped.")

    MODEL_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(best_checkpoint, MODEL_OUTPUT)
    print(f"Environment checkpoint saved to {MODEL_OUTPUT}")


if __name__ == "__main__":
    main()
