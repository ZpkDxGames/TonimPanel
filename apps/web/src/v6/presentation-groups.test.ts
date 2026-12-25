import { describe, expect, it } from 'vitest';
import { dayLabel, localDay, rosterSummary } from './presentation-groups';
import { chartPaths, normalizePoints, telemetryTicks } from './orbit-chart-math';
import { stats } from './vps-metrics-fixture';

describe('V8.4 presentation fidelity', () => {
  it('retains all 1800 bounded samples, including extrema and gaps', () => {
    const points = Array.from({length:1800}, (_, at) => ({at, value: at === 50 ? null : 2}));
    points[11] = { at: 11, value: 96 };
    const rows = normalizePoints(points);
    expect(rows).toHaveLength(1800);
    expect(rows[11]?.value).toBe(96);
    expect(rows[50]?.value).toBeNull();
    expect(chartPaths(rows, new Map(rows.flatMap(p => p.value === null ? [] : [[p.at, {x:p.at,y:p.value}]])), 100).line.match(/ M /g)).toHaveLength(2);
  });
  it('keeps fixed full scale until explicitly zoomed and fits rollup peaks', () => {
    const rows = normalizePoints([{at:0,value:5,aggregated:true,minimum:1,maximum:43}, {at:1,value:2}]);
    expect(telemetryTicks(rows,'cpu')).toEqual([0,20,40,60,80,100]);
    expect(telemetryTicks(rows,'cpu',true).at(-1)).toBeGreaterThanOrEqual(43);
    expect(telemetryTicks(rows,'cpu',true).at(-1)).toBeLessThan(100);
    expect(stats(rows)).toMatchObject({peak:43,low:1});
    expect(telemetryTicks([{at:1,value:3}],'memory',false,24).at(-1)).toBeGreaterThanOrEqual(24);
    expect(telemetryTicks([{at:1,value:3}],'memory',true,24).at(-1)).toBeLessThan(24);
    expect(telemetryTicks([{at:1,value:18}],'tps')).toEqual([0,5,10,15,20]);
  });
  it('groups across local midnight, with explicit invalid dates', () => {
    const now = new Date(2026,11,25,0,1);
    const previous = new Date(2026,11,24,23,59);
    expect(dayLabel(now.getTime(), now)).toBe('Today');
    expect(dayLabel(previous.getTime(), now)).toBe('Yesterday');
    expect(localDay(previous.getTime())).not.toBe(localDay(now.getTime()));
    expect(dayLabel('invalid', now)).toBe('Date unavailable');
  });
  it('deduplicates a migrating player and excludes stale data without pretending zero', () => {
    expect(rosterSummary([{fresh:true,ids:['a','b','b']},{fresh:true,ids:['b','c']}])).toEqual({count:3,reporting:2,total:2,complete:true});
    expect(rosterSummary([{fresh:true,ids:['a']},{fresh:false,ids:['b']}])).toEqual({count:1,reporting:1,total:2,complete:false});
    expect(rosterSummary([]).complete).toBe(false);
  });
});
