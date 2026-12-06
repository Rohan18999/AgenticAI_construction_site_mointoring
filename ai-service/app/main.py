from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import settings
from app.routers.analyze import router as analyze_router
from app.routers.insurance import router as insurance_router
from app.services import model_manager

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("ai-service")


@asynccontextmanager
async def lifespan(app: FastAPI):
    model_manager.load_model()
    yield


app = FastAPI(
    title="Construction Risk AI Service",
    version="1.2.0",
    description="Perception layer: PPE detection, site-condition/electrical hazard detection, image and video analysis, and insurance PDF extraction.",
    lifespan=lifespan,
)

app.include_router(analyze_router)
app.include_router(insurance_router)


@app.get("/")
def root():
    return {
        "service": "construction-risk-ai",
        "milestone": "M1-M3",
        "endpoints": [
            "/health",
            "/model-info",
            "/analyze",
            "/analyze-video",
            "/insurance/extract",
        ],
    }


@app.get("/health")
def health():
    state = model_manager.health()
    all_models_loaded = state["loaded"] and state["environmentModel"]["loaded"]
    return {
        "status": "ok" if all_models_loaded else "degraded",
        "service": "construction-risk-ai",
        **state,
    }


@app.get("/model-info")
def model_info():
    names = model_manager.get_names()
    env_names = model_manager.get_env_names()
    return {
        "modelVersion": settings.model_version,
        "task": "detect",
        "architecture": "YOLOv8 (custom fine-tuned)",
        "classCount": len(names),
        "classes": [{"id": idx, "name": name} for idx, name in sorted(names.items())],
        "allCheckpointClasses": [
            {"id": idx, "name": name}
            for idx, name in sorted(model_manager.get_all_names().items())
        ],
        "environmentModel": {
            "version": settings.env_model_version,
            "loaded": model_manager.is_env_loaded(),
            "classCount": len(env_names),
            "classes": [
                {"id": idx, "name": name} for idx, name in sorted(env_names.items())
            ],
        },
        "thresholds": {
            "confidence": settings.conf_threshold,
            "environmentConfidence": settings.env_conf_threshold,
            "iou": settings.iou_threshold,
        },
        "documentedValidationMetrics": {
            "precision": 0.8669,
            "recall": 0.7607,
            "mAP50": 0.8057,
            "mAP50_95": 0.5807,
            "note": "Documented M1 checkpoint metrics on the 200-image validation split.",
        },
        "integratedCheckpointMetrics": {
            "precision": 0.71648,
            "recall": 0.61857,
            "mAP50": 0.63968,
            "mAP50_95": 0.4308,
            "note": "Embedded train_metrics for the integrated PPE checkpoint.",
        },
        "environmentCheckpoint": {
            "note": "Dedicated site-condition/electrical detector trained on the Construction-OHMDJ dataset.",
            "classes": sorted(set(env_names.values())),
        },
        "settings": settings.as_public_dict(),
    }
