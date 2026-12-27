import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ApiInstanceSummary, InstanceWorldRuntime, Roster } from '../contracts';
import { BoundedReads } from './bounded-reads';
import {
  javaBackends, activeBackend, observation, buildDirectory, coverage, filterDirectory,
  currentRoster, detailFor, rosterGeneration, type RosterData, type RosterObservation,
  exactCurrentMembership, duplicatePresence, identityEvidence, identityReadBlock, playerActionBlock, blockedNicknameActions,
} from './player-directory';

const fixture=(name:string)=>JSON.parse(readFileSync(new URL(`../../../../contracts/fixtures/api_${name}.json`,import.meta.url),'utf8'));
const base=ApiInstanceSummary.parse(fixture('instance_summary'));
const now=Date.parse('2026-12-26T12:00:00Z');
const player=(suffix:number,name:string)=>({id:`00000000-0000-4000-8000-${String(suffix).padStart(12,'0')}`,name});
const alex=player(1,'Alex'),moving=player(2,'Moving'),sameA=player(3,'SameName'),sameB=player(4,'samename'),invite=player(5,'Invitee');
const server=(id:string,status=base.status,software=base.software)=>ApiInstanceSummary.parse({...base,id,name:id,status,software,edition:software==='bds'?'bedrock':'java'});
const data=(online:RosterData['online'],records:Partial<RosterData>={}):RosterData=>Roster.parse({
  connected:true,online,allowlist:[],operators:[],bans:[],history:[],...records,
});
const current=(id:string,roster:RosterData):RosterObservation=>observation(server(id,'online','paper'),{data:roster,dataUpdatedAt:now,isError:false,isPending:false},undefined,now,true);

describe('authoritative directory identity',()=>{
  it('excludes Velocity and Bedrock, not an unavailable Java backend',()=>{
    const rows=[server('lobby','online','paper'),server('smp','offline','paper'),server('velocity','online','velocity'),server('bedrock','online','bds')];
    expect(javaBackends(rows).map(p=>p.id)).toEqual(['lobby','smp']);
    expect(activeBackend(server('lobby','online','paper'))).toBe(true);
  });
  it('deduplicates UUIDs but warns on multiple current locations and nickname collisions',()=>{
    const reports=[current('lobby',data([alex,moving,sameA])),current('smp',data([moving,sameB]))];
    const roster=buildDirectory(reports);
    expect(roster).toHaveLength(4);
    expect(roster.find(p=>p.id===moving.id)?.online.map(m=>m.serverId)).toEqual(['lobby','smp']);
    expect(coverage(reports,roster)).toMatchObject({online:4,reporting:2,total:2,complete:true,ambiguous:1});
    expect(roster.filter(p=>p.conflictingName).map(p=>p.id).sort()).toEqual([sameA.id,sameB.id].sort());
  });
  it('uses actual online nickname before other record aliases for same UUID',()=>{
    const roster=buildDirectory([current('lobby',data([alex],{allowlist:[{...alex,name:'OldAlias'}]}))]);
    expect(roster[0]).toMatchObject({name:'Alex',names:['Alex','OldAlias'],conflictingName:true});
  });
  it('distinguishes backend records from currently observed roster and filters by UUID/name/server',()=>{
    const reports=[current('lobby',data([alex],{allowlist:[alex,invite],operators:[alex]})),current('smp',data([moving],{bans:[invite]}))];
    const all=buildDirectory(reports);
    expect(filterDirectory(all,'online','all','Invitee')).toEqual([]);
    expect(filterDirectory(all,'records','all','invitee').map(r=>r.id)).toEqual([invite.id]);
    expect(filterDirectory(all,'records','smp',invite.id).map(r=>r.id)).toEqual([invite.id]);
    expect(filterDirectory(all,'records','lobby','Moving')).toEqual([]);
    expect(filterDirectory(all,'online','smp','moving smp').map(r=>r.id)).toEqual([moving.id]);
  });
});

describe('roster availability and details',()=>{
  it('scopes cache keys by observed process lifetime and transition state',()=>{
    const running=server('lobby','online','paper');
    expect(rosterGeneration({...running,pid:100})).not.toBe(rosterGeneration({...running,pid:101}));
    expect(rosterGeneration({...running,pid:100,status:'restarting'})).not.toBe(rosterGeneration({...running,pid:100}));
    expect(rosterGeneration({...running,pid:100,status:'degraded'})).toBe(rosterGeneration({...running,pid:100}));
  });
  const roster=data([alex],{allowlist:[invite]});
  const backend=server('lobby','online','paper');
  const q={data:roster,dataUpdatedAt:now,isError:false,isPending:false};
  it('never counts stale, failed or disconnected samples as online',()=>{
    expect(currentRoster(roster,now,now,false,true)).toBe(true);
    expect(currentRoster(roster,now,now+15_000,false,true)).toBe(false);
    expect(currentRoster(roster,now,now,true,true)).toBe(false);
    expect(currentRoster(roster,now,now,false,false)).toBe(false);
    expect(currentRoster(roster,now+3_001,now,false,true)).toBe(false);
    const stale=observation(backend,{...q,isError:true},undefined,now,true);
    const disconnected=observation(backend,{...q,data:data([],{connected:false})},{data:roster,at:now-5_000},now,true);
    expect(stale.state).toBe('stale');expect(disconnected.state).toBe('stale');
    const people=buildDirectory([disconnected]);
    expect(people.find(p=>p.id===alex.id)?.stale).toHaveLength(1);
    expect(coverage([disconnected],people)).toMatchObject({online:0,known:false,complete:false,reporting:0});
  });
  it('does not present failed initial response or in-progress request as zero online',()=>{
    const unavailable=observation(backend,{dataUpdatedAt:0,isError:true,isPending:false},undefined,now,true);
    const loading=observation(backend,{dataUpdatedAt:0,isError:false,isPending:true},undefined,now,true);
    expect(unavailable.state).toBe('unavailable');expect(loading.state).toBe('loading');
    expect(coverage([unavailable,loading],[])).toMatchObject({known:false,complete:false});
  });
  it('verified stopped instances add coverage but are not reported as currently online; transition is incomplete',()=>{
    const stopped=observation(server('smp','offline','paper'),q,{data:roster,at:now},now,true);
    const switching=observation(server('smp','restarting','paper'),q,undefined,now,true);
    expect(stopped.state).toBe('stopped');
    expect(switching.state).toBe('transition');
    const all=buildDirectory([stopped]);
    expect(filterDirectory(all,'online','all','')).toHaveLength(0);
    expect(coverage([stopped],all)).toMatchObject({complete:true,known:true,online:0,reporting:0,stopped:1});
    expect(coverage([switching],buildDirectory([switching])).complete).toBe(false);
  });
  it('only exposes current exact UUID on one backend with a fresh runtime sample',()=>{
    const first=buildDirectory([current('lobby',roster)]).find(p=>p.id===alex.id);
    if(!first)throw new Error('Missing test player');
    const f=InstanceWorldRuntime.parse(fixture('instance_runtime_details'));
    const runtime=InstanceWorldRuntime.parse({...f,sampled_at:new Date(now).toISOString(),players:[{...f.players[0],uuid:alex.id,ping_ms:42}]});
    expect(detailFor(first,'lobby',runtime,now,false,true)?.player.ping_ms).toBe(42);
    expect(detailFor(first,'smp',runtime,now,false,true)).toBeNull();
    expect(detailFor(first,'lobby',runtime,now+15_000,false,true)).toBeNull();
    expect(detailFor(first,'lobby',runtime,now,true,true)).toBeNull();
    const two=buildDirectory([current('lobby',roster),current('smp',data([alex]))]).find(p=>p.id===alex.id);
    if(!two)throw new Error('Missing test player');
    expect(detailFor(two,'lobby',runtime,now,false,true)).toBeNull();
    expect(detailFor(first,'lobby',{...runtime,players:[]},now,false,true)).toBeNull();
  });
});

describe('shared read queue',()=>{
  it('limits concurrency and releases an aborted queued read without losing capacity',async()=>{
    const pool=new BoundedReads(2), running:string[]=[];
    const gates=new Map<string,()=>void>();
    const start=(id:string,signal:AbortSignal)=>pool.run(signal,()=>new Promise<string>(resolve=>{
      running.push(id);gates.set(id,()=>resolve(id));
    }));
    const active=new AbortController(),queued=new AbortController();
    const a=start('a',active.signal),b=start('b',active.signal),c=start('c',queued.signal),d=start('d',active.signal);
    const rejected=expect(c).rejects.toBeDefined();
    await Promise.resolve();await Promise.resolve();
    expect(running).toEqual(['a','b']);
    queued.abort(); await rejected;
    gates.get('a')?.(); await expect(a).resolves.toBe('a');
    await Promise.resolve();
    expect(running).toEqual(['a','b','d']);
    gates.get('b')?.();gates.get('d')?.();
    await expect(Promise.all([b,d])).resolves.toEqual(['b','d']);
  });
});

describe('V10.4 read-only identity evidence and action boundaries',()=>{
  const sample=InstanceWorldRuntime.parse(fixture('instance_runtime_details'));
  const samplePlayer=sample.players[0];
  if(!samplePlayer)throw new Error('Missing runtime player fixture');
  const runtimeFor=(id:string,at:number=now)=>({...sample,sampled_at:new Date(at).toISOString(),players:[{...samplePlayer,uuid:id,ping_ms:64}]});
  function find(rows:ReturnType<typeof buildDirectory>,id:string) {
    const row=rows.find(p=>p.id===id);
    if(!row)throw new Error('Missing fixture identity');
    return row;
  }
  it('separates case-insensitive nickname collisions but permits exact fresh UUID/server read-only detail',()=>{
    const reports=[current('lobby',data([sameA])),current('towny',data([sameB]))];
    const rows=buildDirectory(reports), selected=find(rows,sameA.id);
    expect(selected.conflictingName).toBe(true);
    expect(identityEvidence(selected,rows).map(p=>({id:p.id,selected:p.selected,server:p.memberships[0]?.serverId}))).toEqual([
      {id:sameA.id,selected:true,server:'lobby'},
      {id:sameB.id,selected:false,server:'towny'},
    ]);
    expect(detailFor(selected,'lobby',runtimeFor(sameA.id),now,false,true)?.player.ping_ms).toBe(64);
    expect(detailFor(selected,'towny',runtimeFor(sameA.id),now,false,true)).toBeNull();
    expect(detailFor(selected,'lobby',runtimeFor(sameB.id),now,false,true)).toBeNull();
    expect(playerActionBlock(selected,now)).toBe('Ambiguous nickname identity');
    expect(blockedNicknameActions(rows,now).get('samename')).toBe('Ambiguous nickname identity');
  });
  it('permits alias disagreement for read-only exact UUID, not for action identity',()=>{
    const rows=buildDirectory([current('towny',data([alex],{allowlist:[{...alex,name:'OldAlias'}]}))]);
    const selected=find(rows,alex.id);
    expect(identityEvidence(selected,rows)).toHaveLength(1);
    expect(selected.names).toEqual(['Alex','OldAlias']);
    expect(detailFor(selected,'towny',runtimeFor(alex.id),now,false,true)?.player.uuid).toBe(alex.id);
    expect(identityReadBlock(selected,now)).toBe('Ambiguous nickname identity');
    expect(blockedNicknameActions(rows,now).has('oldalias')).toBe(true);
  });
  it('blocks duplicate native UUID rows or multiple servers despite an exact adapter match',()=>{
    const duplicate=find(buildDirectory([current('towny',data([alex,alex]))]),alex.id);
    expect(duplicatePresence(duplicate)).toBe(true);
    expect(detailFor(duplicate,'towny',runtimeFor(alex.id),now,false,true)).toBeNull();
    expect(playerActionBlock(duplicate,now)).toBe('Ambiguous current presence');
    const overlapping=find(buildDirectory([current('lobby',data([alex])),current('towny',data([alex]))]),alex.id);
    expect(detailFor(overlapping,'towny',runtimeFor(alex.id),now,false,true)).toBeNull();
    expect(playerActionBlock(overlapping,now)).toBe('Ambiguous current presence');
    const solo=find(buildDirectory([current('towny',data([alex]))]),alex.id);
    const exact=runtimeFor(alex.id);
    expect(detailFor(solo,'towny',{...exact,players:[...exact.players,...exact.players]},now,false,true)).toBeNull();
    expect(exactCurrentMembership(solo,now)?.serverId).toBe('towny');
  });
  it('independently checks native roster and adapter freshness, failures and future clock skew',()=>{
    const selected=find(buildDirectory([current('towny',data([alex]))]),alex.id);
    expect(detailFor(selected,'towny',runtimeFor(alex.id,now+15000),now+15000,false,true)).toBeNull();
    expect(detailFor(selected,'towny',runtimeFor(alex.id,now-15000),now,false,true)).toBeNull();
    expect(detailFor(selected,'towny',runtimeFor(alex.id,now+3001),now,false,true)).toBeNull();
    expect(detailFor(selected,'towny',runtimeFor(alex.id),now,true,true)).toBeNull();
    expect(detailFor(selected,'towny',runtimeFor(alex.id),now,false,false)).toBeNull();
    const failed=observation(server('towny','online','paper'),{data:data([alex]),dataUpdatedAt:now,isError:true,isPending:false},undefined,now,true);
    const stale=find(buildDirectory([failed]),alex.id);
    expect(detailFor(stale,'towny',runtimeFor(alex.id),now,false,true)).toBeNull();
    expect(playerActionBlock(stale,now)).toBe('No current identity evidence');
  });
  it('allows exact operator read-only inspection while blocking rank and nickname mutations',()=>{
    const selected=find(buildDirectory([current('towny',data([alex],{operators:[alex]}))]),alex.id);
    expect(detailFor(selected,'towny',runtimeFor(alex.id),now,false,true)?.player.uuid).toBe(alex.id);
    expect(identityReadBlock(selected,now)).toBeUndefined();
    expect(playerActionBlock(selected,now)).toBe('Protected operator record');
    expect(blockedNicknameActions([selected],now).get('alex')).toBe('Protected operator record');
    expect(blockedNicknameActions([selected],now).has('newinvitee')).toBe(false);
  });
});
