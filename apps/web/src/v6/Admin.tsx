import { SkeletonRows } from './Skeleton';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import { request, RequestError } from '../api/request';
import { FileListing, FileMods, FileSettings, FileText, Rules, fixtures } from '../contracts';
import { liveErrorMessage } from './live';
import { useOperations } from './Operations';
import { FormPicker, Picker, usePrompt } from './UI';
import './styles/admin.css';

type AdminProps = { bedrock?:boolean; offline?:boolean; base: string; writeReady: boolean; publicServer: boolean; reportExpired: () => void };

const textLimit = 1024 * 1024;
const jarLimit = 256 * textLimit;
const bytes = (value: number) => value >= textLimit ? `${(value / textLimit).toFixed(2)} MiB` : `${value} B`;
const pathParam = (path: string) => `?path=${encodeURIComponent(path)}`;
const basename = (path: string) => path.split('/').at(-1) ?? '';

async function load<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  return schema.parse(await request(path, { signal, cache: 'no-store' }));
}
async function send(path: string, data: unknown, method = 'POST'): Promise<void> {
  const result = await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (result !== null) throw new Error('Unexpected write response');
}

function useJob({ writeReady, reportExpired }: AdminProps) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, report] = useState<{ error: boolean; message: string } | null>(null);
  async function run(job: () => Promise<void>, done: string, readOnly = false) {
    if (lock.current) return;
    if (!readOnly && !writeReady) {
      report({ error: true, message: 'Reconnect to the live panel before making changes.' });
      return;
    }
    lock.current = true;
    setBusy(true);
    report(null);
    try {
      await job();
      report({ error: false, message: done });
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) reportExpired();
      report({ error: true, message: liveErrorMessage(error) });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {
    busy,
    run,
    report,
    status: note?.error ? <p className="danger" role="alert">{note.message}</p> : (busy || note) ? <output>{busy ? 'Working…' : note?.message}</output> : null,
  };
}
function LoadState({ loading, error, retry, label }: { loading: boolean; error: unknown; retry: () => void; label: string }) {
  return loading ? <SkeletonRows label={`Reading ${label}…`}/> : (
    <div className="actions">
      <p role="alert">{liveErrorMessage(error)}</p>
      <button type="button" className="button" onClick={retry}>Retry {label}</button>
    </div>
  );
}
function AdminSection({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) {
  return <section className="panel v6-admin"><header><h2>{title}</h2><p>{detail}</p></header>{children}</section>;
}

const booleans = ['allow-list','allow-cheats','online-mode', 'pvp', 'white-list', 'allow-flight'];
const propertyGroups: readonly (readonly [string, ...string[]])[] = [
  ['Server', 'online-mode', 'motd', 'max-players', 'white-list'],
  ['World', 'view-distance', 'simulation-distance', 'spawn-protection'],
  ['Gameplay', 'gamemode', 'difficulty', 'pvp', 'allow-flight'],
];
const bdsPropertyGroups:typeof propertyGroups=[
 ['Server','server-name','allow-list','max-players'],
 ['World','view-distance','tick-distance'],
 ['Gameplay','gamemode','difficulty','allow-cheats'],
];
function propertyChoices(key: string): string[] | null {
  if (key === 'gamemode') return ['survival', 'creative', 'adventure', 'spectator'];
  if (key === 'difficulty') return ['peaceful', 'easy', 'normal', 'hard'];
  return booleans.includes(key) ? ['true', 'false'] : null;
}
function Settings(props: AdminProps) {
  const { base, writeReady, publicServer } = props;
  const ask = usePrompt();
  const q = useQuery({
    queryKey: ['v6-admin', base, 'settings'],
    queryFn: ({ signal }) => load(`${base}/settings`, FileSettings, signal),
    refetchOnWindowFocus: false,
  });
  const job = useJob(props);
  const [edits, edit] = useState<Record<string, string>>({});
  const [accepted, accept] = useState(false);
  const [draftRevision, setDraftRevision] = useState<string | null>(null);
  const data = q.data;
  const stored = Object.fromEntries(data?.entries.map(({ key, value }) => [key, value]) ?? []);
  const changes = data?.entries.flatMap(({ key, value }) =>
    edits[key] !== undefined && edits[key] !== value && !data.locked.includes(key) ? [{ key, value: edits[key] }] : [],
  ) ?? [];
  const save = async () => {
    if (!data || !changes.length) return;
    if(props.bedrock && changes.some(item=>item.key==='allow-list'&&item.value==='false')){
     if(!await ask({title:'Open the allowlist?',detail:'Any authenticated player who can reach this server may join after restart.',accept:'Disable allowlist',danger:true}))return;
    }
    if (publicServer && changes.some((item) => item.key === 'online-mode' && item.value === 'false')) {
      if (!await ask({ title: 'Disable player authentication?', detail: 'This is a public server. Turning off online mode allows unauthenticated players to impersonate names.', accept: 'Apply authentication change', danger: true })) return;
    }
    await job.run(async () => {
      await send(`${base}/settings`, fixtures.api_files_patch.parse({ revision: draftRevision ?? data.revision, changes }), 'PATCH');
      edit({});
      setDraftRevision(null);
      await q.refetch();
    }, 'Settings saved.');
  };
  return <AdminSection title="Server settings" detail="Edit supported server.properties fields. The daemon protects locked settings.">
    {job.status}
    {q.isError || !data ? <LoadState loading={q.isPending} error={q.error} retry={() => { void q.refetch(); }} label="settings" /> : <>
      {data.restart_required && <p className="warn">Restart required to apply these settings to the running process.</p>}
      {props.bedrock ? <p>Bedrock Edition · The server requires Xbox authentication. World and UDP bindings are managed by TonimPanel.</p> : data.eula ? <p>EULA accepted.</p> : <div className="actions">
        <label><input type="checkbox" checked={accepted} onChange={(e) => accept(e.target.checked)} /> I accept the <a className="link" href="https://www.minecraft.net/eula" target="_blank" rel="noreferrer">Minecraft EULA</a></label>
        <button type="button" className="button" disabled={!accepted || job.busy || !writeReady} onClick={() => {
          void job.run(async () => {
            await send(`${base}/eula`, fixtures.api_files_acceptance.parse({ accept: true }));
            await q.refetch();
          }, 'EULA acceptance saved.');
        }}>Accept EULA</button>
      </div>}
      {data.locked.length > 0 && <p>Locked: {data.locked.join(', ')}</p>}
      <form className="v6-admin-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {(props.bedrock?bdsPropertyGroups:propertyGroups).map(([title, ...keys]) => <fieldset className="v6-admin-grid" key={title} disabled={job.busy || !writeReady}>
          <legend>{title}</legend>
          {keys.filter((key) => key in stored).map((key) => {
            const choices = props.bedrock && key==='gamemode' ? ['survival','creative','adventure'] : propertyChoices(key);
            const value = edits[key] ?? stored[key] ?? '';
            function change(next: string) {
              if (draftRevision === null && data) setDraftRevision(data.revision);
              edit((current) => ({ ...current, [key]: next }));
            }
            return <label key={key} htmlFor={`setting-${key}`}>{key}
              {choices ? <Picker id={`setting-${key}`} label={key} fullWidth value={value} disabled={data.locked.includes(key)}
                change={change} items={[...(!choices.includes(value) ? [[value, value || 'Not configured']] : []), ...choices.map((choice) => [choice, choice])]} /> : key === 'motd' || key==='server-name' ? <input id={`setting-${key}`} maxLength={props.bedrock?100:256} value={value} disabled={data.locked.includes(key)} onChange={(event) => {
                const next = event.target.value;
                event.target.setCustomValidity(next.trim() !== next || next.includes('\\') || new TextEncoder().encode(next).length > 256 ? 'Use up to 256 bytes without backslashes or outer spaces.' : '');
                change(next);
              }} /> : <input id={`setting-${key}`} type="number" min={key==='tick-distance'?4:props.bedrock&&key==='view-distance'?5:key === 'spawn-protection' ? 0 : key === 'max-players' ? 1 : 3} max={key==='tick-distance'?12:key.endsWith('distance') ? 32 : 10000} value={value} disabled={data.locked.includes(key)} onChange={(event) => change(event.target.value)} required />}
            </label>;
          })}
        </fieldset>)}
        <div className="actions">
          <button type="submit" className="primary" disabled={!writeReady || !changes.length || job.busy}>Save changes</button>
          <button type="button" className="button" disabled={job.busy || !Object.keys(edits).length} onClick={() => { edit({}); setDraftRevision(null); void q.refetch(); }}>Discard changes</button>
          <span>{changes.length} unsaved fields</span>
        </div>
      </form>
    </>}
  </AdminSection>;
}

function Gamerules(props: AdminProps) {
  const { base, writeReady } = props;
  const q = useQuery({
    queryKey: ['v6-admin', base, 'gamerules'],
    queryFn: ({ signal }) => load(`${base}/gamerules`, Rules, signal),
    refetchOnWindowFocus: true,
    refetchInterval: 5000,
  });
  const [selection, select] = useState('');
  const job = useJob(props);
  const rule = q.data?.rules.find((entry) => entry.key === selection) ?? q.data?.rules[0];
  return <AdminSection title="Gamerules" detail="Update rules through the instance’s native Minecraft Management Protocol.">
    {job.status}
    {q.isError || !q.data ? <LoadState loading={q.isPending} error={q.error} retry={() => { void q.refetch(); }} label="gamerules" /> : (
      !q.data.connected || !rule ? <output>{q.data.connected ? 'This instance reported no editable gamerules.' : 'The native management connection is unavailable.'}</output> : (
      <form className="v6-admin-grid" onSubmit={(event) => {
        event.preventDefault();
        const value = new FormData(event.currentTarget).get('value');
        void job.run(async () => {
          await send(`${base}/gamerules`, fixtures.api_gamerule_change.parse({ key: rule.key, value }), 'PATCH');
          await q.refetch();
        }, 'Gamerule update accepted.');
      }}>
        <label htmlFor="gamerule-rule">Rule<Picker id="gamerule-rule" label="Rule" fullWidth value={rule.key} disabled={job.busy}
          change={select} items={q.data.rules.map((entry) => [entry.key, entry.key])} /></label>
        <label htmlFor="gamerule-value" key={`${rule.key}:${rule.value}`}>Value
          {rule.type === 'boolean'
            ? <FormPicker id="gamerule-value" name="value" label="Value" defaultValue={rule.value} disabled={job.busy} items={[['true', 'true'], ['false', 'false']]} />
            : <input id="gamerule-value" name="value" type="number" min={-2147483648} max={2147483647} step={1} required defaultValue={rule.value} disabled={job.busy} />}
        </label>
        <button type="submit" className="primary" disabled={!writeReady || job.busy}>Update rule</button>
      </form>
    ))}
  </AdminSection>;
}

function uploadJar(base: string, file: File, progress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/upload${pathParam(file.name)}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.min(100, Math.round(100 * event.loaded / event.total)));
    };
    xhr.onload = () => { if (xhr.status === 204) resolve(); else reject(new RequestError(xhr.status)); };
    xhr.onerror = () => reject(new Error('Upload connection interrupted'));
    xhr.onabort = () => reject(new Error('Upload canceled'));
    xhr.send(file);
  });
}
function Mods(props: AdminProps) {
  const { base, writeReady } = props;
  const ask = usePrompt();
  const job = useJob(props);
  const q = useQuery({ queryKey: ['v6-admin', base, 'mods'], queryFn: ({ signal }) => load(`${base}/mods`, FileMods, signal) });
  const [filter, find] = useState('');
  const [progress, track] = useState<number | null>(null);
  const list = q.data?.items.filter((item) => item.name.toLowerCase().includes(filter.toLowerCase()));
  async function upload(file: File) {
    if (!/^[a-z0-9._-]+\.jar$/i.test(file.name) || file.size === 0 || file.size > jarLimit) {
      job.report({ error: true, message: 'Choose a non-empty JAR of at most 256 MiB with a safe filename.' });
      return;
    }
    if (!await ask({ title: 'Install this JAR?', detail: `${file.name} will be uploaded to the instance. Only install JARs you trust; they run with the Minecraft service’s permissions.`, accept: 'Upload JAR', danger: true })) return;
    track(0);
    try {
      await job.run(async () => { await uploadJar(base, file, track); await q.refetch(); }, 'JAR uploaded.');
    } finally {
      track(null);
    }
  }
  return <AdminSection title="Mods & plugins" detail="Manage trusted JARs and the Minecraft launcher without leaving the panel.">
    {job.status}
    {q.isError || !q.data ? <LoadState loading={q.isPending} error={q.error} retry={() => { void q.refetch(); }} label="JARs" /> : <>
      <p>256 MiB maximum. <code>server.jar</code> replaces the launcher{q.data.folder ? `; other JARs go into /${q.data.folder}.` : '.'}</p>
      {q.data.restart_required && <p className="warn">Restart required.</p>}
      <div className="v6-admin-grid">
        <label>Upload JAR<input type="file" accept=".jar" disabled={job.busy || !writeReady} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }} /></label>
        <label>Search JARs<input type="search" value={filter} onChange={(event) => find(event.target.value)} /></label>
      </div>
      {progress !== null && <progress aria-label="JAR upload progress" value={progress} max={100} />}
      {list?.length ? <ul className="v6-admin-list">{list.map((item) => (
        <li key={item.name}><div><strong>{item.name}</strong><p>{item.enabled ? 'Enabled' : 'Disabled'} · {bytes(item.size)}{item.version ? ` · ${item.version}` : ''}</p></div>
          {item.name !== 'server.jar' && <button type="button" className="button" disabled={job.busy || !writeReady} onClick={async () => {
            const action = item.enabled ? 'Disable' : 'Enable';
            if (!await ask({ title: `${action} ${item.name}?`, detail: 'The daemon stages this change. A running server may require a restart.', accept: action })) return;
            void job.run(async () => { await send(`${base}/toggle`, fixtures.api_files_toggle.parse({ name: item.name })); await q.refetch(); }, 'JAR state updated.');
          }}>{item.enabled ? 'Disable' : 'Enable'}</button>}
        </li>
      ))}</ul> : <p>No matching JARs.</p>}
    </>}
  </AdminSection>;
}

function Files(props: AdminProps) {
  const { base } = props;
  const ask = usePrompt();
  const job = useJob(props);
  const [folder, cd] = useState('');
  const [file, open] = useState<{ path: string; value: string; original: string | null } | null>(null);
  const q = useQuery({ queryKey: ['v6-admin', base, 'files', folder], queryFn: ({ signal }) => load(`${base}/files${pathParam(folder)}`, FileListing, signal), refetchOnWindowFocus: false });
  const writeReady=props.writeReady && (!props.bedrock || (props.offline && folder.split('/')[0]!=='worlds'));
  const filePath = (name: string) => folder ? `${folder}/${name}` : name;
  const dirty = file !== null && (file.original === null || file.original !== file.value);
  async function leave() {
    return !dirty || !!await ask({ title: 'Discard unsaved edits?', detail: 'Your changes to this text file have not been saved.', accept: 'Discard edits', danger: true });
  }
  async function saveFile() {
    if (!file) return;
    if (file.value.includes('\0') || new TextEncoder().encode(file.value).length > textLimit) {
      job.report({ error: true, message: 'Text files must be at most 1 MiB and contain no NUL characters.' });
      return;
    }
    const currentFile = file;
    await job.run(async () => {
      if (currentFile.original !== null) {
        const current = await load(`${base}/text${pathParam(currentFile.path)}`, FileText);
        if (current.content !== currentFile.original) throw new RequestError(409);
      } else {
        const parent = await load(`${base}/files${pathParam(folder)}`, FileListing);
        if (parent.entries.some((entry) => entry.name === basename(currentFile.path))) throw new RequestError(409);
      }
      await send(`${base}/text`, FileText.parse({ path: currentFile.path, content: currentFile.value }), 'PUT');
      open({ ...currentFile, original: currentFile.value });
      await q.refetch();
    }, 'Text file saved.');
  }
  return <AdminSection title="Files" detail={props.bedrock?'Stop Bedrock before editing text files. Worlds are read-only here. Use Backups for consistent offline snapshots.':'Browse the instance directory and edit permitted UTF-8 files. Protected paths remain unavailable.'}>
    {job.status}
    <div className="actions"><code className="v6-admin-path">/{folder}</code>{folder && <button type="button" className="button" disabled={job.busy} onClick={async () => {
      if (await leave()) { open(null); cd(folder.split('/').slice(0, -1).join('/')); }
    }}>Parent directory</button>}</div>
    {q.isError || !q.data ? <LoadState loading={q.isPending} error={q.error} retry={() => { void q.refetch(); }} label="files" /> : <>
      <ul className="v6-admin-list" aria-label="Directory contents">
        {q.data.entries.map((entry) => <li key={entry.name}>
          <span>{entry.name}{entry.directory ? '/' : ''}</span>
          {entry.directory || entry.editable ? <button type="button" className="button" disabled={job.busy} aria-label={`${entry.directory ? 'Open' : 'Edit'} ${entry.name}`} onClick={async () => {
            if (!await leave()) return;
            const next = filePath(entry.name);
            if (entry.directory) { open(null); cd(next); return; }
            void job.run(async () => {
              const result = await load(`${base}/text${pathParam(next)}`, FileText);
              if (result.path !== next) throw new RequestError(409);
              open({ path: result.path, value: result.content, original: result.content });
            }, 'Text file opened.', true);
          }}>{entry.directory ? 'Open folder' : writeReady ? 'Edit file' : 'View file'}</button> : <small>{bytes(entry.size)} · Read-only</small>}
        </li>)}
      </ul>
      {!q.data.entries.length && <p>This directory is empty.</p>}
      <form className="v6-admin-grid" onSubmit={async (event) => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get('filename');
        if (typeof name !== 'string' || !await leave()) return;
        if (q.data.entries.some((entry) => entry.name === name)) {
          job.report({ error: true, message: 'A file or directory with that name already exists.' });
          return;
        }
        open({ path: filePath(name), value: '', original: null });
      }}>
        <label>New text file<input name="filename" placeholder="notes.txt" required maxLength={88} pattern="[A-Za-z0-9_]+[.](txt|json|yml|yaml|cfg|toml|md)" /></label>
        <button type="submit" className="button" disabled={job.busy || !writeReady}>New file</button>
      </form>
    </>}
    {file && <form className="v6-admin-form" onSubmit={(event) => { event.preventDefault(); void saveFile(); }}>
      <label>Text editor: <code>{file.path}</code>
        <textarea value={file.value} rows={10} readOnly={!writeReady || job.busy} onChange={(event) => { const value = event.target.value; open((current) => current ? { ...current, value } : null); }} />
      </label>
      <div className="actions">
        <button type="submit" className="primary" disabled={!dirty || !writeReady || job.busy}>Save file</button>
        <button type="button" className="button" disabled={job.busy} onClick={async () => { if (await leave()) open(null); }}>Close editor</button>
        {file.original !== null && <button type="button" className="button danger" disabled={!writeReady || job.busy} onClick={async () => {
          const target = file.path;
          const name = basename(target);
          const input = await ask({ title: 'Delete this text file?', detail: `This permanently deletes /${target}. Type ${name} to confirm.`, input: 'Exact filename', exactInput: true, accept: 'Delete file', danger: true });
          if (input === null) return;
          if (input !== name) { job.report({ error: true, message: 'Filename did not match. No file was deleted.' }); return; }
          void job.run(async () => {
            await send(`${base}/text`, fixtures.api_files_delete.parse({ path: target, confirm: true }), 'DELETE');
            open(null);
            await q.refetch();
          }, 'Text file deleted.');
        }}>Delete file</button>}
      </div>
    </form>}
  </AdminSection>;
}

export function InstanceAdmin({ id, section }: { id: string; section: string }) {
  const { live } = useOperations();
  if (!live || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id))
    return <AdminSection title="Server administration" detail="Administration requires a real authenticated instance." />;
  const instance = live.live.instances.find((item) => item.id === id);
  const props: AdminProps = { bedrock:instance?.edition==='bedrock',offline:instance?.status==='offline', base: `/api/instances/${encodeURIComponent(id)}`, writeReady: live.writeReady, publicServer: instance?.exposure === 'public', reportExpired: live.retry };
  if (section === 'settings') return instance?.software === 'velocity'
    ? <AdminSection title="Server settings" detail="Velocity uses proxy configuration rather than server.properties. Browse its supported files in Files." />
    : <Settings key={id} {...props} />;
  if (section === 'gamerules') return <Gamerules key={id} {...props} />;
  if (section === 'mods') return <Mods key={id} {...props} />;
  if (section === 'files') return <Files key={id} {...props} />;
  return <AdminSection title="Server administration" detail="This tool is unavailable." />;
}
