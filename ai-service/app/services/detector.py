"""OpenCV decoding, validation, YOLO inference and annotation."""

from __future__ import annotations

import base64
import time
from typing import Any

import cv2
import numpy as np

from app.config import settings
from app.services import model_manager


class InputError(Exception):
    """Client input problem, mapped to a 400/413/415 by the router."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


# BGR colours: hazard classes red, everything else teal.
HAZARD_CLASSES = {
    "no_helmet",
    "no_vest",
    "no_gloves",
    "no_boots",
    "no_goggle",
}
HAZARD_COLOR = (60, 60, 220)
NEUTRAL_COLOR = (170, 190, 40)
TEXT_COLOR = (255, 255, 255)


def validate(content_type: str | None, data: bytes) -> np.ndarray:
    """Validate content-type, size and decodability. Returns a BGR image."""
    if not content_type or not content_type.startswith("image/"):
        raise InputError(
            f"Unsupported content type {content_type!r}; an image/* upload is required",
            status_code=415,
        )
    if content_type not in settings.allowed_types:
        raise InputError(
            f"Unsupported content type {content_type!r}; allowed: "
            f"{', '.join(sorted(settings.allowed_types))}",
            status_code=415,
        )
    if not data:
        raise InputError("Empty image upload", status_code=400)
    if len(data) > settings.max_upload_bytes:
        raise InputError(
            f"Image is too large ({len(data) / 1024 / 1024:.1f} MB); maximum is "
            f"{settings.max_upload_bytes / 1024 / 1024:.0f} MB",
            status_code=413,
        )

    buffer = np.frombuffer(data, dtype=np.uint8)
    image = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    if image is None:
        raise InputError("Could not decode image; the file is not a valid image", status_code=400)

    height, width = image.shape[:2]
    if width < settings.min_width or height < settings.min_height:
        raise InputError(
            f"Image is too small ({width}x{height}); minimum is "
            f"{settings.min_width}x{settings.min_height}",
            status_code=400,
        )
    return image


def run_inference(image: np.ndarray, annotate_image: bool = True) -> dict[str, Any]:
    """Run YOLO and return structured detections in original pixel coordinates."""
    model = model_manager.get_model()
    names = model_manager.get_names()

    started = time.perf_counter()
    kwargs: dict[str, Any] = {
        "conf": settings.conf_threshold,
        "iou": settings.iou_threshold,
        "max_det": settings.max_detections,
        "verbose": False,
    }
    if settings.class_filter is not None:
        kwargs["classes"] = settings.class_filter
    if settings.device:
        kwargs["device"] = settings.device

    results = model.predict(image, **kwargs)
    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

    detections: list[dict[str, Any]] = []
    annotated = None
    if results:
        result = results[0]
        for box in result.boxes:
            class_id = int(box.cls.item())
            xyxy = [float(value) for value in box.xyxy[0].tolist()]
            detections.append(
                {
                    "classId": class_id,
                    "className": names.get(class_id, str(class_id)),
                    "confidence": round(float(box.conf.item()), 4),
                    "boundingBox": {
                        "x1": round(xyxy[0], 2),
                        "y1": round(xyxy[1], 2),
                        "x2": round(xyxy[2], 2),
                        "y2": round(xyxy[3], 2),
                    },
                }
            )
        annotated = annotate(image, detections, names) if annotate_image else None

    return {
        "detections": detections,
        "annotatedImage": annotated,
        "inferenceMs": elapsed_ms,
        "width": int(image.shape[1]),
        "height": int(image.shape[0]),
        "modelVersion": settings.model_version,
    }


def annotate(
    image: np.ndarray, detections: list[dict[str, Any]], names: dict[int, str]
) -> str:
    """Draw boxes + labels and return a base64 JPEG (no data-url prefix)."""
    canvas = image.copy()
    thickness = max(2, int(round(min(canvas.shape[:2]) / 400)))
    font_scale = max(0.45, min(canvas.shape[:2]) / 1200)
    for det in detections:
        box = det["boundingBox"]
        x1, y1, x2, y2 = (int(box[k]) for k in ("x1", "y1", "x2", "y2"))
        is_hazard = str(det["className"]).lower() in HAZARD_CLASSES
        color = HAZARD_COLOR if is_hazard else NEUTRAL_COLOR
        cv2.rectangle(canvas, (x1, y1), (x2, y2), color, thickness)

        label = f"{det['className']} {det['confidence'] * 100:.1f}%"
        (tw, th), baseline = cv2.getTextSize(
            label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, max(1, thickness - 1)
        )
        top = max(0, y1 - th - baseline - 4)
        cv2.rectangle(canvas, (x1, top), (x1 + tw + 6, top + th + baseline + 4), color, -1)
        cv2.putText(
            canvas,
            label,
            (x1 + 3, top + th + 2),
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            TEXT_COLOR,
            max(1, thickness - 1),
            cv2.LINE_AA,
        )

    ok, encoded = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    if not ok:
        return ""
    return base64.b64encode(encoded.tobytes()).decode("ascii")
