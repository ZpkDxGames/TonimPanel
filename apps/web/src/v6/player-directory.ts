import type { z } from 'zod';
import type { Roster, InstanceWorldRuntime } from '../contracts';
import type { Instance } from './live-adapters';

export type RosterData = z.infer<typeof Roster>;
export type RuntimeDetails = z.infer<typeof InstanceWorldRuntime>;
export const rosterMaxAgeMs = 15_000;
export const validRosterId = /^[a-z0-9][a-z0-9_-]{0,62}$/;
export const currentRoster = (data: RosterData | undefined, at: number, now: number, error: boolean, ready: boolean) =>
  ready && !error && data?.connected === true && at > 0 && at <= now + 3_000 && now - at < rosterMaxAgeMs;
export const javaBackends = (instances: readonly Instance[]) =>
  instances.filter(server => server.edition === 'java' && server.software !== 'velocity' && validRosterId.test(server.id));
export const activeBackend = (server: Instance) => server.status === 'online' || server.status === 'degraded';
export const stoppedBackend = (server: Instance) => server.status === 'offline' || server.status === 'crashed';
// Distinguish the native process lifetime so a restart cannot hydrate a new
// server session from the previous process's cached roster.
export const rosterGeneration = (server: Instance | undefined) => server ? `${server.pid??'unreported'}:${activeBackend(server)?'running':server.status}` : 'unknown';

export type RosterObservation = {
  server: Instance;
  state: 'current' | 'stopped' | 'transition' | 'loading' | 'unavailable' | 'stale';
  roster?: RosterData;
  at: number;
};
export type RosterSnapshot = {data?: RosterData; dataUpdatedAt: number; isError: boolean; isPending: boolean};
export type LastGood = {data: RosterData; at: number};

export function observation(server: Instance, query: RosterSnapshot | undefined, last: LastGood | undefined, now: number, ready: boolean): RosterObservation {
  const good = query?.data?.connected && query.dataUpdatedAt > 0
    ? { data: query.data, at: query.dataUpdatedAt }
    : last;
  if (ready && stoppedBackend(server)) return {server, state:'stopped', roster: good?.data, at: good?.at ?? 0};
  if (ready && !activeBackend(server)) return {server, state:'transition', roster: good?.data, at: good?.at ?? 0};
  if (query && activeBackend(server) && currentRoster(query.data, query.dataUpdatedAt, now, query.isError, ready))
    return {server,state:'current',roster:query.data,at:query.dataUpdatedAt};
  if (good) return {server,state:'stale',roster:good.data,at:good.at};
  if (ready && activeBackend(server) && query?.isPending && !query.isError) return {server,state:'loading',at:0};
  return {server,state:'unavailable',at:0};
}

type Membership = {
  serverId: string; serverName: string; software: Instance['software']; at: number;
  current: boolean; state: RosterObservation['state']; online: boolean; allowlisted: boolean; operator: boolean; banned: boolean;
  names: string[]; onlineNames: string[]; onlineReports:number;
};
export type DirectoryPlayer = {
  id: string; name: string; names: string[]; memberships: Membership[];
  online: Membership[]; stale: Membership[]; conflictingName: boolean;
};
export type DirectoryMode = 'online' | 'records';

function unique<T>(arr: readonly T[]) { return [...new Set(arr)]; }
function orderedNames(names: string[]) { return names.slice().sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base'}) || a.localeCompare(b)); }

/** UUID is the only join key; name ambiguity never becomes a merged identity. */
export function buildDirectory(observations: readonly RosterObservation[]): DirectoryPlayer[] {
  const players = new Map<string, {names:string[]; currentNames:string[]; memberships:Membership[]}>();
  for (const observed of observations) {
    const data = observed.roster;
    if (!data?.connected) continue;
    const current = observed.state === 'current';
    const members = new Map<string, Membership>();
    for (const [key, entries] of [
      ['online', data.online], ['allowlisted', data.allowlist], ['operator', data.operators], ['banned', data.bans],
    ] as const) {
      for (const entry of entries) {
        const membership = members.get(entry.id) ?? {
          serverId:observed.server.id,serverName:observed.server.name,software:observed.server.software,
          at:observed.at,current,state:observed.state,online:false,allowlisted:false,operator:false,banned:false,names:[],onlineNames:[],onlineReports:0,
        };
        membership[key] = true;
        if (!membership.names.includes(entry.name)) membership.names.push(entry.name);
        if (key==='online') {
          membership.onlineReports++;
          if(!membership.onlineNames.includes(entry.name)) membership.onlineNames.push(entry.name);
        }
        members.set(entry.id,membership);
      }
    }
    for (const [id, membership] of members) {
      const existing = players.get(id) ?? {names:[],currentNames:[],memberships:[]};
      existing.names.push(...membership.names);
      if (current && membership.online) existing.currentNames.push(...membership.onlineNames);
      existing.memberships.push(membership);
      players.set(id,existing);
    }
  }
  const nameIds = new Map<string, Set<string>>();
  for (const [id, player] of players) for (const name of unique(player.names.map(n=>n.toLowerCase()))) {
    const ids = nameIds.get(name) ?? new Set<string>();
    ids.add(id); nameIds.set(name, ids);
  }
  return [...players].map(([id, player]) => {
    const names=orderedNames(unique(player.names));
    const preferred=orderedNames(unique(player.currentNames));
    const memberships=player.memberships.sort((a,b)=>a.serverName.localeCompare(b.serverName) || a.serverId.localeCompare(b.serverId));
    return {
      id,name: preferred[0] ?? names[0] ?? id,names,memberships,
      online:memberships.filter(m=>m.current&&m.online),
      stale:memberships.filter(m=>!m.current&&m.online&&m.state!=='stopped'),
      conflictingName:names.length>1||names.some(n=>(nameIds.get(n.toLowerCase())?.size??0)>1),
    };
  }).sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'})||a.id.localeCompare(b.id));
}

export function coverage(observations: readonly RosterObservation[], players: readonly DirectoryPlayer[]) {
  const reporting=observations.filter(o=>o.state==='current').length;
  const stopped=observations.filter(o=>o.state==='stopped').length;
  const total=observations.length;
  const online=players.filter(p=>p.online.length>0).length;
  return { reporting, stopped,total,online,complete:total>0&&reporting+stopped===total,
    known:reporting+stopped>0, ambiguous:players.filter(duplicatePresence).length };
}

export function selectedMemberships(player: DirectoryPlayer, mode:DirectoryMode, serverId: string) {
  const members = player.memberships.filter(m=>serverId==='all'||m.serverId===serverId);
  return members.filter(m => mode==='online' ? m.online&&m.state!=='stopped' : m.allowlisted || m.operator || m.banned);
}
export function filterDirectory(players: readonly DirectoryPlayer[], mode:DirectoryMode, serverId:string, text:string) {
  const terms=text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return players.filter(player => {
    const visible = selectedMemberships(player,mode,serverId);
    if (!visible.length) return false;
    const words=[player.id,...player.names,...visible.map(m=>m.serverName)].join(' ').toLowerCase();
    return terms.every(term=>words.includes(term));
  });
}

// Exact-server details are permitted for a unique fresh online UUID even if
// another UUID uses the same nickname. Duplicate UUID rows (including within
// one roster) and overlapping server observations remain unresolved.
export function duplicatePresence(player:DirectoryPlayer) {
  return player.online.length>1 || player.online.some(m=>m.onlineReports!==1);
}
export function exactCurrentMembership(player:DirectoryPlayer, now:number) {
  const member=player.online[0];
  return player.online.length===1&&!duplicatePresence(player)&&member?.current&&Number.isFinite(member.at)&&member.at>0&&member.at<=now+3_000&&now-member.at<rosterMaxAgeMs
    ? member : undefined;
}
export function identityReadBlock(player:DirectoryPlayer,now:number) {
  if(player.conflictingName||player.names.length!==1) return 'Ambiguous nickname identity';
  if(duplicatePresence(player)) return 'Ambiguous current presence';
  if(!player.memberships.some(m=>m.current&&m.at>0&&m.at<=now+3_000&&now-m.at<rosterMaxAgeMs))return 'No current identity evidence';
  return undefined;
}
export function playerActionBlock(player:DirectoryPlayer,now:number) {
  if(player.memberships.some(m=>m.operator))return 'Protected operator record';
  return identityReadBlock(player,now);
}
export function blockedNicknameActions(players:readonly DirectoryPlayer[],now:number) {
  const out=new Map<string,string>();
  for(const player of players) {
    const reason=playerActionBlock(player,now);
    if(!reason)continue;
    for(const name of player.names)out.set(name.toLowerCase(),reason);
  }
  return out;
}
export function identityEvidence(player:DirectoryPlayer,directory:readonly DirectoryPlayer[]) {
  const names=new Set(player.names.map(n=>n.toLowerCase()));
  return [player,...directory.filter(other=>other.id!==player.id && other.names.some(n=>names.has(n.toLowerCase())))]
    .map(other=>({id:other.id,name:other.name,names:other.names,selected:other.id===player.id,memberships:other.memberships,
      sharedNames:other.names.filter(n=>names.has(n.toLowerCase()))}));
}

export function detailFor(player: DirectoryPlayer, serverId: string | undefined, runtime: RuntimeDetails | undefined, now: number, queryError: boolean, ready: boolean) {
  // Independent fresh samples: exact server from the request, exact UUID from
  // native roster and adapter. Nickname is never an identity join key.
  const member=exactCurrentMembership(player,now);
  if (!ready || queryError || !member || member.serverId!==serverId || !runtime?.sampled_at) return null;
  const at=Date.parse(runtime.sampled_at);
  if (!Number.isFinite(at)||now-at>=rosterMaxAgeMs||at-now>3_000) return null;
  const matches=runtime.players.filter(p=>p.uuid===player.id);
  const match=matches[0];
  return matches.length===1 && match ? {player:match,at} : null;
}

export function rosterStateLabel(state: RosterObservation['state']) {
  return ({
    current:'Reporting', stopped:'Stopped', transition:'Transitioning', loading:'Loading', unavailable:'Unavailable', stale:'Last reported',
  } as const)[state];
}
