import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiDriveJob, ApiDriveStatus } from '../contracts';
import {
  canUploadBackup, createDriveBackup, DriveJob, driveProgress, driveStatusText,
  isActiveDriveJob, uploadDriveBackup,
} from './DriveBackup';

vi.hoisted(() => {
  vi.stubGlobal('location', new URL('https://panel.example.com/#server/example/backups'));
});

const job = ApiDriveJob.parse({
  instance_id: 'example', archive: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.tar.zst', state: 'uploading',
  uploaded_bytes: 262144, total_bytes: 524288, error: '', updated_at: '2026-01-01T12:00:00Z',
});
const verified = '2026-01-01T12:00:00Z';

afterEach(() => vi.restoreAllMocks());

describe('Drive backup state', () => {
  it('blocks duplicate or unverified uploads and enables only failed/interrupted retry', () => {
    expect(canUploadBackup(undefined, undefined)).toBe(false);
    expect(canUploadBackup(verified, undefined)).toBe(true);
    expect(canUploadBackup(verified, job)).toBe(false);
    expect(canUploadBackup(verified, {...job, state: 'queued'})).toBe(false);
    expect(canUploadBackup(verified, {...job, state: 'uploaded'})).toBe(false);
    expect(canUploadBackup(verified, {...job, state: 'failed'})).toBe(true);
    expect(canUploadBackup(verified, {...job, state: 'interrupted'})).toBe(true);
    expect(isActiveDriveJob({...job, state: 'failed'})).toBe(false);
  });
  it('does not fabricate progress for an unknown size or reveal untrusted provider errors', () => {
    expect(driveProgress(job)).toBe(50);
    expect(driveProgress({...job, total_bytes: 0})).toBeUndefined();
    expect(driveProgress({...job, uploaded_bytes: 900000})).toBe(100);
    const active = renderToStaticMarkup(<DriveJob job={job} />);
    expect(active).toContain('aria-label="Google Drive upload progress"');
    expect(active).toContain('value="50"');
    const error = renderToStaticMarkup(<DriveJob job={{...job, state:'failed', error:'sensitive test detail'}} />);
    expect(error).toContain('Upload failed');
    expect(error).toContain('local snapshot is not removed');
    expect(error).not.toContain('sensitive test detail');
  });
  it('keeps connection availability explicit', () => {
    const status = ApiDriveStatus.parse({available:true, connected:true, folder:'TonimPanel Backups', message:'Private upstream text'});
    expect(driveStatusText(status, false)).toBe('Google Drive connected');
    expect(driveStatusText({...status, connected:false}, false)).toBe('Google Drive is not connected.');
    expect(driveStatusText(status, true)).toContain('Local backups remain available.');
  });
  it('rejects malformed responses and sends only selected instance and archive or world', async () => {
    const mock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(job), {status:202}));
    await createDriveBackup('example', 'world');
    expect(mock).toHaveBeenCalledWith('/api/drive/create', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', body: JSON.stringify({instance_id:'example', world:'world'}),
    }));
    mock.mockResolvedValue(new Response(JSON.stringify(job), {status:202}));
    await uploadDriveBackup('example', job.archive);
    expect(mock).toHaveBeenCalledWith('/api/drive/upload', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', body: JSON.stringify({instance_id:'example', archive:job.archive}),
    }));
    mock.mockResolvedValue(new Response(JSON.stringify({...job, instance_id:'other'}), {status:202}));
    await expect(createDriveBackup('example', 'world')).rejects.toThrow('Unexpected instance');
    expect(ApiDriveJob.safeParse({...job, access_token:'must-never-be-returned'}).success).toBe(false);
  });
});
