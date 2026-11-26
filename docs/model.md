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
classes are now enabled in M1 inference and mapped to deterministic hazard rules.

## Checkpoint

`ai-service/models/ppe_v1.pt` is the integrated checkpoint supplied as `Downloads/last.pt`.
It is a fine-tuned **YOLOv8s** detection model (imgsz 640, batch 16, 100-epoch schedule,
patience 20) trained on the v2-unified data. It carries all 19 class names and the AI service
exposes class ids 0–18 by default (`CLASS_FILTER=0-18`).

### Metrics — two different sources, stated honestly

| Source | Precision | Recall | mAP@50 | mAP@50–95 |
| --- | --- | --- | --- | --- |
| Documented M1 12-class run (original project, now deleted) | 0.8669 | 0.7607 | 0.8057 | 0.5807 |
| Integrated `last.pt` checkpoint (`train_metrics`) | 0.7165 | 0.6186 | 0.6397 | 0.4308 |
| Previous `ppe_v1.pt` checkpoint (`train_metrics`) | 0.6907 | 0.5890 | 0.6122 | 0.4055 |

The 86.69 / 76.07 / 80.57 / 58.07 figures are the ones recorded in the M1 report and PPT.
The integrated checkpoint completed the recorded 100-epoch run and exposes its embedded
validation metrics through the checkpoint metadata. This repository never invents a metric.

If a PPE-only checkpoint is used again, set `CLASS_FILTER=0-11` to preserve the original
12-class behavior.

## Inference

- Loaded once at FastAPI startup (`model_manager.load_model`), so reloading a model never
  restarts the Node API.
- `conf=0.35`, `iou=0.45` (NMS), `max_det=300`, `imgsz=640` at the checkpoint's training size.
- Class names always come from `model.names`, never from a hardcoded list.
- OpenCV decodes the uploaded bytes; the annotated JPEG is drawn server-side and also stored.

## Known limitations

- No independent deployment-style test set — the 200-image validation split is the only
  quantitative evidence.
- Class imbalance: positive PPE instances outnumber `no_*` and site-condition instances; many images are posed
  close-ups rather than CCTV-style wide shots.
- `no_*` labels mean a **visible** body region without equipment; occlusion alone is not
  evidence. The platform records this and relies on human review (`status`, `reviewedBy`).
- Forklift–worker proximity is an approximate image-space indicator, not a physical distance.
- Environment classes are visual indicators only; they do not prove electrical isolation,
  structural integrity or physical distance. M1 still has no excavator, CCTV, IoT or
  multi-user authentication support.
