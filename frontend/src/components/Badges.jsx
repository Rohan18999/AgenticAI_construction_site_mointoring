export function RiskBadge({ level }) {
  const value = level || 'Unknown';
  return (
    <span className={`badge risk-${String(value).toLowerCase()}`}>
      <span className="badge-dot" aria-hidden="true" />
      {value}
    </span>
  );
}

export function StatusBadge({ status }) {
  const key = String(status || 'unknown').toLowerCase().replace(/\s+/g, '-');
  return (
    <span className={`badge status-${key}`}>
      <span className="badge-dot" aria-hidden="true" />
      {status || 'Unknown'}
    </span>
  );
}

export function CategoryBadge({ category }) {
  return <span className="badge category">{category || 'unknown'}</span>;
}

export function MediaBadge({ mediaType }) {
  return (
    <span className={`badge media-${mediaType || 'image'}`}>
      {mediaType === 'video' ? 'Video' : 'Image'}
    </span>
  );
}

export default RiskBadge;
