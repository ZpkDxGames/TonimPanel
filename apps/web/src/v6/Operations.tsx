import { liveErrorMessage, type useLiveWorkspace } from './live';
import {
  useState,
  createContext,
  useContext,
  useEffect,
  useRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { InstanceOptions, storeOptions, type Config } from './InstanceOptions';
import { Modal } from './UI';
import type { Backup, Player, Snapshot, Server, Status, Log, Event } from './fixtures';
import { plotWindow } from './fixtures';
import { RESOURCE_TREND_SECONDS } from './resource-trend';
import {
  vaultId,
  eventTarget,
  readInstances,
  address,
  busy,
  running,
  clock,
  fmt,
  type SampledInstance,
} from './model';
import { useMenu, usePrefs, useToast, type Action } from './Overlays';
import { usePrompt } from './UI';

type Power = 'Kill task' | 'Start' | 'Stop' | 'Restart' | 'Delete';
type Frame = { at: number; servers: SampledInstance[] };
function frame(data: Snapshot, at: number): Frame {
  return { at, servers: readInstances({ ...data, updatedAt: at }).map(s =>
    s.telemetryStale ? {...s, cpu:null, memory:null, tps:null, mspt:null, ping:null, players:null} : s) };
}
type Services = {
  live?:ReturnType<typeof useLiveWorkspace>;
  configure: (c: Config) => void;
  playerActions: (p: Player) => Action[];
  setBackups: (id: string, items: Backup[]) => void;
  history: Frame[];
  resourceHistory: Frame[];
  windowSeconds: number;
  setWindow: (seconds: number) => void;
  power: (s: SampledInstance, op: Power) => void;
  snapshot: (s: SampledInstance) => void;
  command: (s: SampledInstance, line: string) => void;
  copy: (text: string, what: string) => void;
  dismiss: (event: Event) => void;
};
const Store = createContext<Services | null>(null);
export function useOperations(){
 const operations=useContext(Store);
 if(!operations)throw Error('Operations must be used within its provider.');
 return operations;
}
let seq = 0;
function log(s: Server, message: string, level: Log['level'] = 'INFO'): Log {
  const at = Date.now();
  return { at, id: 'local-' + at + '-' + ++seq, serverId: s.id, level, message };
}
function record(
  data: Snapshot,
  s: Server,
  title: string,
  message: string,
  level: Event['level'] = 'info',
): Snapshot {
  const line = log(s, message, level === 'warn' ? 'WARN' : 'INFO');
  const event: Event = {
    category: message.endsWith('.tar.gz') ? 'Backups' : 'Operations',
    urgency: level === 'warn' ? 'Medium' : 'Low',
    serverId: s.id,
    at: line.at,
    title,
    id: line.id,
    level,
    message,
  };
  return {
    ...data,
    events: [event, ...data.events].slice(0, 100),
    logs: [...data.logs, line].slice(-600),
  };
}
function edit(data: Snapshot, id: string, values: Partial<Server>): Snapshot {
  return { ...data, servers: data.servers.map((s) => (s.id === id ? { ...s, ...values } : s)) };
}
export function Operations({
  data,
  update,
  live,
  onLocalOption,
  children,
}: {
  data: Snapshot;
  onLocalOption: (id:string, patch:Pick<Server,'threshold'|'artwork'>)=>void;
  update: Dispatch<SetStateAction<Snapshot>>;
  live?:ReturnType<typeof useLiveWorkspace>;
  children: ReactNode;
}) {
  const [config, configure] = useState<Config | null>(null);
  const [person, inspect] = useState<Player | null>(null);
  useEffect(() => {if(!live)storeOptions(data.servers);}, [data.servers,live]);
  const ask = usePrompt(),
    toast = useToast(),
    prefs = usePrefs();
  // Preserve actual readings when the operator switches tabs or changes refresh interval.
  const [history, append] = useState(() => live?[]:data.history.slice(0, -1).map((p) => frame(data, p.at)));
  useEffect(() => {
    const sample = frame(data, data.updatedAt);
    append((old) => [
      ...old.filter((p) => p.at < sample.at && p.at >= sample.at - 1800000).slice(-1800),
      sample,
    ]);
  }, [data]);
  const [windowSeconds, setWindow] = useState(60);
  const jobs = useRef(new Map<string, number>());
  useEffect(() => {
    const timers = jobs.current;
    return () => {
      timers.forEach(timer=>{clearTimeout(timer);});
      timers.clear();
    };
  }, []);
  async function copy(text: string, what: string) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const field = document.createElement('textarea');
      const previous = document.activeElement;
      field.value = text;
      field.style.position = 'fixed';
      field.style.opacity = '0';
      (document.querySelector('dialog[open]') ?? document.body).append(field);
      field.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        /* Surface the failure below. */
      }
      field.remove();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    }
    toast(
      ok
        ? { title: what + ' copied', detail: 'Copied to your clipboard.', icon: 'copy' }
        : {
            title: 'Clipboard unavailable',
            detail: 'Allow clipboard access and try again.',
            icon: 'warning',
          },
    );
  }
  const requests=useRef(new Set<string>());
  const currentLive = useRef(live);
  useEffect(() => { currentLive.current = live; }, [live]);
  const submit=async(key:string,label:string,send:()=>Promise<void>)=>{
    if(!currentLive.current?.writeReady){toast({title:'Action unavailable',detail:'Reconnect to the daemon before retrying.',icon:'warning'});return;}
    if(requests.current.has(key))return;
    requests.current.add(key);
    try {await send();toast({title:label,detail:'Accepted by the daemon. Watch the instance for its reported state.'});}
    catch(error){toast({title:'Request failed',detail:liveErrorMessage(error),icon:'warning'});}
    finally{requests.current.delete(key);}
  };
  async function power(s: SampledInstance, op: Power) {
    if(live){
      if(op==='Delete'){
        if(s.state!=='offline'||!live.writeReady){toast({title:'Stop the instance first',detail:'Only an offline instance can be retired from the live panel.',icon:'warning'});return;}
        const answer=await ask({title:`Retire ${s.name}?`,detail:'This removes the instance from the panel and retires its directory on disk. Type the exact instance name to continue.',input:'Exact instance name',exactInput:true,accept:'Retire instance',danger:true});
        if(answer===null)return;
        if(answer!==s.name){toast({title:'Instance name does not match',detail:'Nothing was sent.',icon:'warning'});return;}
        await submit(s.id+':power','Instance retired',async()=>{await live.deleteInstance(s.id,s.name);location.hash='fleet';});
        return;
      }
      if(s.runtimeIssue&&(op==='Start'||op==='Restart')){toast({title:'Runtime unavailable',detail:'Check the Bedrock release and UDP ports on the VPS.',icon:'warning'});return;}
      if(busy(s)||!live.writeReady){toast({title:'Action unavailable',detail:'Wait for the instance and daemon to be ready.',icon:'warning'});return;}
      const action=op==='Kill task'?'kill':op==='Start'?'start':op==='Stop'?'stop':'restart';
      let countdownSeconds = 0;
      if(action!=='start'){
        const count = s.telemetryStale || s.players == null ? 'Player count unavailable.' :
          `${s.players} ${s.proxy ? 'players advertised by proxy' : 'players reported online'}.`;
        const consent=await ask({title:(action==='kill'?'Force kill':op)+' '+s.name+'?',
          detail:action==='kill'?`This bypasses graceful shutdown and may lose unsaved world data. ${count}`:`This changes the live Minecraft process. ${count}`,
          accept:action==='kill'?'Force kill':op,danger:true,
          ...(action==='kill'?{input:'Exact instance name',exactInput:true,holdName:s.name}:
          {countdown:!s.proxy && !s.bedrock && running(s) && (s.players == null || s.players > 0)})});
        if(!consent)return;
        if(action==='kill'&&consent!==s.name){
          toast({title:'Instance name does not match',detail:'Force kill was canceled; nothing was sent.',icon:'warning'});return;
        }
        if(consent==='countdown') countdownSeconds=30;
      }
      await submit(s.id+':power',op+' requested',async()=>{const current=currentLive.current;if(!current?.writeReady)throw Error('Connection changed');await current.power(s.id,action,action==='kill'?{confirmName:s.name}:{countdownSeconds});});return;
    }
    if (busy(s) || jobs.current.has(s.id)) return;
    if (op === 'Kill task' || (op !== 'Start' && prefs.confirmDestructive)) {
      const answer = await ask({
        title: op + ' ' + s.name + '?',
        detail:
          op === 'Delete'
            ? 'Remove this instance from the local preview. You can undo this action.'
            : 'This changes the simulated instance only. No server command will be sent.',
        accept: op === 'Kill task' ? op : op + ' instance',
        danger: true,
      });
      if (!answer) return;
    }
    if (op === 'Kill task') {
      update((d) =>
        record(
          edit(d, s.id, { state: 'offline' }),
          s,
          s.name + ' task killed',
          'Forced termination in the preview.',
          'warn',
        ),
      );
      toast({ title: s.name + ' stopped', detail: 'Simulated force stop.', icon: 'stop' });
      return;
    }
    if (op === 'Delete') {
      update((d) => edit(d, s.id, { deleted: true }));
      toast({
        title: s.name + ' removed',
        detail: 'Removed from this preview.',
        icon: 'trash',
        action: { label: 'Undo', run: () => update((d) => edit(d, s.id, { deleted: false })) },
      });
      return;
    }
    const step: Status = op === 'Start' ? 'starting' : op === 'Stop' ? 'stopping' : 'restarting';
    const state: Status = op === 'Stop' ? 'offline' : s.proxy ? 'degraded' : 'online';
    update((d) => edit(d, s.id, { state: step }));
    const timer = window.setTimeout(() => {
      jobs.current.delete(s.id);
      const name = op === 'Start' ? 'started' : op === 'Stop' ? 'stopped' : 'restarted';
      const boot = Date.now();
      update((d) =>
        record(
          edit(d, s.id, { state, boot }),
          s,
          s.name + ' ' + name,
          'Simulated process ' + name + '.',
          state === 'offline' ? 'info' : 'good',
        ),
      );
      toast({
        replaceKey: 'power-' + s.id,
        title: s.name + ' ' + name,
        detail: 'Local simulation complete.',
        icon: op.toLowerCase(),
      });
    }, 1250);
    jobs.current.set(s.id, timer);
  }
  async function snapshot(s: SampledInstance) {
    if(live){location.hash='#server/'+s.id+'/backups';return;}
    if (vaultId(s.id)) {
      location.hash = '#server/' + s.id + '/backups';
      toast({ title: 'VPS vault', detail: 'Choose a world in Backups.' });
      return;
    }
    const value = await ask({
      title: 'Create backup snapshot',
      detail: s.name + ' · Stored in this preview until reload.',
      accept: 'Create snapshot',
      input: 'Snapshot name',
      initial: s.id + '-' + clock(Date.now()).replaceAll(':', ''),
    });
    if (!value) return;
    const name = value.replace(/[^a-zA-Z0-9._-]+/g, '-') + '.tar.gz';
    if (data.backups.some((b) => b.serverId === s.id && b.name === name)) {
      toast({ title: 'Name already used', detail: 'Choose another snapshot name.', icon: 'warning' });
      return;
    }
    const backup = { serverId: s.id, name, size: s.proxy ? '8 MB' : '328 MB', at: Date.now() };
    update((d) =>
      record({ ...d, backups: [backup, ...d.backups] }, s, s.name + ' snapshot created', name, 'good'),
    );
    toast({
      title: 'Snapshot created',
      detail: name,
      icon: 'snapshot',
      action: {
        label: 'View',
        run: () => {
          location.hash = '#server/' + s.id + '/backups';
        },
      },
    });
  }
  function command(s: SampledInstance, line: string) {
    if(live){
      if(running(s)&&line.trim())void submit(s.id+':command','Command sent',()=>live.command(s.id,line.trim().replace(/^\//,'')));
      return;
    }
    if (!running(s) || !line.trim()) return;
    const input = line.trim().replace(/^\//, '');
    const replies: Record<string, string> = {
      list: s.proxy
        ? 'Proxy connections are unavailable in this preview.'
        : s.players + ' of ' + s.capacity + ' players online.',
      tps: s.proxy
        ? 'Velocity has no world ticks.'
        : 'Tick rate ' + fmt(s.tps, ' TPS', 1) + ' · ' + fmt(s.mspt, ' ms per tick'),
      'save-all': s.proxy ? 'Velocity has no world data.' : 'Saved all chunks.',
      status: s.name + ' · ' + fmt(s.ping, ' ms') + ' · Host CPU ' + fmt(s.cpu, '%', 1),
      help: s.proxy
        ? 'Available commands: status, list, help'
        : 'Available commands: tps, list, save-all, status, help',
    };
    const result = Object.hasOwn(replies, input.toLowerCase()) ? replies[input.toLowerCase()] : null;
    const lines = [
      log(s, '> ' + input),
      log(s, result ?? 'Unknown preview command. Try help.', result ? 'INFO' : 'ERROR'),
    ];
    update((d) => ({ ...d, logs: [...d.logs, ...lines].slice(-600) }));
    if (!result)
      toast({ title: 'Command failed', detail: 'Use help for preview commands.', critical: true });
  }
  function setBackups(id: string, items: Backup[]) {
    update((d) => ({ ...d, backups: [...items, ...d.backups.filter((b) => b.serverId !== id)] }));
  }
  function playerActions(p: Player): Action[] {
    const s = data.servers.find((x) => x.id === p.serverId);
    if(!s)return [];
    const server=s;
    if(live){
      const actions=[['Kick','kick'],['Ban','ban'],[p.op?'Deop':'Op',p.op?'deop':'op'],[p.listed?'Whitelist remove':'Whitelist add',p.listed?'allowlist_remove':'allowlist_add']] as const;
      return [{label:'Player stats',icon:'chart',run:()=>inspect(p)},...actions.map(([label,action])=>({label,icon:'shield',danger:true,disabled:!live.writeReady||!p.id,run:async()=>{
        const consent=await ask({title:label+' · '+p.name+'?',detail:'This applies to the live instance '+s.name+'.',accept:label,danger:true});
        if(consent)await submit(s.id+':player:'+p.id,label+' requested',()=>live.playerAction(s.id,p,action));
      }}))];
    }
    async function perform(label: string, patch?: Partial<Player>) {
      if (!running(server)) return;
      if (
        !(await ask({
          title: label + ' · ' + p.name + '?',
          detail: server.name + ' · Local simulation only.',
          accept: label,
          danger: !patch,
        }))
      )
        return;
      update((d) => {
        const current = d.servers.find((x) => x.id === server.id);
        if (!current || !running(current) || !d.players.includes(p)) return d;
        const players = patch
          ? d.players.map((x) => (x === p ? { ...x, ...patch } : x))
          : d.players.filter((x) => x !== p);
        const next = patch ? d : edit(d, server.id, { players: Math.max(0, (current.players ?? 1) - 1) });
        const result = record(
          { ...next, players },
          server,
          p.name + ' · ' + label,
          label + ' applied on ' + server.name + '.',
        );
        const entry=result.events[0];if(entry){entry.category='Players';entry.actor=p.name;}
        return result;
      });
      toast({ title: label + ' · ' + p.name, detail: server.name + ' · Simulation' });
    }
    const op = p.op ? 'Deop' : 'Op',
      list = p.listed ? 'Whitelist remove' : 'Whitelist add';
    return [
      { label: 'Player stats', icon: 'chart', run: () => inspect(p) },
      { label: 'Check location', icon: 'layers', run: () => inspect(p) },
      { label: op, icon: 'shield', divider: true, run: () => perform(op, { op: !p.op }) },
      { label: list, icon: 'users', run: () => perform(list, { listed: !p.listed }) },
      { label: 'Kick', icon: 'stop', danger: true, divider: true, run: () => perform('Kick') },
      { label: 'Ban', icon: 'lock', danger: true, run: () => perform('Ban') },
    ];
  }
  function dismiss(event: Event) {
    if(live){toast({title:'Audit history is read-only',detail:'Server audit entries cannot be removed.'});return;}
    update((d) => ({ ...d, events: d.events.filter((e) => e.id !== event.id) }));
    toast({
      title: 'Event dismissed',
      detail: event.title,
      action: {
        label: 'Undo',
        run: () => update((d) => ({ ...d, events: [...d.events, event].sort((a, b) => b.at - a.at) })),
      },
    });
  }
  return (
    <Store.Provider
      value={{
        live,
        configure,
        playerActions,
        setBackups,
        history: plotWindow(history, data.updatedAt, windowSeconds),
        resourceHistory: history.filter(row=>row.at>=data.updatedAt-RESOURCE_TREND_SECONDS*1000 && row.at<=data.updatedAt).slice(-960),
        windowSeconds,
        setWindow,
        power,
        snapshot,
        command,
        copy,
        dismiss,
      }}
    >
      {children}
      {config && (
        <InstanceOptions
          config={config}
          dismiss={() => configure(null)}
          apply={(values) => {
            if(live) onLocalOption(config.server.id,values);
            else update((d) => edit(d, config.server.id, values));
            configure(null);
          }}
        />
      )}
      {person && (
        <Modal title="Player stats" dismiss={() => inspect(null)}>
          {() => (
            <>
              <div className="row">
                <strong>{person.name}</strong>
                <small>{live?'Reported roster':'Simulated session'}</small>
              </div>
              <dl className="facts">
                {[
                  ['Instance', person.serverId],
                  ['World', person.world],
                  ['Location · X / Y / Z', person.coords],
                  ['IP address', person.ip],
                  ['Ping', fmt(person.ping,' ms')],
                  ['Joined', Number.isFinite(person.since)?new Date(person.since).toLocaleString():'Not available'],
                  ['Operator', person.op ? 'Yes' : 'No'],
                  ['Whitelist', person.listed ? 'Listed' : 'Unlisted'],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </Modal>
      )}
    </Store.Provider>
  );
}
export function useInstanceMenu(s: SampledInstance) {
  const ops = useOperations(),
    menu = useMenu(),
    base = '#server/' + s.id;
  const op = running(s) ? 'Stop' : 'Start';
  const items: Action[] = [
    {
      label: 'Open overview',
      icon: 'home',
      shortcut: 'O',
      run: () => {
        location.hash = base;
      },
    },
    {
      label: 'Open console',
      icon: 'console',
      shortcut: 'C',
      run: () => {
        location.hash = base + '/console';
      },
    },
    {
      label: op + ' instance',
      icon: op.toLowerCase(),
      divider: true,
      disabled: busy(s) || !!ops.live && !ops.live.writeReady,
      danger: op === 'Stop',
      run: () => ops.power(s, op),
    },
    {
      label: 'Restart instance',
      icon: 'restart',
      disabled: !running(s) || !!ops.live && !ops.live.writeReady,
      run: () => ops.power(s, 'Restart'),
    },
    { label: 'Create backup snapshot', icon: 'snapshot', disabled: busy(s), run: () => ops.snapshot(s) },
    {
      label: 'Copy server address',
      icon: 'copy',
      shortcut: 'A',
      run: () => ops.copy(address(s), 'Address'),
    },
    {
      label: 'Disk warning',
      icon: 'warning',
      divider: true,
      run: () => ops.configure({ server: s, kind: 'disk' }),
    },
    { label: 'Change icon', icon: 'layers', run: () => ops.configure({ server: s, kind: 'icon' }) },
    {
      label: 'Delete instance',
      icon: 'trash',
      disabled: ops.live ? s.state !== 'offline' || !ops.live.writeReady : busy(s),
      divider: true,
      danger: true,
      run: () => ops.power(s, 'Delete'),
    },
  ];
  return menu(items);
}
export function useEventMenu() {
  const ops = useOperations(),
    menu = useMenu();
  return (event: Event) =>
    menu([
      {
        label: event.serverId === 'vps' ? 'Open host metrics' : 'Jump to instance',
        icon: 'up',
        shortcut: 'O',
        run: () => {
          location.hash = eventTarget(event.serverId);
        },
      },
      {
        label: 'Copy event summary',
        icon: 'copy',
        shortcut: 'C',
        run: () =>
          ops.copy(
            [new Date(event.at).toLocaleString(), event.serverId, event.title, event.message].join(
              ' · ',
            ),
            'Event details',
          ),
      },
      { label: 'Dismiss event', divider: true, icon: 'close', run: () => ops.dismiss(event) },
    ]);
}
const previewBootEpoch=Date.now();
export const bootTime = (s: SampledInstance) =>
  s.boot ?? previewBootEpoch - (28 + ['survival','towny','lobby','velocity'].indexOf(s.id) * 5) * 3600000;
