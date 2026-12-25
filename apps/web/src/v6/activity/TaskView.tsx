import { ActivityDialog } from './ActivityDialog';
import { useEffect, useMemo, useState } from 'react';
import type { TaskSnapshotData } from '../../contracts';
import { Icon } from '../Icon';
import { clock, type Workspace } from '../model';
import { PageHeader, Picker, SegmentedControl } from '../UI';
import { TaskInspector } from './TaskInspector';
import { TaskTable } from './TaskTable';
import {
  bytes,
  defaultSort,
  duration,
  headings,
  modes,
  percent,
  sortBy,
  tableRows,
  title,
  type Mode,
} from './task-adapters';
import { useTasks } from './useTasks';

function Summary({ sample }: { sample: TaskSnapshotData }) {
  const h = sample.host;
  const hasSample = sample.sampled_at !== null;
  const readouts = [
    [
      'cpu',
      'Host CPU total',
      percent(h.cpu_host_percent),
      h.core_count ? `Across ${h.core_count} vCPUs` : 'Across host CPUs',
    ],
    [
      'ram',
      'Host memory in use',
      bytes(h.memory_used_bytes),
      h.memory_total_bytes === null
        ? 'Total unavailable'
        : `of ${bytes(h.memory_total_bytes)} installed`,
    ],
    [
      'layers',
      'Disk read / write',
      `${bytes(h.read_bps, true)} / ${bytes(h.write_bps, true)}`,
      'Host throughput',
    ],
    [
      'activity',
      'Tasks / services',
      !hasSample
        ? '— / —'
        : `${sample.process_count} / ${sample.services_available || sample.service_count ? sample.service_count : '—'}`,
      hasSample ? `${sample.instance_count} Minecraft instances` : 'Awaiting first scan',
    ],
  ] as const;
  return (
    <dl className="tv-summary">
      {readouts.map(([icon, label, value, detail]) => (
        <div key={label}>
          <dt>
            <Icon name={icon} size={16} />
            {label}
          </dt>
          <dd data-tip={value.includes('—') ? 'Unavailable in this host sample' : undefined}>
            {icon === 'layers' ? (
              <>
                <span>{bytes(h.read_bps, true)}</span>
                <span className="tv-rate-divider"> / </span>
                <span>{bytes(h.write_bps, true)}</span>
              </>
            ) : (
              value
            )}
          </dd>
          <small>{detail}</small>
        </div>
      ))}
    </dl>
  );
}

function Coverage({ sample: s }: { sample: TaskSnapshotData }) {
  if (!s.sampled_at) return <footer className="tv-coverage">Waiting for the first scan.</footer>;
  const notes = [];
  if (!s.coverage_complete) {
    notes.push(`Partial coverage · ${s.process_count} processes returned`);
    if (!s.enumeration_complete) notes.push('Scan incomplete');
    if (s.truncated_count) notes.push(`${s.truncated_count} rows truncated`);
    if (s.omitted_count) notes.push(`${s.omitted_count} omitted`);
  }
  if (!s.services_available) notes.push('Service discovery unavailable');
  if (s.io_unavailable_count) notes.push(`Disk I/O not collected for ${s.io_unavailable_count} observable processes`);
  return (
    <footer className="tv-coverage">
      <Icon name={notes.length ? 'warning' : 'check'} size={15} />
      {notes.length ? notes.join(' · ') : `${s.process_count} observable processes · Complete scan`}
    </footer>
  );
}

function Loading() {
  return (
    <div className="tv-loading" aria-busy="true">
      <span className="visually-hidden">Loading host tasks</span>
      <div className="tv-summary">
        <div />
        <div />
        <div />
        <div />
      </div>
      <div className="tv-split">
        <div className="tv-list" />
        <div className="tv-inspector" />
      </div>
    </div>
  );
}

export function TaskView({ data, scopeLabel }: Workspace) {
  if (!data.authoritative)
    return (
      <PageHeader title="Activity" subtitle="Host tasks require a live connection.">
        {null}
      </PageHeader>
    );
  return <Monitor events={data.events} scopeLabel={scopeLabel} />;
}

function Monitor({ events, scopeLabel }: { events: Workspace['data']['events']; scopeLabel?: string }) {
  const [mode, choose] = useState<Mode>('instance');
  const feed = useTasks(events, mode);
  const { sample, paused, age, task, stale } = feed;
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 768px)').matches);
  const [origin, setOrigin] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)');
    const update = () => {
      setNarrow(media.matches);
      setOrigin(null);
    };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (feed.blocked) setOrigin(null);
  }, [feed.blocked]);
  const [query, search] = useState('');
  const [sort, setSort] = useState(defaultSort);
  const [open, setOpen] = useState(new Set<string>());
  const lines = useMemo(
    () => tableRows(sample?.rows ?? [], mode, query, sort, open),
    [sample, mode, query, sort, open],
  );
  function changeMode(next: Mode) {
    if (mode === next) return;
    choose(next);
    setSort(defaultSort);
    search('');
    setOpen(new Set());
    feed.select(undefined);
  }
  function toggle(id: string) {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  }
  const stamp = sample?.sampled_at;
  const ageText = age === null ? 'No sample yet' : `Updated ${duration(Math.floor(age / 1000))} ago`;
  const status = feed.blocked
    ? 'Sign-in required'
    : feed.error
      ? 'Disconnected'
      : !sample
        ? 'Connecting'
        : paused
          ? 'Paused'
          : stale
            ? 'Stale'
            : 'Live';
  const items = headings[mode].map((key) => [
    key,
    key === 'name' ? 'Name' : key === 'performance' ? 'TPS' : title(key),
  ]);
  const inspector = (
    <TaskInspector
      inDrawer={narrow}
      row={task}
      events={feed.events}
      missing={feed.missing}
      history={feed.history}
      paused={paused}
      error={feed.historyError}
      retry={feed.retryHistory}
    />
  );
  const ready = sample && !feed.blocked;
  return (
    <div className="task-view" data-stale={stale || !!feed.error}>
      <PageHeader
        title="Activity"
        subtitle={`${scopeLabel ? scopeLabel + " · " : ""}${ready ? `${status} host tasks · ${paused ? "Snapshot frozen" : ageText}` : status}`}
      >
        {ready && stamp && (
          <time dateTime={stamp} data-tip={new Date(stamp).toString()}>
            <i className={`dot ${status === 'Live' ? 'good' : 'warn'}`} />
            {clock(Date.parse(stamp))}
          </time>
        )}
        <button
          type="button"
          className="button"
          disabled={!ready || !stamp}
          aria-pressed={paused}
          onClick={feed.pause}
        >
          {paused ? <Icon name="start" size={15} /> : <span className="tv-pause" />}
          {paused ? 'Resume view' : 'Pause view'}
        </button>
      </PageHeader>
      {feed.error && (
        <div className="tv-notice" role="alert">
          <Icon name="warning" size={17} />
          {feed.error}
          <button type="button" className="button" onClick={feed.retry}>
            Retry
          </button>
        </div>
      )}
      {ready ? (
        <>
          {stale && !feed.error && (
            <div className="tv-notice">
              <Icon name="clock" size={16} />
              Stale snapshot · {ageText}
              <button type="button" className="link" onClick={paused ? feed.pause : feed.retry}>
                {paused ? 'Resume view' : 'Retry'}
              </button>
            </div>
          )}
          <Summary sample={sample} />
          <div className="tv-split" data-short-list={lines.length <= 8}>
            <section className="tv-list" aria-label="Task browser">
              <div className="tv-controls">
                <SegmentedControl label="Task view" value={mode} options={modes} change={changeMode} />
                <label className="field">
                  <Icon name="search" size={17} />
                  <input
                    type="search"
                    aria-label="Search tasks"
                    placeholder="Search tasks…"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
                <div className="tv-sort">
                  <Picker
                    label="Sort by"
                    items={items}
                    value={sort.key}
                    change={(value) => {
                      const key = headings[mode].find((k) => k === value);
                      if (key) setSort(sortBy(key, sort));
                    }}
                  />
                  <button
                    type="button"
                    aria-label={sort.descending ? 'Sort ascending' : 'Sort descending'}
                    data-tip={sort.descending ? 'Sort ascending' : 'Sort descending'}
                    onClick={() => setSort(sortBy(sort.key, sort))}
                  >
                    <span className={sort.descending ? 'tv-desc' : 'tv-asc'}>
                      <Icon name="arrow" size={15} />
                    </span>
                  </button>
                </div>
              </div>
              <TaskTable
                key={`${mode}:${query}`}
                mode={mode}
                lines={lines}
                selected={task?.task_id}
                narrow={narrow}
                select={(row, button) => {
                  feed.select(row);
                  if (narrow) setOrigin(button);
                }}
                toggle={toggle}
                sort={sort}
                changeSort={setSort}
                filtered={!!query.trim()}
                reset={() => search('')}
                retry={feed.retry}
              />
              <Coverage sample={sample} />
            </section>
            {!narrow
              ? inspector
              : origin &&
                task && (
                  <ActivityDialog
                    title="Task inspector"
                    kind="inspector"
                    origin={origin}
                    close={() => setOrigin(null)}
                  >
                    {inspector}
                  </ActivityDialog>
                )}
          </div>
        </>
      ) : (
        !feed.error && <Loading />
      )}
    </div>
  );
}
