# env_v2 improvement programme

Status and plan for the Pre-Milestone 3 environment-model work. This document
records what is complete, what is blocked, and the exact acceptance criteria so
the programme can resume without re-deriving decisions.

## 1. Phase status

| Phase | Description | Status |
|---:|---|---|
| 1 | Dataset audit (quality, geometry, leakage, class balance) | **Complete** |
| 2 | Label repair, canonical taxonomy, annotation rubric | **Complete** (rubric in `docs/annotation-guide.md`) |
| 3 | Collect/annotate `tangled_cables` + `exposed_panel_wiring` and hard negatives | **Partially complete** — 239 tangled / 143 panel train boxes acquired from CC BY 4.0 sources; below target |
| 4 | Build leak-free grouped dataset, `data.yaml`, stats, visualisations | **Complete for 10 classes** |
| 5 | Train V2 (YOLOv8s, 960/1024) and save `env_v2.pt` | **10-class MPS smoke run complete**; full CUDA run pending |
| 6 | Evaluate V1 vs V2 on `test_clean` and `test_v1` | **Tooling complete**, waiting on V2 weights |
| 7 | Video resolution / latency / track-persistence tuning | **Implemented in service** (`ENV_VIDEO_IMGSZ=960`, `ENV_VIDEO_MIN_FRAMES=2`); end-to-end latency re-measurement waits on V2 |
| 8 | Integrate `env_v2.pt` behind the dual-model service | **Blocked** — depends on Phase 5 |
| 9 | Full M1/M2 regression + M1 report | **Ready to run** after Phase 8 |
| 10 | M3 Compliance/Insurance foundation plan | **Draftable now** (see §7) |

## 2. Audit findings that drive the plan

- 3,604 images, all 640×640 **stretched** fisheye video frames. Aspect ratio was
  destroyed by the original Roboflow export; it cannot be recovered from the
  current files. New data must be exported with aspect ratio preserved.
- 2 corrupt label files mixed polygon and box rows; both are repaired to boxes in
  the clean build.
- Near-duplicate leakage: at aHash Hamming ≤ 6, 135/360 original test images
  (37.5%) share a component with train/valid. Those images are excluded from the
  unbiased test set.
- Class imbalance ≈ 51×: `debris` 2,459 train boxes vs `exposed_rebar` 48 boxes
  in 45 images.
- `exposed_wires`: median box area 0.56%; 166/228 false negatives are < 1% area,
  224/228 are < 5%. Small-object recall is the binding constraint.
- `water_ponding` false positives had **higher** mean confidence (0.581) than
  true positives (0.436) — a systematic, not random, error.
- `debris` ↔ `segregated_material` produced 25 confusion errors; the two classes
  need clearer boundary examples or a merge decision.
- `env_v1` was trained on the original train split, so any test image drawn from
  that pool is invalid for evaluation. This is why the probe run that scored
  0.591 mAP50 on a pool-derived `test_clean` was rejected.

## 3. Dataset design (implemented)

`scripts/build_clean_environment_dataset.py` creates
`datasets/construction-ohmdj-clean-v1/` without modifying the source export:

- `train` / `valid`: grouped re-split of the original train+valid pool
  (2,920 / 324). Whole near-duplicate components are assigned to one split.
- `test_clean`: **225** original-test images whose component has no member in
  the train+valid pool. Unbiased for `env_v1` and for any V2 trained on this
  pool.
- `test_v1`: the full original 360-image test split, preserved for V1/V2
  comparability. Contains leakage; report it, do not accept on it.
- Canonical class names (`exposed_rebar`, not `Exposed Rebers`).
- `stats.json`, `stats.md`, 49 annotated visualisations.

Acceptance metric: **`test_clean` mAP50 / mAP50-95**, reported next to
`test_v1` and the per-class table. `test_clean` is small (800 instances) and
sparse for rare classes (3 rebar, 13 ponding), so Phase 3 must add an
independently sourced test set before final sign-off.

## 4. V1 baseline (measured, not estimated)

Command:

```bash
cd ai-service
./.venv/bin/python scripts/evaluate_environment_model.py \
  --weights models/env_v1.pt --imgsz 640
```

| Split | Images | Instances | P | R | mAP50 | mAP50-95 |
|---|---:|---:|---:|---:|---:|---:|
| `test_clean` | 225 | 800 | 0.426 | 0.425 | **0.366** | **0.160** |
| `test_v1` | 360 | 1,279 | 0.462 | 0.396 | 0.356 | 0.145 |

Per-class AP50 on `test_clean`:

| Class | AP50 | AP50-95 |
|---|---:|---:|
| damped_surface | 0.307 | 0.162 |
| debris | 0.546 | 0.275 |
| exposed_rebar | 0.337 | 0.102 |
| exposed_wires | 0.300 | 0.114 |
| incomplete_finishes | 0.273 | 0.101 |
| rusted_steel | 0.406 | 0.181 |
| segregated_material | 0.550 | 0.271 |
| water_ponding | 0.209 | 0.074 |

The raw JSON is in `runs/evaluation/env_v1_test_report.json` (gitignored).

## 5. Data targets (Phase 3)

| Class | Current clean-train boxes | Target extra | Priority |
|---|---:|---:|---|
| `tangled_cables` | 0 | 600 boxes / 250 images | P0 |
| `exposed_panel_wiring` | 0 | 500 boxes / 200 images | P0 |
| `exposed_rebar` | 42 | 600 boxes | P0 |
| `water_ponding` | 316 | 500 boxes | P1 |
| `exposed_wires` | 1,964 | 500 boxes (small/overhead) | P1 |
| `rusted_steel` | 436 | 300 boxes | P2 |
| `damped_surface` | 2,196 | 200 boxes | P2 |
| `incomplete_finishes` | 1,276 | 200 boxes | P2 |
| `debris` | 2,204 | 0 (rebalance down) | — |
| `segregated_material` | 1,117 | 0 | — |

Rules:

- Export at native resolution with aspect ratio preserved (letterbox, never
  stretch). Target a mix of 16:9 site CCTV and 4:3 handheld frames.
- Group by **source video/session** before splitting. A frame and its neighbours
  never cross splits.
- Add the hard negatives listed in `docs/annotation-guide.md`.
- For `debris` vs `segregated_material`, add boundary examples first; only merge
  if inter-annotator agreement stays below 0.8 after relabelling.

### 5.1 New-class data actually acquired

Sourced through the Roboflow API and reviewed visually before mapping:

| Source | Class used | Train boxes | Role |
|---|---|---:|---|
| `tangled-wire/tangled-wires` v6 | `tangled-wires` | 209 | `tangled_cables`; `untangled-wires` kept as hard negatives |
| `supriya-4gcwm/tangled-wires-ssg0z` v3 | `wires` (tangle scenes) | 30 | `tangled_cables` |
| `gdp-51two/electrical-cabinet-w75lf` v2 | `Electrical-Cabinet-Open` | 143 | `exposed_panel_wiring`; closed cabinets kept as hard negatives |

All three are **CC BY 4.0** and are attributed in the generated dataset stats and
in `scripts/build_env_v2_dataset.py`.

Rejected after visual review:

- `aiadc/electrical-panel-ylezn` — **thermal IR**, not RGB; its `hotspot` class is
  a thermal anomaly, not exposed wiring. Training it would not transfer to the
  RGB upload path and would violate the "do not merge different hazards" rule.
- `electrical_cabinet_open` frames with background-spanning boxes are filtered by
  the box-quality gate (area > 0.8, aspect > 6 for tangles; area > 0.45,
  aspect > 4 for cabinets).

Build command:

```bash
cd ai-service
./.venv/bin/python scripts/build_env_v2_dataset.py --overwrite
```

Output `datasets/construction-ohmdj-v2/`: 3,207 train / 371 valid images,
10 classes, with `data.yaml` (test_clean), `data_test_v1.yaml` and
`data_test_new.yaml` (independent new-class test: 36 images / 32 boxes).

**Remaining gap:** 239 tangled and 143 panel boxes is roughly 40% and 29% of the
600/500 targets. New-class metrics from this build are a lower bound, not a
release candidate. More annotated data is still the critical input.

## 6. V2 training configuration (Phase 5)

Primary candidate: **YOLOv8s**.

| Parameter | Value | Rationale |
|---|---|---|
| `imgsz` | 960 (1024 if re-export allows) | Recovers small wiring detail; 1280 is 1.8× slower for marginal gain |
| `epochs` | 150 | More data + harder task than V1 |
| `patience` | 35 | Early stop on `mAP50-95` |
| `batch` | 16 (GPU) | AMP on |
| `workers` | 8 | |
| `optimizer` | auto (SGD/AdamW) | Ultralytics default |
| `cos_lr` | true | |
| `mosaic` | 0.0 → 0.2 ramp | Preserve small-object context |
| `copy_paste` | 0.1–0.3 | Helps rare classes |
| `degrees` | 0 | Site cameras are fixed; avoid unrealistic rotation |
| `fliplr` | 0.5 | |
| `hsv_h/s/v` | 0.015 / 0.4 / 0.4 | Lighting variation |
| `seed` | 42 | Reproducibility |

Runbook (on a CUDA host):

```bash
cd ai-service
./.venv/bin/python scripts/train_env_v2.py \
  --data datasets/construction-ohmdj-v2/data.yaml \
  --weights yolov8s.pt --imgsz 960 --epochs 150 --batch 16 \
  --device 0 --name env_v2_s_960
```

The train script must copy the best checkpoint to `models/env_v2.pt` **only**
after `test_clean` and `test_v1` evaluation passes, and must never overwrite
`env_v1.pt` or `ppe_v1.pt`.

Ablations (only after the primary run):

1. YOLOv8n @ 960 — control for capacity.
2. YOLOv8s @ 640 — control for resolution.
3. YOLOv8s @ 960 + copy-paste 0.3 — rare-class boost.

Do not start YOLOv8m until the dataset has ≥ 8k images.

A 1-epoch smoke run on the M2 validated the pipeline end-to-end
(`runs/environment/env_v2_smoke-2/`): 2,920 train images in ~2.7 minutes at
640/`yolov8n`, then `test_clean` and `test_v1` evaluation. It scored mAP50
0.084/0.079, as expected for one epoch, and the `--install` gate correctly
refused to copy it. Extrapolating, a 150-epoch `yolov8s` @ 960 run is
impractical on MPS; the full run needs a CUDA host.

### 6.1 Google Colab run

Use [`ai-service/notebooks/train_env_v2_colab.ipynb`](../ai-service/notebooks/train_env_v2_colab.ipynb)
with a CUDA runtime. The `construction-ohmdj-v2` dataset is about 4.8 GB and
is gitignored; copy it to
`MyDrive/construction-site-monitoring/construction-ohmdj-v2` before starting.
The notebook stages it on Colab's temporary disk, repairs the dataset YAML
root paths for that runtime, and writes persistent `last.pt`, `best.pt`, and
`evaluation.json` files to `MyDrive/construction-site-monitoring/env-v2-checkpoints`.
`last.pt` is synced every five completed epochs and used to resume after a
runtime disconnect. The default batch size is 8 to fit common Colab GPUs; it
can be adjusted in the notebook configuration cell. The notebook does not
install the checkpoint automatically; inspect the metrics and promote it
through the existing `--install` gate separately.

## 7. Video and M3 plan

Video (Phase 7), after V2 accuracy is known:

- **Done:** env video inference now defaults to **960** (`ENV_VIDEO_IMGSZ`);
  set it to 1280 for high-value electrical monitoring.
- **Done:** site-condition tracks must persist **≥ 2 sampled frames**
  (`ENV_VIDEO_MIN_FRAMES`); PPE classes are never filtered. Single-frame
  clips keep everything.
- Keep `VIDEO_TARGET_WIDTH=1280` downscale; measure end-to-end latency at 960.
- Re-check `electrical_power_pole_01/02` and the open-panel/tangled-cable samples;
  the old 640 path missed `power_pole_01` after downscale.

M3 foundation (Phase 10):

- Compliance: map confirmed hazards to checklist items and evidence frames
  (reuse `evidence_frame` + track IDs).
- Insurance: exposure scoring from hazard severity × likelihood × persistence;
  V2 track persistence is the input.
- Keep M1 rules unchanged; add M3 as a consumer of the same detection stream.

## 8. Approval gates

Implementation of Phases 3–8 is gated on:

1. Approval of the 10-class taxonomy and the two new class boundaries.
2. Access to a CUDA GPU host for the 150-epoch YOLOv8s run.
3. Approval of the `test_clean` policy (225-image unbiased subset as the
   acceptance metric, `test_v1` reported alongside).
4. A source for the new-class imagery and annotation capacity.
