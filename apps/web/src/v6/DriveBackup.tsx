import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { request } from '../api/request';
import {
  ApiDriveCreateRequest,
  ApiDriveDisconnectRequest,
  ApiDriveJob,
  ApiDriveJobs,
  ApiDriveStatus,
  ApiDriveUploadRequest,
  type DriveJobData,
} from '../contracts';
import { Icon } from './Icon';
import { liveErrorMessage } from './live';
import { usePrompt } from './UI';

type DriveStatus = z.infer<typeof ApiDriveStatus>;
const statusKey = ['v7', 'drive', 'status'] as const;
const jobsKey = (instanceId: string) => ['v7', 'drive', 'jobs', instanceId] as const;

export const isActiveDriveJob = (job?: DriveJobData) =>
  job?.state === 'queued' || job?.state === 'uploading';

export function useDriveStatus(enabled: boolean) {
  return useQuery({
    queryKey: statusKey,
    queryFn: async ({ signal }) => ApiDriveStatus.parse(await request('/api/drive/status', {
      signal, cache: 'no-store',
    })),
    enabled,
    gcTime: 0,
    retry: false,
  });
}

export function useDriveJobs(instanceId: string, enabled: boolean) {
  return useQuery({
    queryKey: jobsKey(instanceId),
    queryFn: async ({ signal }) => {
      const data = ApiDriveJobs.parse(await request(
        `/api/drive/jobs?instance_id=${encodeURIComponent(instanceId)}`,
        { signal, cache: 'no-store' },
      ));
      if (data.jobs.some(job => job.instance_id !== instanceId)) throw new Error('Unexpected instance');
      return data;
    },
    // This hook is only mounted on the Backups route. Never poll terminal jobs.
    refetchInterval: query => query.state.data?.jobs.some(isActiveDriveJob) ? 2000 : false,
    enabled,
    gcTime: 0,
    retry: false,
  });
}

async function post<T>(path: string, body: object, schema: z.ZodType<T>): Promise<T> {
  return schema.parse(await request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), cache: 'no-store',
  }));
}

export async function createDriveBackup(instanceId: string, world: string) {
  const job = await post('/api/drive/create',
    ApiDriveCreateRequest.parse({ instance_id: instanceId, world }), ApiDriveJob);
  if (job.instance_id !== instanceId) throw new Error('Unexpected instance');
  return job;
}

export async function uploadDriveBackup(instanceId: string, archive: string) {
  const job = await post('/api/drive/upload',
    ApiDriveUploadRequest.parse({ instance_id: instanceId, archive }), ApiDriveJob);
  if (job.instance_id !== instanceId || job.archive !== archive) throw new Error('Unexpected archive');
  return job;
}

export function useRememberDriveJob() {
  const cache = useQueryClient();
  return (job: DriveJobData) => {
    cache.setQueryData<z.infer<typeof ApiDriveJobs>>(jobsKey(job.instance_id), previous => ({
      jobs: [job, ...(previous?.jobs ?? []).filter(item => item.archive !== job.archive)],
    }));
    void cache.invalidateQueries({ queryKey: jobsKey(job.instance_id) });
  };
}

export function driveStatusText(status: DriveStatus | undefined, failed: boolean) {
  if (failed) return 'Could not check Google Drive. Local backups remain available.';
  if (!status?.available) return 'Google Drive is not available for this account.';
  if (!status.connected) return 'Google Drive is not connected.';
  return 'Google Drive connected';
}

export function canUploadBackup(verified: string | undefined, job: DriveJobData | undefined) {
  return Boolean(verified) && !isActiveDriveJob(job) && job?.state !== 'uploaded';
}

function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

export function driveProgress(job: DriveJobData): number | undefined {
  if (!job.total_bytes) return undefined;
  return Math.min(100, Math.max(0, job.uploaded_bytes / job.total_bytes * 100));
}

const states: Record<DriveJobData['state'], {label: string; tone: string; icon: string}> = {
  queued: {label: 'Queued', tone: 'warn', icon: 'clock'},
  uploading: {label: 'Uploading', tone: 'info', icon: 'sent'},
  uploaded: {label: 'Uploaded', tone: 'good', icon: 'check'},
  failed: {label: 'Upload failed', tone: 'bad', icon: 'warning'},
  interrupted: {label: 'Upload interrupted', tone: 'warn', icon: 'warning'},
};

export function DriveJob({ job }: { job: DriveJobData }) {
  const state = states[job.state], percent = driveProgress(job);
  return (
    <div className="drive-job">
      <div className="row">
        <output className={`badge ${state.tone}`}><Icon name={state.icon} size={14} /> {state.label}</output>
        {job.total_bytes > 0 && <small className="numeric">
          {formatBytes(job.uploaded_bytes)} / {formatBytes(job.total_bytes)}
        </small>}
      </div>
      {isActiveDriveJob(job) && <progress aria-label="Google Drive upload progress" max={100} value={percent} />}
      {(job.state === 'failed' || job.state === 'interrupted') &&
        <small>Check the Drive connection and retry this archive. The local snapshot is not removed by upload failure.</small>}
      {job.state === 'uploaded' && <small>Google Drive copy uploaded and checksum verified. The local archive is kept separately.</small>}
      <small>Updated <time dateTime={job.updated_at}>{new Date(job.updated_at).toLocaleString()}</time></small>
    </div>
  );
}

export function GoogleDriveSettings({ enabled, canWrite }: { enabled: boolean; canWrite: boolean }) {
  const query = useDriveStatus(enabled);
  const ask = usePrompt();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [result] = useState(() => {
    const marker = new URLSearchParams(location.search).get('drive');
    return marker === 'connected' || marker === 'failed' ? marker : null;
  });
  useEffect(() => {
    if (!result) return;
    const url = new URL(location.href);
    url.searchParams.delete('drive');
    history.replaceState(history.state, '', url);
  }, [result]);

  async function disconnect() {
    if (pending.current || !canWrite || query.isError || !query.data?.connected) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      if (!(await ask({
        title: 'Disconnect Google Drive?',
        detail: 'Stop using the stored Drive connection for new uploads. Existing local and Drive copies are kept, and Google sign-in is unchanged.',
        accept: 'Disconnect Drive',
      }))) return;
      await post('/api/drive/disconnect', ApiDriveDisconnectRequest.parse({ confirm: true }), z.null());
      await query.refetch();
      setNotice('Google Drive disconnected.');
    } catch (error) {
      setNotice(liveErrorMessage(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (!enabled || (!result && !query.data?.available && !query.isError)) return null;
  return (
    <section className="panel google-account drive-account">
      <div className="row">
        <h2>Google Drive backups</h2>
        {query.data?.available && !query.isError && <span className={`badge ${query.data.connected ? 'good' : ''}`}>
          <Icon name={query.data.connected ? 'check' : 'snapshot'} size={14} /> {query.data.connected ? 'Connected' : 'Not connected'}
        </span>}
      </div>
      {result === 'failed' && <p role="alert">Google Drive could not be connected. Use the Google account linked to TonimPanel and try again.</p>}
      {result === 'connected' && query.data?.connected && !query.isError && <output>Google Drive connected successfully.</output>}
      {notice && <output>{notice}</output>}
      {query.isError ? <div className="actions">
        <p role="alert">Could not check Google Drive.</p>
        <button type="button" className="button" onClick={() => void query.refetch()}>Retry</button>
      </div> : query.isPending ? <output>Checking Drive…</output> : query.data?.available ? <>
        <p>Optional off-site copies of world snapshots using your linked Google account. Local backups and sign-in are unchanged.</p>
        {query.data.connected && <dl className="facts"><div><dt>Backup folder</dt><dd>{query.data.folder || 'Not reported'}</dd></div></dl>}
        {query.data.connected ? (
          <div className="actions"><button type="button" className="button" disabled={!canWrite || busy}
            onClick={() => void disconnect()}>Disconnect Drive</button></div>
        ) : (
          <form action="/api/drive/connect" method="post" className="actions"
            onSubmit={event => {
              if (!canWrite || pending.current) { event.preventDefault(); return; }
              pending.current = true;
              setBusy(true);
            }}>
            <button type="submit" className="primary" disabled={!canWrite || busy}>Connect Google Drive</button>
          </form>
        )}
      </> : <p>Drive is not available. Local backups remain available.</p>}
    </section>
  );
}
