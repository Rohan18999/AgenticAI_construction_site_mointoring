import { fileUrl } from '../services/api.js';

const HAZARD_CLASSES = new Set([
  'no_helmet',
  'no_vest',
  'no_gloves',
  'no_boots',
  'no_goggle',
]);

/**
 * Draw raw YOLO boxes over the original image. Coordinates are stored in the
 * source image's pixel space, so the wrapper keeps the exact aspect ratio and
 * converts each box to percentages (letterbox-safe).
 */
export default function BoundingBoxes({ image, detections = [], alt = 'Construction site' }) {
  const width = Number(image?.width) || 0;
  const height = Number(image?.height) || 0;
  const src = fileUrl(image?.originalPath || image?.annotatedPath);
  const showBoxes = width > 0 && height > 0 && detections.length > 0;

  if (!src) {
    return <div className="image-placeholder">No image available</div>;
  }

  return (
    <div
      className="bb-canvas"
      style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
      data-testid="bounding-box-canvas"
    >
      <img src={src} alt={alt} loading="lazy" />
      {showBoxes
        ? detections.map((det, index) => {
            const box = det.boundingBox || {};
            const left = (box.x1 / width) * 100;
            const top = (box.y1 / height) * 100;
            const boxWidth = ((box.x2 - box.x1) / width) * 100;
            const boxHeight = ((box.y2 - box.y1) / height) * 100;
            const hazard = HAZARD_CLASSES.has(String(det.className).toLowerCase());
            return (
              <div
                key={`${det.className}-${index}`}
                className={`bb-box ${hazard ? 'hazard' : 'neutral'}`}
                style={{
                  left: `${left}%`,
                  top: `${top}%`,
                  width: `${boxWidth}%`,
                  height: `${boxHeight}%`,
                }}
              >
                <span className="bb-label">
                  {det.className} {(Number(det.confidence) * 100).toFixed(1)}%
                </span>
              </div>
            );
          })
        : null}
    </div>
  );
}
