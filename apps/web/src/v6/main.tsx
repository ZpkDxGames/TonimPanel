/// <reference types="vite/client" />
import { lazy,Suspense,useState,useEffect,useLayoutEffect,useMemo,useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLiveWorkspace, usePilotFeed } from './live';
import { inventoryScope } from './data-trust';
import { LiveLogin } from './LiveLogin';
import {readWorkspaceRoute} from './routing';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { loadOptions, readInstanceOptions, saveInstanceOptions } from './InstanceOptions';
import type { Series,Snapshot } from './fixtures';
import {
  interval,
  destinations,
  readPrefs,
  readInstances,
  prefsKey,
  restore,
  save,
  sessionKey,
  type Prefs,
} from './model';
import { Icon } from './Icon';
import {
  SurfaceDepth,
  Preferences,
  ToastProvider,
  ContextMenu,
  Tooltip,
} from './Overlays';
import { PromptProvider } from './UI';
import { Operations } from './Operations';
import { Tools } from './Tools';
import { Overview } from './Overview';
import { emptyAtlasView, parseAtlasRouting, type AtlasViewState } from './atlas-topology';
import {FileStudioSession} from './FileStudioSession';
import {InstanceWorkspaceSession} from './InstanceWorkspaceSession';
import { Fleet, Detail, type FleetViewState } from './Fleet';
import { PilotDetail } from './Pilot';
import { Metrics } from './Metrics';
import {initialMetricsView,type MetricsViewState} from './metrics-view';
import { Activity, defaultActivityView, type ActivityViewState } from './Activity';
import { Chat, defaultChatView, type ChatViewState } from './Chat';
import { Players, defaultPlayersView, type PlayersViewState, type PlayerInspectorRequest } from './Players';
import { InitialWorkspaceSkeleton, SkeletonRows, WorkspaceSkeleton } from './Skeleton';
import { RoutePositions } from './view-continuity';
import { applyAccentScheme } from './color-scheme';
import './styles/chat.css';
import './styles/tokens.css';
import './styles/shell.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/graph-menu.css';
import './styles/overlays.css';
import './styles/foundation.css';
import './styles/players.css';
import './styles/studio.css';
import './styles/atlas-foundation.css';
import './styles/atlas-topology.css';
import './styles/atlas-overview.css';
import './styles/atlas-fleet.css';
import './styles/atlas-instance.css';
import './styles/atlas-instance-tools.css';
import './styles/atlas-metrics.css';
import './styles/atlas-activity.css';
import './styles/atlas-analysis-skeleton.css';
import './styles/atlas-players.css';
import './styles/atlas-chat.css';
import './styles/atlas-people-skeleton.css';
import './styles/atlas-shell-controls.css';
import './styles/atlas-overlays.css';
import './styles/atlas-auth.css';

function Navigation({ page }: { page: string }) {
  const index = destinations.findIndex(([id]) => page === id);
  return (
    <nav
      aria-label="Workspace"
      className="tabs"
      style={{'--nav-count':destinations.length} as React.CSSProperties}
      onKeyDown={(e) => {
        const links = e.currentTarget.querySelectorAll('a'),
          i = Array.from(links).indexOf(e.target as HTMLAnchorElement);
        const next = (
          {
            ArrowLeft: i + links.length - 1,
            ArrowUp: i + links.length - 1,
            ArrowRight: i + 1,
            ArrowDown: i + 1,
            Home: 0,
            End: links.length - 1,
          } as Record<string, number>
        )[e.key];
        if (next !== undefined && !e.altKey) {
          e.preventDefault();
          links[next % links.length]?.focus();
        }
      }}
    >
      <span className="marker" style={{ '--i': index } as React.CSSProperties} />
      {destinations.map(([id, name, icon]) => (
        <a
          href={'#' + id}
          aria-current={id === page ? 'page' : undefined}
          key={id}
          data-tip={name}
          aria-label={name}
        >
          <Icon name={icon} size={19} />
          <span>{name}</span>
        </a>
      ))}
    </nav>
  );
}
const RecoveryCentre=lazy(()=>import('./RecoveryCentre').then(module=>({default:module.RecoveryCentre})));
const OwnerSessions=lazy(()=>import('./WorkspaceTools').then(module=>({default:module.OwnerSessions})));
const CreateInstance=lazy(()=>import('./WorkspaceTools').then(module=>({default:module.CreateInstance})));
// Owner-only feature caches are created with the authenticated workspace.
// A lost or changed identity unmounts this provider and cancels/removes its
// queries synchronously in layout cleanup; a new session cannot read old data.
function WorkspaceQueries({children}:{children:React.ReactNode}) {
  const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,gcTime:60_000}}}));
  useLayoutEffect(()=>()=>{client.clear()},[client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const light = matchMedia('(prefers-color-scheme:light)');
type DemoSource={initial:Snapshot;advance:(snapshot:Snapshot)=>Snapshot};
// This is a local presentation preference, not actual Velocity configuration or
// authorization. Only exact software/identity-validated mappings are drawn.
const atlasPresentationKey='orbit-atlas-presentation-v1';
function restoreAtlasView():AtlasViewState {
  const raw:unknown=restore(atlasPresentationKey);
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return emptyAtlasView();
  const stored=raw as Record<string,unknown>;
  return {...emptyAtlasView(),mode:stored.mode==='list'?'list':'map',routing:parseAtlasRouting(stored.routing)};
}
function App({preview}:{preview?:DemoSource}) {
  const demo=!!preview;
  const [hash, route] = useState(readWorkspaceRoute),
    [prefs, set] = useState(readPrefs),
    [system, setSystem] = useState(light.matches);
  const [out, sign] = useState(() => demo && restore(sessionKey, true) === true);
  const [demoData, tick] = useState(() => preview ? loadOptions(preview.initial) : null),
    [series, change] = useState<Series>('cpu'),
    [range, resize] = useState(60);
  const [fleetView, setFleetView] = useState<FleetViewState>({ filter: 'all' });
  const [atlasView, changeAtlasView]=useState<AtlasViewState>(restoreAtlasView);
  useEffect(()=>{save(atlasPresentationKey,{mode:atlasView.mode,routing:atlasView.routing})},[atlasView.mode,atlasView.routing]);
  const [playersView,setPlayersView] = useState<PlayersViewState>({...defaultPlayersView});
  const [requestedPlayer,setRequestedPlayer] = useState<PlayerInspectorRequest>();
  const [chatView,setChatView] = useState<ChatViewState>(()=>({...defaultChatView}));
  const [activityView,setActivityView] = useState<ActivityViewState>(defaultActivityView);
  const [metricsView,setMetricsView] = useState<MetricsViewState>(initialMetricsView);
  const [positions] = useState(() => new RoutePositions());
  const main = useRef<HTMLElement>(null);
  const previousHash = useRef(hash);
  const currentHash=useRef(hash);
  // Move focus as part of the route commit. A delayed frame can steal it from a new search.
  useLayoutEffect(() => {
    if (hash === previousHash.current) return;
    previousHash.current = hash;
    scrollTo(0, positions.position(hash));
    main.current?.focus({ preventScroll: true });
  }, [hash, positions]);
  const [page='', id='', tab=''] = hash.slice(1).split('/');
  useEffect(()=>{if(page!=='players')setRequestedPlayer(undefined)},[page]);
  const live=useLiveWorkspace({instanceId:page==='server'?id:undefined,instanceTab:page==='server'?tab:undefined,enabled:!demo,cadence:prefs.cadence});
  const pilot = usePilotFeed(!demo && !!live.owner, prefs.cadence === 'paused');
  const [localOptions, setLocalOptions]=useState(readInstanceOptions);
  const liveData=useMemo(()=>loadOptions(live.snapshot,localOptions),[live.snapshot,localOptions]);
  const data=demo?demoData:liveData;
  const setDemo:React.Dispatch<React.SetStateAction<NonNullable<typeof demoData>>> = update=>{
    if(demo)tick(current=>current?(typeof update==='function'?update(current):update):current);
  };
  const active =
    page === 'server' || page === 'create' || page === 'bedrock' || page==='recovery' ? 'fleet' : destinations.some(([key]) => key === page) ? page : 'overview';
  const theme = prefs.theme === 'system' ? (system ? 'light' : 'dark') : prefs.theme;
  const patch = (next: Partial<Prefs>) => set((p) => ({ ...p, ...next }));
  useLayoutEffect(() => {
    Object.assign(document.documentElement.dataset, {
      theme,
      density: prefs.density,
      cadence: prefs.cadence,
      navigation: prefs.navigation,
      treatment: prefs.treatment,
      motion: prefs.motion === 'reduce' ? 'off' : 'on',
    });
    applyAccentScheme(document.documentElement, prefs.accentColor);
    save(prefsKey, prefs);
  }, [theme, prefs]);
  useEffect(() => {
    const priorRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const media = () => setSystem(light.matches);
    // A native fragment navigation may move the document before hashchange.
    // Record scroll while the old route is still active, not after the hash changes.
    const rememberPosition = () => {
      if (window.location.hash === currentHash.current ||
          (window.location.hash === '#history' && currentHash.current === '#overview')) {
        positions.remember(currentHash.current, window.scrollY);
      }
    };
    const beforeLink = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('a[href^="#"]')) rememberPosition();
    };
    const update = () => {
      const next=readWorkspaceRoute();
      if(next===currentHash.current)return;
      currentHash.current=next;
      flushSync(() => route(next));
    };
    light.addEventListener('change', media);
    window.addEventListener('hashchange', update);
    window.addEventListener('popstate', update);
    window.addEventListener('scroll', rememberPosition, { passive: true });
    document.addEventListener('pointerdown', beforeLink, true);
    document.addEventListener('click', beforeLink, true);
    return () => {
      light.removeEventListener('change', media);
      window.removeEventListener('hashchange', update);
      window.removeEventListener('popstate', update);
      window.removeEventListener('scroll', rememberPosition);
      document.removeEventListener('pointerdown', beforeLink, true);
      document.removeEventListener('click', beforeLink, true);
      window.history.scrollRestoration = priorRestoration;
    };
  }, [positions]);
  useEffect(() => {
    if (!preview || out || prefs.cadence === 'paused') return;
    const timer = setInterval(() => {
      if (!document.hidden) tick(current=>current?preview.advance(current):current);
    }, interval[prefs.cadence]);
    return () => clearInterval(timer);
  }, [prefs.cadence, out, preview]);
  useEffect(() => {
    if (out || (!demo && live.phase === 'signed-out')) {
      positions.clear();
      setFleetView({ filter: 'all' });
      changeAtlasView(current=>current.selectedId===undefined?current:{...current,selectedId:undefined});
      setPlayersView({...defaultPlayersView});
      setRequestedPlayer(undefined);
      setChatView({...defaultChatView});
      setActivityView(defaultActivityView());
      setMetricsView(initialMetricsView());
    }
  }, [demo, live.phase, out, positions]);
  function openPlayer(player:PlayerInspectorRequest) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(player.id) || !/^[A-Za-z0-9_]{1,16}$/.test(player.name)) return;
    // Do not place player names or UUIDs in navigation URLs/browser history.
    setPlayersView({...defaultPlayersView,selected:player.id});
    setRequestedPlayer(player);
    location.hash='#players';
  }
  function session(value: boolean) {
    save(sessionKey, value, true);
    if (value)
      setDemo((d) => ({
        ...d,
        servers: d.servers.map((s) =>
          ['starting', 'stopping', 'restarting'].includes(s.state)
            ? {
                ...s,
                state:
                  s.state === 'stopping' ? 'offline' : s.id === 'velocity' ? 'degraded' : 'online',
              }
            : s,
        ),
      }));
    sign(value);
  }
  if (out)
    return (
      <main>
        <section className="panel signed">
          <h1>Signed out of preview</h1><p>No external account is connected.</p>
          <button type="button" className="primary" onClick={() => session(false)}>
            Reopen preview
          </button>
        </section>
      </main>
    );
  if(!demo&&live.phase==='signed-out')return <LiveLogin login={live.login}/>;
  if(!demo&&(!live.owner||!data))return <InitialWorkspaceSkeleton page={page} error={live.error} retry={live.retry}/>;
  if(!data)return null;
  const visible = {
    ...data,
    servers: data.servers.filter((s) => !s.deleted),
    events: data.events.filter(
      (e) => e.serverId === 'vps' || data.servers.some((s) => s.id === e.serverId && !s.deleted),
    ),
  };
  const all = readInstances(visible);
  const independentPilot = all.some(s => s.id === 'tonimbedrock') ? null : pilot;
  const workspace = { data: visible, all, pilot, scopeLabel: inventoryScope(all.length, !!independentPilot, !!visible.instanceReadingsStale) };
  const needsInventory = ['overview','fleet','players','metrics','server','create','recovery'].includes(page);
  const loadingInventory = !demo && needsInventory && live.initialInventoryPending;
  const lastHostSample=visible.hostData?.rows.at(-1);
  const inventoryFailure = !demo && needsInventory ? live.initialInventoryError : null;
  return (
    <WorkspaceQueries key={demo?'preview':live.owner?.username}>
    <Preferences.Provider value={prefs}>
      <ToastProvider>
        <PromptProvider>
          <ContextMenu patch={patch}>
            <Operations data={data} update={setDemo} live={demo?undefined:live} onLocalOption={(id,patch)=>setLocalOptions(saveInstanceOptions(id,patch))}><FileStudioSession><InstanceWorkspaceSession>
              <button type="button"
                className="skip"
                onClick={(e) => {
                  e.preventDefault();
                  main.current?.focus();
                }}
              >
                Skip to content
              </button>
              <header className="bar glass">
                <div className="inner">
                  <Tools prefs={prefs} patch={patch} data={visible} owner={demo?undefined:live.owner??undefined} signOut={demo?()=>session(true):live.logout}>
                    <div className="navigation">
                      <Navigation page={active} />
                      {prefs.navigation !== 'top' && (
                        <button type="button"
                          className="square side-button"
                          aria-label={
                            prefs.navigation === 'sidebar' ? 'Collapse sidebar' : 'Expand sidebar'
                          }
                          onClick={() =>
                            patch({
                              navigation: prefs.navigation === 'sidebar' ? 'compact' : 'sidebar',
                            })
                          }
                        >
                          <Icon name={prefs.navigation === 'sidebar' ? 'collapse' : 'expand'} />
                        </button>
                      )}
                    </div>
                  </Tools>
                </div>
              </header>
              <div className="frame">
                <main id="content" tabIndex={-1} ref={main}>
                  {!demo&&!loadingInventory&&!inventoryFailure&&(live.phase!=='connected'||visible.instanceReadingsStale)&&<output className="panel" style={{padding:'12px',marginBottom:'12px',display:'block'}}>{live.error??(live.phase==='connecting'?'Connecting to the daemon…':live.phase==='connected'?'Managed instance readings are unavailable or stale. Power controls are disabled.':'Live connection interrupted. Showing only the last reported readings.')} {live.reconnectAttempt > 0 && <>Attempt {live.reconnectAttempt}. </>}{lastHostSample && <>Last sample: {new Date(lastHostSample.at).toLocaleTimeString()}. </>}<button type="button" className="button" onClick={live.retry}>Retry connection</button></output>}
                  <div key={page + id} className="route">
                    {loadingInventory || inventoryFailure ? (
                      <WorkspaceSkeleton page={page} label="Loading instance inventory…" error={inventoryFailure} retry={live.retry}/>
                    ) : page === 'bedrock' && data.authoritative ? (
                      <PilotDetail consoleView={id === 'console'} />
                    ) : page === 'server' ? (
                      <Detail key={id} {...workspace} id={id} tab={tab} />
                    ) : page === 'fleet' ? (
                      <Fleet {...workspace} view={fleetView} onViewChange={setFleetView}/>
                    ) : page==='recovery' ? (
                     <Suspense fallback={<section className="panel"><SkeletonRows label="Loading recovery centre."/></section>}><RecoveryCentre {...workspace}/></Suspense>
                    ) : page === 'players' ? (
                      <Players instances={live.live.instances} enabled={!demo} ready={live.writeReady} connecting={live.phase==='connecting'||live.phase==='checking'} privatePilot={!!independentPilot} view={playersView} change={setPlayersView} requestedPlayer={requestedPlayer} requestHandled={()=>setRequestedPlayer(undefined)}/>
                    ) : page === 'metrics' ? (
                      <Metrics {...workspace} view={metricsView} onViewChange={setMetricsView}/>
                    ) : page === 'activity' ? (
                      <Activity {...workspace} view={activityView} change={setActivityView}/>
                    ) : page === 'chat' ? (
                      <Chat instances={live.live.instances} enabled={!demo} writeReady={live.writeReady} scopeLabel={workspace.scopeLabel} privatePilot={!!independentPilot} view={chatView} change={setChatView} openPlayer={openPlayer} />
                    ) : page === 'preferences' ? (
                      demo ? <p>This preview has no signed-in sessions.</p> : <Suspense fallback={<section className="panel"><SkeletonRows label="Loading sessions…"/></section>}><OwnerSessions /></Suspense>
                    ) : page === 'create' ? (
                      demo ? <p>Creating instances is available only on a connected TonimPanel.</p> : <Suspense fallback={<section className="panel"><SkeletonRows label="Loading instance setup…"/></section>}><CreateInstance /></Suspense>
                    ) : (
                      <Overview {...workspace} {...{ range, resize, series, change, atlasView, changeAtlasView }} changeDensity={density => patch({density})} />
                    )}
                  </div>
                </main>
              </div>
              <SurfaceDepth />
              <Tooltip />
            </InstanceWorkspaceSession></FileStudioSession></Operations>
          </ContextMenu>
        </PromptProvider>
      </ToastProvider>
    </Preferences.Provider>
    </WorkspaceQueries>
  );
}
const root=document.getElementById('root');
if(root){
 const app=createRoot(root);
 const render=(preview?:DemoSource)=>app.render(<App preview={preview}/> );
 if(import.meta.env.DEV&&new URLSearchParams(location.search).get('demo')==='1')void import('./demo').then(render).catch(()=>render());
 else render();
}
