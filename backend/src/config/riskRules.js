/**
 * Static, configurable risk knowledge base for Milestones 1–2.
 *
 * The AI service only reports *perception* ("this region looks like a
 * no_helmet, 0.91"). Everything in this file is *judgement*: it turns a
 * detection into a severity, a likelihood and a human-readable rationale.
 *
 * Severity  = how bad the consequence is if the hazard materialises (1-5)
 * Likelihood = how likely exposure is, given the evidence (1-5)
 * Risk Score = Severity x Likelihood (1-25)
 */

export const RULES_VERSION = 'm1-rules-v2';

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
 * Class rules keyed by the exact class names produced by the detection
 * models (lookups are case-insensitive at interpretation time).
 *
 * Positive PPE classes (helmet, gloves, vest, boots, goggles) and the
 * `forklift` class deliberately have no rule here. They are recorded as
 * detections but do not become hazards on their own.
 */
export const classRules = {
  /* ------------------------------------------------------------- PPE */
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

  /* ------------------------------------------------------ electrical */
  exposed_wires: {
    hazardType: 'Exposed Electrical Wiring',
    category: 'electrical',
    severity: 5,
    likelihood: 4,
    description:
      'Exposed, damaged or uninsulated wiring is visible. Contact or arcing can cause electrocution, burns or fire.',
    recommendation:
      'Isolate the circuit at the source, barricade the area, and have a licensed electrician make the connection safe before work resumes.',
  },
  tangled_cables: {
    hazardType: 'Tangled Cables / Loose Cable Runs',
    category: 'electrical',
    severity: 3,
    likelihood: 4,
    description:
      'A disordered pile or coil of cables is visible. The tangle creates trip and snag exposure, can pull equipment over, and hides damaged insulation.',
    recommendation:
      'Uncoil and route cables clear of walkways, support them off the ground, and inspect the run for damaged insulation before reuse.',
  },
  exposed_panel_wiring: {
    hazardType: 'Open Electrical Panel / Exposed Panel Wiring',
    category: 'electrical',
    severity: 5,
    likelihood: 4,
    description:
      'An electrical panel or distribution board is open or damaged, exposing energised conductors, busbars or terminals to contact.',
    recommendation:
      'Barricade the panel, restrict access to authorised persons, and have a licensed electrician isolate and re-secure the enclosure.',
  },

  /* ----------------------------------------------------- environment */
  water_ponding: {
    hazardType: 'Standing Water / Water Ponding',
    category: 'environment',
    severity: 4,
    likelihood: 4,
    description:
      'Standing water is visible on the work surface. It creates slip, drowning and electrical-contact exposure, and can hide unstable ground.',
    recommendation:
      'Pump or drain the area, mark the boundary, and verify that no electrical equipment or cabling is energised near the water.',
  },
  damped_surface: {
    hazardType: 'Damp / Slippery Surface',
    category: 'environment',
    severity: 3,
    likelihood: 4,
    description:
      'The walking or working surface appears damp, increasing the risk of slips, trips and falls.',
    recommendation:
      'Remove the moisture, apply an anti-slip measure, and restrict access until the surface is safe.',
  },
  debris: {
    hazardType: 'Debris Accumulation',
    category: 'housekeeping',
    severity: 3,
    likelihood: 4,
    description:
      'Construction debris is present in the work area, creating trip, fall and struck-by exposure and blocking access routes.',
    recommendation:
      'Clear the debris to a designated waste area and maintain clear pedestrian and emergency access routes.',
  },
  segregated_material: {
    hazardType: 'Unsecured / Segregated Material',
    category: 'housekeeping',
    severity: 2,
    likelihood: 4,
    description:
      'Material appears stored or segregated without adequate securing, creating obstruction or material-handling exposure.',
    recommendation:
      'Store material in the designated laydown area, stack it securely and keep access routes clear.',
  },

  /* -------------------------------------------------------- structural */
  incomplete_finishes: {
    hazardType: 'Incomplete Finishes / Open Edge',
    category: 'structural',
    severity: 4,
    likelihood: 3,
    description:
      'An incomplete construction finish is visible, which may indicate an unprotected edge, opening or fall exposure.',
    recommendation:
      'Install edge protection or covers, barricade the opening and verify the area before allowing access.',
  },
  rusted_steel: {
    hazardType: 'Rusted Structural Steel',
    category: 'structural',
    severity: 3,
    likelihood: 3,
    description:
      'Corroded steel is visible, which can reduce the capacity of temporary works or structural members.',
    recommendation:
      'Have the member assessed by a competent person, remove or replace compromised steel and record the inspection.',
  },
  exposed_rebar: {
    hazardType: 'Exposed Rebar / Impalement Hazard',
    category: 'structural',
    severity: 4,
    likelihood: 4,
    description:
      'Unprotected rebar is visible at working height, creating an impalement and laceration hazard.',
    recommendation:
      'Fit rebar caps or protective covers, barricade the area and brief workers on the impalement hazard.',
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

/** Every category the rule engine can emit (used by UI filters). */
export const hazardCategories = ['ppe', 'equipment', 'electrical', 'environment', 'housekeeping', 'structural'];

export default {
  RULES_VERSION,
  RISK_BANDS,
  confidenceModifier,
  classRules,
  proximityRule,
  personClasses,
  machineryClasses,
  hazardCategories,
};
