import { describe, expect, test } from 'vitest';
import { run, associateDetectionToWorker } from '../src/agents/safetyAgent.js';
import { DEFAULT_VIOLATION_CONFIDENCE } from '../src/config/safetyRules.js';

const box = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
const detection = (className, confidence, boundingBox) => ({
  classId: 0,
  className,
  confidence,
  boundingBox,
});

const fullPpe = (personBox) => [
  detection('helmet', 0.9, box(150, 110, 220, 170)),
  detection('vest', 0.9, box(130, 180, 260, 320)),
  detection('gloves', 0.9, box(110, 300, 170, 360)),
  detection('boots', 0.9, box(140, 440, 260, 480)),
  detection('goggles', 0.9, box(160, 125, 215, 150)),
  detection('person', 0.95, personBox),
];

describe('Safety Agent', () => {
  test('a worker with all required PPE visible is fully compliant', () => {
    const result = run(
      { detections: fullPpe(box(100, 100, 300, 500)), imageMeta: { width: 640, height: 640 } },
      { siteId: 'site-1', imageId: 'image-1' },
    );

    expect(result.summary).toMatchObject({
      totalWorkers: 1,
      verifiedWorkers: 1,
      compliantWorkers: 1,
      violationWorkers: 0,
      unverifiedWorkers: 0,
      complianceRate: 100,
      violationCount: 0,
      unknownItemCount: 0,
    });
    expect(result.assessments[0]).toMatchObject({
      siteId: 'site-1',
      imageId: 'image-1',
      compliant: true,
      verified: true,
      severity: 'Low',
      workerId: null,
      repeatCount: 1,
    });
  });

  test('explicit no_* detections create violations; missing detections are unknown, not violations', () => {
    const result = run(
      {
        detections: [
          detection('person', 0.95, box(100, 100, 300, 500)),
          detection('helmet', 0.9, box(150, 110, 220, 170)),
          detection('no_vest', 0.88, box(130, 180, 260, 320)),
          detection('no_goggle', 0.82, box(160, 125, 215, 150)),
        ],
        imageMeta: { width: 640, height: 640 },
      },
      { siteId: 'site-1', imageId: 'image-1' },
    );

    const assessment = result.assessments[0];
    expect(assessment.missingItems.sort()).toEqual(['goggles', 'vest']);
    expect(assessment.unknownItems.sort()).toEqual(['boots', 'gloves']);
    expect(assessment.violations).toHaveLength(2);
    expect(assessment.violations.every((item) => item.confidence > 0)).toBe(true);
    expect(assessment.compliant).toBe(false);
    expect(assessment.verified).toBe(false);
    // Vest (High) outranks goggles (Medium).
    expect(assessment.severity).toBe('High');
    expect(result.summary.violationCount).toBe(2);
    expect(result.summary.unknownItemCount).toBe(2);
  });

  test('a worker with no violations but unverified items still counts as compliant and is reported as unverified', () => {
    const result = run({
      detections: [
        detection('person', 0.95, box(100, 100, 300, 500)),
        detection('helmet', 0.9, box(150, 110, 220, 170)),
        detection('vest', 0.9, box(130, 180, 260, 320)),
      ],
    });

    expect(result.assessments[0].compliant).toBe(true);
    expect(result.assessments[0].verified).toBe(false);
    expect(result.assessments[0].unknownItems.sort()).toEqual(['boots', 'gloves', 'goggles']);
    expect(result.summary).toMatchObject({
      totalWorkers: 1,
      compliantWorkers: 1,
      fullyVerifiedCompliant: 0,
      unverifiedWorkers: 1,
      complianceRate: 100,
      verifiedCoverage: 0,
    });
  });

  test('a worker with no visible required PPE has nothing verified and is not compliant', () => {
    const result = run({
      detections: [detection('person', 0.95, box(100, 100, 300, 500))],
    });

    expect(result.assessments[0].compliant).toBe(false);
    expect(result.assessments[0].verified).toBe(false);
    expect(result.assessments[0].unknownItems).toHaveLength(5);
  });

  test('a more confident positive detection overrides a contradictory no_* box', () => {
    const result = run({
      detections: [
        detection('person', 0.95, box(100, 100, 300, 500)),
        detection('helmet', 0.93, box(150, 110, 220, 170)),
        detection('no_helmet', 0.81, box(140, 105, 230, 175)),
      ],
    });

    expect(result.assessments[0].compliantItems).toContain('helmet');
    expect(result.assessments[0].missingItems).not.toContain('helmet');
    expect(result.assessments[0].violations).toHaveLength(0);
  });

  test('a more confident no_* detection overrides a weak positive box', () => {
    const result = run({
      detections: [
        detection('person', 0.95, box(100, 100, 300, 500)),
        detection('helmet', 0.52, box(150, 110, 220, 170)),
        detection('no_helmet', 0.9, box(140, 105, 230, 175)),
      ],
    });

    expect(result.assessments[0].missingItems).toContain('helmet');
    expect(result.assessments[0].severity).toBe('Critical');
    expect(result.assessments[0].violations[0]).toMatchObject({
      ppeType: 'helmet',
      baseSeverity: 'Critical',
      repeatCount: 1,
    });
  });

  test('low-confidence no_* detections are ignored instead of raising alerts', () => {
    const result = run({
      detections: [
        detection('person', 0.95, box(100, 100, 300, 500)),
        detection('no_helmet', DEFAULT_VIOLATION_CONFIDENCE - 0.1, box(140, 105, 230, 175)),
      ],
    });

    expect(result.assessments[0].violations).toHaveLength(0);
    expect(result.assessments[0].unknownItems).toContain('helmet');
    expect(result.assessments[0].compliant).toBe(false);
    expect(result.assessments[0].verified).toBe(false);
  });

  test('one PPE detection is assigned to exactly one of two overlapping workers', () => {
    const personA = box(100, 100, 200, 400);
    const personB = box(155, 100, 255, 400);
    const sharedHelmet = detection('helmet', 0.95, box(155, 110, 195, 150));
    const result = run({
      detections: [
        detection('person', 0.95, personA),
        detection('person', 0.93, personB),
        sharedHelmet,
      ],
    });

    const helmetCredits = result.assessments.filter((assessment) =>
      assessment.compliantItems.includes('helmet'),
    );
    expect(helmetCredits).toHaveLength(1);
    expect(result.summary.totalWorkers).toBe(2);
  });

  test('PPE far outside a worker box is not associated with that worker', () => {
    expect(
      associateDetectionToWorker(
        detection('helmet', 0.9, box(500, 100, 540, 150)),
        box(100, 100, 300, 500),
      ),
    ).toBe(false);
  });

  test('images without person detections produce no worker assessments', () => {
    const result = run({
      detections: [detection('no_helmet', 0.9, box(10, 10, 50, 80))],
    });
    expect(result.assessments).toEqual([]);
    expect(result.summary.complianceRate).toBe(0);
  });

  test('required PPE policy narrows the evaluated item set', () => {
    const result = run(
      { detections: fullPpe(box(100, 100, 300, 500)) },
      { requiredPpe: ['helmet', 'vest'] },
    );
    expect(result.summary.requiredPpe).toEqual(['helmet', 'vest']);
    expect(result.assessments[0].unknownItems).toEqual([]);
    expect(result.assessments[0].compliant).toBe(true);
  });
});
