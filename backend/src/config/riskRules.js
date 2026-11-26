/**
 * Static, configurable risk knowledge base for Milestone 1.
 *
 * The AI service only reports *perception* ("this region looks like a
 * no_helmet, 0.91"). Everything in this file is *judgement*: it turns a
 * detection into a severity, a likelihood and a human-readable rationale.
 *
 * Severity  = how bad the consequence is if the hazard materialises (1-5)
 * Likelihood = how likely exposure is, given the evidence (1-5)
 * Risk Score = Severity x Likelihood (1-25)
 */

export const RULES_VERSION = 'm1-rules-v1';

export const RISK_BANDS = [
  { level: 'Low', min: 1, max: 4 },
  { level: 'Medium', min: 5, max: 9 },
  { level: 'High', min: 10, max: 16 },
  { level: 'Critical', min: 17, max: 25 },
];

/** Confidence can only nudge likelihood, never replace severity. */
export const confidenceModifier = {
  highThreshold: 0.8,
  highIncrement: 1,
};

/**
 * Class rules keyed by the exact class names produced by ppe_v1.pt
 * (lookups are case-insensitive at interpretation time).
 *
 * Positive PPE classes (helmet, gloves, vest, boots, goggles) and the
 * `forklift` class deliberately have no rule here. They are recorded as
 * detections but do not become hazards on their own.
 */
export const classRules = {
  no_helmet: {
    hazardType: 'Missing Helmet',
    category: 'ppe',
    severity: 4,
    likelihood: 4,
    description:
      'Worker appears to be without a protective helmet in an active construction zone.',
    recommendation:
      'Stop work in the immediate area, issue a compliant hard hat and re-brief the worker on head-protection requirements.',
  },
  no_vest: {
    hazardType: 'Missing High-Visibility Vest',
    category: 'ppe',
    severity: 4,
    likelihood: 3,
    description:
      'Worker appears to be without a high-visibility vest, reducing visibility to plant operators and nearby workers.',
    recommendation:
      'Provide and require a compliant high-visibility vest before the worker re-enters the operating area.',
  },
  no_gloves: {
    hazardType: 'Missing Hand Protection',
    category: 'ppe',
    severity: 3,
    likelihood: 3,
    description:
      'Worker appears to be handling material without protective gloves.',
    recommendation:
      'Issue task-appropriate gloves and verify hand-protection compliance at the workface.',
  },
  no_boots: {
    hazardType: 'Missing Safety Footwear',
    category: 'ppe',
    severity: 3,
    likelihood: 3,
    description:
      'Worker appears to be without safety footwear in a site environment with foot-injury exposure.',
    recommendation:
      'Require certified safety boots before allowing access to the work area.',
  },
  no_goggle: {
    hazardType: 'Missing Eye Protection',
    category: 'ppe',
    severity: 3,
    likelihood: 3,
    description:
      'Worker appears to be without eye protection where flying particles or dust may be present.',
    recommendation:
      'Issue safety goggles and reinforce eye-protection requirements for the task.',
  },
};

/**
 * Image-space proximity rule. A forklift on its own is NOT a hazard.
 * A hazard is generated only when a Person detection is:
 *   - inside the forklift bbox expanded by 10% of its diagonal, OR
 *   - whose centre is within 12% of the image diagonal from the forklift centre.
 *
 * This is an approximate image-based indicator, never a physical distance.
 */
export const proximityRule = {
  hazardType: 'Worker in Machinery Proximity Zone',
  category: 'equipment',
  severity: 5,
  likelihood: 4,
  marginRatio: 0.1,
  centerGapRatio: 0.12,
  description:
    'Potential work-zone risk: worker appears near active machinery (approximate image-based indicator, not a physical distance measurement).',
  recommendation:
    'Separate pedestrian traffic from machinery movement; verify segregation and spotter coverage.',
  rationaleNote:
    'approximate image-space indicator between machinery and worker boxes; not a real-world distance claim',
};

/** Classes the interpreter understands as "person" (model uses `Person`). */
export const personClasses = ['person'];

/** Classes treated as heavy machinery for the proximity check. */
export const machineryClasses = ['forklift'];

export default {
  RULES_VERSION,
  RISK_BANDS,
  confidenceModifier,
  classRules,
  proximityRule,
  personClasses,
  machineryClasses,
};
