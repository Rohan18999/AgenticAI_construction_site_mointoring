import {
  RULES_VERSION,
  classRules,
  confidenceModifier,
  machineryClasses,
  personClasses,
  proximityRule,
} from '../config/riskRules.js';
import { adjustLikelihood, computeRisk } from './riskScoring.js';

export function normaliseClass(className) {
  return String(className ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function bboxOf(detection) {
  const box = detection?.boundingBox || {};
  const x1 = Number(box.x1);
  const y1 = Number(box.y1);
  const x2 = Number(box.x2);
  const y2 = Number(box.y2);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  return { x1, y1, x2, y2 };
}

function boxCentre(box) {
  return { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 };
}

function boxDiagonal(box) {
  return Math.hypot(box.x2 - box.x1, box.y2 - box.y1);
}

function expandBox(box, margin) {
  return {
    x1: box.x1 - margin,
    y1: box.y1 - margin,
    x2: box.x2 + margin,
    y2: box.y2 + margin,
  };
}

function pointInside(point, box) {
  return (
    point.x >= box.x1 && point.x <= box.x2 && point.y >= box.y1 && point.y <= box.y2
  );
}

/**
 * Is a person box close enough to a machinery box to count as a proximity
 * risk? Uses image-space geometry only (approximate, not metres).
 */
export function isNearWorker(personBox, machineryBox, imageMeta = {}) {
  const margin = boxDiagonal(machineryBox) * proximityRule.marginRatio;
  if (pointInside(boxCentre(personBox), expandBox(machineryBox, margin))) return true;

  const imageDiagonal = Math.hypot(
    Number(imageMeta.width) || 0,
    Number(imageMeta.height) || 0,
  );
  if (imageDiagonal <= 0) return false;

  const a = boxCentre(personBox);
  const b = boxCentre(machineryBox);
  return Math.hypot(a.x - b.x, a.y - b.y) <= imageDiagonal * proximityRule.centerGapRatio;
}

/**
 * Video detections carry temporal evidence. Copy it onto the hazard record so
 * the UI can show "seen in 18/24 sampled frames" without pretending the model
 * tracked the object continuously.
 */
function timingFields(detection) {
  const fields = {};
  for (const key of ['firstSeenSec', 'lastSeenSec', 'framesSeen', 'sampleFrames']) {
    const value = Number(detection?.[key]);
    if (Number.isFinite(value)) fields[key] = value;
  }
  return fields;
}

function baseHazard(rule, detection, extra = {}) {
  const { severity, likelihood, riskScore, riskLevel } = computeRisk(
    rule.severity,
    rule.likelihood,
  );
  return {
    hazardType: rule.hazardType,
    category: rule.category,
    description: rule.description,
    recommendation: rule.recommendation,
    className: detection.className,
    classId: detection.classId ?? null,
    detectionConfidence: Number(detection.confidence) || 0,
    boundingBox: { ...detection.boundingBox },
    ...timingFields(detection),
    severity,
    likelihood,
    riskScore,
    riskLevel,
    status: 'Open',
    detectedAt: new Date(),
    rationale: {
      rule: 'classRule',
      ruleVersion: RULES_VERSION,
      baseSeverity: rule.severity,
      baseLikelihood: rule.likelihood,
      confidenceModifier: 0,
      ...extra,
    },
  };
}

/**
 * Map raw YOLO detections to hazard drafts.
 *
 * This function is deliberately pure and deterministic: same detections in,
 * same hazards out. It knows nothing about Mongo, HTTP or React.
 */
export function interpret(detections = [], imageMeta = {}) {
  const list = Array.isArray(detections) ? detections : [];
  const hazards = [];
  const ignoredClasses = new Set();

  for (const detection of list) {
    const key = normaliseClass(detection.className);
    const box = bboxOf(detection);

    const rule = classRules[key];
    if (!rule || !box) {
      ignoredClasses.add(detection.className);
      continue;
    }

    let likelihood = rule.likelihood;
    let modifier = 0;
    if (Number(detection.confidence) >= confidenceModifier.highThreshold) {
      modifier = confidenceModifier.highIncrement;
      likelihood = adjustLikelihood(likelihood, modifier);
    }

    const risk = computeRisk(rule.severity, likelihood);
    hazards.push({
      ...baseHazard(rule, detection),
      ...risk,
      rationale: {
        rule: 'classRule',
        ruleVersion: RULES_VERSION,
        baseSeverity: rule.severity,
        baseLikelihood: rule.likelihood,
        confidenceModifier: modifier,
        note:
          modifier > 0
            ? `model confidence ${(Number(detection.confidence) * 100).toFixed(1)}% is at/above ${Math.round(
                confidenceModifier.highThreshold * 100,
              )}%: likelihood ${rule.likelihood} -> ${likelihood}`
            : `model confidence ${(Number(detection.confidence) * 100).toFixed(1)}% did not adjust likelihood`,
      },
    });
  }

  const persons = list
    .map((detection) => ({ detection, box: bboxOf(detection) }))
    .filter(({ detection, box }) => box && personClasses.includes(normaliseClass(detection.className)));

  const machinery = list
    .map((detection) => ({ detection, box: bboxOf(detection) }))
    .filter(({ detection, box }) => box && machineryClasses.includes(normaliseClass(detection.className)));

  for (const machine of machinery) {
    for (const person of persons) {
      if (!isNearWorker(person.box, machine.box, imageMeta)) continue;

      const machineConfidence = Number(machine.detection.confidence) || 0;
      let likelihood = proximityRule.likelihood;
      let modifier = 0;
      if (machineConfidence >= confidenceModifier.highThreshold) {
        modifier = confidenceModifier.highIncrement;
        likelihood = adjustLikelihood(likelihood, modifier);
      }

      const risk = computeRisk(proximityRule.severity, likelihood);
      hazards.push({
        hazardType: proximityRule.hazardType,
        category: proximityRule.category,
        description: proximityRule.description,
        recommendation: proximityRule.recommendation,
        className: machine.detection.className,
        classId: machine.detection.classId ?? null,
        detectionConfidence: machineConfidence,
        boundingBox: { ...machine.detection.boundingBox },
        ...timingFields(machine.detection),
        ...risk,
        status: 'Open',
        detectedAt: new Date(),
        rationale: {
          rule: 'proximity',
          ruleVersion: RULES_VERSION,
          baseSeverity: proximityRule.severity,
          baseLikelihood: proximityRule.likelihood,
          confidenceModifier: modifier,
          relatedDetection: {
            className: person.detection.className,
            confidence: Number(person.detection.confidence) || 0,
            boundingBox: { ...person.detection.boundingBox },
          },
          note: proximityRule.rationaleNote,
        },
      });
    }
  }

  return {
    hazards,
    summary: {
      detectionCount: list.length,
      hazardCount: hazards.length,
      ignoredClasses: [...ignoredClasses],
      rulesVersion: RULES_VERSION,
    },
  };
}

export default { interpret, isNearWorker, normaliseClass };
