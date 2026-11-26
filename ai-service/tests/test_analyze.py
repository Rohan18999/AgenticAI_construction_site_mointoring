"""Pytest suite for the M1 FastAPI inference service."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

FIXTURE = Path(__file__).parent / "fixtures" / "site_sample.jpg"
M1_CLASSES = {
    "helmet",
    "gloves",
    "vest",
    "boots",
    "goggles",
    "person",
    "no_helmet",
    "no_goggle",
    "no_gloves",
    "no_boots",
    "forklift",
    "no_vest",
}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_health_reports_loaded_model(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["loaded"] is True
    assert body["classCount"] == 12
    assert body["modelError"] is None


def test_model_info_exposes_integrated_metrics(client):
    response = client.get("/model-info")
    assert response.status_code == 200
    body = response.json()
    assert body["classCount"] == 12
    assert body["integratedCheckpointMetrics"]["mAP50"] == 0.63968


def test_rejects_wrong_content_type(client):
    response = client.post(
        "/analyze",
        files={"image": ("notes.txt", b"this is not an image", "text/plain")},
    )
    assert response.status_code == 415
    assert "content type" in response.json()["detail"].lower()


def test_rejects_oversize_upload(client, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_bytes", 100)
    data = FIXTURE.read_bytes()
    response = client.post(
        "/analyze",
        files={"image": ("big.jpg", data, "image/jpeg")},
    )
    assert response.status_code == 413


def test_rejects_garbage_declared_as_image(client):
    response = client.post(
        "/analyze",
        files={"image": ("fake.jpg", b"\x00not-a-jpeg-payload", "image/jpeg")},
    )
    assert response.status_code == 400
    assert "decode" in response.json()["detail"].lower()


def test_real_inference_returns_structured_detections(client):
    data = FIXTURE.read_bytes()
    response = client.post(
        "/analyze",
        files={"image": ("site.jpg", data, "image/jpeg")},
        data={"annotate": "true"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["width"] > 0 and body["height"] > 0
    assert body["modelVersion"]
    assert isinstance(body["detections"], list)
    assert body["annotatedImage"]
    for det in body["detections"]:
        assert det["className"] in M1_CLASSES
        assert 0 < det["confidence"] <= 1
        box = det["boundingBox"]
        assert box["x2"] > box["x1"] and box["y2"] > box["y1"]
