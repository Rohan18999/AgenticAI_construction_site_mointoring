import { Link } from 'react-router-dom';
import { RiskBadge, StatusBadge, CategoryBadge } from './Badges.jsx';
import Icon from './Icon.jsx';

function timing(hazard) {
  if (hazard.framesSeen == null) return null;
  return `Seen in ${hazard.framesSeen}/${hazard.sampleFrames ?? '?'} sampled frames`;
}

export default function HazardRecordCard({ hazard }) {
  if (!hazard) return null;
  return (
    <article className="hazard-record" data-testid="hazard-record">
      <div className="hazard-record-head">
        <div className="hazard-record-title-wrap">
          <span className="hazard-record-title">{hazard.hazardType}</span>
          <CategoryBadge category={hazard.category} />
        </div>
        <div className="hazard-record-badges">
          <StatusBadge status={hazard.status} />
          <RiskBadge level={hazard.riskLevel} />
        </div>
      </div>

      <div className="hazard-score-line">
        <span className="score-factors">
          S{hazard.severity} × L{hazard.likelihood}
        </span>
        <span className="score-pill">{hazard.riskScore}/25</span>
      </div>

      <p className="hazard-description">{hazard.description}</p>
      <p className="hazard-recommendation">
        <Icon name="arrowRight" size={14} /> {hazard.recommendation}
      </p>
      <div className="hazard-meta">
        <span>Detection confidence {(Number(hazard.detectionConfidence) * 100).toFixed(1)}%</span>
        {timing(hazard) ? <span>{timing(hazard)}</span> : null}
        {hazard._id ? (
          <Link to={`/hazards/${hazard._id}`} className="text-link">
            Open details
          </Link>
        ) : null}
      </div>
    </article>
  );
}
