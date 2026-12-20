import { describe, expect, it } from 'vitest';
import { diskUsageBand } from './telemetry';
import { fixedDiskGraph, graphToneFor, readGraphColors } from './graph-colors';

describe('disk capacity semantics', () => {
  it.each([
    [0, 100, 'normal'],
    [70.49, 100, 'normal'],
    [70.5, 100, 'elevated'],
    [84.49, 100, 'elevated'],
    [84.5, 100, 'high'],
    [85, 100, 'high'],
    [90.49, 100, 'high'],
    [90.5, 100, 'critical'],
    [182, 200, 'critical'],
    [110, 100, 'critical'],
    [null, 100, 'unavailable'],
    [Number.NaN, 100, 'unavailable'],
    [12, Number.NaN, 'unavailable'],
    [12, 0, 'unavailable'],
    [-1, 100, 'unavailable'],
  ] as const)('classifies %s used out of %s as %s', (used, cap, band) => {
    expect(diskUsageBand(used, cap)).toBe(band);
  });
  it('ignores the saved color only for Disk Used, without rewriting settings', () => {
    const choices = readGraphColors({
      'host:disk': { color: '#123456', dynamic: false },
      'host:diskRead': { color: '#234567', dynamic: false },
      'host:diskWrite': { color: '#345678', dynamic: false },
      'host:cpu': { color: '#456789', dynamic: false },
    });
    expect(choices['host:disk']?.color).toBe('#123456');
    expect(graphToneFor('host:disk', 'velocity', choices['host:disk'])).toBe('var(--disk-fill)');
    for (const key of ['host:diskRead', 'host:diskWrite', 'host:cpu']) {
      expect(fixedDiskGraph(key)).toBe(false);
      expect(graphToneFor(key, 'velocity', choices[key])).toBe(choices[key]?.color);
    }
  });
});
