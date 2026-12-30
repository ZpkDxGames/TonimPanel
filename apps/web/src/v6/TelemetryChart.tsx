import { formatRate, rateScale } from './telemetry';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  blankSpans,
  chartPaths,
  clamp,
  localPoint,
  nearestPoint,
  normalizePoints,
  telemetryTicks,
  type ChartPoint,
} from './orbit-chart-math';
import { usePrefs, type useGraph } from './Overlays';
import { clock, fmt } from './model';
import { Modal } from './UI';

export function TelemetryChart({
  graph,
  points,
  series,
  label,
  unit,
  digits = 1,
  capacity = null, threshold,
  markers=[], windowEnd,
}: {
  markers?: readonly {id:string;at:number;label:string;kind:string}[];
  windowEnd?:number;
  graph: ReturnType<typeof useGraph>;
  points: ChartPoint[];
  series: string;
  label: string;
  unit: string;
  digits?: number;
  capacity?: number | null;
  threshold?: number;
}) {
  const id = useId(),
    box = useRef<HTMLDivElement>(null);
  const [[w, h], size] = useState([500, 180]);
  const [cursor, move] = useState<number | null>(null),
    [locked, lock] = useState<ChartPoint | null>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {if(entry)size([entry.contentRect.width, entry.contentRect.height]);});
    const element=box.current;if(element)observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const rows = normalizePoints(points);
  const [zoom, setZoom] = useState(false);
  const [table, setTable] = useState(false);
  const hasSamples = rows.some(row => row.value !== null);
  // A slider needs distinct timestamps and at least one measurement. A
  // singleton and an all-gap window instead expose an accessible static image.
  const interactive = hasSamples && rows.length > 1;
  const hasRollups = rows.some(row => row.aggregated);
  const rate = series.startsWith('network')
    ? rateScale(Math.max(...rows.map((row) => Math.max(row.value ?? 0, row.maximum ?? 0)), 0))
    : null;
  const factor = rate?.factor ?? 1;
  const format = (n: number | null) => n === null ? 'Not collected' : rate ? formatRate(n) : fmt(n, unit, digits);
  const limit = Number.isFinite(threshold) && (threshold??0)>0 ? threshold : undefined;
  const canZoom = !limit && (series === "cpu" || series === "disk" || series === "tps" || (capacity ?? 0) > 0);
  const ticks = telemetryTicks(
    rate
      ? rows.map((row) => ({ ...row, value: row.value == null ? null : row.value * factor, maximum: row.maximum == null ? null : row.maximum * factor }))
      : rows,
    series, limit ? false : zoom, limit ? Math.max(capacity??0,limit) : capacity,
  );
  const left = rate ? 54 : unit === '%' ? 48 : 36,
    right = w - 20,
    floor = h - 32,
    top = w < 400 ? 58 : 42;
  const first = rows[0]?.at ?? 0,
    lastReading = rows.at(-1)?.at ?? 0,
    last=windowEnd??lastReading;
  const stamp=(at:number)=>windowEnd ? new Date(at).toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"}) : clock(at);
  const x = (at: number) => first === last ? (left + right) / 2 : left + ((at - first) / (last - first)) * (right - left);
  const axisY = (tick: number) => floor - ((floor - top) * tick) / (ticks.at(-1)??1);
  const y = (value: number) => axisY(value * factor);
  const coords = new Map(
    rows.flatMap((p) => (p.value === null ? [] : [[p.at, { x: x(p.at), y: y(p.value) }] as const])),
  );
  const { chartCurve } = usePrefs();
  const paths = chartPaths(rows, coords, floor, chartCurve);
  const pinned = interactive && locked && rows.find(row => row.at === locked.at);
  const focus = pinned || (!interactive || cursor === null ? undefined : nearestPoint(rows, cursor));
  const lastValue=rows.at(-1)?.value;
  const dotValue=(focus??rows.at(-1))?.value;
  const value = focus ? format(focus.value) : hasSamples ? 'Use arrow keys to explore. Enter pins a reading.' : 'No readings in this window.';
  const singleton = !interactive && hasSamples ? rows.find(row => row.value !== null) : undefined;
  const staticLabel = singleton
    ? `${label} history: ${stamp(singleton.at)} ${format(singleton.value)}${singleton.aggregated ? ' bucket average' : ''}`
    : `${label} history: No readings in this window.`;
  const cx = focus ? clamp(x(focus.at), left, right) : left;
  const n = w < 410 ? 3 : w < 640 ? 5 : 7;
  const select = (svg: SVGSVGElement, clientX: number, clientY: number) => {
    const pt = localPoint(svg, clientX, clientY);
    return pt && nearestPoint(rows, first + ((pt.x - left) / (right - left)) * (last - first));
  };
  function clear() {
    lock(null);
    move(null);
  }
  return (
    <div className="plot" ref={box} {...graph.plot}>
      <div className="chart-tools">
        <small className="chart-scale">{zoom ? 'Zoomed' : canZoom || limit ? 'Full scale' : 'Observed scale'} · 0–{ticks.at(-1)}{rate ? ' ' + rate.unit : unit}</small>
        <div>
          {canZoom && <button type="button" className="link chart-action" aria-pressed={zoom} disabled={!hasSamples}
             aria-label={label + (zoom ? ' reset full scale' : ' zoom to readings')}
             onClick={() => {clear();setZoom(!zoom);}}>{zoom ? 'Reset' : 'Zoom'}</button>}
          <button type="button" className="link chart-action" aria-haspopup="dialog" aria-label={'View ' + label + ' as table'} onClick={() => setTable(true)}>Table</button>
        </div>
      </div>
      <svg
        width="100%"
        height="100%"
        role={interactive ? 'slider' : 'img'}
        aria-label={interactive ? label + ' history' : staticLabel}
        {...(interactive ? {
          tabIndex: 0,
          'aria-keyshortcuts': 'Shift+F10',
          'aria-valuemin': first,
          'aria-valuemax': lastReading,
          'aria-valuenow': clamp(focus?.at ?? lastReading, first, lastReading),
          'aria-valuetext': focus ? stamp(focus.at) + ' ' + value + (focus.aggregated ? ' bucket average' : '') : value,
        } : {})}
        aria-description={zoom ? 'Zoomed scale' : canZoom || limit ? 'Full scale' : 'Observed scale'}
        onPointerMove={(e) => {
          if (interactive && !pinned && e.pointerType === 'mouse')
            move(select(e.currentTarget, e.clientX, e.clientY)?.at ?? null);
        }}
        onPointerLeave={() => move(null)}
        onClick={(e) => {
          if (!interactive) return;
          const row = select(e.currentTarget, e.clientX, e.clientY);
          if (row) {
            if (row.at === locked?.at) clear();
            else lock(row);
          }
        }}
        onBlur={clear}
        onKeyDown={(e) => {
          if (!interactive) return;
          if (e.key === 'Escape') {
            clear();
            return;
          }
          const nearest=focus?nearestPoint(rows,focus.at):undefined;
          const current=nearest?rows.indexOf(nearest):rows.length-1;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (locked) clear();
            else lock(rows[current]??null);
            return;
          }
          const index = (
            {
              Home: 0,
              End: rows.length - 1,
              ArrowLeft: current - 1,
              ArrowRight: current + 1,
              ArrowDown: current - 1,
              ArrowUp: current + 1,
            } as Record<string, number>
          )[e.key];
          if (index !== undefined) {
            e.preventDefault();
            const row = rows[clamp(index, 0, rows.length - 1)];
            if(!row)return;
            move(row.at);
            if (locked) lock(row);
          }
        }}
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="var(--tone)" stopOpacity=".35" />
            <stop offset="1" stopColor="var(--tone)" stopOpacity=".025" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <path d={'M' + left + ' ' + axisY(t) + 'H' + right} className="gridline" />
            <text x={left - 10} y={axisY(t) + 4} textAnchor="end">
              {rate && t === 0 ? rate.unit : t}
              {unit === '%' ? '%' : ''}
            </text>
          </g>
        ))}
        {Array.from({ length: first===last?1:n }, (_, i) => {
          const at = first === last ? first : first + ((last - first) * i) / (n - 1);
          return (
            <text
              key={`axis-${x(at)}-${at}-${i===0?'start':i===n-1?'end':'middle'}`}
              textAnchor={first === last ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
              x={x(at)}
              y={h - 10}
            >
              {rows.length ? last-first>=86_400_000 ? new Date(at).toLocaleString(undefined,last-first>86_400_000 ? {month:'short',day:'numeric'}:{hour:'2-digit',minute:'2-digit'}) : clock(at).slice(0, last-first<300000?8:5) : ''}
            </text>
          );
        })}
        {limit && <line className="nf-budget-line" x1={left} x2={right} y1={axisY(limit)} y2={axisY(limit)} stroke="var(--warning, #dfad53)" strokeWidth={1.5} strokeDasharray="5 6"><title>{label} reference: {format(limit)}</title></line>}
        {markers.filter(m=>m.at>=first&&m.at<last).map(m=><g key={m.id} className="studio-marker"><title>{stamp(m.at)} · {m.label}</title><path d={'M'+x(m.at)+' '+top+'V'+floor}/><circle cx={x(m.at)} cy={top} r="3"/></g>)}
        {rows.flatMap(row => {
          if (row.value === null || !row.aggregated || (row.minimum == null && row.maximum == null)) return [];
          return <line key={'range-'+row.at} x1={x(row.at)} x2={x(row.at)}
            y1={y(Math.min(row.value, row.minimum ?? row.value))}
            y2={y(Math.max(row.value, row.maximum ?? row.value))} className="chart-extrema"/>;
        })}
        {rows.flatMap((row,index) => row.value !== null && (rows[index - 1]?.value ?? null) === null && (rows[index + 1]?.value ?? null) === null
          ? [<circle key={'isolated-'+row.at} className="chart-single" cx={x(row.at)} cy={y(row.value)} r="3"/>] : [])}
        <path className="area" d={paths.fill} fill={'url(#' + id + ')'} />
        <path d={paths.line} className="stroke trace" pathLength={1} />
        {blankSpans(rows).map((b) => (
          <line key={b.start} x1={x(b.start)} x2={x(b.end)} y1={floor} y2={floor} className="gap" />
        ))}
        {focus && (
          <line
            style={{ transform: 'translateX(' + cx + 'px)' }}
            x1={0}
            x2={0}
            y1={top}
            y2={floor}
            className="cursor"
          />
        )}
        {!focus && lastValue != null && (
          <circle className="sample-pulse" cx={x(lastReading)} cy={y(lastValue)} />
        )}
        {dotValue != null && (
          <circle
            className="tip-dot"
            style={{
              transform:
                'translate(' +
                (focus ? cx : x(lastReading)) +
                'px,' +
                y(dotValue) +
                'px)',
            }}
            r="4"
          />
        )}
      </svg>
      {!hasSamples && <p className="chart-empty">No readings in this window.</p>}
      {focus && (
        <div
          className="glass tooltip"
          style={{ left: clamp(cx > w / 2 ? cx - 220 : cx + 12, 4, Math.max(4,w - Math.min(220,w * .88) - 4)) }}
        >
          <time>{stamp(focus.at)}</time>
          <strong>{focus.value == null ? 'No sample' : value}</strong>
          {focus.aggregated && <small>Bucket average{focus.maximum != null ? ' · peak ' + format(focus.maximum) : ''}{focus.minimum != null ? ' · low ' + format(focus.minimum) : ''}</small>}
          {pinned && <small>Pinned</small>}
        </div>
      )}
      {table && <Modal title={label + ' · samples'} kind="chart-table" dismiss={() => setTable(false)}>
        {() => <>
          <p>{rows.length} timestamps. Gaps are not zero.{hasRollups && ' Historical buckets show reported averages and available extrema; live readings are individual observations.'}</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard access to the bounded scrollable data table. */}
          <section className="chart-table-scroll" tabIndex={0} aria-label={label + ' sample table scroll area'}>
            <table><caption>{label} · {unit.trim() || (rate ? 'network rate' : 'reported values')}</caption>
              <thead><tr><th scope="col">Time</th><th scope="col">Reading</th>{hasRollups && <><th scope="col">Low</th><th scope="col">Peak</th></>}</tr></thead>
              <tbody>{rows.map(row=><tr key={row.at}><td><time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleString()}</time>{row.aggregated && <small> · avg</small>}</td>
                <td>{format(row.value)}</td>{hasRollups && <><td>{format(row.minimum ?? null)}</td><td>{format(row.maximum ?? null)}</td></>}</tr>)}</tbody>
            </table>
            {!rows.length && <p>No samples reported.</p>}
          </section>
        </>}
      </Modal>}
    </div>
  );
}
