import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  errorMessage,
  fileUrl,
  getHealth,
  getImage,
  getImages,
  getSites,
  uploadMedia,
  uploadSnapshot,
} from '../services/api.js';
import BoundingBoxes from '../components/BoundingBoxes.jsx';
import VideoPlayer from '../components/VideoPlayer.jsx';
import HazardRecordCard from '../components/HazardRecordCard.jsx';
import { ErrorBlock, EmptyBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import { MediaBadge, StatusBadge } from '../components/Badges.jsx';
import Icon from '../components/Icon.jsx';

function normaliseMedia(result) {
  return {
    image: result.image,
    mediaType: result.mediaType || result.image?.mediaType || 'image',
    detections: result.detections || result.image?.detections || [],
    frames: result.frames || result.image?.videoFrames || [],
    hazards: result.hazards || [],
    duplicated: Boolean(result.duplicated),
    safety: result.safety || null,
  };
}

function formatDuration(seconds) {
  const value = Number(seconds) || 0;
  const mins = Math.floor(value / 60);
  const secs = Math.round(value % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function Monitoring() {
  const [searchParams] = useSearchParams();
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState(searchParams.get('siteId') || '');
  const [mediaFilter, setMediaFilter] = useState('');
  const [zone, setZone] = useState('');
  const [sourceMode, setSourceMode] = useState('upload');
  const [camera, setCamera] = useState('');
  const [images, setImages] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [modelReadiness, setModelReadiness] = useState({ status: 'checking', classCount: 0 });
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);

  const activeSite = useMemo(
    () => sites.find((site) => site._id === siteId) || null,
    [sites, siteId],
  );
  const zoneOptions = activeSite?.zones?.map((item) => item.name) || [];

  useEffect(() => {
    let active = true;
    getHealth()
      .then((health) => {
        if (!active) return;
        const environmentModel = health.aiService?.environmentModel;
        setModelReadiness({
          status: environmentModel?.loaded ? 'ready' : 'unavailable',
          classCount: Number(environmentModel?.classCount) || 0,
        });
      })
      .catch(() => {
        if (active) setModelReadiness({ status: 'unknown', classCount: 0 });
      });
    return () => {
      active = false;
    };
  }, []);

  const loadImages = useCallback(async (selectedSite, filter = '') => {
    if (!selectedSite) {
      setImages([]);
      return [];
    }
    try {
      const result = await getImages({
        siteId: selectedSite,
        limit: 36,
        ...(filter ? { mediaType: filter } : {}),
      });
      const items = result.items || [];
      setImages(items);
      if (items[0]) {
        const detail = await getImage(items[0]._id);
        setAnalysis(normaliseMedia(detail));
      } else {
        setAnalysis(null);
      }
      return items;
    } catch (err) {
      setError(errorMessage(err));
      return [];
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const siteList = await getSites();
        if (!active) return;
        setSites(siteList);
        const preferred =
          searchParams.get('siteId') ||
          siteId ||
          siteList.find((site) => site.hazardCount > 0)?._id ||
          siteList[0]?._id ||
          '';
        setSiteId(preferred);
        if (preferred) await loadImages(preferred);
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadImages]);

  async function changeSite(event) {
    const value = event.target.value;
    setSiteId(value);
    setAnalysis(null);
    setStatusText('');
    setError('');
    await loadImages(value, mediaFilter);
  }

  async function changeFilter(value) {
    setMediaFilter(value);
    await loadImages(siteId, value);
  }

  async function submitFile(file) {
    if (!file) return;
    if (!siteId) {
      setError('Select a construction site before uploading.');
      return;
    }
    const isVideo = String(file.type).startsWith('video/');
    if (sourceMode === 'cctv' && isVideo) {
      setError('A CCTV snapshot must be a still image. Upload video through the manual upload mode.');
      return;
    }
    if (sourceMode === 'cctv' && !camera.trim()) {
      setError('Enter the camera name for a CCTV snapshot.');
      return;
    }
    setUploading(true);
    setProgress(0);
    setError('');
    setStatusText(
      sourceMode === 'cctv'
        ? `Ingesting snapshot from ${camera}…`
        : isVideo
          ? 'Uploading and sampling video frames…'
          : 'Uploading image…',
    );
    try {
      const options = zone ? { zone } : {};
      const result = normaliseMedia(
        sourceMode === 'cctv'
          ? await uploadSnapshot(siteId, file, camera.trim(), (value) => setProgress(value), options)
          : await uploadMedia(siteId, file, (value) => setProgress(value), options),
      );
      setAnalysis(result);
      setStatusText(
        result.duplicated
          ? 'Duplicate upload — existing analysis reused.'
          : result.mediaType === 'video'
            ? 'Video analysis complete.'
            : sourceMode === 'cctv'
              ? 'Snapshot analysed and stored against the camera zone.'
              : 'Analysis complete.',
      );
      await loadImages(siteId, mediaFilter);
    } catch (err) {
      setError(errorMessage(err));
      setStatusText('');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function analyse(event) {
    await submitFile(event.target.files?.[0]);
  }

  function onDrop(event) {
    event.preventDefault();
    setDragging(false);
    submitFile(event.dataTransfer.files?.[0]);
  }

  async function openImage(id) {
    setError('');
    try {
      const detail = await getImage(id);
      setAnalysis(normaliseMedia(detail));
      setStatusText('Loaded stored analysis.');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const summary = useMemo(() => {
    if (!analysis?.image) return null;
    return {
      width: analysis.image.width,
      height: analysis.image.height,
      boxes: analysis.detections.length,
      hazards: analysis.hazards.length,
      model: analysis.image.modelVersion,
      inferenceMs: analysis.image.inferenceMs,
      sampledFrames: analysis.image.sampledFrames,
      durationSec: analysis.image.durationSec,
      mediaType: analysis.mediaType,
    };
  }, [analysis]);

  const events = useMemo(() => {
    if (analysis?.mediaType !== 'video') return [];
    return analysis.hazards
      .filter((hazard) => hazard.firstSeenSec != null)
      .map((hazard) => ({
        time: hazard.firstSeenSec,
        label: hazard.hazardType,
        severity: hazard.riskLevel,
      }))
      .sort((a, b) => a.time - b.time);
  }, [analysis]);

  if (loading) return <LoadingBlock label="Loading monitoring data…" />;

  return (
    <div>
      <PageHeader
        eyebrow="Perception"
        title="Media monitoring"
        description="Upload site images or video clips. The YOLO ensemble detects PPE, machinery and site-condition hazards; the rule agents then score and persist what they see."
      />

      <section className="panel upload-panel">
        <div className="upload-controls">
          <label className="field-inline">
            <span>Site</span>
            <select
              className="select"
              value={siteId}
              onChange={changeSite}
              aria-label="Select construction site"
              disabled={!sites.length || uploading}
            >
              {sites.length === 0 ? <option value="">No sites available</option> : null}
              {sites.map((site) => (
                <option key={site._id} value={site._id}>
                  {site.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field-inline">
            <span>Zone</span>
            <select
              className="select"
              value={zone}
              onChange={(event) => setZone(event.target.value)}
              disabled={uploading}
              aria-label="Select site zone"
            >
              <option value="">Site-wide</option>
              {zoneOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="field-inline">
            <span>Source</span>
            <select
              className="select"
              value={sourceMode}
              onChange={(event) => setSourceMode(event.target.value)}
              disabled={uploading}
              aria-label="Choose media source"
            >
              <option value="upload">Manual upload</option>
              <option value="cctv">CCTV snapshot</option>
            </select>
          </label>
          {sourceMode === 'cctv' ? (
            <label className="field-inline">
              <span>Camera</span>
              <input
                className="input"
                value={camera}
                onChange={(event) => setCamera(event.target.value)}
                placeholder="e.g. Gate 2 PTZ"
                maxLength={120}
                disabled={uploading}
              />
            </label>
          ) : null}
          <div className="upload-hint">
            <Icon name="video" size={15} /> Images up to 10 MB · videos up to 120 MB
          </div>
        </div>

        <div
          className={`dropzone${dragging ? ' is-dragging' : ''}${uploading ? ' is-busy' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <span className="dropzone-icon" aria-hidden="true">
            <Icon name={uploading ? 'activity' : 'upload'} size={20} />
          </span>
          <div className="dropzone-copy">
            <strong>{uploading ? `Analysing… ${progress}%` : 'Drop a site image or video here'}</strong>
            <span>or choose a file from your device</span>
          </div>
          <label className={`btn btn-primary${uploading ? ' disabled' : ''}`}>
            {uploading ? 'Working…' : 'Choose file'}
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,video/x-msvideo,video/x-matroska"
              onChange={analyse}
              disabled={uploading || !siteId}
              hidden
            />
          </label>
        </div>

        {uploading ? (
          <div className="progress-track" aria-label="Upload progress">
            <div className="progress-fill" style={{ width: `${progress}%` }} />
          </div>
        ) : null}
        {statusText ? <span className="status-text">{statusText}</span> : null}
      </section>

      <div
        className={`notice model-readiness${
          modelReadiness.status === 'unavailable' || modelReadiness.status === 'unknown'
            ? ' notice-warning'
            : ''
        }`}
        role={
          modelReadiness.status === 'unavailable' || modelReadiness.status === 'unknown'
            ? 'alert'
            : 'status'
        }
        data-testid="environment-model-status"
      >
        <strong>
          {modelReadiness.status === 'ready'
            ? 'Environment and electrical detection is ready'
            : modelReadiness.status === 'checking'
              ? 'Checking environment detector readiness…'
              : modelReadiness.status === 'unknown'
                ? 'Could not verify environment detector readiness'
                : 'Environment and electrical detection is unavailable'}
        </strong>
        <span>
          {modelReadiness.status === 'ready'
            ? `Image and video analysis includes the trained ${modelReadiness.classCount}-class site-condition model alongside PPE detection.`
            : modelReadiness.status === 'checking'
              ? 'Checking the AI service status.'
              : modelReadiness.status === 'unknown'
                ? 'Could not reach the backend health check. Confirm the backend and AI services are running before relying on site-condition results.'
                : 'PPE analysis may still run, but site-condition hazards could be missed. Start the AI service with ai-service/models/env_v1.pt available.'}
        </span>
      </div>

      {sites.length === 0 ? (
        <EmptyBlock title="Create a site first">
          Go to Sites, create a construction site, then return here to upload media.
        </EmptyBlock>
      ) : null}

      {error ? <ErrorBlock message={error} onRetry={() => loadImages(siteId, mediaFilter)} /> : null}

      {analysis ? (
        <section className="monitoring-grid">
          <div className="panel media-panel">
            <div className="panel-heading">
              <h3 className="panel-title">
                {analysis.mediaType === 'video' ? 'Video evidence' : 'Detection overlay'}
              </h3>
              <MediaBadge mediaType={analysis.mediaType} />
            </div>
            {analysis.mediaType === 'video' ? (
              <VideoPlayer
                image={analysis.image}
                frames={analysis.frames}
                events={events}
              />
            ) : (
              <BoundingBoxes image={analysis.image} detections={analysis.detections} />
            )}
            {summary ? (
              <p className="image-meta">
                {summary.width}×{summary.height}px · {summary.boxes} object tracks ·{' '}
                {summary.hazards} hazard record{summary.hazards === 1 ? '' : 's'}
                {summary.mediaType === 'video'
                  ? ` · ${summary.sampledFrames || 0} sampled frames${
                      summary.durationSec ? ` · ${formatDuration(summary.durationSec)}` : ''
                    }`
                  : ''}
                {summary.inferenceMs ? ` · ${summary.inferenceMs} ms inference` : ''}
                {summary.model ? ` · Models: ${summary.model}` : ''}
              </p>
            ) : null}
          </div>

          <div className="panel">
            <div className="panel-heading">
              <h3 className="panel-title">Raw detections</h3>
              <span className="panel-count">{analysis.detections.length}</span>
            </div>
            {analysis.detections.length ? (
              <div className="table-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>Class</th>
                      <th className="num">Confidence</th>
                      <th>Bounding box</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.detections.map((det, index) => (
                      <tr key={`${det.className}-${index}`}>
                        <td>
                          <span className="class-chip">{det.className}</span>
                        </td>
                        <td className="num">{(Number(det.confidence) * 100).toFixed(1)}%</td>
                        <td className="mono">
                          [{det.boundingBox.x1}, {det.boundingBox.y1}, {det.boundingBox.x2},{' '}
                          {det.boundingBox.y2}]
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No objects above the confidence threshold.</p>
            )}
          </div>

          <div className="panel span-2">
            <div className="panel-heading">
              <h3 className="panel-title">Hazard records</h3>
              <span className="panel-count">{analysis.hazards.length}</span>
            </div>
            <p className="panel-note">
              Created by the rule-based Site Risk Agent from supported detections and scored
              Severity × Likelihood. Raw detections without a rule are never converted into hazards.
            </p>
            {analysis.hazards.length ? (
              <div className="hazard-record-list">
                {analysis.hazards.map((hazard) => (
                  <HazardRecordCard
                    key={hazard._id || `${hazard.hazardType}-${hazard.riskScore}`}
                    hazard={hazard}
                  />
                ))}
              </div>
            ) : (
              <p className="muted">
                No hazards were generated. A compliant worker or a lone forklift deliberately produces
                zero hazard records.
              </p>
            )}
          </div>

          {analysis.safety ? (
            <div className="panel span-2">
              <div className="panel-heading">
                <h3 className="panel-title">Worker PPE assessments</h3>
                <Link to="/safety" className="text-link">
                  Open safety intelligence <Icon name="arrowRight" size={13} />
                </Link>
              </div>
              <p className="panel-note">
                Worker observations associate visible PPE with person boxes. Video results are
                aggregated across sampled frames, not continuous identity tracking.
              </p>
              {analysis.safety.summary ? (
                <div className="metric-row">
                  <span>
                    <strong>{analysis.safety.summary.totalWorkers}</strong> workers
                  </span>
                  <span>
                    <strong>{analysis.safety.summary.complianceRate}%</strong> compliant
                  </span>
                  <span>
                    <strong>{analysis.safety.summary.violationCount}</strong> violations
                  </span>
                  <span>
                    <strong>{analysis.safety.summary.unknownItemCount || 0}</strong> unverified items
                  </span>
                </div>
              ) : null}
              {analysis.safety.assessments?.length ? (
                <div className="table-scroll">
                  <table className="data-table compact">
                    <thead>
                      <tr>
                        <th>Worker</th>
                        <th>Status</th>
                        <th>Missing PPE</th>
                        <th>Unverified</th>
                        <th>Severity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.safety.assessments.map((assessment) => (
                        <tr key={assessment._id || `${assessment.observationIndex}`}>
                          <td>
                            {assessment.workerId?.name ||
                              assessment.workerCode ||
                              `Observation ${Number(assessment.observationIndex) + 1}`}
                          </td>
                          <td>
                            {assessment.violations?.length
                              ? 'Non-compliant'
                              : assessment.compliant
                                ? assessment.unknownItems?.length
                                  ? 'Compliant (partial)'
                                  : 'Compliant'
                                : 'Unverified'}
                          </td>
                          <td>{assessment.missingItems?.join(', ') || 'None'}</td>
                          <td>{assessment.unknownItems?.join(', ') || 'None'}</td>
                          <td>{assessment.severity}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">No person detections produced worker assessments.</p>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-heading">
          <h3 className="panel-title">Analysis history</h3>
          <div className="segmented" role="group" aria-label="Filter media type">
            {[
              ['', 'All'],
              ['image', 'Images'],
              ['video', 'Videos'],
            ].map(([value, label]) => (
              <button
                key={label}
                type="button"
                className={`segment${mediaFilter === value ? ' active' : ''}`}
                onClick={() => changeFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {images.length === 0 ? (
          <p className="muted">No media analysed for this site yet.</p>
        ) : (
          <div className="history-grid">
            {images.map((image) => {
              const isVideo = image.mediaType === 'video';
              const thumb = fileUrl(image.annotatedPath || image.originalPath);
              return (
                <button
                  type="button"
                  key={image._id}
                  className="history-card"
                  onClick={() => openImage(image._id)}
                >
                  <span className="history-thumb">
                    {thumb ? (
                      <img src={thumb} alt="" loading="lazy" />
                    ) : (
                      <span className="history-thumb-fallback">
                        <Icon name={isVideo ? 'video' : 'image'} size={20} />
                      </span>
                    )}
                    <span className="history-media-tag">
                      <Icon name={isVideo ? 'video' : 'image'} size={12} />
                      {isVideo ? formatDuration(image.durationSec) : 'Image'}
                    </span>
                  </span>
                  <span className="history-head">
                    <StatusBadge status={image.status} />
                    <span className="muted">{new Date(image.createdAt).toLocaleDateString()}</span>
                  </span>
                  <span className="history-meta">
                    {isVideo
                      ? `${image.sampledFrames || 0} frames · ${image.hazardCount || 0} hazards`
                      : `${image.width}×${image.height}px · ${image.hazardCount || 0} hazards`}
                  </span>
                  <span
                    className="history-filename mono"
                    title={image.originalFilename || image._id}
                  >
                    {image.originalFilename || image._id}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
