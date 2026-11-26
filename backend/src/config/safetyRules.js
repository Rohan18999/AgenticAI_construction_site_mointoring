/** Shared PPE / safety policy definitions used by the agent, API and models. */

export const PPE_RULES = [
  { item: 'helmet', missingClass: 'no_helmet', label: 'Safety Helmet', severity: 'Critical' },
  { item: 'vest', missingClass: 'no_vest', label: 'Safety Vest', severity: 'High' },
  { item: 'gloves', missingClass: 'no_gloves', label: 'Safety Gloves', severity: 'High' },
  { item: 'boots', missingClass: 'no_boots', label: 'Safety Boots', severity: 'High' },
  { item: 'goggles', missingClass: 'no_goggle', label: 'Safety Goggles', severity: 'Medium' },
];

export const PPE_ITEMS = PPE_RULES.map((rule) => rule.item);
export const DEFAULT_REQUIRED_PPE = [...PPE_ITEMS];

/** Minimum confidence for an explicit `no_*` detection to become a violation. */
export const DEFAULT_VIOLATION_CONFIDENCE = 0.5;
/** Minimum confidence for a positive PPE detection to count as compliant. */
export const DEFAULT_POSITIVE_CONFIDENCE = 0.35;

export const SEVERITY_RANK = { Low: 1, Medium: 2, High: 3, Critical: 4 };
const SEVERITY_ORDER = ['Low', 'Medium', 'High', 'Critical'];

export function highestSeverity(violations) {
  return violations.reduce(
    (highest, violation) =>
      (SEVERITY_RANK[violation.severity] || 0) > (SEVERITY_RANK[highest] || 0)
        ? violation.severity
        : highest,
    'Low',
  );
}

/** Raise a severity step by step without exceeding Critical. */
export function escalateSeverity(severity, steps = 1) {
  const current = SEVERITY_RANK[severity] || 1;
  const next = Math.min(SEVERITY_ORDER.length, current + Math.max(0, steps));
  return SEVERITY_ORDER[next - 1];
}

/** Normalise arbitrary input into a valid PPE item list (empty -> defaults). */
export function normaliseRequiredPpe(input) {
  if (!Array.isArray(input)) return [...DEFAULT_REQUIRED_PPE];
  const set = new Set(
    input
      .map((item) => String(item ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_'))
      .filter((item) => PPE_ITEMS.includes(item)),
  );
  return set.size ? [...set] : [...DEFAULT_REQUIRED_PPE];
}
