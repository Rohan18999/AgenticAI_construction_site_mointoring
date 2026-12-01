import { describe, expect, test } from 'vitest';
import { interpret, isNearWorker } from '../src/engine/hazardInterpreter.js';
import { computeRisk, riskLevelFor } from '../src/engine/riskScoring.js';
import { run as runAgent } from '../src/agents/siteRiskAgent.js';

const box = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
const detection = (className, confidence, boundingBox) => ({
  classId: 0,
  className,
  confidence,
  boundingBox,
});

describe('risk scoring matrix', () => {
  test('exact Severity x Likelihood bands', () => {
    expect(computeRisk(1, 1)).toMatchObject({ riskScore: 1, riskLevel: 'Low' });
    expect(computeRisk(1, 4)).toMatchObject({ riskScore: 4, riskLevel: 'Low' });
    expect(computeRisk(2, 3)).toMatchObject({ riskScore: 6, riskLevel: 'Medium' });
    expect(computeRisk(2, 5)).toMatchObject({ riskScore: 10, riskLevel: 'High' });
    expect(computeRisk(3, 5)).toMatchObject({ riskScore: 15, riskLevel: 'High' });
    expect(computeRisk(4, 5)).toMatchObject({ riskScore: 20, riskLevel: 'Critical' });
    expect(computeRisk(5, 5)).toMatchObject({ riskScore: 25, riskLevel: 'Critical' });
  });

  test('band boundaries are 4/5, 9/10 and 16/17', () => {
    expect(riskLevelFor(4)).toBe('Low');
    expect(riskLevelFor(5)).toBe('Medium');
    expect(riskLevelFor(9)).toBe('Medium');
    expect(riskLevelFor(10)).toBe('High');
    expect(riskLevelFor(16)).toBe('High');
    expect(riskLevelFor(17)).toBe('Critical');
    expect(riskLevelFor(25)).toBe('Critical');
  });

  test('factors are clamped to the 1..5 range', () => {
    expect(computeRisk(0, 9)).toMatchObject({ severity: 1, likelihood: 5, riskScore: 5 });
    expect(computeRisk('x', 'y')).toMatchObject({ severity: 1, likelihood: 1 });
  });
});

describe('env_v2 electrical classes', () => {
  test('tangled_cables becomes a Medium electrical hazard at base confidence', () => {
    const { hazards } = interpret([detection('tangled_cables', 0.55, box(0, 0, 100, 100))]);
    expect(hazards).toHaveLength(1);
    expect(hazards[0]).toMatchObject({
      hazardType: 'Tangled Cables / Loose Cable Runs',
      category: 'electrical',
      severity: 3,
      likelihood: 4,
      riskScore: 12,
      riskLevel: 'High',
    });
  });

  test('exposed_panel_wiring is a Critical electrical hazard when confident', () => {
    const { hazards } = interpret([detection('exposed_panel_wiring', 0.88, box(0, 0, 100, 100))]);
    expect(hazards).toHaveLength(1);
    expect(hazards[0]).toMatchObject({
      hazardType: 'Open Electrical Panel / Exposed Panel Wiring',
      category: 'electrical',
      severity: 5,
      likelihood: 5,
      riskScore: 25,
      riskLevel: 'Critical',
    });
  });
});

describe('hazard interpretation', () => {
  test('a high-confidence no_helmet becomes Critical via likelihood modifier', () => {
    const { hazards } = interpret([
      detection('no_helmet', 0.915, box(1399, 154, 1590, 442)),
    ]);
    expect(hazards).toHaveLength(1);
    expect(hazards[0]).toMatchObject({
      hazardType: 'Missing Helmet',
      severity: 4,
      likelihood: 5,
      riskScore: 20,
      riskLevel: 'Critical',
    });
    expect(hazards[0].rationale.confidenceModifier).toBe(1);
  });

  test('confidence never becomes severity; low confidence keeps base S/L', () => {
    const { hazards } = interpret([detection('no_helmet', 0.40, box(10, 10, 90, 90))]);
    expect(hazards[0]).toMatchObject({ severity: 4, likelihood: 4, riskScore: 16, riskLevel: 'High' });
    expect(hazards[0].rationale.confidenceModifier).toBe(0);
  });

  test('a lone detected forklift is NOT a hazard', () => {
    const { hazards } = interpret([detection('forklift', 0.93, box(200, 200, 500, 500))], {
      width: 1000,
      height: 1000,
    });
    expect(hazards).toEqual([]);
  });

  test('a compliant worker (helmet/vest/boots) produces zero hazards', () => {
    const { hazards } = interpret([
      detection('helmet', 0.95, box(10, 10, 50, 50)),
      detection('vest', 0.94, box(10, 55, 90, 140)),
      detection('boots', 0.9, box(20, 150, 80, 200)),
    ]);
    expect(hazards).toEqual([]);
  });

  test('unsupported classes are dropped, never fabricated', () => {
    const { hazards, summary } = interpret([
      detection('alien_object', 0.99, box(80, 80, 120, 120)),
    ]);

    expect(hazards).toEqual([]);
    expect(summary.ignoredClasses).toEqual(['alien_object']);
  });


  test('worker inside the expanded forklift zone is flagged as approximate proximity', () => {
    const { hazards } = interpret(
      [
        detection('forklift', 0.93, box(300, 300, 700, 700)),
        detection('Person', 0.96, box(640, 500, 760, 780)),
      ],
      { width: 1000, height: 1000 },
    );
    const proximity = hazards.filter((h) => h.rationale.rule === 'proximity');
    expect(proximity).toHaveLength(1);
    expect(proximity[0]).toMatchObject({
      hazardType: 'Worker in Machinery Proximity Zone',
      category: 'equipment',
      severity: 5,
      likelihood: 5,
      riskScore: 25,
      riskLevel: 'Critical',
    });
    expect(proximity[0].rationale.note).toContain('approximate');
    expect(proximity[0].rationale.relatedDetection.className).toBe('Person');
  });

  test('a worker far from machinery is not a proximity hazard', () => {
    expect(
      isNearWorker(box(10, 10, 50, 50), box(900, 900, 990, 990), { width: 1000, height: 1000 }),
    ).toBe(false);
  });

  test('exposed wiring becomes a Critical electrical hazard', () => {
    const { hazards } = interpret([detection('exposed_wires', 0.88, box(100, 100, 380, 260))]);
    expect(hazards).toHaveLength(1);
    expect(hazards[0]).toMatchObject({
      hazardType: 'Exposed Electrical Wiring',
      category: 'electrical',
      severity: 5,
      likelihood: 5,
      riskScore: 25,
      riskLevel: 'Critical',
    });
  });

  test('site-condition classes map to environment/housekeeping/structural rules', () => {
    const { hazards, summary } = interpret([
      detection('debris', 0.55, box(0, 0, 100, 100)),
      detection('water_ponding', 0.55, box(120, 0, 220, 100)),
      detection('exposed_rebar', 0.55, box(240, 0, 340, 100)),
    ]);
    const byType = Object.fromEntries(hazards.map((h) => [h.className, h]));
    expect(byType.debris.category).toBe('housekeeping');
    expect(byType.water_ponding.category).toBe('environment');
    expect(byType.exposed_rebar.category).toBe('structural');
    expect(byType.debris.riskScore).toBe(12);
    expect(summary.ignoredClasses).toEqual([]);
  });

  test('video timing evidence is copied onto the hazard record', () => {
    const { hazards } = interpret([
      {
        classId: 100,
        className: 'exposed_wires',
        confidence: 0.7,
        boundingBox: box(10, 10, 90, 90),
        firstSeenSec: 1.2,
        lastSeenSec: 4.8,
        framesSeen: 6,
        sampleFrames: 12,
      },
    ]);
    expect(hazards[0]).toMatchObject({
      firstSeenSec: 1.2,
      lastSeenSec: 4.8,
      framesSeen: 6,
      sampleFrames: 12,
    });
  });

  test('the agent attaches site, image, model and Open status metadata', () => {
    const result = runAgent(
      { detections: [detection('no_vest', 0.7, box(0, 0, 10, 10))], imageMeta: { width: 100, height: 100 } },
      { siteId: 'site-1', imageId: 'image-1', modelVersion: 'models/ppe_v1.pt' },
    );
    expect(result.hazards[0]).toMatchObject({
      siteId: 'site-1',
      imageId: 'image-1',
      modelVersion: 'models/ppe_v1.pt',
      status: 'Open',
      category: 'ppe',
    });
    expect(result.summary.hazardCount).toBe(1);
    expect(result.summary.rulesVersion).toBeTruthy();
  });
});
