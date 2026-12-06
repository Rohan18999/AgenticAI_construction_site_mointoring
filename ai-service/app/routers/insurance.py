from __future__ import annotations

import logging

from fastapi import APIRouter, File, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from app.services import insurance

logger = logging.getLogger("ai-service.insurance")
router = APIRouter()


@router.post("/insurance/extract")
async def extract_insurance(
    document: UploadFile = File(..., description="Insurance policy PDF"),
):
    """Extract one or more policy candidates from a PDF without persisting it."""
    data = await document.read()
    try:
        # Parsing and OCR are CPU-bound; keep them off the event loop.
        result = await run_in_threadpool(
            lambda: insurance.extract_policies(data, document.content_type)
        )
    except insurance.InsuranceError as exc:
        logger.info(
            "Insurance PDF rejected",
            extra={
                "statusCode": exc.status_code,
                "sizeBytes": len(data),
                "pageCount": None,
            },
        )
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    except Exception as exc:  # noqa: BLE001
        logger.exception("Insurance PDF extraction failed")
        raise HTTPException(
            status_code=500, detail=f"Insurance PDF extraction failed: {exc}"
        ) from exc

    logger.info(
        "Insurance PDF extracted",
        extra={
            "sizeBytes": len(data),
            "pageCount": result["document"]["pageCount"],
            "policyCount": result["document"]["policyCount"],
            "usedOcr": result["document"]["usedOcr"],
        },
    )
    return result
