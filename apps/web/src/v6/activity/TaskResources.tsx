import type { TaskHistoryData, TaskRowData as Task } from '../../contracts';
import { clock } from '../model';
import { useGraph } from '../Overlays';
import { TelemetryChart } from '../TelemetryChart';
import { bytes, memoryLabel, percent, reason } from './task-adapters';

type Metric = 'cpu_host_percent' | 'memory_bytes' | 'rss_bytes' | 'read_bps' | 'write_bps';
type Sample = TaskHistoryData['points'][number];

function Trend({
  row,
  samples,
  metric,
  interval,
  label,
}: {
  row: Task;
  samples: Sample[];
  metric: Metric;
  interval: number;
  label: string;
}) {
  const cpu = metric === 'cpu_host_percent';
  const ram = metric === 'memory_bytes' || metric === 'rss_bytes';
  const series = cpu ? 'cpu' : ram ? 'memory' : metric === 'read_bps' ? 'diskRead' : 'diskWrite';
  const graphKey =
    row.instance_id && (cpu || ram) ? `instance:${row.instance_id}:${series}` : `host:${series}`;
  const graph = useGraph(graphKey, label, cpu ? 'accent' : ram ? 'lobby' : 'towny', false);
  const peak = Math.max(...samples.map((p) => p[metric] ?? 0));
  const power = cpu ? 0 : Math.min(5, Math.floor(Math.log2(Math.max(peak, 1)) / 10));
  const unit = cpu ? '%' : ` ${['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'][power]}${ram ? '' : '/s'}`;
  // Only draw the current uninterrupted segment. Older readings remain in the table.
  let start = 0;
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1],
      after = samples[i];
    if (
      before &&
      after &&
      Date.parse(after.observed_at) - Date.parse(before.observed_at) > interval * 1.5
    )
      start = i;
  }
  const points = samples
    .slice(start)
    .map((p) => ({
      at: Date.parse(p.observed_at),
      value: p[metric] === null ? null : p[metric] / 1024 ** power,
    }));
  const canPlot = points.some((p, i) => p.value !== null && points[i + 1]?.value != null);
  const value = row[metric];
  return (
    <figure>
      <figcaption>
        {label}
        <b data-tip={value === null ? reason(row) : undefined}>
          {cpu ? percent(value) : bytes(value, !ram)}
        </b>
      </figcaption>
      {canPlot ? (
        <TelemetryChart
          graph={graph}
          label={label}
          series={series}
          points={points}
          unit={unit}
          digits={2}
        />
      ) : (
        <p className="tv-no-trend">
          {value === null ? reason(row) : 'Waiting for consecutive samples.'}
        </p>
      )}
    </figure>
  );
}

export function TaskResources({
  row,
  history,
  error,
  retry,
  paused,
}: {
  row: Task;
  history?: TaskHistoryData;
  error: string | null;
  retry: () => void;
  paused: boolean;
}) {
  const ram = row.memory_bytes !== null ? 'memory_bytes' : 'rss_bytes';
  const points = history?.points ?? [];
  // A managed instance can keep its task ID across several process lifetimes.
  let first = points.length;
  while (first > 0) {
    const p = points[first - 1];
    if (!p || p.pid !== row.pid || p.start_ticks !== row.start_ticks) break;
    first--;
  }
  const samples = points.slice(first);
  const interval = history?.sample_interval_ms;
  return (
    <div className="tv-resources">
      <p>
        Last 60 seconds{interval && ` · ${interval / 1000}s sampling`}
        {history?.stale && ' · Stale'}
      </p>
      {error ? (
        <div role="alert">
          {error}
          <button type="button" className="link" onClick={retry}>
            Retry history
          </button>
        </div>
      ) : !history ? (
        <p>{paused ? 'Resume to load history for this task.' : 'Loading history…'}</p>
      ) : (
        <>
          {history.state !== 'tracked' && (
            <p>
              {history.state === 'exited'
                ? 'Exited task'
                : history.state === 'not_visible'
                  ? 'Task not visible'
                  : 'History unavailable'}
            </p>
          )}
          <Trend
            row={row}
            metric="cpu_host_percent"
            label="Host CPU"
            samples={samples}
            interval={history.sample_interval_ms}
          />
          <Trend
            row={row}
            metric={ram}
            label={memoryLabel(row)}
            samples={samples}
            interval={history.sample_interval_ms}
          />
          <Trend
            row={row}
            metric="read_bps"
            label="Disk read"
            samples={samples}
            interval={history.sample_interval_ms}
          />
          <Trend
            row={row}
            metric="write_bps"
            label="Disk write"
            samples={samples}
            interval={history.sample_interval_ms}
          />
          {samples.length > 0 && (
            <details>
              <summary>View samples as a table</summary>
              <table aria-label="Resource samples">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>CPU</th>
                    <th>RAM</th>
                    <th>Read</th>
                    <th>Write</th>
                  </tr>
                </thead>
                <tbody>
                  {samples.map((p) => (
                    <tr key={p.observed_at}>
                      <td>{clock(Date.parse(p.observed_at))}</td>
                      <td>{percent(p.cpu_host_percent)}</td>
                      <td>{bytes(p[ram])}</td>
                      <td>{bytes(p.read_bps, true)}</td>
                      <td>{bytes(p.write_bps, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </>
      )}
    </div>
  );
}
