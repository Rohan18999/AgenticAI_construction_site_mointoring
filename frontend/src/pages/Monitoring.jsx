import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  errorMessage,
  getImage,
  getImages,
  getSites,
  uploadAndAnalyze,
} from '../services/api.js';
import BoundingBoxes from '../components/BoundingBoxes.jsx';
import HazardRecordCard from '../components/HazardRecordCard.jsx';
import { ErrorBlock, EmptyBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import { StatusBadge } from '../components/Badges.jsx';

function normaliseUpload(result) {
  return {
    image: result.image,
    detections: result.detections || result.image?.detections || [],
    hazards: result.hazards || [],
    duplicated: Boolean(result.duplicated),
    safety: result.safety || null,
  };
}

export default function Monitoring() {
  const [searchParams] = useSearchParams();
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState(searchParams.get('siteId') || '');
  const [images, setImages] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const loadImages = useCallback(async (selectedSite) => {
    if (!selectedSite) {
      setImages([]);
      return [];
    }
    try {
      const result = await getImages({ siteId: selectedSite, limit: 24 });
      const items = result.items || [];
      setImages(items);
      if (items[0]) {
        const detail = await getImage(items[0]._id);
        setAnalysis({
          image: detail.image,
          detections: detail.image?.detections || [],
          hazards: detail.hazards || [],
          safety: detail.safety || null,
          duplicated: false,
        });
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
    await loadImages(value);
  }

  async function analyse(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!siteId) {
      setError('Select a construction site before uploading.');
      return;
    }
    setUploading(true);
    setProgress(0);
    setError('');
    setStatusText('Uploading image…');
    try {
      const result = normaliseUpload(
        await uploadAndAnalyze(siteId, file, (value) => setProgress(value)),
      );
      setAnalysis(result);
      setStatusText(
        result.duplicated
          ? 'Duplicate upload — existing analysis reused.'
          : 'Analysis complete.',
      );
      await loadImages(siteId);
    } catch (err) {
      setError(errorMessage(err));
      setStatusText('');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function openImage(id) {
    setError('');
    try {
      const detail = await getImage(id);
      setAnalysis({
        image: detail.image,
        detections: detail.image?.detections || [],
        hazards: detail.hazards || [],
        safety: detail.safety || null,
        duplicated: false,
      });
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
    };
  }, [analysis]);

  if (loading) return <LoadingBlock label="Loading monitoring data…" />;

  return (
    <div>
      <PageHeader
        title="Image Monitoring"
        description="Upload a construction-site photo. The image is sent to the YOLO detection service; raw detections and agent-derived hazard records are shown separately — they are data with different semantics, and the UI keeps them visually distinct."
      />

      <section className="panel upload-panel">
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

        <label className={`btn btn-primary file-button${uploading ? ' disabled' : ''}`}>
          {uploading ? `Analysing… ${progress}%` : 'Choose & Analyze Image'}
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={analyse}
            disabled={uploading || !siteId}
            hidden
          />
        </label>

        {uploading ? (
          <div className="progress-track" aria-label="Upload progress">
            <div className="progress-fill" style={{ width: `${progress}%` }} />
          </div>
        ) : null}
        {statusText ? <span className="status-text">{statusText}</span> : null}
      </section>

      {sites.length === 0 ? (
        <EmptyBlock title="Create a site first">
          Go to the Sites tab, create a construction site, then return here to upload an image.
        </EmptyBlock>
      ) : null}

      {error ? <ErrorBlock message={error} onRetry={() => loadImages(siteId)} /> : null}

      {analysis ? (
        <section className="monitoring-grid">
          <div className="panel">
            <h3 className="panel-title">Detections on Image (raw AI service output)</h3>
            <BoundingBoxes image={analysis.image} detections={analysis.detections} />
            {summary ? (
              <p className="image-meta">
                {summary.width}×{summary.height}px · {summary.boxes} raw boxes · model:{' '}
                {summary.model || 'unknown'}
                {summary.inferenceMs ? ` · ${summary.inferenceMs} ms inference` : ''}
              </p>
            ) : null}
          </div>

          <div className="panel">
            <h3 className="panel-title">Raw Object Detections (as returned by the model)</h3>
            {analysis.detections.length ? (
              <div className="table-scroll">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>Class</th>
                      <th>Confidence</th>
                      <th>Bounding Box</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.detections.map((det, index) => (
                      <tr key={`${det.className}-${index}`}>
                        <td>{det.className}</td>
                        <td>{(Number(det.confidence) * 100).toFixed(1)}%</td>
                        <td className="mono">
                          [{det.boundingBox.x1}, {det.boundingBox.y1},{' '}
                          {det.boundingBox.x2}, {det.boundingBox.y2}]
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
            <h3 className="panel-title">
              Confirmed Hazard Records (Site Risk Agent) — persisted to MongoDB
            </h3>
            <p className="panel-note">
              Hazard records are created by the rule-based agent from supported detections and
              carry severity × likelihood scoring. Raw detections that do not map to a hazard rule
              are listed above only — they are never converted into hazards.
            </p>
            {analysis.hazards.length ? (
              <div className="hazard-record-list">
                {analysis.hazards.map((hazard) => (
                  <HazardRecordCard key={hazard._id || `${hazard.hazardType}-${hazard.riskScore}`} hazard={hazard} />
                ))}
              </div>
            ) : (
              <p className="muted">
                No hazards were generated from this image. A compliant worker or a lone forklift
                deliberately produces zero hazard records.
              </p>
            )}
          </div>

          {analysis.safety ? (
            <div className="panel span-2">
              <h3 className="panel-title">Worker PPE Assessments (Safety Agent)</h3>
              <p className="panel-note">
                Worker observations are generated by spatially associating visible PPE detections
                with person boxes. This is image-based and does not claim continuous identity tracking.
              </p>
              {analysis.safety.summary ? (
                <p className="image-meta">
                  {analysis.safety.summary.totalWorkers} workers ·{' '}
                  {analysis.safety.summary.complianceRate}% fully compliant ·{' '}
                  {analysis.safety.summary.violationCount} violations ·{' '}
                  {analysis.safety.summary.unknownItemCount || 0} unverified PPE items
                </p>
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
              {analysis.safety.alerts?.length ? (
                <p className="panel-note">
                  {analysis.safety.alerts.length} safety alert(s) are stored for this image.
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="panel">
        <h3 className="panel-title">Analysis History</h3>
        {images.length === 0 ? (
          <p className="muted">No images analysed for this site yet.</p>
        ) : (
          <div className="history-grid">
            {images.map((image) => (
              <button
                type="button"
                key={image._id}
                className="history-card"
                onClick={() => openImage(image._id)}
              >
                <div className="history-head">
                  <StatusBadge status={image.status} />
                  <span className="muted">
                    {new Date(image.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="history-meta">
                  {image.width}×{image.height}px · {image.hazardCount || 0} hazards
                </div>
                <div
                  className="history-filename mono"
                  title={image.originalFilename || image._id}
                >
                  {image.originalFilename || image._id}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
