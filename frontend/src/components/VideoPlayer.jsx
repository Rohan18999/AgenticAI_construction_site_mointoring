import { useMemo, useRef, useState } from 'react';
import { fileUrl } from '../services/api.js';
import { boxTone } from './BoundingBoxes.jsx';
import Icon from './Icon.jsx';

function nearestFrame(frames, time) {
  if (!frames?.length) return null;
  let best = frames[0];
  let bestDelta = Math.abs(frames[0].timestampSec - time);
  for (const frame of frames) {
    const delta = Math.abs(frame.timestampSec - time);
    if (delta < bestDelta) {
      best = frame;
      bestDelta = delta;
    }
  }
  return best;
}

function formatTime(seconds) {
  const value = Number(seconds) || 0;
  const mins = Math.floor(value / 60);
  const secs = Math.floor(value % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Native video element with a client-side detection overlay. Boxes come from
 * the nearest sampled frame, so the overlay is evidence of what the model saw
 * at that timestamp — not a claim of continuous tracking.
 */
export default function VideoPlayer({ image, frames = [], events = [], alt = 'Construction site video' }) {
  const videoRef = useRef(null);
  const [time, setTime] = useState(Number(image?.evidenceTimestampSec) || 0);
  const width = Number(image?.width) || 0;
  const height = Number(image?.height) || 0;
  const src = fileUrl(image?.originalPath);
  const poster = fileUrl(image?.annotatedPath);
  const frame = useMemo(() => nearestFrame(frames, time), [frames, time]);
  const detections = frame?.detections || [];

  function seek(seconds) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Number(seconds) || 0);
    video.play().catch(() => {});
    setTime(Number(seconds) || 0);
  }

  if (!src) return <div className="image-placeholder">No video available</div>;

  return (
    <div className="video-shell">
      <div
        className="bb-canvas video-canvas"
        style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
      >
        <video
          ref={videoRef}
          src={src}
          poster={poster || undefined}
          controls
          playsInline
          preload="metadata"
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          onSeeked={(event) => setTime(event.currentTarget.currentTime)}
        />
        {frame && width > 0 && height > 0
          ? detections.map((det, index) => {
              const box = det.boundingBox || {};
              return (
                <div
                  key={`${det.className}-${index}`}
                  className={`bb-box ${boxTone(det.className)}`}
                  style={{
                    left: `${(box.x1 / width) * 100}%`,
                    top: `${(box.y1 / height) * 100}%`,
                    width: `${((box.x2 - box.x1) / width) * 100}%`,
                    height: `${((box.y2 - box.y1) / height) * 100}%`,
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

      <div className="video-meta">
        <span>
          <Icon name="clock" size={14} /> Overlay at {formatTime(time)}
          {frame ? ` · sampled frame ${formatTime(frame.timestampSec)}` : ''}
        </span>
        <span className="muted">
          {frames.length} sampled frame{frames.length === 1 ? '' : 's'}
          {image?.durationSec ? ` · ${formatTime(image.durationSec)} duration` : ''}
        </span>
      </div>

      {events.length ? (
        <div className="event-strip" aria-label="Detected hazard timestamps">
          {events.map((event, index) => (
            <button
              type="button"
              key={`${event.time}-${index}`}
              className={`event-chip ${event.severity ? `risk-${String(event.severity).toLowerCase()}` : ''}`}
              onClick={() => seek(event.time)}
              title={`Seek to ${formatTime(event.time)}`}
            >
              <Icon name="play" size={11} />
              {formatTime(event.time)} · {event.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
