import {
  PPE_RULES,
  DEFAULT_REQUIRED_PPE,
  DEFAULT_VIOLATION_CONFIDENCE,
  DEFAULT_POSITIVE_CONFIDENCE,
  highestSeverity,
  normaliseRequiredPpe,
} from '../config/safetyRules.js';

export const SAFETY_RULES_VERSION = 'm2-safety-rules-v2';

export { PPE_RULES, DEFAULT_REQUIRED_PPE };
export const REQUIRED_PPE = PPE_RULES;

export function normaliseClass(className) {
  return String(className ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function bboxOf(detection) {
  const box = detection?.boundingBox || {};
  const values = ['x1', 'y1', 'x2', 'y2'].map((key) => Number(box[key]));
  if (!values.every(Number.isFinite)) return null;
  const [x1, y1, x2, y2] = values;
  if (x2 <= x1 || y2 <= y1) return null;
  return { x1, y1, x2, y2 };
}

function area(box) {
  return Math.max(0, box.x2 - box.x1) * Math.max(0, box.y2 - box.y1);
}

function intersectionArea(a, b) {
  const width = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const height = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return width > 0 && height > 0 ? width * height : 0;
}

function centre(box) {
  return { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 };
}

function pointInside(point, box, margin = 0) {
  return (
    point.x >= box.x1 - margin &&
    point.x <= box.x2 + margin &&
    point.y >= box.y1 - margin &&
    point.y <= box.y2 + margin
  );
}

/**
 * Spatial match score between a PPE detection and a person box in [0, 1].
 *
 * The score is intentionally stricter than raw overlap: a detection must be
 * mostly contained in the worker box (or its centre must fall inside it) to be
 * a candidate. The one-to-one assignment in `run()` then guarantees a single
 * helmet cannot be credited to several neighbouring workers.
 */
export function associationScore(detectionBox, personBox) {
  if (!detectionBox || !personBox) return 0;
  const inter = intersectionArea(detectionBox, personBox);
  if (!inter) return 0;

  const detectionArea = area(detectionBox);
  const personArea = area(personBox);
  if (!detectionArea || !personArea) return 0;

  const cover = inter / detectionArea;
  const iou = inter / (detectionArea + personArea - inter);
  const personWidth = personBox.x2 - personBox.x1;
  const personHeight = personBox.y2 - personBox.y1;
  const margin = Math.max(personWidth, personHeight) * 0.12;
  const inside = pointInside(centre(detectionBox), personBox, margin);

  if (!inside && cover < 0.35) return 0;
  const score = cover * 0.7 + iou * 0.15 + (inside ? 0.15 : 0);
  return Math.round(score * 10000) / 10000;
}

export function associateDetectionToWorker(detection, personBox) {
  return associationScore(bboxOf(detection), personBox) > 0;
}

/**
 * Greedy one-to-one assignment of PPE detections to person boxes.
 * Returns a Map keyed by person index, each value an array of detections.
 */
export function assignDetectionsToWorkers(personBoxes, detectionEntries) {
  const candidates = [];
  detectionEntries.forEach((entry, detectionIndex) => {
    personBoxes.forEach((person, personIndex) => {
      const score = associationScore(entry.box, person.box);
      if (score > 0) {
        candidates.push({ detectionIndex, personIndex, score });
      }
    });
  });

  candidates.sort((a, b) => b.score - a.score);
  const assigned = new Map();
  const used = new Set();
  for (const candidate of candidates) {
    if (used.has(candidate.detectionIndex)) continue;
    used.add(candidate.detectionIndex);
    if (!assigned.has(candidate.personIndex)) assigned.set(candidate.personIndex, []);
    assigned.get(candidate.personIndex).push(detectionEntries[candidate.detectionIndex]);
  }
  return assigned;
}

function resolveRequiredItems(requiredPpe) {
  const wanted = new Set(normaliseRequiredPpe(requiredPpe));
  return PPE_RULES.filter((rule) => wanted.has(rule.item));
}

export function run({ detections = [], imageMeta = {} } = {}, context = {}) {
  const rules = resolveRequiredItems(context.requiredPpe);
  const violationConfidence =
    Number.isFinite(context.violationConfidence) && context.violationConfidence > 0
      ? context.violationConfidence
      : DEFAULT_VIOLATION_CONFIDENCE;
  const positiveConfidence =
    Number.isFinite(context.positiveConfidence) && context.positiveConfidence > 0
      ? context.positiveConfidence
      : DEFAULT_POSITIVE_CONFIDENCE;

  const list = Array.isArray(detections) ? detections : [];
  const persons = list
    .filter((item) => normaliseClass(item.className) === 'person')
    .map((item, index) => ({ item, box: bboxOf(item), index }))
    .filter(({ box }) => box);

  const detectionEntries = list
    .map((detection) => ({
      detection,
      box: bboxOf(detection),
      name: normaliseClass(detection.className),
    }))
    .filter(({ box, name }) => box && name !== 'person');

  const assigned = assignDetectionsToWorkers(
    persons.map(({ box }) => ({ box })),
    detectionEntries,
  );

  const observations = persons.map(({ box }, personIndex) => {
    const matches = assigned.get(personIndex) || [];
    const bestByClass = new Map();
    for (const match of matches) {
      const current = bestByClass.get(match.name);
      const confidence = Number(match.detection.confidence) || 0;
      if (!current || confidence > (Number(current.detection.confidence) || 0)) {
        bestByClass.set(match.name, match);
      }
    }

    const compliantItems = [];
    const missingItems = [];
    const unknownItems = [];
    const violations = [];

    for (const rule of rules) {
      const positive = bestByClass.get(rule.item);
      const negative = bestByClass.get(rule.missingClass);
      const positiveScore = positive ? Number(positive.detection.confidence) || 0 : 0;
      const negativeScore = negative ? Number(negative.detection.confidence) || 0 : 0;

      // An explicit `no_*` detection is evidence of a violation, unless a
      // more confident positive detection of the same item contradicts it.
      if (
        negative &&
        negativeScore >= violationConfidence &&
        (!positive || positiveScore < positiveConfidence || negativeScore > positiveScore)
      ) {
        missingItems.push(rule.item);
        violations.push({
          ppeType: rule.item,
          type: `missing_${rule.item}`,
          severity: rule.severity,
          baseSeverity: rule.severity,
          confidence: Math.round(negativeScore * 10000) / 10000,
          repeatCount: 1,
          description: `${rule.label} missing or not worn (detected as ${rule.missingClass} at ${(negativeScore * 100).toFixed(0)}% confidence).`,
        });
      } else if (positive && positiveScore >= positiveConfidence) {
        compliantItems.push(rule.item);
      } else {
        // Neither a confident positive nor a confident negative: the item is
        // not visible in this image. Do not manufacture a violation.
        unknownItems.push(rule.item);
      }
    }

    const severity = violations.length ? highestSeverity(violations) : 'Low';
    // A worker is compliant when no violation was observed AND at least one
    // required item was actually verified. Items that were simply not visible
    // are tracked separately as unverified; they reduce verification coverage
    // but do not by themselves make the worker non-compliant.
    const verifiedItemCount = compliantItems.length + missingItems.length;
    const compliant = violations.length === 0 && verifiedItemCount > 0;
    const verified = unknownItems.length === 0;

    return {
      siteId: context.siteId,
      imageId: context.imageId,
      workerId: null,
      workerCode: '',
      observationIndex: personIndex,
      boundingBox: box,
      compliant,
      verified: unknownItems.length === 0,
      compliantItems,
      missingItems,
      unknownItems,
      violations,
      severity,
      repeatCount: 1,
    };
  });

  const totalWorkers = observations.length;
  const compliantWorkers = observations.filter((item) => item.compliant).length;
  const violationWorkers = observations.filter((item) => item.violations.length > 0).length;
  const unverifiedWorkers = observations.filter(
    (item) => item.violations.length === 0 && item.unknownItems.length > 0,
  ).length;
  const verifiedWorkers = observations.filter((item) => item.verified).length;
  const fullyVerifiedCompliant = observations.filter(
    (item) => item.compliant && item.verified,
  ).length;
  const complianceRate = totalWorkers
    ? Math.round((compliantWorkers / totalWorkers) * 10000) / 100
    : 0;
  const verifiedComplianceRate = verifiedWorkers
    ? Math.round((fullyVerifiedCompliant / verifiedWorkers) * 10000) / 100
    : 0;
  const verifiedCoverage = totalWorkers
    ? Math.round((verifiedWorkers / totalWorkers) * 10000) / 100
    : 0;

  return {
    assessments: observations,
    summary: {
      rulesVersion: SAFETY_RULES_VERSION,
      requiredPpe: rules.map((rule) => rule.item),
      violationConfidence,
      positiveConfidence,
      totalWorkers,
      verifiedWorkers,
      verifiedCoverage,
      compliantWorkers,
      fullyVerifiedCompliant,
      violationWorkers,
      unverifiedWorkers,
      nonCompliantWorkers: totalWorkers - compliantWorkers,
      complianceRate,
      verifiedComplianceRate,
      violationCount: observations.reduce((count, item) => count + item.violations.length, 0),
      unknownItemCount: observations.reduce((count, item) => count + item.unknownItems.length, 0),
    },
  };
}

export default {
  run,
  associationScore,
  assignDetectionsToWorkers,
  associateDetectionToWorker,
  REQUIRED_PPE,
  PPE_RULES,
  DEFAULT_REQUIRED_PPE,
  SAFETY_RULES_VERSION,
};
