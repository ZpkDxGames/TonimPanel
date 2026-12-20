import type { z } from 'zod';
import type { V6BackupAction } from '../contracts';
import { useState } from 'react';
import type { Backup, Snapshot } from './fixtures';
import { fmt, running, type SampledInstance } from './model';
import { useOperations } from './Operations';
import { useToast } from './Overlays';
import { usePrompt } from './UI';
import { Icon } from './Icon';
import { groupWorldRuntime } from './worldRuntime';

type Props = { s: SampledInstance; data: Snapshot };
const date = (time: number | string) =>
  new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'medium' });
function useVault(s: SampledInstance, data: Snapshot) {
  const {live}=useOperations();
  const remote = live ? s.id : '';
  const listing=live?.inventory??undefined;
  const error=live?.inventoryError??'';
  const reload=()=>live?.retry();
  const request=(id:string,action:z.infer<typeof V6BackupAction>)=>live?.backupAction(id,action)??Promise.reject(Error('Vault is not connected.'));
  const items: Backup[] = remote
    ? (listing?.items ?? []).map((b) => ({
        name: b.name,
        label: b.label,
        world: b.world,
        serverId: s.id,
        size: b.size < 1048576 ? b.size + ' bytes' : (b.size / 1048576).toFixed(2) + ' MiB',
        at: Date.parse(b.timestamp),
        verified: b.verified_at,
        sha: b.sha256,
      }))
    : data.backups.filter((b) => b.serverId === s.id);
  return { remote, listing, items, reload, error, request };
}
export function Vault({ s, data }: Props) {
  const { remote, items, listing, reload, error, request } = useVault(s, data);
  const ask = usePrompt(),
    toast = useToast(),
    ops = useOperations();
  const [working, lock] = useState(false);
  const canWrite=!!ops.live?.writeReady;
  const canCreate=canWrite&&s.state==='offline';
  async function restoreBedrock(archive:Backup){
    if(working||!canCreate||!ops.live||!s.bedrock)return;
    const name=await ask({title:'Restore Bedrock world?',detail:`Replace ${archive.world} with ${archive.label||archive.name}. Changes made since this snapshot will be lost.`,accept:'Restore world',input:`Type ${s.name} to confirm`,exactInput:true,danger:true});
    if(!name)return;
    if(name!==s.name){toast({title:'Name does not match',detail:'Nothing was restored.',icon:'warning'});return;}
    lock(true);
    try{
      await ops.live.restoreBedrock(s.id,archive.name,name);
      toast({title:'World restored',detail:archive.world??archive.name,icon:'check'});
    }catch{toast({title:'Restore failed',detail:'Check the archive and instance state.',icon:'warning'});}
    finally{lock(false);reload();}
  }
  async function verify(archive:Backup){
    if(working||!canWrite||!remote)return;
    lock(true);
    try{await request(remote,{operation:'verify',name:archive.name,confirm_name:'',label:''});toast({title:'Backup verified',detail:archive.label||archive.name,icon:'check'});}
    catch(error){toast({title:'Verification failed',detail:error instanceof Error?error.message:'Check the daemon.',icon:'warning'});}
    finally{lock(false);reload();}
  }
  async function create(world: string) {
    if (
      !remote ||
      working || !canCreate ||
      !(await ask({
        title: 'Create VPS snapshot?',
        detail: remote + ' · ' + world + ' · Stop the server first for a consistent backup.',
        accept: 'Create snapshot',
      }))
    )
      return;
    lock(true);
    try {
      await request(remote, { operation: 'create', name: world, confirm_name: '', label: '' });
      toast({ title: 'VPS snapshot created', detail: world, icon: 'check' });
    } catch (e) {
      toast({
        title: 'Snapshot failed',
        detail: e instanceof Error ? e.message : 'Check the daemon.',
        icon: 'warning',
      });
    } finally {
      lock(false);
      reload();
    }
  }
  async function act(b: Backup, operation: 'clone' | 'rename' | 'delete') {
    if (working || (remote&&!canWrite)) return;
    const title = { clone: 'Clone', rename: 'Rename', delete: 'Delete' }[operation];
    const current = b.label || b.name;
    const remove = operation === 'delete';
    const value = await ask({
      title: title + ' backup?',
      detail:
        (remote ? 'VPS · ' + remote : 'Preview · ' + s.name) +
        ' · ' +
        current +
        (remove ? ' · This removes the archive.' : ' · The archive ID is preserved on rename.'),
      accept: title + ' backup',
      danger: remove,
      ...(remove
        ? remote
          ? { input: 'Type ' + b.name + ' to confirm' }
          : {}
        : {
            input: 'Backup name',
            initial: operation === 'clone' ? current.slice(0, 52) + ' copy' : current.slice(0, 60),
          }),
    });
    if (!value) return;
    if (remove && remote && value !== b.name) {
      toast({ title: 'Name does not match', detail: 'No changes made.', icon: 'warning' });
      return;
    }
    if (
      !remove &&
      (!/^[\p{L}\p{N}_ -][\p{L}\p{N}_. -]{0,59}$/u.test(value) ||
        value.includes('..') ||
        items.some((x) => (x.label || x.name) === value))
    ) {
      toast({
        title: 'Choose a unique name',
        detail: 'Use letters, digits, spaces, dots, dashes or underscores.',
        icon: 'warning',
      });
      return;
    }
    lock(true);
    try {
      if (remote) {
        await request(remote, {
          operation,
          name: b.name,
          confirm_name: b.name,
          label: remove ? '' : value,
        });
        reload();
      } else {
        const next = remove
          ? items.filter((x) => x !== b)
          : operation === 'rename'
            ? items.map((x) => (x === b ? { ...b, label: value } : x))
            : [
                { ...b, label: value, name: 'clone-' + Date.now() + '.tar.gz', at: Date.now() },
                ...items,
              ];
        ops.setBackups(s.id, next);
      }
      toast({
        title: title + ' complete',
        detail: remote ? 'VPS · ' + remote : 'Preview only',
        icon: 'check',
      });
    } catch (e) {
      toast({
        title: 'Backup operation failed',
        detail: e instanceof Error ? e.message : 'Refresh the vault.',
        icon: 'warning',
      });
      reload();
    } finally {
      lock(false);
    }
  }
  if(s.proxy)return <section className="archive-page"><h2>Backup snapshots</h2><p>Velocity routes connections and hosts no worlds.</p></section>;
  return (
    <section className="archive-page">
      <div className="row">
        <h2>Backup snapshots</h2>
        <div className="actions">
          <small>{remote ? 'VPS · ' + remote : 'Local preview'}</small>
          {remote && (
            <button type="button" className="button" disabled={working} onClick={reload}>
              Refresh
            </button>
          )}
        </div>
      </div>
      {remote&&!canCreate&&<p>{!canWrite?'Reconnect to make changes to backups.':'Stop this instance before creating a backup.'}</p>}
      {listing && (
        <div className="actions">
          {listing.worlds.map((world) => (
            <button type="button" key={world} disabled={working||!canCreate} className="button" onClick={() => create(world)}>
              <Icon name="snapshot" size={16} />
              Back up {world}
            </button>
          ))}
        </div>
      )}
      {error ? (
        <p role="alert" className="danger">
          {error}{data.authoritative&&<> <a className="link" href={'#server/'+encodeURIComponent(s.id)+'/files'}>Open instance files</a></>}
        </p>
      ) : remote && !listing ? (
        <p>Reading VPS vault…</p>
      ) : !items.length ? (
        <p className="panel">No backups yet.</p>
      ) : (
        items.map((b) => (
          <article className="panel archive" key={b.name}>
            <div className="row">
              <div className="actions">
                <span className="signal info">
                  <Icon name="snapshot" />
                </span>
                <div>
                  <h3>{b.label || b.name}</h3>
                  <small>
                    {b.world ?? 'Overworld'} · {remote ? 'Zstandard' : 'Gzip'}
                  </small>
                </div>
              </div>
              <b>{b.size}</b>
            </div>
            <dl className="facts">
              <div>
                <dt>Created</dt>
                <dd>{date(b.at)}</dd>
              </div>
              <div>
                <dt>{remote ? 'VPS vault' : 'Preview path'}</dt>
                <dd>
                  {listing?.vault ?? 'backups/' + s.id}/{b.name}
                </dd>
              </div>
              {b.verified && (
                <div>
                  <dt>Verified</dt>
                  <dd>{date(b.verified)}</dd>
                </div>
              )}
              {b.sha && (
                <div>
                  <dt>SHA-256</dt>
                  <dd>{b.sha}</dd>
                </div>
              )}
            </dl>
            <div className="actions">
              {remote&&<button type="button" className="button" onClick={()=>verify(b)} disabled={working||!canWrite}><Icon name="check" size={15}/>Verify</button>}
              {s.bedrock && remote && <button type="button" className="button danger" disabled={working||!canCreate} onClick={()=>void restoreBedrock(b)}>Restore</button>}
              {(['clone', 'rename', 'delete'] as const).map((op, i) => (
                <button type="button"
                  disabled={working||!!remote&&!canWrite}
                  className={'button ' + (i === 2 ? 'danger' : '')}
                  key={op}
                  onClick={() => act(b, op)}
                >
                  <Icon name={['copy', 'paper', 'trash'][i]??'archive'} size={15} />
                  {['Clone', 'Rename', 'Delete'][i]}
                </button>
              ))}
            </div>
          </article>
        ))
      )}
    </section>
  );
}
export function Worlds({ s, data }: Props) {
  const { listing, error, remote, reload } = useVault(s, data);
  const worldRuntime = groupWorldRuntime(s.worldRuntime);
  const names = remote
    ? [...new Set([...(listing?.worlds??[]),...(s.worldSizes?.map(world=>world.name)??[]),...worldRuntime.keys()])]
    : s.proxy
      ? []
      : ['Overworld', 'Nether', 'The End', 'Custom_World'];
  const active = running(s);
  if(s.proxy)return <section className="archive-page"><h2>Worlds</h2><p>Velocity routes connections and hosts no worlds.</p></section>;
  return (
    <section className="archive-page">
      <div className="row">
        <h2>Worlds</h2>
        <small>{remote ? 'VPS · ' + remote : 'Simulated dimensions'}</small>
      </div>
      {s.bedrock&&<p>Bedrock worlds live in the worlds directory. Stop the instance before creating or restoring a LevelDB snapshot.</p>}
      {remote&&!s.worldRuntime&&s.software.toLowerCase()==='paper'&&<p>Live world details are not reported yet.</p>}
      {error&&!names.length ? (
        <div>
          <p role="alert">{error} {data.authoritative&&<a className="link" href={'#server/'+encodeURIComponent(s.id)+'/files'}>Open instance files</a>}</p>
          <button type="button" className="button" onClick={reload}>
            Retry
          </button>
        </div>
      ) : remote && !listing && s.worldSizes==null && !names.length ? (
        <p>Reading world directories…</p>
      ) : !names.length ? (
        <p className="panel">
          {s.proxy ? 'Velocity routes connections and hosts no worlds.' : s.bedrock ? 'Start Bedrock once to generate its world.' : 'No worlds detected.'}
        </p>
      ) : (
        <div className="worlds">
          {names.map((name, i) => {
            const loaded = active && i !== 3;
            const details=worldRuntime.get(name);
            const partial=details?.partial?' (partial)':'';
            const runtimeLabel=s.bedrock?'LevelDB':details?'Loaded':s.worldRuntime?.complete?'Unloaded':'Not reported';
            const players = data.players.filter((p) => p.serverId === s.id && p.world === name).length;
            const count =
              i === 0
                ? (s.players ?? 0) -
                  data.players.filter((p) => p.serverId === s.id && p.world !== name).length
                : players;
            return (
              <article key={name} className="panel">
                <div className="row">
                  <div className="actions">
                    <Icon name="layers" />
                    <h3>{name}</h3>
                  </div>
                  <small className={(remote?!!details:loaded)?'good':''}>
                    {remote ? runtimeLabel : loaded ? 'Active' : 'Unloaded'}
                  </small>
                </div>
                <dl className="facts">
                  {remote ? (
                    <>
                      <div>
                        <dt>Backups</dt>
                        <dd>{listing?.items.filter((x) => x.world === name).length}</dd>
                      </div>
                      <div>
                        <dt>Allocated world files</dt>
                        <dd>{fmt(s.worldSizes?.find(world=>world.name===name)?.sizeGiB,' GiB',2)}</dd>
                      </div>
                      {s.bedrock ? <div><dt>World folder</dt><dd>worlds/{name}</dd></div> : <>
                      <div><dt>Players</dt><dd>{fmt(details?.players)}{details?.players!=null&&partial}</dd></div>
                      <div><dt>Chunks loaded</dt><dd>{fmt(details?.loadedChunks)}{details?.loadedChunks!=null&&partial}</dd></div>
                      </>}
                    </>
                  ) : (
                    <>
                      <div>
                        <dt>Players</dt>
                        <dd>{loaded ? Math.max(0, count) : 0}</dd>
                      </div>
                      <div>
                        <dt>Chunks loaded</dt>
                        <dd>{loaded ? ([1486, 322, 97][i]??0) : 0}</dd>
                      </div>
                      <div>
                        <dt>World size</dt>
                        <dd>{(s.disk * ([0.63, 0.19, 0.08, 0.04][i]??0)).toFixed(2)} GB</dd>
                      </div>
                      <div>
                        <dt>Folder</dt>
                        <dd>{['world', 'world_nether', 'world_the_end', 'Custom_World'][i]}</dd>
                      </div>
                    </>
                  )}
                </dl>
                {remote&&details&&(
                  <div>
                    <h4>Reported dimensions</h4>
                    <dl className="facts">
                      {details.dimensions.map((dimension) => (
                        <div key={dimension.dimension}>
                          <dt>{dimension.dimension}</dt>
                          <dd>{dimension.players===null?'Not reported':`${fmt(dimension.players)} players · ${fmt(dimension.loadedChunks)} chunks`}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
