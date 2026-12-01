# Environment & electrical annotation guide (env_v2)

This guide defines how to label the ten `env_v2` classes. It is the contract
between annotators, reviewers and the training pipeline. When a case is
ambiguous, prefer **not** labelling it and record it in the review log; a clean
miss is cheaper than a noisy box.

## 1. Label format

- YOLO detection: one row per object, `class_id x_center y_center width height`,
  all values normalised to `[0, 1]`.
- Boxes must be **tight**: the smallest axis-aligned rectangle that contains the
  visible hazard. Do not pad boxes to include context.
- Minimum side: **8 px** at the native image resolution. Do not label hazards
  that are unreadable at native resolution.
- Do not clip an object at the image border unless it is genuinely truncated;
  label the visible extent and keep the box inside `[0, 1]`.
- One object = one box. Do not split a single cable run or a single damaged
  panel into multiple boxes merely because it bends.

## 2. Class IDs

| id | class | family |
|---:|---|---|
| 0 | `damped_surface` | environment |
| 1 | `debris` | environment |
| 2 | `exposed_rebar` | structural |
| 3 | `exposed_wires` | electrical |
| 4 | `incomplete_finishes` | structural |
| 5 | `rusted_steel` | structural |
| 6 | `segregated_material` | environment |
| 7 | `water_ponding` | environment |
| 8 | `tangled_cables` | electrical (new) |
| 9 | `exposed_panel_wiring` | electrical (new) |

Class order is fixed. Never reorder or renumber; the deployed model maps these
IDs with `ENV_CLASS_ID_OFFSET = 100`.

## 3. Per-class definitions

### 3.1 `damped_surface` (0)
- **Include:** visible moisture/damp patches on floors, walls or ceilings;
  dark water staining; efflorescence with wet substrate.
- **Exclude:** dry stains with no visible moisture; shadows; `water_ponding`
  (standing water) — use class 7.

### 3.2 `debris` (1)
- **Include:** loose construction waste, rubble, offcuts, packaging, soil piles,
  scattered material that obstructs a walkway or work area.
- **Exclude:** neatly stacked/stored material (that is `segregated_material`);
  fixed structures; a single small object that is not a slip/trip concern.

### 3.3 `exposed_rebar` (2)
- **Include:** protruding steel reinforcement bars without concrete cover,
  including cut/dowel bars at edges and slabs.
- **Exclude:** installed rebar that is fully within formwork and not a
  protrusion hazard; `rusted_steel` structural members.

### 3.4 `exposed_wires` (3)
- **Include:** live/loose electrical conductors in open air — overhead lines,
  dangling cables from ceilings, temporary site wiring with exposed insulation.
- **Exclude:** armoured cable that is intact and properly supported; wiring
  inside a closed panel (use `exposed_panel_wiring`); bundled cable runs lying
  on the ground (use `tangled_cables`).

### 3.5 `incomplete_finishes` (4)
- **Include:** unfinished plaster, exposed blockwork awaiting render, missing
  tiles, unpainted/untreated surfaces that are clearly mid-construction.
- **Exclude:** intentional fair-faced concrete; normal wear; `damped_surface`.

### 3.6 `rusted_steel` (5)
- **Include:** visible corrosion on structural steel, scaffolding, beams,
  columns, formwork props.
- **Exclude:** surface discoloration with no corrosion; `exposed_rebar` (use
  class 2 when the hazard is the protrusion).

### 3.7 `segregated_material` (6)
- **Include:** material sorted and staged for use/disposal — pallets, stacked
  blocks, bagged material, designated waste zones.
- **Exclude:** scattered waste (`debris`); installed material.

### 3.8 `water_ponding` (7)
- **Include:** standing water on a surface — puddles, flooded excavations,
  pooled water with visible edges/reflections.
- **Exclude:** wet-but-drained surfaces (`damped_surface`); flowing water in a
  channel; a worker pouring water.
- **Note:** temporal confirmation is a future enhancement; a single frame with
  standing water is enough to label now.

### 3.9 `tangled_cables` (8) — new
- **Include:** a cluster of cables/wires that is disordered, coiled, knotted or
  piled — on the ground, hung loosely, or spilling from a reel. The hazard is
  the tangle itself (trip, pull, damage).
- **Exclude:** a single tidy cable run (`exposed_wires` if exposed); cables
  terminated inside a panel (`exposed_panel_wiring`); orderly cable trays.
- **Boundary with `exposed_wires`:** if the cable is a single exposed conductor,
  label `exposed_wires`. If two or more cables are intertwined/piled such that
  the tangle is the hazard, label `tangled_cables`. Do **not** apply both to the
  same object.
- **Boundary with `exposed_panel_wiring`:** if the tangle is inside an open
  electrical panel/distribution board, label `exposed_panel_wiring`.

### 3.10 `exposed_panel_wiring` (9) — new
- **Include:** an electrical panel, distribution board, control box or meter
  cabinet that is open or damaged, exposing internal wiring, busbars or
  terminals.
- **Exclude:** a closed panel; a panel with only its door ajar but internals not
  visible; external cables feeding a closed panel (`exposed_wires`); loose
  cables outside a panel (`tangled_cables`).
- **Boundary with `exposed_wires`:** `exposed_wires` is for conductors in open
  air; `exposed_panel_wiring` is specifically for wiring revealed *inside* an
  enclosure. Label the panel opening as one box that contains the visible
  internals; do not box each internal wire separately.

## 4. Hard negatives (must be present, unlabelled)

Add these to the training set as background images to reduce false positives:

- closed electrical panels and cabinets;
- orderly cable trays and trunking;
- coiled but neatly stored cable on a reel;
- scaffolding that is painted, not corroded;
- dry floor stains and shadows;
- material stacked in a designated laydown area (labelled
  `segregated_material`, not `debris`);
- puddles that are clearly reflections of sky/lighting on a dry surface.

## 5. Annotation workflow

1. Draw boxes at native resolution; never upscale a thumbnail.
2. Assign exactly one class per box; if two hazards overlap, draw two boxes.
3. Review every image at 100% zoom before saving.
4. Second-pass review by a different annotator on 10% of images.
5. Record disagreements in the review log with the image ID and the reason.

## 6. Quality gates

- **Box tightness:** IoU between annotator and reviewer box ≥ 0.75 on the review
  sample.
- **Class agreement:** ≥ 90% on the 10% double-annotated sample.
- **No orphan labels:** every label row has a matching image and vice versa.
- **No polygon rows:** the exporter converts polygons to boxes; re-check after
  every export (the V1 export contained 2 mixed polygon/box files).
- **Class balance:** no class below 300 instances before the final run; rare
  classes are oversampled by image, not by duplicating boxes.
