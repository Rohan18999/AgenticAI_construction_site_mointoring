# M1 flow → code map

The nine-step flow from the Milestone 1 presentation, with the exact code that implements each
step. Use this during a viva to jump from a claim to a file.

| # | Flow step | Where it lives |
| --- | --- | --- |
| 1 | User selects a site and uploads an image or video | `frontend/src/pages/Monitoring.jsx` → `uploadMedia()` |
| 2 | React builds multipart `FormData` and sends it to Node | `frontend/src/services/api.js` (field name **`image`** / **`video`**) |
| 3 | Node validates, dedupes, coordinates services | `backend/src/routes/monitoring.js` → `backend/src/services/monitoring.js` (`validateFile`, `validateVideoFile`, `sha256`, `findOne`) |
| 4 | FastAPI receives and prepares the media | `ai-service/app/routers/analyze.py` → `detector.validate()` (content-type, size, OpenCV decode, min 50×50); video frames are sampled by `app/services/video.py` |
| 5 | Two YOLOv8 checkpoints detect PPE/machinery **and** site conditions | PPE `models/ppe_v1.pt` (`conf=0.35`, `imgsz=640`); environment `models/env_v1.pt` (`conf=0.30`, `imgsz=1280` stills / `960` video frames). Results merge with environment class ids offset by 100 (`ai-service/app/services/detector.py`). Video tracks for site-condition classes must persist at least `ENV_VIDEO_MIN_FRAMES` (default 2) sampled frames |
| 6 | Site Risk Agent interprets detections with rules | `backend/src/agents/siteRiskAgent.js` → `backend/src/engine/hazardInterpreter.js` + `backend/src/config/riskRules.js` |
| 7 | Risk engine computes Severity × Likelihood and a band | `backend/src/engine/riskScoring.js` (`Low ≤4`, `Medium ≤9`, `High ≤16`, `Critical ≤25`) |
| 8 | MongoDB stores the image, raw detections, hazards and files | `backend/src/services/monitoring.js`, `backend/src/models/*`, `backend/src/services/storage.js` |
| 9 | React dashboard shows hazards, evidence and analytics | `frontend/src/pages/Dashboard.jsx`, `Monitoring.jsx`, `Hazards.jsx`, `HazardDetail.jsx`, `components/BoundingBoxes.jsx` |

## Request lifecycle (one upload)

```
Monitoring.jsx ──POST /api/monitoring/upload (image + siteId)──▶ Express
Express ──rateLimit 20/min──▶ multer memoryStorage
        ──validateFile (mime, 10 MB, magic bytes)
        ──sha256 + findOne({siteId,fileHash}) ──hit──▶ return existing analysis (duplicated)
        ──MonitoringImage.create(status='Analyzing')
        ──POST FastAPI /analyze (60s timeout)──▶ OpenCV decode → PPE YOLO + environment YOLO → merged boxes
        ──(video) POST FastAPI /analyze-video (240s)──▶ sample frames → per-frame dual-model inference → IoU track aggregation
        ──siteRiskAgent.run({detections,imageMeta}, {siteId,imageId,modelVersion})
             ├─ classRules lookup: no_helmet / environment classes → S×L (+1 L at conf ≥0.80)
             ├─ proximity rule: forklift box + 10% margin / 12% image diagonal
             └─ computeRisk → score + band + rationale
        ──Hazard.insertMany(...)
        ──save original + annotated JPEG (UUID names)
        ──MonitoringImage.update(status='Analyzed', detections, hazardCount, paths)
        ◀── {image, detections, hazards, agent, duplicated}
React ── renders boxes, raw detection table, hazard cards
```

## Decision boundary

- **AI service**: perception only. Returns `className`, `confidence`, `boundingBox`; never
  writes to Mongo and never decides what is a hazard.
- **Node backend**: judgement and persistence. Owns the rule config, S×L scoring, dedupe,
  status workflow and every database write.
- **React**: presentation only. It never talks to FastAPI and never computes a risk score.

## Deliberate negative cases (easy viva proof)

| Case | Expected | Test |
| --- | --- | --- |
| Lone forklift | no hazard | `backend/tests/hazardInterpretation.test.js` |
| Compliant worker (helmet/vest/boots) | no hazard | same suite |
| Unsupported class (`unknown_object`) | silently ignored | `backend/tests/hazardInterpretation.test.js` |
| Duplicate image | one image record, `duplicated: true` | `e2e_test.sh` + unique index |
| Invalid upload | HTTP 400, nothing persisted | backend integration + pytest |
| AI service down | HTTP 502, image `status='Failed'`, error saved | `backend/src/services/monitoring.js` |
| Far-away worker | no proximity hazard | `isNearWorker()` test |

## What is intentionally not in M1

No LLM/LangGraph agent, no Safety/Compliance/Insurance/Reporting agents, no dedicated trip-hazard
model, no excavator classes, no CCTV streaming, no IoT, no cloud storage, no multi-user auth. The
`siteRiskAgent.run()` signature is the seam where a later milestone can swap in a graph-based
agent without changing callers.
