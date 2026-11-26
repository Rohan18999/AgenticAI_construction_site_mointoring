import { Link } from 'react-router-dom';
import { RiskBadge, StatusBadge } from './Badges.jsx';

export default function HazardRecordCard({ hazard }) {
  if (!hazard) return null;
  return (
    <article className="hazard-record" data-testid="hazard-record">
      <div className="hazard-record-head">
        <div>
          <span className="hazard-record-title">{hazard.hazardType}</span>{' '}
          <span className="hazard-category">({hazard.category})</span>
        </div>
        <div className="hazard-record-badges">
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
      <p className="hazard-description">{hazard.description}</p>
      <p className="hazard-recommendation">→ {hazard.recommendation}</p>
      <div className="hazard-meta">
        detection confidence {(Number(hazard.detectionConfidence) * 100).toFixed(1)}%
        {hazard.rationale?.note ? <> · {hazard.rationale.note}</> : null}
        {hazard._id ? (
          <>
            {' · '}
            <Link to={`/hazards/${hazard._id}`} className="teal-link">
              open details
            </Link>
          </>
        ) : null}
      </div>
    </article>
  );
}
