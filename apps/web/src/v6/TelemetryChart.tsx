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

export function TelemetryChart({
  graph,
  points,
  series,
  label,
  unit,
  digits = 1,
}: {
  graph: ReturnType<typeof useGraph>;
  points: ChartPoint[];
  series: string;
  label: string;
  unit: string;
  digits?: number;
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
  const rate = series.startsWith('network')
    ? rateScale(Math.max(...rows.map((row) => row.value ?? 0), 0))
    : null;
  const factor = rate?.factor ?? 1;
  const ticks = telemetryTicks(
    rate
      ? rows.map((row) => ({ ...row, value: row.value == null ? null : row.value * factor }))
      : rows,
    series,
  );
  const left = rate ? 54 : unit === '%' ? 48 : 36,
    right = w - 20,
    floor = h - 32,
    top = 19;
  const first = rows[0]?.at ?? 0,
    last = rows.at(-1)?.at ?? 0;
  const x = (at: number) => left + ((at - first) / (last - first || 1)) * (right - left);
  const axisY = (tick: number) => floor - ((floor - top) * tick) / (ticks.at(-1)??1);
  const y = (value: number) => axisY(value * factor);
  const coords = new Map(
    rows.flatMap((p) => (p.value === null ? [] : [[p.at, { x: x(p.at), y: y(p.value) }] as const])),
  );
  const { chartCurve } = usePrefs();
  const paths = chartPaths(rows, coords, floor, chartCurve);
  const focus = locked ?? (cursor === null ? undefined : nearestPoint(rows, cursor));
  const lastValue=rows.at(-1)?.value;
  const dotValue=(focus??rows.at(-1))?.value;
  const value = focus
    ? rate
      ? formatRate(focus.value)
      : fmt(focus.value, unit, digits)
    : 'Use arrow keys to explore. Enter pins a reading.';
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
      <svg
        width="100%"
        height="100%"
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: Focusable chart implements all slider key/value controls.
        role="slider"
        tabIndex={0}
        aria-keyshortcuts="Shift+F10"
        aria-label={label + ' history'}
        aria-valuemin={first}
        aria-valuemax={last}
        aria-valuenow={clamp(focus?.at ?? last, first, last)}
        aria-valuetext={focus ? clock(focus.at) + ' ' + value : value}
        onPointerMove={(e) => {
          if (!locked && e.pointerType === 'mouse')
            move(select(e.currentTarget, e.clientX, e.clientY)?.at ?? null);
        }}
        onPointerLeave={() => move(null)}
        onClick={(e) => {
          const row = select(e.currentTarget, e.clientX, e.clientY);
          if (row) {
            if (row.at === locked?.at) clear();
            else lock(row);
          }
        }}
        onBlur={clear}
        onKeyDown={(e) => {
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
          const at = first + ((last - first) * i) / (n - 1);
          return (
            <text
              key={`axis-${x(at)}-${at}-${i===0?'start':i===n-1?'end':'middle'}`}
              textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
              x={x(at)}
              y={h - 10}
            >
              {clock(at).slice(0, last - first < 300000 ? 8 : 5)}
            </text>
          );
        })}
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
          <circle className="sample-pulse" cx={right} cy={y(lastValue)} />
        )}
        {dotValue != null && (
          <circle
            className="tip-dot"
            style={{
              transform:
                'translate(' +
                (focus ? cx : right) +
                'px,' +
                y(dotValue) +
                'px)',
            }}
            r="4"
          />
        )}
      </svg>
      {focus && (
        <div
          className="glass tooltip"
          style={{ left: clamp(cx > w / 2 ? cx - 148 : cx + 12, 4, w - 140) }}
        >
          <time>{clock(focus.at)}</time>
          <strong>{focus.value == null ? 'No sample' : value}</strong>
          {locked && <small>{focus.at < first ? 'Pinned · earlier' : 'Pinned'}</small>}
        </div>
      )}
    </div>
  );
}
