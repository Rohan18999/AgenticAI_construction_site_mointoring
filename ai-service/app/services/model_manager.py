"""Load the YOLO checkpoint exactly once at application startup."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from ultralytics import YOLO

from app.config import settings

logger = logging.getLogger("ai-service.model")

_state: dict[str, Any] = {
    "model": None,
    "error": None,
    "loaded_at": None,
    "names": {},
    "all_names": {},
    "load_ms": None,
}


def load_model() -> None:
    """Load the checkpoint. Never raises: /health reports the failure state."""
    import time

    started = time.perf_counter()
    path = Path(settings.model_path)
    try:
        if not path.exists():
            raise FileNotFoundError(f"Model checkpoint not found: {path}")
        model = YOLO(str(path))
        names = dict(getattr(model, "names", {}) or {})
        if not names:
            raise RuntimeError("Checkpoint does not expose class names")

        selected = settings.class_filter
        exposed = (
            {idx: names[idx] for idx in selected if idx in names}
            if selected is not None
            else names
        )
        _state.update(
            model=model,
            error=None,
            loaded_at=time.time(),
            names=exposed,
            all_names=names,
            load_ms=round((time.perf_counter() - started) * 1000, 1),
        )
        logger.info("Loaded %s with %d classes", path.name, len(exposed))
    except Exception as exc:  # noqa: BLE001 - surfaced through /health
        _state.update(model=None, error=str(exc))
        logger.exception("Could not load model: %s", exc)


def get_model() -> YOLO:
    if _state["model"] is None:
        raise RuntimeError(_state["error"] or "Model is not loaded")
    return _state["model"]


def get_names() -> dict[int, str]:
    return dict(_state["names"])


def get_all_names() -> dict[int, str]:
    return dict(_state["all_names"])


def is_loaded() -> bool:
    return _state["model"] is not None


def health() -> dict:
    return {
        "loaded": is_loaded(),
        "modelError": _state["error"],
        "modelPath": settings.model_path,
        "modelVersion": settings.model_version,
        "classCount": len(_state["names"]),
        "loadMs": _state["load_ms"],
        "loadedAt": _state["loaded_at"],
    }
