import { interpret } from '../engine/hazardInterpreter.js';
import { RULES_VERSION } from '../config/riskRules.js';

/**
 * The Site Risk Agent.
 *
 * Milestone 1 implementation is deterministic and rule-based (no LLM, no
 * LangGraph). The `run()` signature is intentionally stable so a later
 * milestone can replace the internals without touching callers.
 */
export function run({ detections = [], imageMeta = {} } = {}, context = {}) {
  const { hazards, summary } = interpret(detections, imageMeta);

  const enriched = hazards.map((hazard) => ({
    ...hazard,
    siteId: context.siteId,
    imageId: context.imageId,
    zone: context.zone || 'Site-wide',
    modelVersion: context.modelVersion || '',
    status: 'Open',
  }));

  return {
    hazards: enriched,
    summary: {
      ...summary,
      rulesVersion: RULES_VERSION,
      siteId: context.siteId ?? null,
      imageId: context.imageId ?? null,
      hazardCount: enriched.length,
      byRiskLevel: enriched.reduce((acc, hazard) => {
        acc[hazard.riskLevel] = (acc[hazard.riskLevel] || 0) + 1;
        return acc;
      }, {}),
    },
  };
}

export default { run };
