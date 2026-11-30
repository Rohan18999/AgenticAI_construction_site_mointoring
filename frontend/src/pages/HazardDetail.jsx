import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorMessage, getHazard, updateHazardStatus } from '../services/api.js';
import BoundingBoxes from '../components/BoundingBoxes.jsx';
import VideoPlayer from '../components/VideoPlayer.jsx';
import { RiskBadge, StatusBadge, CategoryBadge } from '../components/Badges.jsx';
import { ErrorBlock, LoadingBlock } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const STATUSES = ['Open', 'Acknowledged', 'In Progress', 'Resolved', 'Dismissed'];

export default function HazardDetail() {
  const { id } = useParams();
  const [hazard, setHazard] = useState(null);
  const [status, setStatus] = useState('Open');
  const [reviewedBy, setReviewedBy] = useState('Supervisor');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getHazard(id);
      setHazard(data);
      setStatus(data.status);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function saveStatus(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await updateHazardStatus(hazard._id, status, reviewedBy);
      setHazard((prev) => ({ ...prev, ...updated }));
      setNotice(`Status updated to ${updated.status}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingBlock label="Loading hazard record…" />;
  if (error && !hazard) return <ErrorBlock message={error} onRetry={load} />;
  if (!hazard) return null;

  const image = hazard.imageId;
  const detections = image?.detections || [];
  const isVideo = image?.mediaType === 'video';
  const videoEvents =
    isVideo && hazard.firstSeenSec != null
      ? [{ time: hazard.firstSeenSec, label: hazard.hazardType, severity: hazard.riskLevel }]
      : [];

  return (
    <div>
      <div className="breadcrumb">
        <Link to="/hazards">
          <Icon name="chevronLeft" size={14} /> Hazard register
        </Link>
      </div>

      <div className="detail-head">
        <div>
          <div className="detail-title-row">
            <h1 className="page-title">{hazard.hazardType}</h1>
            <CategoryBadge category={hazard.category} />
          </div>
          <p className="page-description">
            {hazard.siteId?.name || 'Unknown site'} · detected{' '}
            {new Date(hazard.detectedAt).toLocaleString()}
          </p>
        </div>
        <div className="detail-badges">
          <StatusBadge status={hazard.status} />
          <RiskBadge level={hazard.riskLevel} />
          <span className="hazard-score">
            score <strong>{hazard.riskScore}/25</strong>
            <span className="score-factors">
              (S{hazard.severity} × L{hazard.likelihood})
            </span>
          </span>
        </div>
      </div>

      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <ErrorBlock message={error} /> : null}

      <section className="detail-grid">
        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Evidence</h3>
            {isVideo ? <span className="badge media-video">Video</span> : null}
          </div>
          {image ? (
            isVideo ? (
              <VideoPlayer
                image={image}
                frames={image.videoFrames || []}
                events={videoEvents}
                alt={`Evidence for ${hazard.hazardType}`}
              />
            ) : (
              <BoundingBoxes
                image={image}
                detections={detections}
                alt={`Evidence for ${hazard.hazardType}`}
              />
            )
          ) : (
            <p className="muted">The linked media is no longer available.</p>
          )}
          <p className="image-meta">
            Model: {hazard.modelVersion || image?.modelVersion || 'ppe_v1.pt'}
            {isVideo && hazard.firstSeenSec != null
              ? ` · first seen ${hazard.firstSeenSec}s · ${hazard.framesSeen || 0}/${hazard.sampleFrames || 0} sampled frames`
              : ''}{' '}
            · media record {image?._id || '—'}
          </p>
        </div>

        <div className="detail-side">
          <div className="panel">
            <h3 className="panel-title">Risk assessment</h3>
            <div className="factor-grid">
              <div>
                <span className="factor-label">Severity</span>
                <strong data-testid="detail-severity">{hazard.severity}</strong>
              </div>
              <div>
                <span className="factor-label">Likelihood</span>
                <strong data-testid="detail-likelihood">{hazard.likelihood}</strong>
              </div>
              <div>
                <span className="factor-label">Risk score</span>
                <strong>{hazard.riskScore}/25</strong>
              </div>
              <div>
                <span className="factor-label">Risk level</span>
                <RiskBadge level={hazard.riskLevel} />
              </div>
            </div>
            <p className="hazard-description">{hazard.description}</p>
            <p className="hazard-recommendation">
              <Icon name="arrowRight" size={14} /> {hazard.recommendation}
            </p>
            <div className="rationale">
              <div>
                <strong>Rationale</strong>
                <span className="mono">{hazard.rationale?.rule}</span>
              </div>
              <p>{hazard.rationale?.note}</p>
              <p className="muted">
                Base S{hazard.rationale?.baseSeverity} × L{hazard.rationale?.baseLikelihood} ·
                confidence modifier +{hazard.rationale?.confidenceModifier} · rules{' '}
                {hazard.rationale?.ruleVersion}
              </p>
            </div>
          </div>

          <div className="panel">
            <h3 className="panel-title">Detection evidence</h3>
            <dl className="detail-list">
              <div>
                <dt>Detected class</dt>
                <dd className="mono">{hazard.className || '—'}</dd>
              </div>
              <div>
                <dt>Detection confidence</dt>
                <dd data-testid="detail-confidence">
                  {(Number(hazard.detectionConfidence) * 100).toFixed(1)}%
                </dd>
              </div>
              <div>
                <dt>Bounding box</dt>
                <dd className="mono">
                  [{hazard.boundingBox?.x1}, {hazard.boundingBox?.y1},{' '}
                  {hazard.boundingBox?.x2}, {hazard.boundingBox?.y2}]
                </dd>
              </div>
              <div>
                <dt>Category</dt>
                <dd>{hazard.category}</dd>
              </div>
            </dl>
            <p className="panel-note">
              Raw perception from the detection model. Confidence is model certainty, not risk.
            </p>
          </div>

          <div className="panel">
            <h3 className="panel-title">Review workflow</h3>
            <form className="status-form" onSubmit={saveStatus}>
              <label>
                <span>Status</span>
                <select value={status} onChange={(event) => setStatus(event.target.value)}>
                  {STATUSES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Reviewed by</span>
                <input
                  value={reviewedBy}
                  onChange={(event) => setReviewedBy(event.target.value)}
                  placeholder="Enter reviewer name"
                  maxLength={120}
                />
              </label>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Update Status'}
              </button>
            </form>
            {hazard.reviewedAt ? (
              <p className="muted">
                Last reviewed {new Date(hazard.reviewedAt).toLocaleString()}
                {hazard.reviewedBy ? ` by ${hazard.reviewedBy}` : ''}.
              </p>
            ) : (
              <p className="muted">Not reviewed yet.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
