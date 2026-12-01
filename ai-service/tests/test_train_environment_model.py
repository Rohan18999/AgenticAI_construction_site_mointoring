from pathlib import Path

import pytest
import yaml

from scripts.train_environment_model import (
    REQUIRED_CLASSES,
    prepare_training_dataset,
    validate_dataset_config,
)


def write_dataset_config(path: Path, names: list[str]) -> None:
    path.write_text(
        yaml.safe_dump(
            {
                "train": "../train/images",
                "val": "../valid/images",
                "test": "../test/images",
                "names": names,
            }
        ),
        encoding="utf-8",
    )


def test_dataset_config_accepts_environment_and_electrical_classes(tmp_path):
    config_path = tmp_path / "data.yaml"
    write_dataset_config(
        config_path,
        [
            "Debris",
            "Damped Surfaces",
            "Exposed Rebers",
            "Exposed Wires",
            "Incomplete finishes",
            "Rusted Steel",
            "Segregated material",
            "water ponding",
        ],
    )

    config = validate_dataset_config(config_path)

    assert len(config["names"]) == len(REQUIRED_CLASSES)


def test_dataset_config_rejects_missing_exposed_wires_class(tmp_path):
    config_path = tmp_path / "data.yaml"
    write_dataset_config(
        config_path,
        [
            "Debris",
            "Damped Surfaces",
            "Exposed Rebers",
            "Incomplete finishes",
            "Rusted Steel",
            "Segregated material",
            "water ponding",
        ],
    )

    with pytest.raises(ValueError, match="exposed_wires"):
        validate_dataset_config(config_path)


def test_training_dataset_creates_disjoint_stratified_splits_when_missing(tmp_path):
    class_names = sorted(REQUIRED_CLASSES)
    config_path = tmp_path / "source" / "data.yaml"
    config_path.parent.mkdir()
    write_dataset_config(config_path, class_names)
    images_dir = config_path.parent / "train" / "images"
    labels_dir = config_path.parent / "train" / "labels"
    images_dir.mkdir(parents=True)
    labels_dir.mkdir(parents=True)

    for index in range(350):
        image_name = f"image-{index:03}.jpg"
        class_id = index % len(class_names)
        (images_dir / image_name).write_bytes(b"fixture")
        (labels_dir / f"{Path(image_name).stem}.txt").write_text(
            f"{class_id} 0.5 0.5 0.2 0.2\n",
            encoding="utf-8",
        )

    split_yaml = prepare_training_dataset(config_path)

    assert split_yaml.is_file()
    split_paths = {
        split: split_yaml.parent / split / "images"
        for split in ("train", "valid", "test")
    }
    stems = {
        split: {image.stem for image in path.iterdir()}
        for split, path in split_paths.items()
    }
    assert not (stems["train"] & stems["valid"])
    assert not (stems["train"] & stems["test"])
    assert not (stems["valid"] & stems["test"])

    for split in ("train", "valid", "test"):
        observed = {
            int(line.split()[0])
            for label in (split_yaml.parent / split / "labels").glob("*.txt")
            for line in label.read_text(encoding="utf-8").splitlines()
        }
        assert observed == set(range(len(class_names)))
