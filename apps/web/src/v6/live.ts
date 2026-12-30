import { QueryClient, queryOptions, useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { request, RequestError } from '../api/request';
import {
  BedrockPilot, Action, ApiAuthLoginRequest, ApiAuthMe, ApiInstanceActionRequest, ApiInstanceCommand,
  ApiInstanceDelete, ApiInstanceList, ApiTelemetryHistory, InstanceRuntimeList, InstanceStorageList, InstanceWorldRuntime, AuditPage, Roster, V6BackupAction, V6Backups,
} from '../contracts';
import { connect, disconnect, getStream, listen, retryNow, subscribeSelection, useStream } from '../stores/telemetry';
import type { Event as ActivityEvent, Log } from './fixtures';
import { interval } from './model';
import type { Prefs } from './model';
import { consoleModels, hostRows, liveSnapshot } from './live-adapters';
import {hostReadings,paperReadings,IncidentBook,type Incident} from './incidents';
import type { Frame, Instance } from './live-adapters';
import { BoundedReads } from './bounded-reads';
import { rosterGeneration, validRosterId } from './player-directory';
import { uniqueInventoryIdentities } from './data-trust';

type Phase = 'checking' | 'signed-out' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';
type Power = z.infer<typeof ApiInstanceActionRequest>['action'];
type PlayerAction = z.infer<typeof Action>['action'];
type FetchOptions = { signal?: AbortSignal; method?: string; data?: unknown };

const liveClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, gcTime: 60_000, refetchOnReconnect: true, refetchIntervalInBackground: false },
  },
});
const sessionKey = ['v6-session'] as const;
const scope = ['v6-data'] as const;
const noFrames: Frame[] = [];
const noLogs: Log[] = [];

const emptyInstances: z.infer<typeof ApiInstanceList>['instances'] = [];
const emptyAudit: z.infer<typeof AuditPage>['items'] = [];

async function api<T>(schema: z.ZodType<T>, path: string, options: FetchOptions = {}): Promise<T> {
  return schema.parse(await request(path, {
    cache: 'no-store',
    signal: options.signal,
    method: options.method,
    ...(options.data === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options.data),
    }),
  }));
}

const sessionError = (e: unknown) => e instanceof RequestError && e.status === 401;
export function liveErrorMessage(e: unknown): string {
  if (e instanceof z.ZodError) return 'This server returned an incompatible response.';
  if (e instanceof RequestError) {
    switch (e.status) {
      case 400: return 'The server rejected the submitted values.';
      case 401: return 'Sign in to TonimPanel to continue.';
      case 403: return 'This action is not allowed.';
      case 404: return 'This resource is not available on the server.';
      case 409: return 'The daemon rejected the operation or the resource is busy. Check its current state before retrying.';
      case 429: return 'Too many attempts. Wait before trying again.';
      case 503: return 'The requested service is unavailable.';
      default: return 'TonimPanel could not finish the request.';
    }
  }
  if (e instanceof Error && e.name === 'OperatorUnavailable') return e.message;
  return 'Could not reach TonimPanel. Check the connection and try again.';
}

function unavailable(message: string): never {
  const error = new Error(message);
  error.name = 'OperatorUnavailable';
  throw error;
}
function instancePath(id: string, suffix = '') {
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id)) return unavailable('The instance identifier is invalid.');
  return '/api/instances/' + encodeURIComponent(id) + suffix;
}
function clearSession() {
  liveClient.setQueryData(sessionKey, null);
  void liveClient.cancelQueries({ queryKey: scope });
  liveClient.removeQueries({ queryKey: scope });
}


// One owner-scoped native roster cache for instance pages, Chat and Players.
// Limit simultaneous reads and cancel queued requests if their route unmounts.
const playerReads = new BoundedReads(4);
async function ownerPlayerRead<T>(schema: z.ZodType<T>, id: string, suffix: string, signal: AbortSignal): Promise<T> {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  try {
    return await playerReads.run(bounded, () => api(schema, instancePath(id,suffix),{signal:bounded}));
  } catch (error) {
    if (sessionError(error) && !signal.aborted) clearSession();
    throw error;
  }
}
function playerPolling(poll: boolean) {
  return (query: {state:{error:unknown}}) => {
    const error=query.state.error;
    return poll && !(error instanceof RequestError && (error.status===401||error.status===403)) ? 5_000 : false;
  };
}
function rosterOptions(id: string | undefined, enabled: boolean, poll = true, generation = 'unknown') {
  return queryOptions({
    queryKey:[...scope,'players',id,generation],
    queryFn:({signal})=>ownerPlayerRead(Roster,id??'','/players',signal),
    enabled:enabled&&!!id&&validRosterId.test(id),staleTime:3_000,gcTime:60_000,
    retry:false,refetchInterval:playerPolling(poll),refetchIntervalInBackground:false,
  });
}
function runtimeDetailOptions(id: string | undefined, enabled: boolean, poll = true, generation = 'unknown') {
  return queryOptions({
    queryKey:[...scope,'instance-runtime-details',id,generation],
    queryFn:({signal})=>ownerPlayerRead(InstanceWorldRuntime,id??'','/runtime-details',signal),
    enabled:enabled&&!!id&&validRosterId.test(id),staleTime:3_000,gcTime:60_000,
    retry:false,refetchInterval:playerPolling(poll),refetchIntervalInBackground:false,
  });
}
export function useRosterQueries(targets: readonly {id:string;enabled:boolean;generation?:string}[], poll = true) {
  return useQueries({queries:targets.map(target=>rosterOptions(target.id,target.enabled,poll,target.generation))},liveClient);
}
export function usePlayerRuntimeDetail(id: string | undefined, enabled: boolean, poll = true, generation = 'unknown') {
  return useQuery(runtimeDetailOptions(id,enabled,poll,generation),liveClient);
}

// Access data stays in the shared authenticated, memory-only cache. Never poll
// or retry a mutation; each action is based on a fresh reviewed revision.
export function useAccessQuery<T>(schema:z.ZodType<T>, path:string, enabled:boolean) {
  return useQuery({queryKey:[...scope,'access',path],enabled,staleTime:0,gcTime:0,retry:false,
    refetchOnWindowFocus:false,refetchOnReconnect:false,
    queryFn:async({signal})=>{
      try {return await api(schema,path,{signal:AbortSignal.any([signal,AbortSignal.timeout(10_000)])});}
      catch(error){if(sessionError(error)&&!signal.aborted)clearSession();throw error;}
    },
  },liveClient);
}
export async function submitAccess<T>(schema:z.ZodType<T>, path:string, data:unknown):Promise<T> {
  try {
    const result=await api(schema,path,{method:'POST',data,signal:AbortSignal.timeout(15_000)});
    return result;
  } catch(error) {
    if(sessionError(error))clearSession();
    throw error;
  } finally {
    void liveClient.invalidateQueries({queryKey:[...scope,'access']});
    void liveClient.invalidateQueries({queryKey:[...scope,'audit']});
  }
}

// Use the same owner-scoped cache as the rest of the live workspace. A task
// rejection hides the monitor immediately. Recheck the session so a real
// expiry also cancels every in-flight owner query and returns to sign-in.
export function useTaskQuery<T extends { sample_interval_ms: number }>(
  key: readonly (string | undefined)[],
  enabled: boolean,
  load: (signal: AbortSignal) => Promise<T>,
) {
  return useQuery<T>(
    {
      queryKey: [...scope, 'activity', ...key],
      enabled,
      gcTime: 0,
      staleTime: 0,
      retry: false,
      refetchInterval: (query) => {
        const error = query.state.error;
        if (error instanceof RequestError && (error.status === 401 || error.status === 403))
          return false;
        return query.state.data?.sample_interval_ms ?? 3000;
      },
      queryFn: async ({ signal }) => {
        try {
          return await load(AbortSignal.any([signal, AbortSignal.timeout(10000)]));
        } catch (error) {
          if (sessionError(error) && !signal.aborted) {
            void liveClient.invalidateQueries({ queryKey: sessionKey });
          }
          throw error;
        }
      },
    },
    liveClient,
  );
}

const ratio = (cadence: Prefs['cadence']) => interval[cadence];

export type ArchiveRange = '15m'|'1h'|'6h'|'24h'|'7d';
export function useArchive(range:ArchiveRange, enabled:boolean) {
  return useQuery({queryKey:[...scope,'metrics-archive',range],enabled,staleTime:60_000,gcTime:60_000,
    retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false,
    queryFn:async({signal})=>{
      try {
        const h=await api(ApiTelemetryHistory,'/api/vps/telemetry/history?range='+range,{signal:AbortSignal.any([signal,AbortSignal.timeout(10_000)])});
        const span={ '15m':900,'1h':3600,'6h':21600,'24h':86400,'7d':604800}[range];
        const step={ '15m':60,'1h':60,'6h':60,'24h':900,'7d':3600}[range];
        if(h.range!==range || h.bucket_seconds!==step || h.points.length!==span/step ||
          h.points.some((p,i)=>i>0 && Date.parse(p.timestamp)-Date.parse(h.points[i-1]?.timestamp??'')!==step*1000))
          throw new Error('Unexpected archive window');
        return h;
      }catch(e){if(sessionError(e)&&!signal.aborted)clearSession();throw e;}
    }},liveClient);
}

function useFrameHistory(enabled: boolean, cadence: Prefs['cadence']) {
  const ref = useRef<Frame[]>(noFrames);
  const [visible, show] = useState<Frame[]>(noFrames);
  useEffect(() => {
    if (!enabled) {
      ref.current = noFrames;
      show(noFrames);
      return;
    }
    let published = ref.current;
    let lastShown = 0;
    const emit = (sample: Frame) => {
      const cur = ref.current;
      if (sample.timestamp === cur.at(-1)?.timestamp) return;
      const time = Date.parse(sample.timestamp);
      const recent = cur.filter((old) => Date.parse(old.timestamp) >= time - 1_800_000);
      ref.current = [...recent.slice(-1800), sample];
      const tick = ratio(cadence);
      if (!document.hidden && (published.length === 0 || (tick > 0 && Date.now() - lastShown >= tick))) {
        published = ref.current;
        lastShown = Date.now();
        show(published);
      }
    };
    // The shared store owns transport, reconnect/HTTPS fallback, validation,
    // and stale detection. Only one subscription feeds the presentation ring.
    return subscribeSelection((stream) => stream.sample, () => { const sample = getStream().sample; if (sample) emit(sample); });
  }, [enabled, cadence]);
  return enabled ? visible : noFrames;
}

function useIncidents(enabled:boolean, frame:Frame|null, instances:Instance[], at:number, staleInstances:boolean, staleHost:boolean){
 const [book]=useState(()=>({current:new IncidentBook()}));
 const [result,set]=useState<{events:ActivityEvent[]; current:Incident[]; ready:string[]}>({events:[],current:[],ready:[]});
 useEffect(()=>{
   const b=book.current;
   if(!enabled){book.current=new IncidentBook();set({events:[],current:[],ready:[]});return;}
   const host=frame?hostReadings(frame):[], games=paperReadings(instances,at);
   if(staleHost)b.interrupt(true);else b.read(host);
    if(staleInstances)b.interrupt(false);
   if(!staleInstances && at>0){b.read(games);b.retain(new Set(['vps:cpu','vps:ram','vps:disk',...games.map(r=>r.key)]));}
   set({events:b.events,current:b.current,ready:b.readyKeys});
 },[book,enabled,frame,instances,at,staleInstances,staleHost]);
 return result;
}

function useConsole(enabled: boolean, instanceId: string | undefined) {
  const [state, display] = useState<{ id: string; logs: Log[]; dropped: number } | null>(null);
  useEffect(() => {
    if (!enabled || !instanceId) {
      display(null);
      return;
    }
    const id = instanceId;
    let buffer: Log[] = [];
    const seen = new Set<string>();
    let dropped = 0, serverDropped = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = listen(id, (batch) => {
        serverDropped = Math.max(serverDropped, batch.payload.dropped_count);
        for (const line of consoleModels(batch)) {
          if (seen.has(line.id)) continue;
          seen.add(line.id);
          buffer.push(line);
        }
        if (buffer.length > 10_000) {
          const excess = buffer.length - 10_000;
          for (const item of buffer.slice(0, excess)) seen.delete(item.id);
          buffer = buffer.slice(excess);
          dropped += excess;
        }
        if (timer === undefined) timer = setTimeout(() => {
          timer = undefined;
          display({ id, logs: buffer.slice(), dropped: dropped + serverDropped });
        }, 200);
      });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [enabled, instanceId]);
  return enabled && state && state.id === instanceId ? state : null;
}

// Detail-only feeds. Overview contains a mini-console and backup link; Worlds' available folders
// and Backups' vault require the registered listing. The command palette
// and event drawer still consume player roster/runtime details across tabs.
export function detailReadScope(tab:string|undefined){
  return {console:!tab||tab==='overview'||tab==='console',backups:!tab||tab==='overview'||tab==='worlds'||tab==='backups'};
}

export function useLiveWorkspace({ enabled, instanceId, instanceTab, cadence }: {
  enabled: boolean;
  instanceId?: string;
  instanceTab?: string;
  cadence: Prefs['cadence'];
}) {
  const session = useQuery({
    queryKey: sessionKey,
    queryFn: async ({ signal }) => {
      try {
        return await api(ApiAuthMe, '/api/auth/me', { signal });
      } catch (e) {
        if (sessionError(e)) return null;
        throw e;
      }
    },
    enabled, refetchInterval: 20_000, staleTime: 0,
  }, liveClient);
  const owner = enabled && !session.isError ? session.data ?? null : null;
  const signedIn = owner !== null;
  const rawId = instanceId && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(instanceId) ? instanceId : undefined;
  const instancesQuery = useQuery({
    queryKey: [...scope, 'instances'],
    queryFn: async ({ signal }) => (await api(ApiInstanceList, '/api/instances', { signal })).instances,
    enabled: signedIn, refetchInterval: 3_000, staleTime: 1_500,
  }, liveClient);
  const runtimeQuery=useQuery({
    queryKey:[...scope,'instance-runtime'],
    queryFn:({signal})=>api(InstanceRuntimeList,'/api/vps/instances/runtime',{signal}),
    enabled:signedIn,refetchInterval:5_000,staleTime:3_000,
  },liveClient);
  const storageQuery=useQuery({
    queryKey:[...scope,'instance-storage'],
    queryFn:({signal})=>api(InstanceStorageList,'/api/vps/instances/storage',{signal}),
    enabled:signedIn,refetchInterval:30_000,staleTime:15_000,
  },liveClient);
  const matchingInstances=instancesQuery.data?.filter(entry=>entry.id===rawId)??[];
  const realInstance=matchingInstances.length===1?matchingInstances[0]:undefined;
  const detailReads=detailReadScope(instanceTab);
  const backupId=detailReads.backups?rawId:undefined;
  const rosterQuery = useQuery(rosterOptions(rawId,signedIn&&realInstance?.edition==='java',cadence!=='paused',rosterGeneration(realInstance)),liveClient);
  const worldRuntimeQuery = useQuery(runtimeDetailOptions(rawId,signedIn&&realInstance?.software.toLowerCase()==='paper',cadence!=='paused',rosterGeneration(realInstance)),liveClient);
  const inventoryQuery = useQuery({
    queryKey: [...scope, 'backups', backupId],
    queryFn: ({ signal }) => api(V6Backups, instancePath(backupId ?? '', '/backups?view=v6'), { signal }),
    enabled: signedIn && !!backupId && !!realInstance && realInstance.software !== 'velocity',
    refetchInterval: 15_000, staleTime: 10_000,
  }, liveClient);
  const auditQuery = useQuery({
    queryKey: [...scope, 'audit'],
    queryFn: async ({ signal }) => (await api(AuditPage, '/api/audit?view=operations', { signal })).items,
    enabled: signedIn, refetchInterval: 10_000, staleTime: 5_000,
  }, liveClient);
  const historyQuery = useQuery({
    queryKey: [...scope, 'history'],
    queryFn: ({ signal }) => api(ApiTelemetryHistory, '/api/vps/telemetry/history?range=1h', { signal }),
    enabled: signedIn, refetchInterval: cadence === 'paused' ? false : 60_000, staleTime: 30_000,
  }, liveClient);

  const expired = [instancesQuery.error, runtimeQuery.error, storageQuery.error, worldRuntimeQuery.error, rosterQuery.error, inventoryQuery.error, auditQuery.error, historyQuery.error].some(sessionError)
    || (enabled && session.data === null);
  const authorized = signedIn && !expired;
  useEffect(() => {
    if (expired) clearSession();
  }, [expired]);

  const frames = useFrameHistory(authorized, cadence);

  const consoleState = useConsole(authorized&&detailReads.console&&!!realInstance,detailReads.console?rawId:undefined);
  useEffect(() => {
    if (authorized) {
      connect();
      // Always disconnect the current transport, including one opened by retry.
      return () => { disconnect(); };
    }
  }, [authorized]);

  useEffect(() => {
    if (!authorized) return;
    let last = 0;
    const touch = (event: Event) => {
      if (!event.isTrusted || Date.now() - last < 60_000) return;
      last = Date.now();
      void api(z.null(), '/api/auth/activity', { method: 'POST' }).catch((error: unknown) => {
        if (sessionError(error)) clearSession();
      });
    };
    document.addEventListener('pointerdown', touch, { passive: true });
    document.addEventListener('keydown', touch);
    return () => {
      document.removeEventListener('pointerdown', touch);
      document.removeEventListener('keydown', touch);
    };
  }, [authorized]);

  const transportPhase = useStream((stream) => stream.status);
  const stale = useStream((stream) => stream.stale);
  const reconnectAttempt = useStream((stream) => stream.attempt);
  const frame = frames.at(-1) ?? null;
  const instances = authorized ? instancesQuery.data ?? emptyInstances : emptyInstances;
  const audit = authorized ? auditQuery.data ?? emptyAudit : emptyAudit;
  const roster = authorized && !rosterQuery.isError ? rosterQuery.data ?? null : null;
  const runtime=authorized&&!runtimeQuery.isError ? runtimeQuery.data??null : null;
  const storage=authorized&&!storageQuery.isError ? storageQuery.data??null : null;
  const details=authorized&&!worldRuntimeQuery.isError?worldRuntimeQuery.data??null:null;
  const inventory = authorized && !inventoryQuery.isError ? inventoryQuery.data ?? null : null;
  const rollup = authorized ? historyQuery.data ?? null : null;
  const rows = useMemo(() => hostRows(frames, rollup), [frames, rollup]);
  const instanceReadingsStale = !instancesQuery.isSuccess || instancesQuery.isRefetchError || Date.now() - instancesQuery.dataUpdatedAt >= 9000;
  const {events:pressure,current:incidents,ready:observedSignals}=useIncidents(authorized,frame,instances,instancesQuery.dataUpdatedAt,instanceReadingsStale||cadence==='paused',stale||cadence==='paused');
  const snapshot = useMemo(() => liveSnapshot({
    frame, history: rows, instances, audit, roster, inventory, rollup, pressure, incidents, observedSignals, runtime, storage, details, instanceId: rawId,
    logs: consoleState?.logs ?? noLogs, now: Date.now(), stale, instancesStale: instanceReadingsStale,
  }), [frame, rows, instances, audit, roster, inventory, rollup, pressure, incidents, observedSignals, runtime, storage, details, rawId, consoleState, stale, instanceReadingsStale]);

  const identityValid = uniqueInventoryIdentities(instances.map(instance=>instance.id));
  const writeReady = identityValid && authorized && transportPhase === 'connected' && !stale
    && !instanceReadingsStale && instancesQuery.isSuccess && !instancesQuery.isRefetchError;
  const phase: Phase = session.isError ? 'disconnected' : session.isPending ? 'checking'
    : !authorized ? 'signed-out' : transportPhase === 'connected' && stale ? 'reconnecting' : transportPhase;
  const failure = session.error ?? instancesQuery.error ?? auditQuery.error ?? historyQuery.error;
  const error = failure && !sessionError(failure) ? liveErrorMessage(failure) : null;
  const writes = useRef(new Set<string>());
  async function mutate(key: string, path: string, method: string, data?: unknown) {
    if (!writeReady) unavailable('The panel is disconnected or stale. Reconnect before issuing commands.');
    if (writes.current.has(key)) unavailable('An operation is already pending. Check its outcome before trying again.');
    writes.current.add(key);
    try {
      await api(z.null(), path, { method, data });
    } catch (e) {
      if (sessionError(e)) clearSession();
      throw e;
    } finally {
      writes.current.delete(key);
      // The daemon may accept a write whose response is later interrupted.
      // Refresh authoritative state instead of automatically retrying the write.
      void liveClient.invalidateQueries({ queryKey: scope });
    }
  }
  return {
    snapshot,
    initialInventoryPending: authorized && instancesQuery.isPending,
    initialInventoryError: authorized && instancesQuery.isError && instancesQuery.data === undefined ? liveErrorMessage(instancesQuery.error) : null,
    owner: authorized ? owner : null,
    phase,
    reconnectAttempt,
    error,
    writeReady,
    inventoryIdentityValid: identityValid,
    inventoryError: inventoryQuery.isError ? liveErrorMessage(inventoryQuery.error) : null,
    rosterError: rosterQuery.isError ? liveErrorMessage(rosterQuery.error) : null,
    inventory,
    roster,
    live: { instances, frame, roster, inventory, history: frames, stale, rows, droppedConsole: consoleState?.dropped ?? 0 },
    async refreshInstances() {
      await liveClient.invalidateQueries({queryKey:[...scope,'instances']});
    },
    retry() {
      void session.refetch();
      void liveClient.invalidateQueries({ queryKey: scope });
      if (authorized) retryNow();
    },
    async login(username: string, password: string, totp: string) {
      const body = ApiAuthLoginRequest.parse({ username, password, totp });
      await liveClient.cancelQueries({ queryKey: sessionKey });
      const signed = await api(ApiAuthMe, '/api/auth/login', { method: 'POST', data: body });
      liveClient.removeQueries({ queryKey: scope });
      liveClient.setQueryData(sessionKey, signed);
    },
    async logout() {
      try {
        await api(z.null(), '/api/auth/logout', { method: 'POST' });
      } catch (e) {
        if (!sessionError(e)) throw e;
      }
      await liveClient.cancelQueries({ queryKey: sessionKey });
      clearSession();
    },
    power(id: string, action: Power, settings?: { countdownSeconds?: number; reason?: string; confirmName?:string }) {
      const data = ApiInstanceActionRequest.parse({
        action, confirm: true, confirm_name: settings?.confirmName??null, countdown_seconds: settings?.countdownSeconds ?? 0,
        reason: settings?.reason ?? '',
      });
      return mutate('power:' + id, instancePath(id, '/action'), 'POST', data);
    },
    command(id: string, command: string) {
      return mutate('command:' + id, instancePath(id, '/command'), 'POST', ApiInstanceCommand.parse({ command }));
    },
    playerAction(id: string, player: { id?: string; name: string }, action: PlayerAction) {
      const data = Action.parse({ action, player: { id: player.id, name: player.name }, confirm: true });
      return mutate('player:' + id + ':' + player.id, instancePath(id, '/players/action'), 'POST', data);
    },
    backupAction(id: string, data: z.infer<typeof V6BackupAction>) {
      return mutate('backup:' + id, instancePath(id, '/backups?view=v6'), 'POST', V6BackupAction.parse(data));
    },
    restoreBedrock(id:string,archive:string,confirmName:string) {
      return mutate('backup:'+id,instancePath(id,'/backups'),'POST',{operation:'restore',name:archive,confirm_name:confirmName});
    },
    deleteInstance(id: string, confirmName: string) {
      return mutate('power:' + id, instancePath(id), 'DELETE', ApiInstanceDelete.parse({ confirm_name: confirmName }));
    },
  };
}

// Fetch once for the signed-in workspace. A disabled or older daemon
// needs no periodic requests. Session invalidation clears this query too.
export function usePilotFeed(enabled: boolean, paused: boolean) {
  const query = useQuery<z.infer<typeof BedrockPilot> | null>({
    queryKey: [...scope, 'bedrock-pilot'],
    enabled, gcTime: 0, staleTime: 0,
    refetchInterval: q => paused || q.state.data === null ? false : 5000,
    queryFn: async ({signal}) => {
      try {
        return await api(BedrockPilot.nullable(), '/api/bedrock/status', {signal});
      } catch (error) {
        if (error instanceof RequestError && error.status === 404) return null;
        if (sessionError(error)) clearSession();
        throw error;
      }
    },
  }, liveClient);
  const sample = query.data;
  const expires = sample ? Date.parse(sample.observed_at) + 15_000 : 0;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!expires) return;
    const remaining = expires - Date.now();
    if (remaining <= 0 || remaining > 18_000) return;
    const timer = window.setTimeout(() => tick(x => x + 1), remaining + 1);
    return () => window.clearTimeout(timer);
  }, [expires]);
  if (!enabled || query.isPending || sample === null || sessionError(query.error)) return null;
  // A general network failure alone does not mean this server has a pilot.
  if (!sample && !(query.error instanceof RequestError && query.error.status === 503)) return null;
  const remaining = expires - Date.now();
  return {
    sample: !query.isError && remaining > 0 && remaining <= 18_000 ? sample ?? null : null,
    stale: !sample || query.isError || remaining <= 0 || remaining > 18_000,
    refresh: () => void query.refetch(),
    busy: query.isFetching,
  };
}
