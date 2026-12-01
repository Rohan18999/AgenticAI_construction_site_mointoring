"""Load the PPE and site-condition checkpoints once at application startup."""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

from ultralytics import YOLO

from app.config import settings

logger = logging.getLogger("ai-service.model")


def _normalise(value: str) -> str:
    return str(value or "").strip().lower().replace("-", "_").replace(" ", "_")


# Canonical class names used by the Node risk/safety rule engine. The
# environment checkpoint was trained on the Construction-OHMDJ dataset whose
# labels are close to these names but not identical.
ENV_NAME_MAP = {
    "damped_surfaces": "damped_surface",
    "damped_surface": "damped_surface",
    "debris": "debris",
    "exposed_rebers": "exposed_rebar",
    "exposed_rebar": "exposed_rebar",
    "exposed_wires": "exposed_wires",
    "incomplete_finishes": "incomplete_finishes",
    "rusted_steel": "rusted_steel",
    "segregated_material": "segregated_material",
    "water_ponding": "water_ponding",
    # env_v2 classes
    "tangled_cables": "tangled_cables",
    "tangled_cable": "tangled_cables",
    "tangled_wires": "tangled_cables",
    "tangled_wire": "tangled_cables",
    "exposed_panel_wiring": "exposed_panel_wiring",
    "exposed_panel_wire": "exposed_panel_wiring",
    "electrical_cabinet_open": "exposed_panel_wiring",
}

# Environment class ids start at 100 so they can never collide with the PPE
# checkpoint's ids 0-11 in the persisted detection records.
ENV_CLASS_ID_OFFSET = 100

_state: dict[str, Any] = {
    "model": None,
    "error": None,
    "loaded_at": None,
    "names": {},
    "all_names": {},
    "load_ms": None,
    "env_model": None,
    "env_error": None,
    "env_loaded_at": None,
    "env_names": {},
    "env_load_ms": None,
    "env_path": settings.env_model_path,
}


def _load_ppe() -> None:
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
        logger.info("Loaded PPE model %s with %d classes", path.name, len(exposed))
    except Exception as exc:  # noqa: BLE001 - surfaced through /health
        _state.update(model=None, error=str(exc), names={}, all_names={})
        logger.exception("Could not load PPE model: %s", exc)


def _load_environment() -> None:
    """Load the optional environment/electrical checkpoint.

    A missing file is not an error: the service stays fully operational for
    PPE and reports the environment model as unavailable.
    """
    started = time.perf_counter()
    path = Path(settings.env_model_path)
    _state["env_path"] = str(path)
    if not path.exists():
        _state.update(
            env_model=None,
            env_names={},
            env_error=None,
            env_load_ms=None,
        )
        logger.info("Environment model not present at %s; site-condition detection disabled", path)
        return

    try:
        model = YOLO(str(path))
        raw_names = dict(getattr(model, "names", {}) or {})
        if not raw_names:
            raise RuntimeError("Environment checkpoint does not expose class names")
        names = {
            ENV_CLASS_ID_OFFSET + idx: ENV_NAME_MAP.get(_normalise(name), _normalise(name))
            for idx, name in raw_names.items()
        }
        _state.update(
            env_model=model,
            env_names=names,
            env_error=None,
            env_loaded_at=time.time(),
            env_load_ms=round((time.perf_counter() - started) * 1000, 1),
        )
        logger.info("Loaded environment model %s with %d classes", path.name, len(names))
    except Exception as exc:  # noqa: BLE001
        _state.update(env_model=None, env_names={}, env_error=str(exc))
        logger.exception("Could not load environment model: %s", exc)


def load_model() -> None:
    """Load both checkpoints. Never raises: /health reports failure state."""
    _load_ppe()
    _load_environment()


def get_model() -> YOLO:
    if _state["model"] is None:
        raise RuntimeError(_state["error"] or "Model is not loaded")
    return _state["model"]


def get_env_model() -> YOLO | None:
    return _state["env_model"]


def get_names() -> dict[int, str]:
    return dict(_state["names"])


def get_all_names() -> dict[int, str]:
    return dict(_state["all_names"])


def get_env_names() -> dict[int, str]:
    return dict(_state["env_names"])


def is_loaded() -> bool:
    return _state["model"] is not None


def is_env_loaded() -> bool:
    return _state["env_model"] is not None


def health() -> dict:
    return {
        "loaded": is_loaded(),
        "modelError": _state["error"],
        "modelPath": settings.model_path,
        "modelVersion": settings.model_version,
        "classCount": len(_state["names"]),
        "loadMs": _state["load_ms"],
        "loadedAt": _state["loaded_at"],
        "environmentModel": {
            "loaded": is_env_loaded(),
            "path": _state["env_path"],
            "version": settings.env_model_version,
            "classCount": len(_state["env_names"]),
            "error": _state["env_error"],
            "loadMs": _state["env_load_ms"],
            "loadedAt": _state["env_loaded_at"],
        },
    }
