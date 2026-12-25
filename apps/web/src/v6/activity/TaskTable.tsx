import { useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { TaskRowData as Task } from '../../contracts';
import { Icon } from '../Icon';
import {
  bytes,
  describe,
  duration,
  headings,
  hint,
  memory,
  memoryLabel,
  percent,
  reason,
  software,
  sortBy,
  stateTone,
  title,
  type Column,
  type Line,
  type Mode,
  type Sort,
} from './task-adapters';

function cell(key: Column, row: Task, stacked: boolean) {
  function metric(value: number | string | null, detail?: string) {
    if (value === null || value === '—')
      return (
        <span className="tv-missing" data-tip={reason(row)}>
          —<span className="visually-hidden">{reason(row)}</span>
        </span>
      );
    return <span data-tip={detail}>{value}</span>;
  }
  switch (key) {
    case 'cpu':
      return metric(percent(row.cpu_host_percent), "Share of total host CPU capacity");
    case 'ram':
      return metric(bytes(memory(row)), memoryLabel(row));
    case 'disk':
      return (
        <>
          <div>
            <small>R </small>
            {metric(bytes(row.read_bps, true))}
          </div>
          <div>
            <small>W </small>
            {metric(bytes(row.write_bps, true))}
          </div>
        </>
      );
    case 'pid':
      return metric(row.pid);
    case 'uptime':
      return metric(duration(row.uptime_seconds));
    case 'threads':
      return metric(row.threads);
    case 'restarts':
      return row.kind === 'process' ? null : metric(row.restart_count);
    case 'service':
      return metric(row.service_id, row.service_id ?? undefined);
    case 'players':
      return row.kind === 'process' ? null : (
        <>
          {metric(row.players_online)} <small>/</small> {metric(row.players_max)}
        </>
      );
    case 'performance':
      if (row.kind === 'process') return null;
      if (row.software === 'velocity' || row.edition === 'bedrock')
        return metric(
          row.latency_ms === null ? null : `${row.latency_ms.toFixed(2)} ms`,
          'Local round trip',
        );
      return (
        <>
          {metric(row.tps?.toFixed(1) ?? null)}
          {row.mspt !== null && (
            <div>
              <small>
                {row.mspt.toFixed(1)}
                {!stacked && ' ms/tick'}
              </small>
            </div>
          )}
        </>
      );
    case 'name':
      return null;
  }
}

function TaskName({
  line,
  selected,
  select,
  toggle,
  mode,
}: {
  line: Line;
  selected: boolean;
  select: (trigger: HTMLButtonElement) => void;
  toggle: () => void;
  mode: Mode;
}) {
  const { task, child, count, expanded } = line;
  const detail =
    task.kind === 'instance'
      ? [task.edition && describe(task.edition), software(task)].filter(Boolean).join(' · ')
      : task.kind === 'service'
        ? task.resource_scope === 'cgroup'
          ? 'Cgroup'
          : 'Service'
        : child
          ? `PID ${task.pid}`
          : '';
  return (
    <div className="tv-name">
      {mode !== 'process' &&
        (count > 0 && !line.autoExpanded ? (
          <button
            type="button"
            className="tv-expand"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${task.label} · ${count} ${count === 1 ? 'process' : 'processes'}`}
            aria-expanded={expanded}
            onClick={toggle}
          >
            <Icon name="chevron" size={15} />
          </button>
        ) : (
          <span className="tv-indent">{child && <Icon name="arrow" size={13} />}</span>
        ))}
      <button
        type="button"
        className="tv-select"
        aria-pressed={selected}
        onClick={(e) => select(e.currentTarget)}
        data-tip={
          task.availability_reason ? reason(task) : task.label.length > 18 ? `${task.label} · ${describe(task.kind)}${task.pid !== null ? ` · PID ${task.pid}` : ""}` : undefined
        }
      >
        <strong>{task.label}</strong>
        <span>
          <i className={`dot ${stateTone(task)}`} />
          {describe(task.state)}
          {detail && ` · ${detail}`}
        </span>
      </button>
    </div>
  );
}

type Props = {
  mode: Mode;
  lines: Line[];
  selected: string | undefined;
  narrow: boolean;
  select: (row: Task, trigger: HTMLButtonElement) => void;
  toggle: (id: string) => void;
  sort: Sort;
  changeSort: (sort: Sort) => void;
  reset: () => void;
  filtered: boolean;
  retry: () => void;
};
function EmptyTasks({ filtered, reset, retry }: Pick<Props, 'filtered' | 'reset' | 'retry'>) {
  return (
    <div className="tv-empty">
      <Icon name={filtered ? 'search' : 'layers'} size={24} />
      <h3>{filtered ? 'No matching tasks' : 'No tasks reported in this view'}</h3>
      <button type="button" className="link" onClick={filtered ? reset : retry}>
        {filtered ? 'Clear filters' : 'Retry'}
      </button>
    </div>
  );
}

// Keep explicit labels on touch screens, where a tooltip or scrolled-off table
// heading cannot explain the reading. Grouped process rows omit inapplicable values.
function TaskCard({ line, mode, selected, select, toggle }: {
  line: Line;
  mode: Mode;
  selected: Props['selected'];
  select: Props['select'];
  toggle: Props['toggle'];
}) {
  const task = line.task;
  return (
    <article className="tv-card" data-active={task.task_id === selected} data-child={line.child}>
      <TaskName line={line} mode={mode} selected={task.task_id === selected}
        select={(trigger) => select(task, trigger)} toggle={() => toggle(task.task_id)} />
      <dl className="tv-card-metrics">
        {headings[mode].filter(key => key !== 'name' &&
          !(task.kind === 'process' && ['restarts', 'players', 'performance'].includes(key))).map(key => {
          const label = key === 'performance'
            ? task.software === 'velocity' || task.edition === 'bedrock' ? 'Local RTT' : 'TPS / MSPT'
            : key === 'ram' ? memoryLabel(task) : key === 'cpu' ? 'Host CPU' : title(key);
          return (
            <div className={`tv-card-metric tv-${key}`} key={key}>
              <dt>{label}</dt>
              <dd>{cell(key, task, false)}</dd>
            </div>
          );
        })}
      </dl>
    </article>
  );
}

function TaskCards({ mode, lines, selected, select, toggle, sort, filtered, reset, retry }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = lines.length > 80;
  const list = useVirtualizer({
    count: lines.length,
    enabled: virtual,
    getScrollElement: () => scroller.current,
    estimateSize: () => 232,
    overscan: 4,
    getItemKey: (i) => lines[i]?.task.task_id ?? i,
  });
  const lastSort = useRef(sort);
  useLayoutEffect(() => {
    if (lastSort.current !== sort) scroller.current?.scrollTo({ top: 0 });
    lastSort.current = sort;
  }, [sort]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !virtual) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        list.measure();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [list, virtual]);
  const items = list.getVirtualItems();
  const card = (line: Line, index: number, start?: number) => (
    <li key={line.task.task_id} data-index={index}
      aria-posinset={index + 1} aria-setsize={lines.length}
      ref={virtual ? list.measureElement : undefined}
      style={start === undefined ? undefined : { position: 'absolute', top: 0, insetInline: 0, transform: `translateY(${start}px)` }}>
      <TaskCard line={line} mode={mode} selected={selected} select={select} toggle={toggle} />
    </li>
  );
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: focusable scroll region allows keyboard traversal of virtualized cards.
    <div className="tv-scroll tv-card-scroll" ref={scroller} role="region" aria-label="Task cards" tabIndex={virtual ? 0 : undefined}>
      <ul className="tv-cards" aria-label="Host tasks"
        style={virtual ? { position: 'relative', height: list.getTotalSize() } : undefined}>
        {virtual ? items.map(item => {
          const line = lines[item.index];
          return line ? card(line, item.index, item.start) : null;
        }) : lines.map((line, index) => card(line, index))}
      </ul>
      {!lines.length && <EmptyTasks filtered={filtered} reset={reset} retry={retry} />}
    </div>
  );
}

export function TaskTable(props: Props) {
  return props.narrow ? <TaskCards {...props} /> : <DesktopTaskTable {...props} />;
}

function DesktopTaskTable({
  narrow,
  mode,
  lines,
  selected,
  select,
  toggle,
  sort,
  changeSort,
  reset,
  filtered,
  retry,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const lastSort = useRef(sort);
  useLayoutEffect(() => {
    if (lastSort.current !== sort) scroller.current?.scrollTo({ top: 0 });
    lastSort.current = sort;
  }, [sort]);
  const columns = headings[mode].filter((key) => !narrow || (key !== 'threads' && key !== 'service'));
  const virtual = lines.length > 80;
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setStacked(!narrow && el.clientWidth < 806);
    const observer = new ResizeObserver(update);
    update();
    observer.observe(el);
    return () => observer.disconnect();
  }, [narrow]);
  const rowHeight = stacked ? 104 : 60;
  const list = useVirtualizer({
    count: lines.length,
    enabled: virtual,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 8,
    scrollMargin: 40,
    getItemKey: (i) => lines[i]?.task.task_id ?? i,
  });
  const lastHeight = useRef(rowHeight);
  useLayoutEffect(() => {
    if (lastHeight.current !== rowHeight) list.measure();
    lastHeight.current = rowHeight;
  }, [list, rowHeight]);
  const items = list.getVirtualItems();
  const first = virtual ? (items[0]?.index ?? 0) : 0;
  const end = virtual ? (items.at(-1)?.index ?? 19) + 1 : lines.length;
  function spacer(n: number) {
    return n > 0 ? (
      <tr>
        <td colSpan={columns.length} style={{ height: n * rowHeight, padding: 0, border: 0 }} />
      </tr>
    ) : null;
  }
  return (
    <div className="tv-scroll" ref={scroller}>
      <table
        aria-label="Host tasks"
        aria-rowcount={lines.length + 1}
        data-mode={mode}
        data-stacked={stacked}
      >
        <colgroup>
          {columns.map((k) => (
            <col key={k} className={`tv-col-${k}`} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((key) => {
              const active = sort.key === key;
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : undefined}
                >
                  <button
                    type="button"
                    data-tip={key === 'performance' ? `${hint(key)} · sort by TPS only` : hint(key)}
                    aria-label={`Sort by ${key === 'performance' ? 'TPS' : title(key)}. ${hint(key)}`}
                    onClick={() => changeSort(sortBy(key, sort))}
                  >
                    {title(key)}
                    {active && (
                      <span className={sort.descending ? 'tv-desc' : 'tv-asc'}>
                        <Icon name="chevron" size={13} />
                      </span>
                    )}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {spacer(first)}
          {lines.slice(first, end).map((line, i) => {
            const { task } = line;
            const active = task.task_id === selected;
            return (
              <tr
                key={task.task_id}
                aria-rowindex={first + i + 2}
                data-active={active}
                data-child={line.child}
                style={{ height: rowHeight }}
                onPointerUp={(e) => {
                  if (
                    e.button === 0 &&
                    e.target instanceof Element &&
                    !e.target.closest('button') &&
                    !window.getSelection()?.toString()
                  )
                    e.currentTarget.querySelector<HTMLButtonElement>('.tv-select')?.click();
                }}
              >
                <td>
                  <TaskName
                    line={line}
                    mode={mode}
                    selected={active}
                    select={(trigger) => select(task, trigger)}
                    toggle={() => toggle(task.task_id)}
                  />
                </td>
                {columns.slice(1).map((key) => (
                  <td key={key} className={`tv-${key}`}>
                    {stacked && columns.indexOf(key) > 3 && (
                      <small className="tv-secondary-label">
                        {key === 'performance' && task.mspt !== null ? 'TPS / MSPT' : title(key)}
                      </small>
                    )}
                    {cell(key, task, stacked)}
                  </td>
                ))}
              </tr>
            );
          })}
          {spacer(lines.length - end)}
        </tbody>
      </table>
      {!lines.length && (
        <div className="tv-empty">
          <Icon name={filtered ? 'search' : 'layers'} size={24} />
          <h3>{filtered ? 'No matching tasks' : 'No tasks reported in this view'}</h3>
          <button type="button" className="link" onClick={filtered ? reset : retry}>
            {filtered ? 'Clear filters' : 'Retry'}
          </button>
        </div>
      )}
    </div>
  );
}
