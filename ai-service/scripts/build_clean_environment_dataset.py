"""Build a leak-free, grouped YOLO dataset from the Construction-OHMDJ export.

This script never edits the source dataset. It creates a new directory with:

* ``train`` / ``valid``: a grouped re-split of the original train+valid pool.
  Near-duplicate components are assigned wholly to one split, so related video
  frames never straddle train and validation.
* ``test_v1``: the original test split, preserved byte-for-byte in content so
  V1/V2 comparisons stay possible. It contains near-duplicate leakage into the
  training pool and is therefore *not* an unbiased generalisation estimate.
* ``test_clean``: the subset of the original test split whose near-duplicate
  component has no member in the train+valid pool. ``env_v1`` never trained on
  these images, so this is the unbiased V1/V2 comparison set. Images that are
  near-duplicates of training data are excluded rather than re-split.
* canonical class names (``exposed_rebar`` instead of ``Exposed Rebers``).
* repaired label files: polygon rows are converted to bounding boxes and boxes
  are clipped to the image.
* ``data.yaml``, ``data_test_v1.yaml``, ``stats.json``, ``stats.md`` and
  annotation visualisations.

Usage:
    ./.venv/bin/python scripts/build_clean_environment_dataset.py
    ./.venv/bin/python scripts/build_clean_environment_dataset.py --help
"""

from __future__ import annotations

import argparse
import json
import random
import shutil
from collections import Counter, defaultdict
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

SERVICE_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = SERVICE_ROOT / "datasets" / "construction-ohmdj-v1" / "m1_training_splits"
DEFAULT_OUTPUT = SERVICE_ROOT / "datasets" / "construction-ohmdj-clean-v1"

CANONICAL_NAMES = [
    "damped_surface",
    "debris",
    "exposed_rebar",
    "exposed_wires",
    "incomplete_finishes",
    "rusted_steel",
    "segregated_material",
    "water_ponding",
]

COLORS = [
    (220, 60, 60),
    (60, 160, 220),
    (40, 180, 120),
    (220, 150, 40),
    (150, 90, 220),
    (200, 70, 160),
    (90, 190, 220),
    (60, 200, 200),
]


def ahash(path: Path, size: int = 16) -> np.ndarray:
    with Image.open(path) as image:
        grey = image.convert("L").resize((size, size), Image.BILINEAR)
        array = np.asarray(grey, dtype=np.float32)
    return (array > array.mean()).flatten().astype(np.int32)


def union_find_components(paths: list[Path], threshold: int) -> dict[Path, int]:
    hashes = np.stack([ahash(path) for path in paths])
    parent = list(range(len(paths)))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    def union(left: int, right: int) -> None:
        root_left, root_right = find(left), find(right)
        if root_left != root_right:
            parent[root_right] = root_left

    for index in range(len(paths)):
        distances = hashes.shape[1] - (
            hashes[index] @ hashes[index + 1 :].T
            + (1 - hashes[index]) @ (1 - hashes[index + 1 :]).T
        )
        for offset in np.where(distances <= threshold)[0]:
            union(index, index + 1 + int(offset))

    return {path: find(index) for index, path in enumerate(paths)}


def repair_label(source: Path, destination: Path) -> dict:
    """Convert polygon rows to boxes, clip boxes, and report repairs."""
    repaired_polygons = 0
    clipped = 0
    boxes = 0
    output: list[str] = []
    for line in source.read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if not parts:
            continue
        class_id = int(parts[0])
        if len(parts) == 5:
            x, y, width, height = map(float, parts[1:5])
        elif len(parts) > 5:
            coordinates = list(map(float, parts[1:]))
            xs, ys = coordinates[0::2], coordinates[1::2]
            if len(xs) < 2 or len(ys) < 2:
                continue
            x1, x2 = min(xs), max(xs)
            y1, y2 = min(ys), max(ys)
            width, height = x2 - x1, y2 - y1
            x, y = x1 + width / 2, y1 + height / 2
            repaired_polygons += 1
        else:
            continue

        x1, y1 = max(0.0, x - width / 2), max(0.0, y - height / 2)
        x2, y2 = min(1.0, x + width / 2), min(1.0, y + height / 2)
        if (x1, y1, x2, y2) != (x - width / 2, y - height / 2, x + width / 2, y + height / 2):
            clipped += 1
        width, height = x2 - x1, y2 - y1
        if width <= 0 or height <= 0:
            continue
        x, y = x1 + width / 2, y1 + height / 2
        output.append(f"{class_id} {x:.8f} {y:.8f} {width:.8f} {height:.8f}")
        boxes += 1

    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text("\n".join(output) + ("\n" if output else ""), encoding="utf-8")
    return {"polygons": repaired_polygons, "clipped": clipped, "boxes": boxes}


def link_or_copy(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        return
    try:
        destination.hardlink_to(source)
    except OSError:
        shutil.copy2(source, destination)


def class_presence(label_path: Path) -> set[int]:
    present: set[int] = set()
    for line in label_path.read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if len(parts) >= 5:
            present.add(int(parts[0]))
    return present


def assign_train_valid(
    components: dict[Path, int],
    pool: list[Path],
    targets: dict[str, int],
    label_lookup: dict[Path, Path],
    seed: int,
) -> dict[str, list[Path]]:
    """Assign whole near-duplicate components to train or validation."""
    grouped: dict[int, list[Path]] = defaultdict(list)
    for path in pool:
        grouped[components[path]].append(path)

    keys = list(grouped)
    random.Random(seed).shuffle(keys)
    keys.sort(key=lambda key: len(grouped[key]), reverse=True)

    split_names = ["train", "valid"]
    current = {name: 0 for name in split_names}
    assignment: dict[int, str] = {}
    for key in keys:
        name = max(split_names, key=lambda candidate: targets[candidate] - current[candidate])
        assignment[key] = name
        current[name] += len(grouped[key])

    def images_in(name: str) -> list[Path]:
        return [path for key, split in assignment.items() if split == name for path in grouped[key]]

    # Guarantee every class is represented at least twice in validation.
    for class_id in range(len(CANONICAL_NAMES)):
        present = sum(
            1
            for path in images_in("valid")
            if class_id in class_presence(label_lookup[path])
        )
        if present >= 2:
            continue
        candidates = [
            key
            for key, split in assignment.items()
            if split == "train"
            and any(class_id in class_presence(label_lookup[path]) for path in grouped[key])
        ]
        if not candidates:
            continue
        candidates.sort(key=lambda key: len(grouped[key]))
        key = candidates[0]
        assignment[key] = "valid"
        current["train"] -= len(grouped[key])
        current["valid"] += len(grouped[key])

    return {name: images_in(name) for name in split_names}


def write_split(
    split_name: str,
    images: list[Path],
    label_lookup: dict[Path, Path],
    output_root: Path,
    repairs: Counter,
) -> None:
    for image_path in images:
        link_or_copy(image_path, output_root / split_name / "images" / image_path.name)
        repair = repair_label(
            label_lookup[image_path],
            output_root / split_name / "labels" / f"{image_path.stem}.txt",
        )
        repairs["polygons"] += repair["polygons"]
        repairs["clipped"] += repair["clipped"]


def dataset_stats(
    root: Path,
    splits: dict[str, list[Path]],
    label_dir_of,
) -> dict:
    stats: dict = {"splits": {}, "classes": CANONICAL_NAMES}
    for split, images in splits.items():
        boxes = Counter()
        presence = Counter()
        backgrounds = 0
        for image_path in images:
            label_path = label_dir_of(split) / f"{image_path.stem}.txt"
            classes = set()
            count = 0
            for line in label_path.read_text(encoding="utf-8").splitlines():
                parts = line.split()
                if len(parts) >= 5:
                    class_id = int(parts[0])
                    boxes[class_id] += 1
                    classes.add(class_id)
                    count += 1
            if count == 0:
                backgrounds += 1
            for class_id in classes:
                presence[class_id] += 1
        stats["splits"][split] = {
            "images": len(images),
            "boxes": sum(boxes.values()),
            "backgrounds": backgrounds,
            "per_class": {
                CANONICAL_NAMES[class_id]: {
                    "boxes": boxes[class_id],
                    "images": presence[class_id],
                }
                for class_id in range(len(CANONICAL_NAMES))
            },
        }
    return stats


def write_stats_markdown(stats: dict, path: Path) -> None:
    lines = ["# Clean dataset statistics", ""]
    for split, values in stats["splits"].items():
        lines += [
            f"## {split}",
            "",
            f"- Images: **{values['images']}**",
            f"- Boxes: **{values['boxes']}**",
            f"- Background (0-box) images: **{values['backgrounds']}**",
            "",
            "| Class | Boxes | Images |",
            "|---|---:|---:|",
        ]
        for name, counts in values["per_class"].items():
            lines.append(f"| {name} | {counts['boxes']} | {counts['images']} |")
        lines.append("")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def visualise(root: Path, images: list[Path], split: str, limit_per_class: int = 2) -> int:
    output_dir = root / "visualisations"
    output_dir.mkdir(parents=True, exist_ok=True)
    chosen: dict[int, int] = Counter()
    written = 0
    for image_path in sorted(images):
        label_path = root / split / "labels" / f"{image_path.stem}.txt"
        rows = []
        for line in label_path.read_text(encoding="utf-8").splitlines():
            parts = line.split()
            if len(parts) >= 5:
                rows.append((int(parts[0]), *map(float, parts[1:5])))
        if not rows:
            continue
        classes = {row[0] for row in rows}
        if not any(chosen[class_id] < limit_per_class for class_id in classes):
            continue
        image = cv2.imread(str(image_path))
        if image is None:
            continue
        height, width = image.shape[:2]
        for class_id, x, y, w, h in rows:
            x1 = int((x - w / 2) * width)
            y1 = int((y - h / 2) * height)
            x2 = int((x + w / 2) * width)
            y2 = int((y + h / 2) * height)
            colour = COLORS[class_id % len(COLORS)]
            cv2.rectangle(image, (x1, y1), (x2, y2), colour, 2)
            label = CANONICAL_NAMES[class_id]
            (text_width, text_height), baseline = cv2.getTextSize(
                label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1
            )
            top = max(0, y1 - text_height - baseline - 4)
            cv2.rectangle(image, (x1, top), (x1 + text_width + 6, top + text_height + baseline + 4), colour, -1)
            cv2.putText(
                image,
                label,
                (x1 + 3, top + text_height + 2),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.5,
                (255, 255, 255),
                1,
                cv2.LINE_AA,
            )
        destination = output_dir / f"{split}_{image_path.name}"
        cv2.imwrite(str(destination), image)
        written += 1
        for class_id in classes:
            chosen[class_id] += 1
        if all(chosen[class_id] >= limit_per_class for class_id in range(len(CANONICAL_NAMES))):
            break
    return written


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--threshold", type=int, default=6, help="aHash Hamming threshold")
    parser.add_argument("--valid-fraction", type=float, default=0.10)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--visualisations", type=int, default=2, help="images per class")
    args = parser.parse_args()

    source = args.source.resolve()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Refusing to overwrite existing output: {output}")

    split_images: dict[str, list[Path]] = {}
    for split in ("train", "valid", "test"):
        split_images[split] = sorted((source / split / "images").iterdir())
    label_dirs = {split: source / split / "labels" for split in split_images}
    # Every image filename is unique in the Roboflow export, so a flat map from
    # image path to its original label file is safe and avoids reading labels
    # from the wrong split (e.g. valid images have no label under train/labels).
    label_lookup: dict[Path, Path] = {}
    for split, images in split_images.items():
        for image_path in images:
            label_lookup[image_path] = label_dirs[split] / f"{image_path.stem}.txt"

    all_paths = [path for split in split_images.values() for path in split]
    components = union_find_components(all_paths, args.threshold)

    # Re-split the original train+valid pool so V2 trains with a leak-free
    # validation set. test_clean is drawn only from the original test split,
    # which env_v1 never trained on.
    pool = split_images["train"] + split_images["valid"]
    pool_size = len(pool)
    valid_count = max(1, round(pool_size * args.valid_fraction))
    targets = {"train": pool_size - valid_count, "valid": valid_count}
    assigned = assign_train_valid(components, pool, targets, label_lookup, args.seed)

    pool_components = {components[path] for path in pool}
    assigned["test_clean"] = [
        path for path in split_images["test"] if components[path] not in pool_components
    ]
    assigned["test_v1"] = split_images["test"]

    repairs = Counter()
    for split_name, images in assigned.items():
        write_split(split_name, images, label_lookup, output, repairs)

    data_yaml = (
        f"path: {output}\n"
        "train: train/images\n"
        "val: valid/images\n"
        "test: test_clean/images\n"
        f"nc: {len(CANONICAL_NAMES)}\n"
        "names:\n"
        + "".join(f"- {name}\n" for name in CANONICAL_NAMES)
    )
    (output / "data.yaml").write_text(data_yaml, encoding="utf-8")
    (output / "data_test_v1.yaml").write_text(
        data_yaml.replace("test: test_clean/images", "test: test_v1/images"),
        encoding="utf-8",
    )

    def label_dir_of(split: str) -> Path:
        return output / split / "labels"

    stats = dataset_stats(output, assigned, label_dir_of)
    stats["repairs"] = dict(repairs)
    stats["near_duplicate_threshold"] = args.threshold
    stats["component_count"] = len(set(components.values()))
    stats["source"] = str(source)
    stats["test_clean_excluded_leaked"] = len(split_images["test"]) - len(assigned["test_clean"])
    (output / "stats.json").write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")
    write_stats_markdown(stats, output / "stats.md")

    visualised = {
        split: visualise(output, images, split, args.visualisations)
        for split, images in assigned.items()
    }

    # Component purity check for the training/validation split.
    split_of_component: dict[int, set[str]] = defaultdict(set)
    for split_name in ("train", "valid"):
        for path in assigned[split_name]:
            split_of_component[components[path]].add(split_name)
    train_valid_leaks = sum(1 for values in split_of_component.values() if len(values) > 1)

    # test_clean must not share any component with the training pool.
    test_clean_leaks = sum(
        1 for path in assigned["test_clean"] if components[path] in pool_components
    )

    readme = f"""# Construction-OHMDJ clean split (V1 data, 8 classes)

Generated by `ai-service/scripts/build_clean_environment_dataset.py` from
`{source}`. The source dataset was not modified.

## Splits

| Split | Images | Purpose |
|---|---:|---|
| train | {stats['splits']['train']['images']} | Training (grouped) |
| valid | {stats['splits']['valid']['images']} | Validation / early stopping (grouped) |
| test_clean | {stats['splits']['test_clean']['images']} | Unbiased evaluation: original test images with no near-duplicate in the training pool |
| test_v1 | {stats['splits']['test_v1']['images']} | Original test, preserved for V1/V2 comparison (contains leakage) |

- Near-duplicate threshold: aHash Hamming <= {args.threshold}
- Components (all images): {len(set(components.values()))}
- Cross-split component leaks inside train/valid: **{train_valid_leaks}**
- test_clean images sharing a component with train/valid: **{test_clean_leaks}**
- Original test images excluded from test_clean as leaked: **{stats['test_clean_excluded_leaked']}**
- Label repairs: {dict(repairs)}
- Canonical class names are used (`exposed_rebar`, not `Exposed Rebers`).

## Evaluation protocol

- `env_v1` was trained on the original train split and never saw the original
  test split. `test_clean` is a subset of that original test split, so it is
  valid for an unbiased V1 estimate.
- `test_v1` is the full original test split. It contains near-duplicates of the
  training pool, so its metrics are optimistic. Report both, and treat
  `test_clean` as the acceptance metric.
- `train`/`valid` are a grouped re-split of the original train+valid pool. V2
  must train on these splits so validation is not contaminated.

## Files

- `data.yaml` — train/valid/test_clean
- `data_test_v1.yaml` — train/valid/test_v1 (legacy comparison)
- `stats.json`, `stats.md` — per-class counts
- `visualisations/` — {sum(visualised.values())} annotated samples

## Notes

- All images are the original 640x640 Roboflow export. Aspect ratio was already
  destroyed by the source export; this script cannot recover it.
- Phase 3 must add `tangled_cables` and `exposed_panel_wiring` before the final
  10-class `env_v2` dataset can be created.
"""
    (output / "README.md").write_text(readme, encoding="utf-8")

    print(f"Created {output}")
    print(
        json.dumps(
            {
                "splits": {k: len(v) for k, v in assigned.items()},
                "repairs": dict(repairs),
                "train_valid_leaks": train_valid_leaks,
                "test_clean_leaks": test_clean_leaks,
            },
            indent=2,
        )
    )
    print(f"Visualisations: {sum(visualised.values())}")


if __name__ == "__main__":
    main()
