export function RiskBadge({ level }) {
  const value = level || 'Unknown';
  return <span className={`badge risk-${String(value).toLowerCase()}`}>{value}</span>;
}

export function StatusBadge({ status }) {
  const key = String(status || 'unknown').toLowerCase().replace(/\s+/g, '-');
  return <span className={`badge status-${key}`}>{status || 'Unknown'}</span>;
}

export function CategoryBadge({ category }) {
  return <span className="badge category">{category || 'unknown'}</span>;
}

export default RiskBadge;
