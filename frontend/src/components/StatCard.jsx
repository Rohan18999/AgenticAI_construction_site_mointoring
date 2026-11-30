import Icon from './Icon.jsx';

const ICONS = {
  sites: 'building',
  images: 'camera',
  hazards: 'alert',
  open: 'activity',
  critical: 'bolt',
  compliance: 'shield',
  alerts: 'alert',
};

export default function StatCard({
  value,
  label,
  hint,
  tone = 'default',
  testId,
  icon,
}) {
  const iconName = icon || ICONS[testId?.replace('stat-', '')] || 'dot';
  return (
    <div className={`stat-card tone-${tone}`} data-testid={testId}>
      <div className="stat-top">
        <span className="stat-icon" aria-hidden="true">
          <Icon name={iconName} size={17} />
        </span>
        <span className="stat-label">{label}</span>
      </div>
      <div className="stat-value">{value}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}
