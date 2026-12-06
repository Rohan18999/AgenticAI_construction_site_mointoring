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
        # ---------------------------------------------------------- models
        self.model_path: str = os.getenv(
            "MODEL_PATH", str(SERVICE_ROOT / "models" / "ppe_v1.pt")
        )
        self.model_version: str = os.getenv("MODEL_VERSION", "models/ppe_v1.pt")
        # Dedicated site-condition / electrical checkpoint trained on the
        # Construction-OHMDJ 8-class dataset. Optional: if the file is absent
        # the service still runs PPE-only and reports the missing model.
        self.env_model_path: str = os.getenv(
            "ENV_MODEL_PATH", str(SERVICE_ROOT / "models" / "env_v1.pt")
        )
        self.env_model_version: str = os.getenv("ENV_MODEL_VERSION", "models/env_v1.pt")
        self.env_conf_threshold: float = _float("ENV_CONF_THRESHOLD", 0.30)
        # Site-condition classes are small/thin (wiring, rebar) or spread over a
        # wide shot, so they need a larger inference size than the PPE model.
        self.env_imgsz: int = _int("ENV_IMGSZ", 1280)
        # Video frames are downscaled to VIDEO_TARGET_WIDTH before inference, so
        # the environment model was previously seeing ~640px across a whole
        # site. Thin hazards (wiring, rebar) need more detail; 960 is the
        # default and electrical monitoring can raise it to 1280.
        self.env_video_imgsz: int = _int("ENV_VIDEO_IMGSZ", 960)
        # Static site-condition hazards persist across sampled frames. Requiring
        # a track to appear in at least this many frames suppresses one-frame
        # false positives without affecting PPE detection.
        self.env_video_min_frames: int = _int("ENV_VIDEO_MIN_FRAMES", 2)

        # ------------------------------------------------------- inference
        self.conf_threshold: float = _float("CONF_THRESHOLD", 0.35)
        self.imgsz: int = _int("IMGSZ", 640)
        self.iou_threshold: float = _float("IOU_THRESHOLD", 0.45)
        self.max_detections: int = _int("MAX_DETECTIONS", 300)
        self.min_width: int = _int("MIN_IMAGE_WIDTH", 50)
        self.min_height: int = _int("MIN_IMAGE_HEIGHT", 50)
        self.device: str = os.getenv("DEVICE", "")

        # The PPE checkpoint is a 12-class model. Site-condition classes are
        # handled by the dedicated environment checkpoint instead of relying
        # on the PPE model's unused (and unreliable) class slots.
        class_filter = os.getenv("CLASS_FILTER", "0-11")
        self.class_filter: list[int] | None = self._parse_filter(class_filter)

        # --------------------------------------------------------- uploads
        self.max_upload_bytes: int = _int("MAX_UPLOAD_MB", 10) * 1024 * 1024
        self.max_video_bytes: int = _int("MAX_VIDEO_MB", 120) * 1024 * 1024
        self.max_insurance_bytes: int = _int("MAX_INSURANCE_MB", 15) * 1024 * 1024
        self.insurance_max_pages: int = _int("INSURANCE_MAX_PAGES", 25)
        self.insurance_ocr_dpi: int = _int("INSURANCE_OCR_DPI", 200)
        self.insurance_ocr_lang: str = os.getenv("INSURANCE_OCR_LANG", "eng")
        self.insurance_ocr_min_chars: int = _int("INSURANCE_OCR_MIN_CHARS", 80)
        self.allowed_types: set[str] = {
            item.strip()
            for item in os.getenv(
                "ALLOWED_IMAGE_TYPES", "image/jpeg,image/png,image/webp"
            ).split(",")
            if item.strip()
        }
        self.allowed_video_types: set[str] = {
            item.strip()
            for item in os.getenv(
                "ALLOWED_VIDEO_TYPES",
                "video/mp4,video/webm,video/quicktime,video/x-msvideo,video/x-matroska",
            ).split(",")
            if item.strip()
        }

        # ----------------------------------------------------------- video
        self.video_max_frames: int = _int("VIDEO_MAX_FRAMES", 24)
        self.video_max_seconds: float = _float("VIDEO_MAX_SECONDS", 300)
        self.video_target_width: int = _int("VIDEO_TARGET_WIDTH", 1280)
        self.video_detection_conf: float = _float("VIDEO_CONF_THRESHOLD", 0.35)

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
            "environmentModelPath": self.env_model_path,
            "environmentModelVersion": self.env_model_version,
            "confThreshold": self.conf_threshold,
            "environmentConfThreshold": self.env_conf_threshold,
            "inferenceSize": self.imgsz,
            "environmentInferenceSize": self.env_imgsz,
            "environmentVideoInferenceSize": self.env_video_imgsz,
            "environmentVideoMinFrames": self.env_video_min_frames,
            "iouThreshold": self.iou_threshold,
            "maxUploadMb": round(self.max_upload_bytes / (1024 * 1024), 2),
            "maxVideoMb": round(self.max_video_bytes / (1024 * 1024), 2),
            "maxInsuranceMb": round(self.max_insurance_bytes / (1024 * 1024), 2),
            "insuranceMaxPages": self.insurance_max_pages,
            "insuranceOcrDpi": self.insurance_ocr_dpi,
            "insuranceOcrLanguage": self.insurance_ocr_lang,
            "allowedTypes": sorted(self.allowed_types),
            "allowedVideoTypes": sorted(self.allowed_video_types),
            "classFilter": self.class_filter,
            "videoMaxFrames": self.video_max_frames,
            "videoMaxSeconds": self.video_max_seconds,
        }


settings = Settings()
