export function usageBand(value: number | null, capacity = 100) {
  if (value == null || capacity <= 0) return 'normal';
  const percent = Math.round((value / capacity) * 100);
  if (percent >= 91) return 'critical';
  if (percent >= 85) return 'high';
  if (percent >= 71) return 'elevated';
  return 'normal';
}

export function diskUsageBand(value: number | null | undefined, capacity = 100) {
  if (value == null || !Number.isFinite(value) || value < 0 || !Number.isFinite(capacity) || capacity <= 0) return 'unavailable';
  return usageBand(value, capacity);
}
export const diskUsageLabel = {
  normal: 'Normal',
  elevated: 'Elevated',
  high: 'High',
  critical: 'Warning',
  unavailable: 'Capacity status unavailable',
} as const;

// Source counters are MiB/s. Display decimal network rates in bits per second.
const bitsPerMiB = 8 * 1024 * 1024;
export function rateScale(mib: number) {
  const bits = mib * bitsPerMiB;
  if (bits >= 1e9) return { factor: bitsPerMiB / 1e9, unit: 'Gb/s' };
  if (bits >= 1e6) return { factor: bitsPerMiB / 1e6, unit: 'Mb/s' };
  return { factor: bitsPerMiB / 1e3, unit: 'kb/s' };
}
export function formatRate(mib: number | null) {
  if (mib == null || !Number.isFinite(mib)) return '—';
  const { factor, unit } = rateScale(mib);
  const n = mib * factor;
  const text = n > 0 && n < 0.01 ? '<0.01' : n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2);
  return text + ' ' + unit;
}
