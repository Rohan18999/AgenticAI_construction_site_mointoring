from __future__ import annotations

import logging

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from app.services import detector, model_manager, video

logger = logging.getLogger("ai-service.analyze")
router = APIRouter()


@router.post("/analyze")
async def analyze(
    image: UploadFile = File(..., description="Construction-site image"),
    annotate: bool = Form(True, description="Return a base64 annotated JPEG"),
):
    """Validate an upload, run the detection models and return structured detections."""
    if not model_manager.is_loaded():
        raise HTTPException(
            status_code=503,
            detail=f"Model not loaded: {model_manager.health().get('modelError')}",
        )

    data = await image.read()
    try:
        # Validation is cheap; decode/inference are CPU-bound so keep them off
        # the event loop.
        def work():
            frame = detector.validate(image.content_type, data)
            return detector.run_inference(frame, annotate_image=annotate)

        result = await run_in_threadpool(work)
    except detector.InputError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logger.exception("Inference failed")
        raise HTTPException(status_code=500, detail=f"Inference failed: {exc}") from exc

    if not annotate:
        result.pop("annotatedImage", None)
    return result


@router.post("/analyze-video")
async def analyze_video(
    video_file: UploadFile = File(..., alias="video", description="Construction-site video"),
    annotate: bool = Form(True, description="Return a base64 annotated evidence frame"),
):
    """Sample frames from a video, detect on each frame and aggregate tracks."""
    if not model_manager.is_loaded():
        raise HTTPException(
            status_code=503,
            detail=f"Model not loaded: {model_manager.health().get('modelError')}",
        )

    data = await video_file.read()
    try:
        result = await run_in_threadpool(
            lambda: video.analyze_video(
                data, video_file.content_type, annotate_image=annotate
            )
        )
    except video.VideoError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logger.exception("Video inference failed")
        raise HTTPException(status_code=500, detail=f"Video inference failed: {exc}") from exc

    if not annotate:
        result.pop("annotatedImage", None)
    return result
