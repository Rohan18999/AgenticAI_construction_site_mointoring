/**
 * Milestone 3 compliance knowledge base.
 *
 * Each rule answers one question: *does the evidence on file satisfy this
 * requirement?* The rules are deterministic and explainable; no LLM is
 * involved. Every result carries the source records that produced it.
 *
 * Status semantics
 * ----------------
 * Compliant       Evidence shows the requirement is met, OR no matching
 *                 open hazard exists in fresh monitoring evidence.
 * Non-compliant   At least one unresolved record contradicts the requirement.
 * Pending         The requirement applies but the available evidence is not
 *                 sufficient to decide (for example, no worker observations).
 * Not applicable  The requirement cannot apply to this site's recorded
 *                 activity (for example, incident documentation with no
 *                 incidents).
 *
 * Important limitation: a "Compliant" result based only on the absence of a
 * detection is labelled `evidenceBasis: 'monitoring'`. It is a monitoring
 * indicator, not a substitute for a formal statutory inspection.
 */

export const COMPLIANCE_RULES_VERSION = 'm3-compliance-rules-v1';

export const COMPLIANCE_CATEGORIES = [
  { key: 'safety', label: 'Safety standards' },
  { key: 'building', label: 'Building codes' },
  { key: 'environmental', label: 'Environmental regulations' },
  { key: 'insurance', label: 'Insurance requirements' },
];

export const COMPLIANCE_CATEGORY_KEYS = COMPLIANCE_CATEGORIES.map((item) => item.key);

/** Detections below this confidence are not used as compliance evidence. */
export const EVIDENCE_MIN_CONFIDENCE = 0.35;
/** Rolling window for hazards, observations, alerts and incidents. */
export const EVIDENCE_WINDOW_DAYS = 180;
/** A site is considered "monitored" when media was analysed this recently. */
export const MONITORING_FRESHNESS_DAYS = 30;
/** Incidents older than this are kept in history but not scored as recent. */
export const RECENT_INCIDENT_DAYS = 90;

export const OPEN_HAZARD_STATUSES = ['Open', 'Acknowledged', 'In Progress'];
export const OPEN_INCIDENT_STATUSES = ['Open', 'Under Review'];

const DAY_MS = 24 * 60 * 60 * 1000;

export function daysBetween(earlier, later) {
  if (!earlier || !later) return null;
  return Math.floor((new Date(later).getTime() - new Date(earlier).getTime()) / DAY_MS);
}

export function hazardEvidence(hazard) {
  return {
    type: 'hazard',
    refId: String(hazard._id),
    label: hazard.hazardType,
    detail: `${hazard.riskLevel} risk · ${Math.round((hazard.detectionConfidence || 0) * 100)}% detection confidence · ${hazard.status}`,
    occurredAt: hazard.detectedAt || hazard.createdAt || null,
    path: `/hazards/${hazard._id}`,
  };
}

export function alertEvidence(alert) {
  return {
    type: 'safety_alert',
    refId: String(alert._id),
    label: alert.title || `${alert.ppeType || 'PPE'} violation`,
    detail: `${alert.severity} severity · ${alert.status} · ${alert.occurrences || 1} occurrence(s)`,
    occurredAt: alert.lastSeenAt || alert.createdAt || null,
    path: '/safety',
  };
}

function assessmentEvidence(assessment) {
  const missing = (assessment.missingItems || []).join(', ');
  return {
    type: 'safety_assessment',
    refId: String(assessment._id),
    label: assessment.workerCode
      ? `Worker ${assessment.workerCode}`
      : `Worker observation ${Number(assessment.observationIndex) + 1}`,
    detail: missing
      ? `Missing PPE: ${missing} · ${assessment.severity} severity`
      : `Verified PPE: ${(assessment.compliantItems || []).join(', ') || 'none recorded'}`,
    occurredAt: assessment.createdAt || null,
    path: '/safety',
  };
}

export function incidentEvidence(incident) {
  return {
    type: 'incident',
    refId: String(incident._id),
    label: incident.incidentType,
    detail: `${incident.severity} severity · ${incident.status} · reported by ${incident.reportedBy || 'not recorded'}`,
    occurredAt: incident.occurredAt || incident.createdAt || null,
    path: '/compliance',
  };
}

function monitoringEvidence(context) {
  return {
    type: 'monitoring',
    refId: '',
    label: 'Analysed site media',
    detail: `Most recent analysed media: ${new Date(context.lastMediaAt).toISOString().slice(0, 10)}`,
    occurredAt: context.lastMediaAt,
    path: '/monitoring',
  };
}

function uniqueEvidence(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item.type}:${item.refId}:${item.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function freshMonitoring(context) {
  const age = daysBetween(context.lastMediaAt, context.now);
  return age != null && age <= MONITORING_FRESHNESS_DAYS;
}

function hazardRule({
  key,
  name,
  category,
  regulation,
  requirement,
  evidenceNeeded,
  weight,
  classes = [],
  categories = [],
  violationNoun,
  recommendation,
}) {
  return {
    key,
    name,
    category,
    regulation,
    requirement,
    evidenceNeeded,
    weight,
    evaluate(context) {
      const matches = context.hazards.filter(
        (hazard) =>
          classes.includes(hazard.className) || categories.includes(hazard.category),
      );
      const open = matches.filter((hazard) => OPEN_HAZARD_STATUSES.includes(hazard.status));
      const resolved = matches.filter((hazard) => hazard.status === 'Resolved');

      if (open.length) {
        const criticalHigh = open.filter((hazard) =>
          ['Critical', 'High'].includes(hazard.riskLevel),
        ).length;
        return {
          status: 'Non-compliant',
          evidenceBasis: 'record',
          evidence: open.slice(0, 8).map(hazardEvidence),
          finding: `${open.length} unresolved ${violationNoun} record(s) were found, ${criticalHigh} of them High or Critical.`,
          violation: `${open.length} open ${violationNoun} record(s) contradict this requirement.`,
          recommendation,
        };
      }

      if (resolved.length) {
        return {
          status: 'Compliant',
          evidenceBasis: 'record',
          evidence: resolved.slice(0, 5).map(hazardEvidence),
          finding: `${resolved.length} matching hazard record(s) are marked Resolved; no open record remains.`,
          violation: '',
          recommendation: '',
        };
      }

      if (freshMonitoring(context)) {
        return {
          status: 'Compliant',
          evidenceBasis: 'monitoring',
          evidence: [monitoringEvidence(context)],
          finding:
            'No matching hazard was detected in the current monitoring window. This is a detection-based indicator, not a formal inspection.',
          violation: '',
          recommendation: '',
        };
      }

      return {
        status: 'Pending',
        evidenceBasis: 'none',
        evidence: [],
        finding:
          'No fresh analysed media or resolved record is available, so the requirement cannot be verified.',
        violation: '',
        recommendation:
          'Upload and analyse current site media so the requirement can be assessed.',
      };
    },
  };
}

function ppeRule({ key, name, item, regulation, requirement, weight, recommendation }) {
  return {
    key,
    name,
    category: 'safety',
    regulation,
    requirement,
    evidenceNeeded: `At least one PPE observation for "${item}", or an explicit missing-${item} alert.`,
    weight,
    evaluate(context) {
      const openAlerts = context.openPpeAlerts.filter((alert) => alert.ppeType === item);
      const missingObservations = context.assessments.filter(
        (assessment) =>
          (assessment.missingItems || []).includes(item) ||
          (assessment.violations || []).some((violation) => violation.ppeType === item),
      );
      const verified = context.assessments.filter(
        (assessment) =>
          (assessment.compliantItems || []).includes(item) &&
          !(assessment.missingItems || []).includes(item),
      );

      if (openAlerts.length || missingObservations.length) {
        return {
          status: 'Non-compliant',
          evidenceBasis: 'record',
          evidence: uniqueEvidence([
            ...openAlerts.slice(0, 5).map(alertEvidence),
            ...missingObservations.slice(0, 5).map(assessmentEvidence),
          ]),
          finding: `${openAlerts.length} unresolved alert(s) and ${missingObservations.length} worker observation(s) record missing ${item} protection.`,
          violation: `Workers were observed without required ${item} protection.`,
          recommendation,
        };
      }

      if (verified.length) {
        return {
          status: 'Compliant',
          evidenceBasis: 'record',
          evidence: verified.slice(0, 5).map(assessmentEvidence),
          finding: `${verified.length} worker observation(s) verified ${item} protection with no unresolved violation.`,
          violation: '',
          recommendation: '',
        };
      }

      return {
        status: 'Pending',
        evidenceBasis: 'none',
        evidence: [],
        finding: `No worker observation has verified ${item} protection yet.`,
        violation: '',
        recommendation:
          'Upload a clear worker image so the Safety Agent can verify this item, or record an inspection result.',
      };
    },
  };
}

export const COMPLIANCE_RULES = [
  /* ------------------------------------------------------- safety standards */
  ppeRule({
    key: 'head_protection',
    name: 'Head protection for exposed workers',
    item: 'helmet',
    regulation: 'OSHA 29 CFR 1926.100',
    requirement:
      'Employees working in areas where there is a possible danger of head injury must wear protective helmets.',
    weight: 3,
    recommendation:
      'Stop work in the affected area, issue compliant hard hats and re-brief the crew on head protection.',
  }),
  ppeRule({
    key: 'high_visibility',
    name: 'High-visibility apparel',
    item: 'vest',
    regulation: 'OSHA 29 CFR 1926.95 / site traffic policy',
    requirement:
      'Workers exposed to site traffic or plant movement must wear high-visibility apparel.',
    weight: 2,
    recommendation:
      'Issue compliant high-visibility vests and verify segregation from plant movements.',
  }),
  ppeRule({
    key: 'eye_protection',
    name: 'Eye and face protection',
    item: 'goggles',
    regulation: 'OSHA 29 CFR 1926.102',
    requirement:
      'Eye protection must be worn where flying particles, dust or hazardous light exposure is present.',
    weight: 2,
    recommendation:
      'Issue safety goggles for the task and reinforce eye-protection requirements at the workface.',
  }),
  ppeRule({
    key: 'hand_protection',
    name: 'Hand protection',
    item: 'gloves',
    regulation: 'OSHA 29 CFR 1926.138',
    requirement:
      'Appropriate hand protection must be used where workers handle hazardous materials or rough edges.',
    weight: 2,
    recommendation:
      'Issue task-appropriate gloves and verify hand protection at the workface.',
  }),
  ppeRule({
    key: 'foot_protection',
    name: 'Foot protection',
    item: 'boots',
    regulation: 'OSHA 29 CFR 1926.96',
    requirement:
      'Safety footwear must be worn where foot injuries from falling or rolling objects are possible.',
    weight: 2,
    recommendation:
      'Require certified safety boots before allowing access to the work area.',
  }),
  hazardRule({
    key: 'electrical_safety',
    name: 'Electrical hazard control',
    category: 'safety',
    regulation: 'OSHA 29 CFR 1926.400 series',
    requirement:
      'Exposed or damaged electrical conductors must be de-energised, guarded or isolated from worker contact.',
    evidenceNeeded:
      'No unresolved exposed-wiring or open-panel hazard in current monitoring evidence.',
    weight: 3,
    classes: ['exposed_wires', 'exposed_panel_wiring'],
    violationNoun: 'exposed electrical',
    recommendation:
      'Isolate the circuit at the source, barricade the area and have a licensed electrician make it safe.',
  }),
  hazardRule({
    key: 'housekeeping',
    name: 'Housekeeping and clear access',
    category: 'safety',
    regulation: 'OSHA 29 CFR 1926.25',
    requirement:
      'Work areas must be kept clear of debris, loose material and cable runs that create trip or obstruction hazards.',
    evidenceNeeded:
      'No unresolved debris, unsecured material or tangled-cable hazard in current evidence.',
    weight: 2,
    classes: ['debris', 'segregated_material', 'tangled_cables'],
    violationNoun: 'housekeeping',
    recommendation:
      'Clear debris to the designated waste area, route cables clear of walkways and keep access routes open.',
  }),
  hazardRule({
    key: 'fall_and_impalement',
    name: 'Fall and impalement protection',
    category: 'safety',
    regulation: 'OSHA 29 CFR 1926.501 / 1926.701(b)',
    requirement:
      'Open edges, openings and unprotected rebar at working height must be guarded or covered.',
    evidenceNeeded:
      'No unresolved open-edge or exposed-rebar hazard in current evidence.',
    weight: 3,
    classes: ['incomplete_finishes', 'exposed_rebar'],
    violationNoun: 'fall/impalement',
    recommendation:
      'Install edge protection or covers, cap exposed rebar and barricade the area before access.',
  }),
  {
    key: 'incident_reporting',
    name: 'Incident recording and closure',
    category: 'safety',
    regulation: 'OSHA 29 CFR 1904 recordkeeping / site HSE procedure',
    requirement:
      'Recorded incidents must be investigated and closed with corrective action documented.',
    evidenceNeeded: 'The incident register for this site.',
    weight: 3,
    evaluate(context) {
      if (!context.incidents.length) {
        return {
          status: 'Not applicable',
          evidenceBasis: 'none',
          evidence: [],
          finding: 'No incident has been recorded in the evidence window.',
          violation: '',
          recommendation: '',
        };
      }
      const open = context.incidents.filter((incident) =>
        OPEN_INCIDENT_STATUSES.includes(incident.status),
      );
      if (open.length) {
        return {
          status: 'Non-compliant',
          evidenceBasis: 'record',
          evidence: open.slice(0, 8).map(incidentEvidence),
          finding: `${open.length} of ${context.incidents.length} incident(s) remain open or under review.`,
          violation: `${open.length} incident(s) have no documented closure.`,
          recommendation:
            'Complete the investigation, record corrective actions and close each incident.',
        };
      }
      return {
        status: 'Compliant',
        evidenceBasis: 'record',
        evidence: context.incidents.slice(0, 5).map(incidentEvidence),
        finding: `All ${context.incidents.length} recorded incident(s) are closed.`,
        violation: '',
        recommendation: '',
      };
    },
  },
  {
    key: 'monitoring_inspection',
    name: 'Current site inspection evidence',
    category: 'safety',
    regulation: 'Site HSE inspection procedure',
    requirement:
      'The site must have current analysed monitoring evidence within the inspection window.',
    evidenceNeeded: `Analysed media from the last ${MONITORING_FRESHNESS_DAYS} days.`,
    weight: 2,
    evaluate(context) {
      // A completed inspection is direct statutory evidence; analysed media is
      // the fallback when the register has no completed inspection.
      if (context.lastInspectionAt) {
        const inspectionAge = daysBetween(context.lastInspectionAt, context.now);
        if (inspectionAge != null && inspectionAge <= MONITORING_FRESHNESS_DAYS) {
          return {
            status: 'Compliant',
            evidenceBasis: 'record',
            evidence: [
              {
                type: 'inspection',
                refId: '',
                label: context.lastInspection?.title || 'Completed site inspection',
                detail: `Inspector: ${
                  context.lastInspection?.inspector || 'not recorded'
                }; completed ${new Date(context.lastInspectionAt).toISOString().slice(0, 10)}`,
                occurredAt: context.lastInspectionAt,
                path: '/compliance',
              },
            ],
            finding: `A completed site inspection is on record ${inspectionAge} day(s) ago, inside the ${MONITORING_FRESHNESS_DAYS}-day inspection window.`,
            violation: '',
            recommendation: '',
          };
        }
      }
      if (!context.lastMediaAt) {
        return {
          status: 'Pending',
          evidenceBasis: 'none',
          evidence: [],
          finding: 'No analysed monitoring media is available for this site.',
          violation: '',
          recommendation:
            'Upload a site image or video so inspection evidence exists.',
        };
      }
      const age = daysBetween(context.lastMediaAt, context.now);
      if (age != null && age <= MONITORING_FRESHNESS_DAYS) {
        return {
          status: 'Compliant',
          evidenceBasis: 'record',
          evidence: [monitoringEvidence(context)],
          finding: `The latest analysed media is ${age} day(s) old, inside the ${MONITORING_FRESHNESS_DAYS}-day inspection window.`,
          violation: '',
          recommendation: '',
        };
      }
      return {
        status: 'Non-compliant',
        evidenceBasis: 'record',
        evidence: [monitoringEvidence(context)],
        finding: `The latest analysed media is ${age} day(s) old, outside the ${MONITORING_FRESHNESS_DAYS}-day inspection window.`,
        violation: 'Site inspection evidence is stale.',
        recommendation:
          'Upload current site media and schedule the next inspection.',
      };
    },
  },

  /* ---------------------------------------------------------- building codes */
  hazardRule({
    key: 'panel_enclosure',
    name: 'Electrical panel enclosure integrity',
    category: 'building',
    regulation: 'NFPA 70 (NEC) Article 408 / IBC electrical installations',
    requirement:
      'Distribution boards and panels must be enclosed, secured and accessible only to authorised persons.',
    evidenceNeeded:
      'No unresolved open-panel or exposed panel-wiring hazard in current evidence.',
    weight: 3,
    classes: ['exposed_panel_wiring'],
    violationNoun: 'open electrical panel',
    recommendation:
      'Barricade the panel, restrict access and have a licensed electrician isolate and re-secure the enclosure.',
  }),
  hazardRule({
    key: 'structural_integrity',
    name: 'Structural condition of temporary and permanent works',
    category: 'building',
    regulation: 'IBC Chapter 17 / OSHA 29 CFR 1926.703',
    requirement:
      'Structural members and temporary works must be free of unrepaired corrosion or incomplete construction that affects capacity.',
    evidenceNeeded:
      'No unresolved rusted-steel or incomplete-finish hazard in current evidence.',
    weight: 2,
    classes: ['rusted_steel', 'incomplete_finishes'],
    violationNoun: 'structural-condition',
    recommendation:
      'Have the member assessed by a competent person and record the repair or replacement.',
  }),
  hazardRule({
    key: 'site_egress',
    name: 'Site access and emergency egress',
    category: 'building',
    regulation: 'IBC Chapter 10 / OSHA 29 CFR 1926.34',
    requirement:
      'Access and emergency egress routes must remain unobstructed by stored material or debris.',
    evidenceNeeded:
      'No unresolved debris or unsecured-material hazard blocking a route.',
    weight: 2,
    classes: ['debris', 'segregated_material'],
    violationNoun: 'egress-obstruction',
    recommendation:
      'Clear the route, relocate stored material to the laydown area and re-inspect egress.',
  }),

  /* ------------------------------------------------ environmental regulations */
  hazardRule({
    key: 'water_management',
    name: 'Standing water and surface drainage',
    category: 'environmental',
    regulation: 'EPA Clean Water Act / site drainage procedure',
    requirement:
      'Standing water and uncontrolled runoff must be drained or contained to prevent slip and discharge risks.',
    evidenceNeeded:
      'No unresolved water-ponding or damp-surface hazard in current evidence.',
    weight: 2,
    classes: ['water_ponding', 'damped_surface'],
    violationNoun: 'water-management',
    recommendation:
      'Pump or drain the area, mark the boundary and check for energised equipment near the water.',
  }),
  hazardRule({
    key: 'waste_management',
    name: 'Construction waste control',
    category: 'environmental',
    regulation: 'Site environmental management plan',
    requirement:
      'Construction waste must be collected and removed to a designated area rather than accumulating in work zones.',
    evidenceNeeded: 'No unresolved debris-accumulation hazard in current evidence.',
    weight: 2,
    classes: ['debris'],
    violationNoun: 'waste-accumulation',
    recommendation:
      'Remove accumulated waste to the designated area and maintain a collection schedule.',
  }),
  {
    key: 'environmental_incident_response',
    name: 'Environmental incident response',
    category: 'environmental',
    regulation: 'Site environmental incident procedure',
    requirement:
      'Environmental incidents such as spills or uncontrolled discharge must be recorded and closed with corrective action.',
    evidenceNeeded:
      'Incident records whose type or description refers to an environmental release.',
    weight: 2,
    evaluate(context) {
      const matches = context.incidents.filter((incident) =>
        /spill|chemical|environment|dust|waste|water|fuel|hazardous|pollut/i.test(
          `${incident.incidentType} ${incident.description || ''}`,
        ),
      );
      if (!matches.length) {
        return {
          status: 'Not applicable',
          evidenceBasis: 'none',
          evidence: [],
          finding: 'No environmental incident is recorded in the evidence window.',
          violation: '',
          recommendation: '',
        };
      }
      const open = matches.filter((incident) =>
        OPEN_INCIDENT_STATUSES.includes(incident.status),
      );
      if (open.length) {
        return {
          status: 'Non-compliant',
          evidenceBasis: 'record',
          evidence: open.slice(0, 5).map(incidentEvidence),
          finding: `${open.length} environmental incident(s) remain open.`,
          violation: 'Environmental incident response is incomplete.',
          recommendation:
            'Contain the release, complete the investigation and record the closure.',
        };
      }
      return {
        status: 'Compliant',
        evidenceBasis: 'record',
        evidence: matches.slice(0, 5).map(incidentEvidence),
        finding: `All ${matches.length} environmental incident(s) are closed.`,
        violation: '',
        recommendation: '',
      };
    },
  },

  /* --------------------------------------------------- insurance requirements */
  {
    key: 'insurance_coverage',
    name: 'Current insurance policy on file',
    category: 'insurance',
    regulation: 'Site insurance requirement / contract conditions',
    requirement:
      'A current insurance policy record must be on file for the project. Coverage limits are recorded only when supplied by the user.',
    evidenceNeeded: 'A policy record with an insurer and validity period.',
    weight: 3,
    evaluate(context) {
      const policy = context.policy;
      if (!policy) {
        return {
          status: 'Pending',
          evidenceBasis: 'none',
          evidence: [],
          finding: 'No insurance policy record has been entered for this site.',
          violation: '',
          recommendation:
            'Record the current policy details. The platform will not estimate cover or premiums.',
        };
      }
      const evidence = [
        {
          type: 'policy',
          refId: String(policy._id),
          label: policy.insurer || 'Insurance policy',
          detail: [
            policy.policyNumber ? `Policy ${policy.policyNumber}` : 'Policy number not recorded',
            policy.validTo
              ? `valid to ${new Date(policy.validTo).toISOString().slice(0, 10)}`
              : 'no expiry recorded',
          ].join(' · '),
          occurredAt: policy.updatedAt || policy.createdAt || null,
          path: '/compliance',
        },
      ];
      const now = context.now.getTime();
      if (policy.validTo && new Date(policy.validTo).getTime() < now) {
        return {
          status: 'Non-compliant',
          evidenceBasis: 'record',
          evidence,
          finding: 'The recorded policy has expired.',
          violation: 'The insurance policy on file has expired and is no longer valid.',
          recommendation:
            'Obtain the renewed policy and update the policy record.',
        };
      }
      if (policy.validFrom && new Date(policy.validFrom).getTime() > now) {
        return {
          status: 'Pending',
          evidenceBasis: 'record',
          evidence,
          finding: 'The recorded policy is not yet in force.',
          violation: '',
          recommendation: 'Confirm the policy start date or upload the active policy.',
        };
      }
      if (!policy.validTo) {
        return {
          status: 'Pending',
          evidenceBasis: 'record',
          evidence,
          finding: 'A policy record exists but its expiry date is not recorded, so currency cannot be verified.',
          violation: '',
          recommendation:
            'Record the policy expiry date from the policy document so currency can be verified.',
        };
      }
      return {
        status: 'Compliant',
        evidenceBasis: 'record',
        evidence,
        finding: 'A current policy record is on file.',
        violation: '',
        recommendation: '',
      };
    },
  },
  {
    key: 'incident_documentation',
    name: 'Incident documentation completeness',
    category: 'insurance',
    regulation: 'Claim documentation requirement',
    requirement:
      'Each recorded incident must include a description and a named reporter so it can support a claim.',
    evidenceNeeded: 'Incident records with description and reporter fields completed.',
    weight: 2,
    evaluate(context) {
      if (!context.incidents.length) {
        return {
          status: 'Not applicable',
          evidenceBasis: 'none',
          evidence: [],
          finding: 'No incident requires documentation in the evidence window.',
          violation: '',
          recommendation: '',
        };
      }
      const incomplete = context.incidents.filter(
        (incident) => !String(incident.description || '').trim() || !String(incident.reportedBy || '').trim(),
      );
      if (incomplete.length) {
        return {
          status: 'Non-compliant',
          evidenceBasis: 'record',
          evidence: incomplete.slice(0, 8).map(incidentEvidence),
          finding: `${incomplete.length} incident(s) are missing a description or reporter.`,
          violation: 'Incident records are not claim-ready.',
          recommendation:
            'Complete the description and reporter fields for each incident.',
        };
      }
      return {
        status: 'Compliant',
        evidenceBasis: 'record',
        evidence: context.incidents.slice(0, 5).map(incidentEvidence),
        finding: `All ${context.incidents.length} incident record(s) include a description and reporter.`,
        violation: '',
        recommendation: '',
      };
    },
  },
  {
    key: 'corrective_action_tracking',
    name: 'Corrective action tracking',
    category: 'insurance',
    regulation: 'Insurer risk-control requirement',
    requirement:
      'High-severity hazards and unresolved PPE violations must have a documented corrective action.',
    evidenceNeeded:
      'No open High/Critical hazard and no unresolved PPE alert for the site.',
    weight: 3,
    evaluate(context) {
      const highHazards = context.openHazards.filter((hazard) =>
        ['High', 'Critical'].includes(hazard.riskLevel),
      );
      const openAlerts = context.openPpeAlerts;
      if (highHazards.length || openAlerts.length) {
        return {
          status: 'Non-compliant',
          evidenceBasis: 'record',
          evidence: uniqueEvidence([
            ...highHazards.slice(0, 5).map(hazardEvidence),
            ...openAlerts.slice(0, 5).map(alertEvidence),
          ]),
          finding: `${highHazards.length} open High/Critical hazard(s) and ${openAlerts.length} unresolved PPE alert(s) need corrective action.`,
          violation: 'Corrective actions are outstanding for high-severity findings.',
          recommendation:
            'Assign an owner and due date to each open finding, then record the closure evidence.',
        };
      }
      if (context.hazards.length || context.assessments.length) {
        return {
          status: 'Compliant',
          evidenceBasis: 'record',
          evidence: uniqueEvidence([
            ...context.hazards.slice(0, 3).map(hazardEvidence),
            ...context.assessments.slice(0, 3).map(assessmentEvidence),
          ]),
          finding: 'No High/Critical hazard or PPE alert is currently outstanding.',
          violation: '',
          recommendation: '',
        };
      }
      return {
        status: 'Pending',
        evidenceBasis: 'none',
        evidence: [],
        finding: 'No hazard or PPE record exists yet, so corrective-action tracking cannot be verified.',
        violation: '',
        recommendation:
          'Analyse site media to create the hazard and PPE records this requirement tracks.',
      };
    },
  },
];

export function ruleCatalog() {
  return COMPLIANCE_RULES.map((rule) => ({
    key: rule.key,
    name: rule.name,
    category: rule.category,
    regulation: rule.regulation,
    requirement: rule.requirement,
    evidenceNeeded: rule.evidenceNeeded,
    weight: rule.weight,
  }));
}

export default {
  COMPLIANCE_RULES_VERSION,
  COMPLIANCE_CATEGORIES,
  COMPLIANCE_CATEGORY_KEYS,
  COMPLIANCE_RULES,
  EVIDENCE_MIN_CONFIDENCE,
  EVIDENCE_WINDOW_DAYS,
  MONITORING_FRESHNESS_DAYS,
  RECENT_INCIDENT_DAYS,
  ruleCatalog,
};
