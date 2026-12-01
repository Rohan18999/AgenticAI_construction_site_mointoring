# Model & dataset provenance

## Dataset

**Ultralytics Construction-PPE** (CC BY 4.0, November 2026)

- 1,000 images: 800 train / 200 validation (no independent test split)
- 14,863 YOLO detection boxes
- 19 classes:

| id | class | role in M1 |
| --- | --- | --- |
| 0 | helmet | positive PPE (recorded, no hazard) |
| 1 | gloves | positive PPE |
| 2 | vest | positive PPE |
| 3 | boots | positive PPE |
| 4 | goggles | positive PPE |
| 5 | Person | proximity check |
| 6 | no_helmet | hazard rule |
| 7 | no_goggle | hazard rule |
| 8 | no_gloves | hazard rule |
| 9 | no_boots | hazard rule |
| 10 | forklift | machinery / proximity only |
| 11 | no_vest | hazard rule |
| 12 | exposed_wires | electrical hazard rule |
| 13 | debris | environment hazard rule |
| 14 | damped_surface | environment hazard rule |
| 15 | water_ponding | environment hazard rule |
| 16 | incomplete_finishes | structural hazard rule |
| 17 | rusted_steel | structural hazard rule |
| 18 | segregated_material | environment hazard rule |

The deleted project also prepared a **v2-unified** dataset (19 classes, 12,088 / 1,911 / 1,417
images) adding site-condition classes (`exposed_wires`, `debris`, `damped_surface`,
`water_ponding`, `incomplete_finishes`, `rusted_steel`, `segregated_material`). Those seven
classes were part of the earlier unified dataset. In the current inference pipeline, the primary
checkpoint is filtered to PPE/machinery classes and site-condition inference runs through the
separate environment checkpoint described below.

## Checkpoint

`ai-service/models/ppe_v1.pt` is the integrated checkpoint supplied as `Downloads/last.pt`.
It is a fine-tuned **YOLOv8s** detection model (imgsz 640, batch 16, 100-epoch schedule,
patience 20) trained on the v2-unified data. It carries the historical unified class names, while
the current AI service uses `CLASS_FILTER=0-11` for its primary PPE/machinery inference. The
site-condition classes are handled by the separate environment checkpoint below.

### Metrics — two different sources, stated honestly

| Source | Precision | Recall | mAP@50 | mAP@50–95 |
| --- | --- | --- | --- | --- |
| Documented M1 12-class run (original project, now deleted) | 0.8669 | 0.7607 | 0.8057 | 0.5807 |
| Integrated `last.pt` checkpoint (`train_metrics`) | 0.7165 | 0.6186 | 0.6397 | 0.4308 |
| Previous `ppe_v1.pt` checkpoint (`train_metrics`) | 0.6907 | 0.5890 | 0.6122 | 0.4055 |

The 86.69 / 76.07 / 80.57 / 58.07 figures are the ones recorded in the M1 report and PPT.
The integrated checkpoint completed the recorded 100-epoch run and exposes its embedded
validation metrics through the checkpoint metadata. This repository never invents a metric.

`CLASS_FILTER=0-11` is the current setting for the primary PPE/machinery model. Do not rely on
the primary checkpoint's additional historical class names for environment detection.

## M1 environment/electrical model

The environment detector is trained separately from the PPE checkpoint using the public
[Construction dataset by AIPoweredSafetyHazardandQualityAnomalyDetection](https://universe.roboflow.com/aipoweredsafetyhazardandqualityanomalydetection/construction-ohmdj).
The Roboflow Universe page lists 3,604 object-detection images and a CC BY 4.0 license. Its
eight exported labels are debris, damped surfaces, exposed rebar (exported as the typo
`Exposed Rebers`), exposed wires, incomplete finishes, rusted steel, segregated material and water
ponding.

To download the dataset and train locally, configure `ROBOFLOW_API_KEY` in `ai-service/.env`,
then follow the commands in the repository README. The training script uses `yolov8n.pt` as its
pretrained starting point and saves `ai-service/models/env_v1.pt`; the existing AI service loads
that file automatically on startup. Dataset files, training runs and model weights are excluded
from Git, so each environment must download/train the checkpoint or supply it separately.

The archive exported a training directory but no validation/test directories, so the script made a
deterministic class-covered 80/10/10 split: 2,884 train, 360 validation and 360 held-out test
images. The final checkpoint received 66 epochs in the initial run and 14 additional fine-tuning
epochs from its last checkpoint after early stopping. On the original held-out split it measured
precision 0.4618, recall 0.3963, mAP@50 0.3555 and mAP@50–95 0.1453. Per-class AP@50 was 0.304 for
exposed wires, 0.372 for water ponding, 0.506 for debris and 0.196 for exposed rebar.

### Leakage audit and unbiased baseline

The original 80/10/10 split did **not** eliminate near-duplicate leakage. Using a 16×16 average
hash at Hamming distance ≤ 6, 135 of the 360 original test images (37.5%) share a near-duplicate
component with the train/valid pool, because the source is a set of consecutive fisheye video
frames. Metrics on the full original test split are therefore optimistic.

`scripts/build_clean_environment_dataset.py` produces a leak-free comparison without touching the
source export. It groups whole near-duplicate components, re-splits the original train+valid pool
into `train` (2,920) / `valid` (324), and defines `test_clean` as the **225** original-test images
whose component has no member in that pool. `test_v1` keeps all 360 original-test images for
continuity. Both are evaluated by `scripts/evaluate_environment_model.py`.

| Split | Images | Instances | P | R | mAP@50 | mAP@50–95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `test_clean` (unbiased) | 225 | 800 | 0.426 | 0.425 | 0.366 | 0.160 |
| `test_v1` (original, leaked) | 360 | 1,279 | 0.462 | 0.396 | 0.356 | 0.145 |

`test_clean` is the acceptance metric for V2. It is small and sparse for rare classes (3 rebar,
13 ponding instances), so an independently sourced test set is still required before final sign-off.
The full programme, data targets and training configuration are in `docs/env-v2-plan.md`; the
annotation contract is in `docs/annotation-guide.md`.

## env_v2 dataset (10 classes)

`scripts/build_env_v2_dataset.py` extends the clean 8-class split with two new classes sourced
from CC BY 4.0 Roboflow Universe datasets:

- `tangled_cables` (id 8): 239 train boxes from `tangled-wire/tangled-wires` and
  `supriya-4gcwm/tangled-wires-ssg0z`.
- `exposed_panel_wiring` (id 9): 143 train boxes from `gdp-51two/electrical-cabinet-w75lf`
  (`Electrical-Cabinet-Open`), with closed cabinets kept as hard negatives.

The thermal `aiadc/electrical-panel-ylezn` set was rejected: it is IR imagery, not RGB, and its
`hotspot` class is not exposed panel wiring. The resulting `datasets/construction-ohmdj-v2/` has
3,207 train / 371 valid images and three test yamls: `test_clean`, `test_v1`, and an independent
`test_new` for the new classes. New-class data is still below the 600/500 targets, so V2 metrics
from this build are a lower bound.

The Node rule engine (`backend/src/config/riskRules.js`) and the frontend box colouring
(`frontend/src/components/BoundingBoxes.jsx`) already understand both new class names, so a
checkpoint that emits them produces electrical hazards without further integration work:

| Class | Category | Severity × Likelihood |
|---|---|---|
| `tangled_cables` | electrical | 3 × 4 = 12 (High) |
| `exposed_panel_wiring` | electrical | 5 × 4 = 20; 25 (Critical) at ≥80% confidence |

## Inference

- Loaded once at FastAPI startup (`model_manager.load_model`), so reloading a model never
  restarts the Node API.
- PPE model: `conf=0.35`, `imgsz=640`. Environment model: `conf=0.30`, `imgsz=1280` for still
  images and `imgsz=960` for sampled video frames (thin wiring and wide site shots lose detail at
  640). `iou=0.45` (NMS) and `max_det=300` apply to both.
- Video tracking keeps site-condition hazards only when a track appears in at least
  `ENV_VIDEO_MIN_FRAMES` (default 2) sampled frames; PPE detections are never filtered.
- Class names always come from `model.names`, never from a hardcoded list.
- OpenCV decodes the uploaded bytes; the annotated JPEG is drawn server-side and also stored.

## Verified behaviour on the six electrical/environment sample photos

Run through the live FastAPI + Node + MongoDB pipeline with `ENV_IMGSZ=1280`:

| Sample | Environment-model result |
| --- | --- |
| `electrical_power_pole_01.jpg` | `exposed_wires` 0.348 → **Exposed Electrical Wiring, S5×L4 = 20 (Critical)** |
| `electrical_power_pole_02.jpg` | `exposed_wires` 0.374 → **Exposed Electrical Wiring, S5×L4 = 20 (Critical)** |
| `electrical_open_panel_01.jpg` | no detection above 0.30 (in-panel wiring is outside the training domain) |
| `electrical_tangled_wires_01.jpg` | no environment detection; PPE model emits a spurious `forklift` (creates no hazard) |
| `electrical_tangled_wires_02.jpg` | no environment detection; PPE model emits a spurious `forklift` (creates no hazard) |
| `environmental_flooded_site_01.jpg` | no `water_ponding` — the photo shows a worker pouring muddy water, not standing water |

This is the honest deployment picture: overhead exposed wiring is detected, while in-panel wiring
and extreme cable close-ups are outside the model's training distribution. The rule engine records
only detections the model actually emits; it never fabricates an electrical hazard.

## Known limitations

- The environment checkpoint has a held-out split from the same public dataset, not validation on
  this project's deployment sites. The PPE checkpoint metrics above come from its recorded
  validation data.
- Class imbalance: positive PPE instances outnumber `no_*` and site-condition instances; many images are posed
  close-ups rather than CCTV-style wide shots.
- `no_*` labels mean a **visible** body region without equipment; occlusion alone is not
  evidence. The platform records this and relies on human review (`status`, `reviewedBy`).
- Forklift–worker proximity is an approximate image-space indicator, not a physical distance.
- Environment classes are visual indicators only; they do not prove electrical isolation,
  structural integrity or physical distance. M1 still has no excavator, CCTV, IoT or
  multi-user authentication support.
