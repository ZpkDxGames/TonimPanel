// Shared display policy for collected metrics. The foundation shell has no collector.
export const healthThresholds = {
  tps: { warnBelow: 19, criticalBelow: 15, target: 20 },
  mspt: { warnAbove: 40, criticalAbove: 50 },
  cpu: { warnAbovePercent: 75, criticalAbovePercent: 90, sustainedSeconds: 30 },
  memory: { warnAbovePercent: 80, criticalAbovePercent: 92, basis: 'available' },
  disk: { warnAbovePercent: 80, criticalAbovePercent: 90 },
  clear: { marginPercent: 5, sustainedSeconds: 15 },
} as const
