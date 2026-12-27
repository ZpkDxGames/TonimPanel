// The only custom scheme input is a six-digit RGB color. It never overrides
// semantic capacity/health colors, server identity, backgrounds or text tokens.
export const accentPresets = [
  ['Default', null],
  ['Ocean', '#0e91c7'],
  ['Indigo', '#6265e8'],
  ['Slate', '#64748b'],
] as const;

const validHex = /^#[0-9a-f]{6}$/i;
export function readAccentColor(value: unknown): string | null {
  return typeof value === 'string' && validHex.test(value) ? value.toLowerCase() : null;
}

type Mode = 'dark' | 'light';
type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];
const hex = (channels: Rgb) => `#${channels.map(value => value.toString(16).padStart(2, '0')).join('')}`;
const mix = (source: string, target: string, weight: number) => {
  const [r, g, b] = rgb(source);
  const [tr, tg, tb] = rgb(target);
  return hex([Math.round(r + (tr - r) * weight), Math.round(g + (tg - g) * weight), Math.round(b + (tb - b) * weight)]);
};
function luminance(value: string) {
  const [r, g, b] = rgb(value).map(channel => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}
export function contrastRatio(a: string, b: string) {
  const one = luminance(a), two = luminance(b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

// Contrast references match the strongest competing matte surfaces in atlas-foundation.css.
// Check hover as well as the normal accent button (its 10% text-primary mix).
const surfaces = { dark: '#2a374b', light: '#e2e9f4' } as const;
const ink = { dark: '#070f22', light: '#ffffff' } as const;
const text = { dark: '#f3f6fc', light: '#172337' } as const;
const edge = { dark: '#ffffff', light: '#000000' } as const;
function accessibleColor(color: string, mode: Mode, acceptable: (candidate: string) => boolean) {
  // Retain the requested hue as far as possible, nudging only toward a
  // contrasting neutral. Use rounded channels for the actual WCAG check.
  for (let step = 0; step <= 100; step++) {
    const candidate = mix(color, edge[mode], step / 100);
    if (acceptable(candidate)) return candidate;
  }
  return edge[mode];
}

export function deriveAccentScheme(color: string, mode: Mode) {
  const accent = accessibleColor(color, mode, candidate =>
    contrastRatio(candidate, surfaces[mode]) >= 3 &&
    contrastRatio(candidate, ink[mode]) >= 4.5 &&
    contrastRatio(mix(candidate, text[mode], 0.10), ink[mode]) >= 4.5
  );
  const link = accessibleColor(accent, mode, candidate =>
    contrastRatio(candidate, surfaces[mode]) >= 4.5 &&
    contrastRatio(candidate, ink[mode]) >= 4.5
  );
  return { accent, link, onAccent: ink[mode] };
}

// A line is a graphical control; ensure a 3:1 minimum against the most
// difficult chart surface for each mode. Preserve the saved, requested value.
export function deriveGraphColor(color: string, mode: Mode) {
  return accessibleColor(color, mode, candidate => contrastRatio(candidate, surfaces[mode]) >= 3);
}

export function adaptiveGraphColor(color: string) {
  return `light-dark(${deriveGraphColor(color, 'light')}, ${deriveGraphColor(color, 'dark')})`;
}

export function applyAccentScheme(element: HTMLElement, requested: string | null) {
  const color = readAccentColor(requested);
  if (!color) {
    delete element.dataset.accentCustom;
    for (const mode of ['dark', 'light'] as const) {
      for (const token of ['accent', 'link', 'on-accent'])
        element.style.removeProperty(`--custom-${token}-${mode}`);
    }
    return;
  }
  for (const mode of ['dark', 'light'] as const) {
    const scheme = deriveAccentScheme(color, mode);
    element.style.setProperty(`--custom-accent-${mode}`, scheme.accent);
    element.style.setProperty(`--custom-link-${mode}`, scheme.link);
    element.style.setProperty(`--custom-on-accent-${mode}`, scheme.onAccent);
  }
  element.dataset.accentCustom = 'true';
}

export function adaptiveAccentPreview(color: string) {
  return `light-dark(${deriveAccentScheme(color, 'light').accent}, ${deriveAccentScheme(color, 'dark').accent})`;
}
