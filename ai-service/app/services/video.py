"""Video sampling, frame inference, lightweight IoU tracking and evidence."""

from __future__ import annotations

import base64
import os
import tempfile
import time
from typing import Any

import cv2
import numpy as np

from app.config import settings
from app.services import detector, model_manager


class VideoError(Exception):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


VIDEO_SUFFIX = {
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "video/x-msvideo": ".avi",
    "video/x-matroska": ".mkv",
    "video/m4v": ".m4v",
}


def _iou(a: dict, b: dict) -> float:
    x1 = max(a["x1"], b["x1"])
    y1 = max(a["y1"], b["y1"])
    x2 = min(a["x2"], b["x2"])
    y2 = min(a["y2"], b["y2"])
    if x2 <= x1 or y2 <= y1:
        return 0.0
    inter = (x2 - x1) * (y2 - y1)
    area_a = max(0.0, (a["x2"] - a["x1"]) * (a["y2"] - a["y1"]))
    area_b = max(0.0, (b["x2"] - b["x1"]) * (b["y2"] - b["y1"]))
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def _track_detections(
    frames: list[dict[str, Any]], sample_count: int
) -> list[dict[str, Any]]:
    """Greedy same-class IoU tracking across sampled frames.

    The result is a flat list of one row per physical object track. It keeps
    multiple workers (or multiple hazards of the same class) distinct instead
    of collapsing every detection of a class into a single record.
    """
    tracks: list[dict[str, Any]] = []
    for frame in frames:
        frame_index = frame["index"]
        timestamp = frame["timestampSec"]
        for det in sorted(frame["detections"], key=lambda item: item["confidence"], reverse=True):
            box = det["boundingBox"]
            best = None
            best_iou = 0.0
            for track in tracks:
                if track["className"] != det["className"]:
                    continue
                # Tracks may briefly disappear; allow a two-frame gap.
                if frame_index - track["lastFrame"] > 2:
                    continue
                score = _iou(track["lastBox"], box)
                if score > best_iou:
                    best = track
                    best_iou = score

            if best is not None and best_iou >= 0.25:
                best["lastFrame"] = frame_index
                best["lastBox"] = box
                best["lastSeenSec"] = timestamp
                best["framesSeen"] += 1
                if det["confidence"] > best["confidence"]:
                    best["confidence"] = det["confidence"]
                    best["bestBox"] = box
                    best["bestFrame"] = frame_index
                continue

            tracks.append(
                {
                    "classId": det["classId"],
                    "className": det["className"],
                    "confidence": det["confidence"],
                    "bestBox": box,
                    "lastBox": box,
                    "bestFrame": frame_index,
                    "firstFrame": frame_index,
                    "lastFrame": frame_index,
                    "firstSeenSec": timestamp,
                    "lastSeenSec": timestamp,
                    "framesSeen": 1,
                }
            )

    result = []
    for track in tracks:
        result.append(
            {
                "classId": track["classId"],
                "className": track["className"],
                "confidence": round(track["confidence"], 4),
                "boundingBox": {key: round(value, 2) for key, value in track["bestBox"].items()},
                "firstSeenSec": round(track["firstSeenSec"], 2),
                "lastSeenSec": round(track["lastSeenSec"], 2),
                "framesSeen": track["framesSeen"],
                "sampleFrames": sample_count,
                "frameIndex": track["bestFrame"],
            }
        )
    result.sort(key=lambda item: item["confidence"], reverse=True)
    return result


def _drop_transient_env_tracks(
    tracks: list[dict[str, Any]], sample_count: int
) -> list[dict[str, Any]]:
    """Drop site-condition tracks seen in fewer than the configured frames.

    PPE classes are instant hazards and are never filtered. Site-condition
    hazards (debris, ponding, wiring) are static, so a real one stays in view
    across the sampled frames while a one-frame flicker is usually a false
    positive. Short clips with a single sampled frame keep everything.
    """
    minimum = settings.env_video_min_frames
    if minimum <= 1 or sample_count < 2:
        return tracks
    return [
        track
        for track in tracks
        if track["classId"] < model_manager.ENV_CLASS_ID_OFFSET
        or track["framesSeen"] >= minimum
    ]


def _read_frame(cap: cv2.VideoCapture, index: int) -> np.ndarray | None:
    cap.set(cv2.CAP_PROP_POS_FRAMES, index)
    ok, frame = cap.read()
    if ok and frame is not None:
        return frame
    # Some codecs do not support arbitrary seeking; fall back to a scan.
    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
    for _ in range(index + 1):
        ok, frame = cap.read()
        if not ok or frame is None:
            return None
    return frame


def _downscale(frame: np.ndarray) -> np.ndarray:
    height, width = frame.shape[:2]
    target = settings.video_target_width
    if target <= 0 or width <= target:
        return frame
    scale = target / width
    return cv2.resize(frame, (target, max(1, int(round(height * scale)))), interpolation=cv2.INTER_AREA)


def analyze_video(data: bytes, content_type: str, *, annotate_image: bool = True) -> dict[str, Any]:
    if not content_type or not content_type.startswith("video/"):
        raise VideoError(
            f"Unsupported content type {content_type!r}; a video/* upload is required",
            status_code=415,
        )
    if content_type not in settings.allowed_video_types:
        raise VideoError(
            f"Unsupported video type {content_type!r}; allowed: "
            f"{', '.join(sorted(settings.allowed_video_types))}",
            status_code=415,
        )
    if not data:
        raise VideoError("Empty video upload", status_code=400)
    if len(data) > settings.max_video_bytes:
        raise VideoError(
            f"Video is too large ({len(data) / 1024 / 1024:.1f} MB); maximum is "
            f"{settings.max_video_bytes / 1024 / 1024:.0f} MB",
            status_code=413,
        )

    suffix = VIDEO_SUFFIX.get(content_type, ".mp4")
    fd, path = tempfile.mkstemp(suffix=suffix)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)

        cap = cv2.VideoCapture(path)
        if not cap.isOpened():
            raise VideoError(
                "Could not decode video; the file is not a valid or supported video",
                status_code=400,
            )

        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0) or 25.0
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        source_width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        source_height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)

        if source_width and source_height and (
            source_width < settings.min_width or source_height < settings.min_height
        ):
            cap.release()
            raise VideoError(
                f"Video is too small ({source_width}x{source_height}); minimum is "
                f"{settings.min_width}x{settings.min_height}",
                status_code=400,
            )

        duration = round(frame_count / fps, 2) if frame_count else 0.0
        usable_frames = frame_count
        truncated = False
        if frame_count and duration > settings.video_max_seconds:
            usable_frames = max(1, int(settings.video_max_seconds * fps))
            truncated = True

        max_samples = max(1, settings.video_max_frames)
        if usable_frames > 0:
            count = min(max_samples, usable_frames)
            if count <= 1:
                indices = [0]
            else:
                indices = sorted(
                    {
                        int(round(value))
                        for value in np.linspace(0, usable_frames - 1, count)
                    }
                )
        else:
            # Unknown frame count: sample roughly one frame per second.
            indices = [int(round(i * fps)) for i in range(max_samples)]

        started = time.perf_counter()
        frames: list[dict[str, Any]] = []
        evidence_frame = None
        evidence_index = 0
        evidence_score = -1.0
        width = height = 0

        for index in indices:
            frame = _read_frame(cap, index)
            if frame is None:
                continue
            frame = _downscale(frame)
            height, width = frame.shape[:2]
            result = detector.run_inference(
                frame,
                annotate_image=False,
                confidence=settings.video_detection_conf,
                env_imgsz=settings.env_video_imgsz,
            )
            timestamp = round(index / fps, 2)
            frames.append(
                {
                    "index": index,
                    "timestampSec": timestamp,
                    "detections": result["detections"],
                }
            )
            score = sum(
                2.0 if det["className"] in detector.HAZARD_CLASSES else 0.4
                for det in result["detections"]
            ) + len(result["detections"]) * 0.2
            if score > evidence_score:
                evidence_score = score
                evidence_index = index
                evidence_frame = frame

        cap.release()

        if not frames:
            raise VideoError(
                "No frames could be read from the video; the file may be corrupt",
                status_code=400,
            )

        tracks = _track_detections(frames, len(frames))
        tracks = _drop_transient_env_tracks(tracks, len(frames))
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

        annotated = None
        if annotate_image and evidence_frame is not None:
            evidence = next(
                (item for item in frames if item["index"] == evidence_index), frames[-1]
            )
            annotated = detector.annotate(evidence_frame, evidence["detections"])

        return {
            "mediaType": "video",
            "detections": tracks,
            "frames": frames,
            "annotatedImage": annotated,
            "evidenceFrameIndex": evidence_index,
            "evidenceTimestampSec": round(evidence_index / fps, 2),
            "width": width,
            "height": height,
            "sourceWidth": source_width,
            "sourceHeight": source_height,
            "durationSec": round(duration, 2),
            "fps": round(fps, 2),
            "frameCount": frame_count,
            "sampledFrames": len(frames),
            "truncated": truncated,
            "inferenceMs": elapsed_ms,
            "modelVersion": (
                f"{settings.model_version} + {settings.env_model_version}"
                if any(det["classId"] >= 100 for det in tracks)
                else settings.model_version
            ),
        }
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass
