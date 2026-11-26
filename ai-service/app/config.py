"""Runtime configuration for the perception service (shared by M1 and M2)."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

SERVICE_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(SERVICE_ROOT / ".env")


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


class Settings:
    """Plain settings object (monkeypatch-friendly for tests)."""

    def __init__(self) -> None:
        self.model_path: str = os.getenv(
            "MODEL_PATH", str(SERVICE_ROOT / "models" / "ppe_v1.pt")
        )
        self.model_version: str = os.getenv("MODEL_VERSION", "models/ppe_v1.pt")
        self.conf_threshold: float = _float("CONF_THRESHOLD", 0.35)
        self.iou_threshold: float = _float("IOU_THRESHOLD", 0.45)
        self.max_detections: int = _int("MAX_DETECTIONS", 300)
        self.max_upload_bytes: int = _int("MAX_UPLOAD_MB", 10) * 1024 * 1024
        self.min_width: int = _int("MIN_IMAGE_WIDTH", 50)
        self.min_height: int = _int("MIN_IMAGE_HEIGHT", 50)
        self.allowed_types: set[str] = {
            item.strip()
            for item in os.getenv(
                "ALLOWED_IMAGE_TYPES", "image/jpeg,image/png,image/webp"
            ).split(",")
            if item.strip()
        }
        # The integrated checkpoint exposes the 12 PPE classes plus seven
        # environment/site-condition classes.
        class_filter = os.getenv("CLASS_FILTER", "0-11")
        self.class_filter: list[int] | None = self._parse_filter(class_filter)
        self.device: str = os.getenv("DEVICE", "")

    @staticmethod
    def _parse_filter(value: str) -> list[int] | None:
        value = (value or "").strip()
        if not value or value.lower() in {"all", "*"}:
            return None
        indices: set[int] = set()
        for part in value.split(","):
            part = part.strip()
            if not part:
                continue
            if "-" in part:
                start, end = part.split("-", 1)
                indices.update(range(int(start), int(end) + 1))
            else:
                indices.add(int(part))
        return sorted(indices)

    def as_public_dict(self) -> dict:
        return {
            "modelPath": self.model_path,
            "modelVersion": self.model_version,
            "confThreshold": self.conf_threshold,
            "iouThreshold": self.iou_threshold,
            "maxUploadMb": round(self.max_upload_bytes / (1024 * 1024), 2),
            "allowedTypes": sorted(self.allowed_types),
            "classFilter": self.class_filter,
        }


settings = Settings()
