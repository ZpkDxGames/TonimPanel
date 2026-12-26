import { adaptiveGraphColor } from './color-scheme';
export type GraphColor = { color: string | null; dynamic: boolean };
export type GraphColors = Record<string, GraphColor>;
export type GraphTarget = { key: string; label: string; token: string; threshold: boolean };
export const original: GraphColor = { color: null, dynamic: true };
export const graphPalette = [
  ['Blue', '#508bff'], ['Violet', '#9867ed'], ['Rose', '#f05285'],
  ['Amber', '#e99b26'], ['Emerald', '#19b785'], ['Cyan', '#11b5d7'],
] as const;
const validKey = /^(?:host:(?:cpu|memory|load|disk|diskRead|diskWrite|network|networkRx|networkTx|players)|instance:[a-z0-9][a-z0-9_-]{0,62}:(?:cpu|memory|ping|tps))$/;

export function readGraphColors(raw: unknown): GraphColors {
  const clean: GraphColors = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
  for (const [key, entry] of Object.entries(raw)) {
    if (!validKey.test(key) || !entry || typeof entry !== 'object') continue;
    const { color, dynamic } = entry;
    if (typeof dynamic !== 'boolean') continue;
    if (color !== null && (typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color))) continue;
    clean[key] = {color: color?.toLowerCase() ?? null, dynamic};
  }
  return clean;
}

export function graphTone(token: string, pref = original) {
  const base = pref.color ?? `var(--${token})`;
  return pref.dynamic ? `var(--usage-fill, ${base})` : base;
}

// Preserve stored choices for other graphs and older clients; Disk Used is always semantic.
export const fixedDiskGraph = (key: string) => key === 'host:disk';
export function graphToneFor(key: string, token: string, pref?: GraphColor) {
  return fixedDiskGraph(key) ? 'var(--disk-fill)' : graphTone(token, pref);
}

/** Display a chosen RGB hue legibly in either system mode, without rewriting it. */
export function accessibleGraphTone(key: string, token: string, pref?: GraphColor) {
  if (!pref?.color || fixedDiskGraph(key)) return graphToneFor(key, token, pref);
  const custom = adaptiveGraphColor(pref.color);
  return pref.dynamic ? `var(--usage-fill, ${custom})` : custom;
}
