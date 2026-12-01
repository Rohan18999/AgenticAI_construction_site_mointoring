import { describe, expect, test, vi } from 'vitest';

vi.mock('../../services/api.js', () => ({
  fileUrl: vi.fn((path) => (path ? `/api/monitoring/files/${path}` : '')),
}));

import { boxTone } from '../BoundingBoxes.jsx';

describe('boxTone', () => {
  test('classifies PPE hazards', () => {
    expect(boxTone('no_helmet')).toBe('hazard');
    expect(boxTone('NO_VEST')).toBe('hazard');
  });

  test('classifies site-condition hazards including env_v2 classes', () => {
    for (const name of [
      'exposed_wires',
      'water_ponding',
      'exposed_rebar',
      'tangled_cables',
      'exposed_panel_wiring',
    ]) {
      expect(boxTone(name)).toBe('env');
    }
  });

  test('leaves compliant and unknown classes neutral', () => {
    expect(boxTone('helmet')).toBe('neutral');
    expect(boxTone('forklift')).toBe('neutral');
    expect(boxTone(undefined)).toBe('neutral');
  });
});
