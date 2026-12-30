/** Presentation only: retain raw backend contracts and never manufacture samples. */
export function measured(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Process CPU is measured in one-core units; host capacity can only be obtained with a known core count. */
export function hostCPU(coreCPU: number | null | undefined, cores: number | null | undefined): number | null {
  if (!measured(coreCPU) || !measured(cores) || !Number.isInteger(cores) || cores < 1) return null;
  const percentage = coreCPU / cores;
  return percentage <= 100 ? percentage : null;
}

/** Do not quietly substitute zero for missing contributors. Empty populations have no sample. */
export function measuredSum(values: readonly (number | null | undefined)[]): number | null {
  if (!values.length || !values.every(measured)) return null;
  return values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

export function cpuText(value: number | null | undefined): string {
  if (!measured(value)) return '—';
  return value > 0 && value < 0.1 ? '<0.1%' : value.toFixed(1) + '%';
}

export function inventoryScope(registered: number, pilot: boolean, stale = false): string {
  if (stale && registered === 0) return pilot ? 'Managed inventory unavailable · 1 private pilot' : 'Managed inventory unavailable';
  const prefix = stale ? 'Last reported: ' : '';
  return pilot
    ? `${prefix}${registered + 1} instances · ${registered} managed + 1 private pilot`
    : `${prefix}${registered} managed instance${registered === 1 ? '' : 's'}`;
}

/** An empty confirmed registry may create instances, but an ambiguous or malformed registry cannot authorize a write. */
export function uniqueInventoryIdentities(ids: readonly string[]): boolean {
  return ids.every(id => /^[a-z0-9][a-z0-9_-]{0,62}$/.test(id)) && new Set(ids).size === ids.length;
}
