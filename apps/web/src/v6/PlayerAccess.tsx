import { useRef, useState } from 'react';
import { AccessNickname, AccessWhitelistMutation, AccessWhitelistSnapshot, PermissionsMutation, PermissionsResult, PermissionsView, type PermissionRole } from './access-contracts';
import { liveErrorMessage, submitAccess, useAccessQuery } from './live';
import { Modal, Picker, usePrompt } from './UI';
import { Icon } from './Icon';
import { SkeletonRows } from './Skeleton';
import { PlayerSkin } from './PlayerSkin';
import { identityReadBlock, playerActionBlock, type DirectoryPlayer } from './player-directory';

const whitelistPath='/api/access/whitelist';
const permissionsPath='/api/access/permissions';
const PAGE_SIZE=25;
function PageControls({page,count,change}:{page:number;count:number;change:(n:number)=>void}) {
 const pages=Math.max(1,Math.ceil(count/PAGE_SIZE));
 return pages>1?<div className="row access-pager"><button className="button" type="button" disabled={page<=0} onClick={()=>change(page-1)}>Previous</button><small>Page {page+1} of {pages}</small><button className="button" type="button" disabled={page>=pages-1} onClick={()=>change(page+1)}>Next</button></div>:null;
}
function Notice({text,error=false,verified=false}:{text:string;error?:boolean;verified?:boolean}) {return <p className={`directory-notice access-notice${error?' access-error':verified?' access-verified':''}`} role={error?'alert':'status'}>{text}</p>;}
function usePending(ready:boolean) {
 const gate=useRef(false),connected=useRef(ready);
 connected.current=ready;
 const [pending,setPending]=useState(false);
 return {pending,begin:()=>{if(gate.current||!connected.current)return false;gate.current=true;setPending(true);return true;},finish:()=>{gate.current=false;setPending(false);},connected};
}
export function NetworkAccess({ready,instanceId,initialName,blockedNicknames,dismiss}:{ready:boolean;instanceId:string;initialName?:string;blockedNicknames:ReadonlyMap<string,string>;dismiss:()=>void}) {
 const q=useAccessQuery(AccessWhitelistSnapshot,whitelistPath,ready);
 const confirm=usePrompt();
 const work=usePending(ready);
 const latestBlocks=useRef(blockedNicknames);latestBlocks.current=blockedNicknames;
 const [search,setSearch]=useState(initialName??''),[name,setName]=useState(initialName??''),[page,setPage]=useState(0),[notice,setNotice]=useState<{text:string;error:boolean;verified?:boolean}|null>(null);
 const data=q.data;
 const exact=data?.instance_id===instanceId;
 const authorized=ready&&!q.isFetching&&!q.isError&&exact&&data?.available===true&&!!data.revision&&!work.pending;
 const valid=AccessNickname.safeParse(name).success;
 const nameBlock=blockedNicknames.get(name.toLowerCase());
 const already=data?.players.some(p=>p.name.toLowerCase()===name.toLowerCase());
 const filtered=(data?.players??[]).filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name));
 const activePage=Math.min(page,Math.max(0,Math.ceil(filtered.length/PAGE_SIZE)-1));
 async function mutate(operation:'add'|'remove',nickname:string){
  if(!authorized||!data?.revision||latestBlocks.current.has(nickname.toLowerCase())||!work.begin())return;
  const payload=AccessWhitelistMutation.parse({operation,nickname,revision:data.revision,confirm:true});
  setNotice(null);
  try{
   const answer=await confirm({title:operation==='add'?'Allow network access':'Remove network access',detail:operation==='add'?`Add ${nickname} to the configured Velocity nickname whitelist? This does not create a registered or verified account.`:`Remove ${nickname} from the Velocity nickname whitelist? Future network joins will be denied by the configured gate. Existing sessions and registrations are not modified.`,accept:operation==='add'?'Allow access':'Remove access',danger:operation==='remove'});
   if(!answer)return;
   if(!work.connected.current||latestBlocks.current.has(nickname.toLowerCase())){setNotice({text:'Identity evidence changed. Access is locked; no request was sent.',error:true});return;}
   const result=await submitAccess(AccessWhitelistSnapshot,whitelistPath,payload);
   const exists=result.players.some(p=>p.name.toLowerCase()===nickname.toLowerCase());
   const verified=result.available&&result.instance_id===instanceId&&exists===(operation==='add');
   setNotice({text:verified?`${nickname}: ${operation==='add'?'added to':'removed from'} the configured network whitelist.`:'The result could not be verified. Refresh the whitelist before making another change.',error:!verified,verified});
   if(verified&&operation==='add')setName('');
  }catch(error){setNotice({text:`${liveErrorMessage(error)} No automatic retry was sent. Re-read the list to verify the outcome.`,error:true});}
  finally{work.finish();}
 }
 return <Modal title="Network whitelist" kind="access-dialog" dismiss={dismiss}>{()=> <div className="access-content">
  <p className="directory-muted">Velocity nickname access · Separate from Paper allowlists, login and premium verification.</p>
  <div className="row"><span className={`badge ${authorized?'good':''}`}><i className="dot"/>{!ready?'Connection unavailable':data?.available?'Configured access file':'Unavailable'}</span><button className="button" type="button" disabled={!ready||q.isFetching||work.pending} onClick={()=>void q.refetch()}><Icon name="restart" size={15}/> Refresh</button></div>
  {!ready&&<Notice text="Live connection is required to change access." error/>}
  {q.isPending&&ready?<SkeletonRows label="Loading network whitelist…" rows={4}/>:q.isError?<Notice text={liveErrorMessage(q.error)} error/>:data&&!data.available?<Notice text={data.reason??'Network whitelist integration is unavailable.'}/>:data?.available&&!exact?<Notice text="The returned proxy does not match the configured instance. Changes are blocked." error/>:data?.available?<>
   <form className="access-add" onSubmit={e=>{e.preventDefault();void mutate('add',name)}}><label>Allow a nickname<span className="field"><input value={name} autoComplete="off" spellCheck={false} maxLength={16} disabled={!authorized} onChange={e=>setName(e.target.value)} placeholder="Minecraft nickname"/></span></label><button type="submit" className="primary" disabled={!authorized||!valid||already||!!nameBlock}>Add player</button></form>
   {name&&!valid&&<small className="directory-muted">1–16 letters, digits or underscores.</small>}{already&&<small className="directory-muted">This nickname is already on the list.</small>}{nameBlock&&<Notice text={nameBlock+'. Access actions are blocked.'} error/>}
   <label className="field"><Icon name="search" size={16}/><input type="search" aria-label="Search network whitelist" placeholder="Search nicknames…" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/></label>
   <div className="row"><small>{filtered.length} of {data.players.length} nicknames</small><small>Case-insensitive</small></div>
   <ul className="access-list">{filtered.slice(activePage*PAGE_SIZE,(activePage+1)*PAGE_SIZE).map(player=><li key={player.name.toLowerCase()}><PlayerSkin player={{name:player.name}} headOnly network/><strong>{player.name}</strong>{player.protected?<span className="badge">Protected</span>:blockedNicknames.has(player.name.toLowerCase())?<span className="badge warn" title={blockedNicknames.get(player.name.toLowerCase())}>Identity locked</span>:<button type="button" className="button" disabled={!authorized} aria-label={`Remove network access for ${player.name}`} onClick={()=>void mutate('remove',player.name)}>Remove</button>}</li>)}</ul>
   {!filtered.length&&<p className="directory-muted">No matching nicknames.</p>}
   <PageControls page={activePage} count={filtered.length} change={setPage}/>
  </> : null}
  {work.pending&&<Notice text="Awaiting confirmation or verified result…"/>}{notice&&<Notice {...notice}/>}
 </div>}</Modal>;
}

export function PlayerPermissions({ready,player,instanceId,instanceName,dismiss}:{ready:boolean;player:DirectoryPlayer;instanceId:string;instanceName:string;dismiss:()=>void}) {
 const path=`${permissionsPath}?${new URLSearchParams({instance_id:instanceId,uuid:player.id,name:player.name}).toString()}`;
 const identityBlock=identityReadBlock(player,Date.now());
 const block=playerActionBlock(player,Date.now());
 const currentIdentity=useRef({id:player.id,name:player.name});currentIdentity.current={id:player.id,name:player.name};
 const q=useAccessQuery(PermissionsView,path,ready&&!identityBlock);
 const [choice,setChoice]=useState<PermissionRole|null>(null),[filter,setFilter]=useState(''),[page,setPage]=useState(0),[notice,setNotice]=useState<{text:string;error:boolean;verified?:boolean}|null>(null);
 const confirm=usePrompt(),work=usePending(ready&&!block);
 const v=q.data;
 const exact=v?.instance_id===instanceId&&v.uuid===player.id&&v.name.toLowerCase()===player.name.toLowerCase();
 const authorized=ready&&!block&&!q.isFetching&&!q.isError&&exact&&v?.status==='ready'&&!!v.revision&&!work.pending;
 const target=choice??v?.role??null;
 const selected=v?.roles.find(r=>r.id===target);
 const current=v?.roles.find(r=>r.id===v.role);
 const nodes=(exact?v?.nodes??[]:[]).filter(n=>`${n.key} ${n.kind} ${n.source}`.toLowerCase().includes(filter.trim().toLowerCase()));
 const activePage=Math.min(page,Math.max(0,Math.ceil(nodes.length/PAGE_SIZE)-1));
 async function apply(){
  if(!authorized||!v?.revision||!selected||target===null||target===v.role||!work.begin())return;
  const payload=PermissionsMutation.parse({instance_id:instanceId,uuid:player.id,name:player.name,revision:v.revision,role:target,confirm:true});
  setNotice(null);
  try {
   const answer=await confirm({title:'Confirm LuckPerms rank change',detail:`${player.name} on ${instanceName}: ${current?.label??'Unknown'} → ${selected.label}. Applies the configured role’s permissions. Other nodes are preserved.`,accept:'Apply rank change'});
   if(!answer)return;
   if(!work.connected.current||currentIdentity.current.id!==player.id||currentIdentity.current.name!==player.name){setNotice({text:'Identity evidence changed. Rank actions are locked; no request was sent.',error:true});return;}
   const result=await submitAccess(PermissionsResult,permissionsPath,payload);
   const applied=['applied','unchanged'].includes(result.outcome)&&result.view?.uuid===player.id&&result.view.instance_id===instanceId&&result.view.name.toLowerCase()===player.name.toLowerCase()&&result.view.role===target;
   setNotice({text:applied?`${player.name}: ${selected.label} confirmed by LuckPerms.`:`${result.message} Refresh and verify before another change.`,error:!applied,verified:applied});
   setChoice(null);
  }catch(error){setNotice({text:`${liveErrorMessage(error)} The outcome may be uncertain. Re-read before making another change; no automatic retry was sent.`,error:true});}
  finally{work.finish()}
 }
 return <Modal title={`${instanceName} · LuckPerms`} kind="access-dialog" dismiss={dismiss}>{()=> <div className="access-content">
  <div className="directory-profile"><PlayerSkin player={player} headOnly network/><div><h3>{player.name}</h3><code>{player.id}</code></div></div>
  <p className="directory-muted">Exact Java UUID · Read direct and inherited nodes. Only configured non-owner ranks are editable.</p>
  <div className="row"><span className={`badge ${v&&exact&&v.status==='ready'?'good':''}`}>{v&&exact?v.status==='ready'?'Role available':v.status.replaceAll('_',' '):'Not verified'}</span><button className="button" type="button" disabled={!ready||q.isFetching||work.pending||!!identityBlock} onClick={()=>{setChoice(null);void q.refetch()}}><Icon name="restart" size={15}/> Refresh</button></div>
  {!ready&&<Notice text="Live connection is required to change permissions." error/>}
  {identityBlock?<Notice text={identityBlock+". Rank changes are blocked."} error/>:q.isPending&&ready?<SkeletonRows label="Loading permission provider…" rows={4}/>:q.isError?<Notice text={liveErrorMessage(q.error)} error/>:v&&!exact?<Notice text="The returned identity does not match. Changes are blocked." error/>:v&&exact? <>
   <Notice text={v.message} error={v.status==='unavailable'||v.status==='unknown_identity'}/>
   {block&&!identityBlock&&<Notice text={block+'. Permission changes are locked.'}/> }
   <section className="access-role"><small>Current rank</small><strong>{current?.label??(v.status==='protected'?'Protected account':'Not verified')}</strong>
    {v.status==='ready'&&!block&&<><Picker label="New rank" value={target??''} items={v.roles.map(r=>[r.id,r.label])} change={value=>{const role=v.roles.find(r=>r.id===value);if(role)setChoice(role.id)}} disabled={!authorized}/><button type="button" className="primary" disabled={!authorized||!selected||target===v.role} onClick={()=>void apply()}>Review rank change</button></>}
   </section>
   <div className="row"><h3>Permission nodes</h3><small>{v.nodes.length} reported</small></div>
   <label className="field"><Icon name="search" size={16}/><input type="search" aria-label="Search permission nodes" placeholder="Search nodes…" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}/></label>
   <ul className="access-nodes">{nodes.slice(activePage*PAGE_SIZE,(activePage+1)*PAGE_SIZE).map((node,index)=><li key={`${node.source}:${node.kind}:${node.key}:${index}`}><code>{node.key}</code><div><span className="badge">{node.kind} · {node.source}</span><span className={`badge ${node.value?'good':'bad'}`}>{node.value?'Allowed':'Denied'}</span></div><small>{node.contexts.length?node.contexts.map(c=>`${c.key}=${c.value}`).join(' · '):'Global'}{node.expires_at?` · Expires ${new Date(node.expires_at).toLocaleString()}`:''}</small></li>)}</ul>
   {!nodes.length&&<p className="directory-muted">No matching nodes reported.</p>}
   <PageControls page={activePage} count={nodes.length} change={setPage}/>
  </>:null}
  {work.pending&&<Notice text="Awaiting confirmation or authoritative result…"/>}{notice&&<Notice {...notice}/>}
 </div>}</Modal>;
}
