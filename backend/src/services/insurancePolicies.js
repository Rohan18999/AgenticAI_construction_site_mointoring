import InsurancePolicy from '../models/InsurancePolicy.js';

/**
 * Policy status labels shared by the API and the dashboard.
 *
 * Dates on a policy are date-only values, so comparison is done on the UTC
 * calendar day rather than the server's local midnight.
 */
const STATUS_RANK = { Active: 0, Upcoming: 1, Expired: 2, Missing: 3 };

function dateKey(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function timeValue(value) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

export function policyStatus(policy, now = new Date()) {
  if (!policy) return 'Missing';
  const today = dateKey(now);
  const validFrom = dateKey(policy.validFrom);
  const validTo = dateKey(policy.validTo);
  if (validTo && validTo < today) return 'Expired';
  if (validFrom && validFrom > today) return 'Upcoming';
  return 'Active';
}

export function decoratePolicy(policy, now = new Date()) {
  if (!policy) return null;
  return { ...policy, status: policyStatus(policy, now) };
}

export function decoratePolicies(policies = [], now = new Date()) {
  return policies.map((policy) => decoratePolicy(policy, now));
}

/**
 * Select the policy the Insurance Agent should treat as current cover.
 *
 * The rule is deterministic and needs no manual "primary" flag:
 *   1. an Active policy with the latest expiry date;
 *   2. otherwise an Upcoming policy with the earliest start date;
 *   3. otherwise the most recently expired policy.
 */
export function selectPrimaryPolicy(policies = [], now = new Date()) {
  if (!policies.length) return null;

  const active = [];
  const upcoming = [];
  const other = [];
  policies.forEach((policy) => {
    const status = policyStatus(policy, now);
    if (status === 'Active') active.push(policy);
    else if (status === 'Upcoming') upcoming.push(policy);
    else other.push(policy);
  });

  if (active.length) {
    active.sort(
      (a, b) =>
        timeValue(b.validTo) - timeValue(a.validTo) ||
        timeValue(b.updatedAt) - timeValue(a.updatedAt),
    );
    return active[0];
  }
  if (upcoming.length) {
    upcoming.sort(
      (a, b) =>
        timeValue(a.validFrom) - timeValue(b.validFrom) ||
        timeValue(b.updatedAt) - timeValue(a.updatedAt),
    );
    return upcoming[0];
  }
  other.sort(
    (a, b) =>
      timeValue(b.validTo) - timeValue(a.validTo) ||
      timeValue(b.updatedAt) - timeValue(a.updatedAt),
  );
  return other[0];
}

/** Display order: the assessment policy first, then active, upcoming and expired. */
export function orderPolicies(policies = [], primaryId = null) {
  const primary = primaryId ? String(primaryId) : '';
  return [...policies].sort((a, b) => {
    const aPrimary = String(a._id) === primary;
    const bPrimary = String(b._id) === primary;
    if (aPrimary !== bPrimary) return aPrimary ? -1 : 1;
    const rank =
      (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
    if (rank !== 0) return rank;
    return (
      timeValue(b.validTo) - timeValue(a.validTo) ||
      timeValue(b.updatedAt) - timeValue(a.updatedAt)
    );
  });
}

export async function loadSitePolicies(siteId, now = new Date()) {
  const policies = await InsurancePolicy.find({ siteId })
    .sort({ validTo: -1, updatedAt: -1 })
    .lean();
  return decoratePolicies(policies, now);
}
