import { useEffect, useState } from 'react';
import { request, RequestError } from '../../api/request';
import {
  ApiVpsTasksLatest,
  ApiVpsTasksHistory,
  type TaskRowData,
  type TaskSnapshotData,
  type TaskHistoryData,
} from '../../contracts';
import type { Event } from '../fixtures';
import { liveErrorMessage, useTaskQuery } from '../live';
import { missingState, defaultSort, tableRows, type Mode } from './task-adapters';

const denied = (error: unknown) =>
  error instanceof RequestError && (error.status === 401 || error.status === 403);
const get = (url: string, signal: AbortSignal) => request(url, { cache: 'no-store', signal });

type Frozen = {
  sample: TaskSnapshotData;
  events: Event[];
  history?: TaskHistoryData;
  age: number | null;
  stale: boolean;
};
export function useTasks(events: Event[], mode: Mode, selectedID: string | undefined, selectID: (id: string | undefined) => void) {
  const [frozen, freeze] = useState<Frozen | null>(null);
  const [selected, setSelected] = useState<TaskRowData>();
  function select(next: TaskRowData | undefined) {
    setSelected(next);
    selectID(next?.task_id);
  }
  const [now, tick] = useState(Date.now);
  const latest = useTaskQuery(['latest'], !frozen, async (signal) =>
    ApiVpsTasksLatest.parse(await get('/api/vps/tasks/latest', signal)),
  );
  const sample = frozen?.sample ?? latest.data;
  const row = selectedID ? sample?.rows.find((item) => item.task_id === selectedID) : undefined;
  const task = row ?? (selected?.task_id === selectedID ? selected : undefined);
  const id = task?.task_id;
  const trend = useTaskQuery(['history', id], !!id && !frozen && !denied(latest.error), async (signal) => {
    if (!id) throw new Error('No task selected');
    const parsed = ApiVpsTasksHistory.parse(
      await get(`/api/vps/tasks/history?task_id=${encodeURIComponent(id)}`, signal),
    );
    if (parsed.task_id !== id) throw new Error('Unexpected task history');
    return parsed;
  });
  const blocked = denied(latest.error) || denied(trend.error);
  useEffect(() => {
    if (blocked) {
      freeze(null);
      return;
    }
    if (row) setSelected(row);
    else if (!selectedID && sample) {
      const first = tableRows(sample.rows, mode, '', defaultSort, new Set())[0]?.task;
      if (first) {
        setSelected(first);
        selectID(first.task_id);
      }
    }
  }, [blocked, row, selectedID, selectID, sample, mode]);
  useEffect(() => {
    if (frozen) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [frozen]);
  const age = frozen
    ? frozen.age
    : sample?.stale_age_ms == null
      ? null
      : sample.stale_age_ms + Math.max(0, now - latest.dataUpdatedAt);
  const stale =
    frozen?.stale ??
    (!!sample && (sample.stale || age === null || age >= 3 * sample.sample_interval_ms));
  const history = frozen ? (frozen.history?.task_id === id ? frozen.history : undefined) : trend.data;
  function pause() {
    tick(Date.now());
    if (frozen) freeze(null);
    else if (sample) freeze({ sample, age, events, history, stale });
  }
  function retry() {
    void latest.refetch();
    if (id && denied(trend.error)) void trend.refetch();
  }
  const disconnected = latest.isError || latest.isPaused;
  const failure = denied(trend.error) ? trend.error : latest.error;
  return {
    sample,
    task,
    select,
    age,
    stale,
    paused: !!frozen,
    pause,
    retry,
    blocked,
    events: frozen?.events ?? events,
    error: failure
      ? liveErrorMessage(failure)
      : disconnected
        ? 'Waiting for a network connection.'
        : null,
    missing:
      task && !row && sample ? missingState(task, sample, history, stale || disconnected) : undefined,
    previousSelectionUnavailable: !!selectedID && !task && !!sample,
    history,
    historyError: !frozen && trend.error ? liveErrorMessage(trend.error) : null,
    retryHistory: () => void trend.refetch(),
  };
}
