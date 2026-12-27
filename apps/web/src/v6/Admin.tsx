import { instanceAdminTabs } from './routing';
import {PluginManager} from "./PluginManager";
import type {Artifact} from "./plugin-review";
import { SkeletonRows } from './Skeleton';
import { Icon } from './Icon';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import { request, RequestError } from '../api/request';
import { FileSettings, Rules, fixtures } from '../contracts';
import { liveErrorMessage } from './live';
import { useOperations } from './Operations';
import { FormPicker, Picker, usePrompt } from './UI';
import './styles/admin.css';

const FileStudio=lazy(()=>import("./FileStudio").then(m=>({default:m.FileStudio})));
type AdminProps = { bedrock?:boolean; offline?:boolean; base: string; writeReady: boolean; publicServer: boolean; reportExpired: () => void };

const textLimit = 1024 * 1024;
const jarLimit = 256 * textLimit;
const pathParam = (path: string) => `?path=${encodeURIComponent(path)}`;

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
  return <section className="panel v6-admin"><header><span className="studio-kicker"><Icon name="settings" size={13}/> Instance controls</span><h2>{title}</h2><p>{detail}</p></header>{children}</section>;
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
      <aside className="admin-guardrail" aria-label="Configuration safeguards">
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
      {data.locked.length > 0 && <p className="admin-locked">Locked: <code>{data.locked.join(', ')}</code></p>}
      </aside>
      <form className="v6-admin-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {(props.bedrock?bdsPropertyGroups:propertyGroups).map(([title, ...keys]) => <fieldset className="v6-admin-grid" key={title} disabled={job.busy || !writeReady}>
          <legend>{title}</legend>
          {!keys.some(key => key in stored) && <small className="admin-group-empty">No supported fields reported in this group.</small>}
          {keys.filter((key) => key in stored).map((key) => {
            const choices = props.bedrock && key==='gamemode' ? ['survival','creative','adventure'] : propertyChoices(key);
            const value = edits[key] ?? stored[key] ?? '';
            function change(next: string) {
              if (draftRevision === null && data) setDraftRevision(data.revision);
              edit((current) => ({ ...current, [key]: next }));
            }
            return <label key={key} data-setting-key={key} htmlFor={`setting-${key}`}>{key}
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

function uploadJar(base: string, file: File, progress: (percent: number) => void, launcher=false): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", base+"/upload"+pathParam(file.name)+(launcher?"&view=launcher":""));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.min(100, Math.round(100 * event.loaded / event.total)));
    };
    xhr.onload = () => { if (xhr.status === 204) resolve(); else reject(new RequestError(xhr.status)); };
    xhr.onerror = () => reject(new Error('Upload connection interrupted'));
    xhr.onabort = () => reject(new Error('Upload canceled'));
    xhr.send(file);
  });
}
function Mods(props: AdminProps & {label:"Plugins"|"Mods";peers:{id:string;name:string}[]}) {
 const {base,writeReady}=props, ask=usePrompt(),job=useJob(props);
 const [progress,track]=useState<number|null>(null);
 async function upload(file:File,launcher:boolean){
   if (!/^[a-z0-9._-]+[.]jar$/i.test(file.name)||file.size===0||file.size>jarLimit||(launcher?file.name!=="server.jar":file.name.toLowerCase()==="server.jar")){
    job.report({error:true,message:launcher?"Select an exact server.jar (max 256 MiB).":"Select a trusted plugin JAR (max 256 MiB); server.jar uses the separate launcher action."});return false;
   }
   if(launcher&&!props.offline)return false;
   if(!await ask({title:launcher?"Replace this stopped instance's launcher?":"Upload this plugin JAR?",detail:launcher?"This replaces server.jar. Keep a verified cold backup and confirm the target Minecraft/platform build before starting. The panel does not validate runtime compatibility.":file.name+" is executable code. Only install a JAR you trust. The file action does not prove startup compatibility.",accept:launcher?"Replace server.jar":"Upload plugin",danger:true}))return false;
   track(0);let completed=false;
   try{await job.run(async()=>{await uploadJar(base,file,track,launcher);completed=true},launcher?"Launcher replaced on disk; startup is unverified.":"Plugin JAR uploaded on disk.");}finally{track(null)}
   return completed;
 }
 async function toggle(item:Artifact){
   const verb=item.disk_state==="installed"?"Disable":"Enable", name=item.filename;
   if(!await ask({title:verb+" "+name+"?",detail:"This changes the local filename. A running server may require a restart; no plugin hot-reload is issued.",accept:verb}))return false;
   let completed=false;await job.run(async()=>{await send(base+"/toggle",fixtures.api_files_toggle.parse({name}));completed=true},"Local file state updated.");return completed;
 }
 return <PluginManager base={base} label={props.label} peers={props.peers} offline={!!props.offline} writeReady={writeReady} busy={job.busy} status={job.status} progress={progress} upload={upload} toggle={toggle} reportExpired={props.reportExpired}/>;
}
export function InstanceAdmin({ id, section }: { id: string; section: string }) {
  const { live } = useOperations();
  if (!live || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id))
    return <AdminSection title="Server administration" detail="Administration requires a real authenticated instance." />;
  const instance = live.live.instances.find((item) => item.id === id);
  if(!instance||!instanceAdminTabs(instance.software==='velocity',instance.edition==='bedrock').some(tab=>tab.toLowerCase()===section))
    return <AdminSection title="Server administration" detail="This tool is unavailable for the selected runtime." />;
  const props: AdminProps = { bedrock:instance?.edition==='bedrock',offline:instance?.status==='offline', base: `/api/instances/${encodeURIComponent(id)}`, writeReady: live.writeReady, publicServer: instance?.exposure === 'public', reportExpired: live.retry };
  if (section === 'settings') return instance?.software === 'velocity'
    ? <AdminSection title="Server settings" detail="Velocity uses proxy configuration rather than server.properties. Browse its supported files in Files." />
    : <Settings key={id} {...props} />;
  if (section === 'gamerules') return <Gamerules key={id} {...props} />;
  if (section === 'mods') return <Mods key={id} {...props} label={instance?.software==='fabric'||instance?.software==='neoforge'?'Mods':'Plugins'} peers={live.live.instances.filter(s=>s.id!==id&&s.edition==='java'&&s.software===instance?.software).map(s=>({id:s.id,name:s.name}))}/>;
  if (section === 'files') return <Suspense fallback={<SkeletonRows label="Loading File Studio"/>}><FileStudio key={id} {...props}/></Suspense>;
  return <AdminSection title="Server administration" detail="This tool is unavailable." />;
}
