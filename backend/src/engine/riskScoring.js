import { RISK_BANDS } from '../config/riskRules.js';

export function clampFactor(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(5, Math.max(1, Math.round(n)));
}

export function riskLevelFor(score) {
  const band = RISK_BANDS.find((item) => score >= item.min && score <= item.max);
  return band ? band.level : 'Critical';
}

/**
 * Risk = Severity x Likelihood. Both factors are integers 1..5.
 * Returns the product plus the banded level.
 */
export function computeRisk(severity, likelihood) {
  const s = clampFactor(severity);
  const l = clampFactor(likelihood);
  const riskScore = s * l;
  return {
    severity: s,
    likelihood: l,
    riskScore,
    riskLevel: riskLevelFor(riskScore),
  };
}

/** Apply a bounded delta to a likelihood factor (confidence modifier). */
export function adjustLikelihood(likelihood, delta) {
  return clampFactor(Number(likelihood) + Number(delta));
}

export default { computeRisk, riskLevelFor, clampFactor, adjustLikelihood };
