export default function StatCard({ value, label, hint, tone = 'default', testId }) {
  return (
    <div className={`stat-card tone-${tone}`} data-testid={testId}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}
