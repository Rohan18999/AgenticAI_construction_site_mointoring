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
# Site-condition classes come from the dedicated environment checkpoint and
# only appear when env_v1.pt / env_v2.pt is installed.
ENV_CLASSES = {
    "damped_surface",
    "debris",
    "exposed_rebar",
    "exposed_wires",
    "incomplete_finishes",
    "rusted_steel",
    "segregated_material",
    "water_ponding",
    "tangled_cables",
    "exposed_panel_wiring",
}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_health_reports_loaded_model(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["loaded"] is True
    assert body["classCount"] == 12
    assert body["modelError"] is None
    environment_loaded = body["environmentModel"]["loaded"]
    assert body["status"] == ("ok" if environment_loaded else "degraded")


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
        assert det["className"] in (M1_CLASSES | ENV_CLASSES)
        assert 0 < det["confidence"] <= 1
        box = det["boundingBox"]
        assert box["x2"] > box["x1"] and box["y2"] > box["y1"]


def test_video_endpoint_samples_frames(client, tmp_path):
    """Build a tiny AVI from the fixture and confirm frame aggregation works."""
    cv2 = pytest.importorskip("cv2")
    np = pytest.importorskip("numpy")

    frame = cv2.imdecode(np.frombuffer(FIXTURE.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        pytest.skip("Could not decode fixture image")

    path = tmp_path / "clip.avi"
    writer = cv2.VideoWriter(
        str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10.0, (frame.shape[1], frame.shape[0])
    )
    if not writer.isOpened():
        pytest.skip("OpenCV video writer unavailable in this environment")
    try:
        for _ in range(10):
            writer.write(frame)
    finally:
        writer.release()

    response = client.post(
        "/analyze-video",
        files={"video": ("clip.avi", path.read_bytes(), "video/x-msvideo")},
        data={"annotate": "true"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["mediaType"] == "video"
    assert body["sampledFrames"] >= 1
    assert body["durationSec"] > 0
    assert isinstance(body["detections"], list)
    assert isinstance(body["frames"], list)
    for track in body["detections"]:
        assert track["className"] in (M1_CLASSES | ENV_CLASSES)
        assert track["framesSeen"] >= 1
        assert track["firstSeenSec"] <= track["lastSeenSec"]


def test_drops_transient_environment_tracks(monkeypatch):
    """One-frame site-condition detections are treated as false positives."""
    from app.services import model_manager, video

    monkeypatch.setattr(settings, "env_video_min_frames", 2)
    offset = model_manager.ENV_CLASS_ID_OFFSET
    tracks = [
        {"classId": offset + 1, "className": "debris", "framesSeen": 1},
        {"classId": offset + 1, "className": "debris", "framesSeen": 2},
        {"classId": 3, "className": "no_helmet", "framesSeen": 1},
    ]

    kept = video._drop_transient_env_tracks(tracks, sample_count=4)

    assert [(t["className"], t["framesSeen"]) for t in kept] == [
        ("debris", 2),
        ("no_helmet", 1),
    ]


def test_transient_filter_keeps_everything_for_single_frame_clips(monkeypatch):
    from app.services import model_manager, video

    monkeypatch.setattr(settings, "env_video_min_frames", 2)
    tracks = [
        {
            "classId": model_manager.ENV_CLASS_ID_OFFSET,
            "className": "debris",
            "framesSeen": 1,
        }
    ]

    assert video._drop_transient_env_tracks(tracks, sample_count=1) == tracks


def test_transient_filter_disabled_by_configuration(monkeypatch):
    from app.services import model_manager, video

    monkeypatch.setattr(settings, "env_video_min_frames", 1)
    tracks = [
        {
            "classId": model_manager.ENV_CLASS_ID_OFFSET,
            "className": "debris",
            "framesSeen": 1,
        }
    ]

    assert video._drop_transient_env_tracks(tracks, sample_count=4) == tracks


def test_video_endpoint_rejects_image_content_type(client):
    response = client.post(
        "/analyze-video",
        files={"video": ("clip.mp4", b"\x00\x00\x00\x18ftypmp42", "image/jpeg")},
    )
    assert response.status_code == 415
    assert "video" in response.json()["detail"].lower()
