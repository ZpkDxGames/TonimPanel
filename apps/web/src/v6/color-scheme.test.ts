import { describe, expect, it, vi } from 'vitest';
import { accentPresets, adaptiveGraphColor, applyAccentScheme, contrastRatio, deriveAccentScheme, deriveGraphColor, readAccentColor } from './color-scheme';
import { accessibleGraphTone, readGraphColors } from './graph-colors';
import { defaults, readPrefs } from './model';

const samples = [
  '#000000', '#ffffff', '#20273b', '#e7ebf2', '#ff0000', '#00ff00',
  '#0000ff', '#ff00ff', '#00ffff', '#ffff00', '#888888',
  '#15c69a', '#5b21b6', '#9ca3af', '#abcdef',
  ...accentPresets.flatMap(([, color]) => color ? [color] : []),
];

describe('V9 color scheme', () => {
  it('normalizes only RGB hex and rejects arbitrary CSS', () => {
    expect(readAccentColor('#AbCdEF')).toBe('#abcdef');
    for (const value of [null, '', '#123', '#fffffff', '#12XX56', 'var(--bad)', 'url(/secret)', { hex: '#ffffff' }, 42])
      expect(readAccentColor(value)).toBeNull();
  });
  it.each(samples)('adapts %s to accessible action ink, focus, links and graph marks in both themes', color => {
    for (const [mode, surfaces] of [
      ['dark', ['#090b10', '#0c0f16', '#121621', '#181e2d', '#20273b', '#10151e', '#111924', '#171e29', '#202a38', '#2a374b']],
      ['light', ['#f2f4f8', '#e7ebf2', '#ffffff', '#f8fafc', '#eef2f7', '#edf1f6', '#e5ebf3', '#f4f7fb', '#e2e9f4']],
    ] as const) {
      const scheme = deriveAccentScheme(color, mode);
      const graph = deriveGraphColor(color, mode);
      expect(contrastRatio(scheme.onAccent, scheme.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(scheme.onAccent, scheme.link)).toBeGreaterThanOrEqual(4.5);
      for (const background of surfaces) {
        expect(contrastRatio(scheme.accent, background)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(scheme.link, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(graph, background)).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it('changes only the six private custom tokens and keeps the original values on reset', () => {
    const values = new Map<string, string>();
    const dataset: Record<string, string> = { theme: 'dark' };
    const root = {
      dataset,
      style: {
        setProperty: (key: string, value: string) => values.set(key, value),
        removeProperty: (key: string) => values.delete(key),
      },
    } as unknown as HTMLElement;
    applyAccentScheme(root, '#123456');
    expect(dataset).toEqual({ theme: 'dark', accentCustom: 'true' });
    expect(values.size).toBe(6);
    expect(Array.from(values.keys()).every(key => /^--custom-(accent|link|on-accent)-(dark|light)$/.test(key))).toBe(true);
    applyAccentScheme(root, null);
    expect(dataset).toEqual({ theme: 'dark' });
    expect(values.size).toBe(0);
  });
  it('keeps existing saved preferences while defaulting or rejecting an invalid accent', () => {
    const saved = { theme: 'light', density: 'compact', graphColors: { 'host:cpu': { color: '#112233', dynamic: true } } };
    const load = (value: unknown) => {
      vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(value) });
      try { return readPrefs(); }
      finally { vi.unstubAllGlobals(); }
    };
    expect(load(saved)).toMatchObject({ ...saved, accentColor: defaults.accentColor });
    expect(load({ ...saved, accentColor: '#AABBCC' })).toMatchObject({ ...saved, accentColor: '#aabbcc' });
    expect(load({ ...saved, accentColor: 'red' })).toMatchObject({ ...saved, accentColor: null });
  });
  it('retains graph overrides, dynamic warning precedence and non-customizable disk capacity', () => {
    const choices = readGraphColors({ 'host:cpu': { color: '#101010', dynamic: true }, 'host:disk': { color: '#123456', dynamic: false } });
    const color = choices['host:cpu'];
    expect(color?.color).toBe('#101010');
    expect(accessibleGraphTone('host:cpu', 'accent', color)).toBe(`var(--usage-fill, ${adaptiveGraphColor('#101010')})`);
    expect(accessibleGraphTone('host:disk', 'velocity', choices['host:disk'])).toBe('var(--disk-fill)');
    expect(accessibleGraphTone('host:memory', 'memory')).toBe('var(--usage-fill, var(--memory))');
  });
});
