/// <reference types="vite/client" />
import { lazy,Suspense,useState,useEffect,useLayoutEffect,useMemo,useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLiveWorkspace } from './live';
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
  OverlayScrollbar,
  Tooltip,
} from './Overlays';
import { PromptProvider } from './UI';
import { Operations } from './Operations';
import { Tools } from './Tools';
import { Overview } from './Overview';
import { Fleet, Detail } from './Fleet';
import { Metrics } from './Metrics';
import { Activity } from './Activity';
import './styles/tokens.css';
import './styles/shell.css';
import './styles/components.css';
import './styles/pages.css';

function Navigation({ page }: { page: string }) {
  const index = destinations.findIndex(([id]) => page === id);
  return (
    <nav
      aria-label="Workspace"
      className="tabs"
      onKeyDown={(e) => {
        const links = e.currentTarget.querySelectorAll('a'),
          i = Array.from(links).indexOf(e.target as HTMLAnchorElement);
        const next = (
          {
            ArrowLeft: i + 3,
            ArrowUp: i + 3,
            ArrowRight: i + 1,
            ArrowDown: i + 1,
            Home: 0,
            End: 3,
          } as Record<string, number>
        )[e.key];
        if (next !== undefined && !e.altKey) {
          e.preventDefault();
          links[next % 4]?.focus();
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
const OwnerSessions=lazy(()=>import('./WorkspaceTools').then(module=>({default:module.OwnerSessions})));
const CreateInstance=lazy(()=>import('./WorkspaceTools').then(module=>({default:module.CreateInstance})));
const queryClient = new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
const light = matchMedia('(prefers-color-scheme:light)');
type DemoSource={initial:Snapshot;advance:(snapshot:Snapshot)=>Snapshot};
function App({preview}:{preview?:DemoSource}) {
  const demo=!!preview;
  const [hash, route] = useState(readWorkspaceRoute),
    [prefs, set] = useState(readPrefs),
    [system, setSystem] = useState(light.matches);
  const [out, sign] = useState(() => demo && restore(sessionKey, true) === true);
  const [demoData, tick] = useState(() => preview ? loadOptions(preview.initial) : null),
    [series, change] = useState<Series>('cpu'),
    [range, resize] = useState(60);
  const main = useRef<HTMLElement>(null);
  const previousHash = useRef(hash);
  const currentHash=useRef(hash);
  // Move focus as part of the route commit. A delayed frame can steal it from a new search.
  useLayoutEffect(() => {
    if (hash === previousHash.current) return;
    previousHash.current = hash;
    scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [hash]);
  const [page='', id='', tab=''] = hash.slice(1).split('/');
  const live=useLiveWorkspace({instanceId:page==='server'?id:undefined,enabled:!demo,cadence:prefs.cadence});
  const [localOptions, setLocalOptions]=useState(readInstanceOptions);
  const liveData=useMemo(()=>loadOptions(live.snapshot,localOptions),[live.snapshot,localOptions]);
  const data=demo?demoData:liveData;
  const setDemo:React.Dispatch<React.SetStateAction<NonNullable<typeof demoData>>> = update=>{
    if(demo)tick(current=>current?(typeof update==='function'?update(current):update):current);
  };
  const active =
    page === 'server' || page === 'create' ? 'fleet' : destinations.some(([key]) => key === page) ? page : 'overview';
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
    save(prefsKey, prefs);
  }, [theme, prefs]);
  useEffect(() => {
    const media = () => setSystem(light.matches);
    const update = () => {
      const next=readWorkspaceRoute();
      if(next===currentHash.current)return;
      currentHash.current=next;
      const commit=()=>{if(currentHash.current===next)flushSync(()=>route(next));};
      if (
        document.startViewTransition &&
        document.documentElement.dataset.motion !== 'off' &&
        !matchMedia('(prefers-reduced-motion:reduce)').matches &&
        !document.hidden
      ) {
        const transition = document.startViewTransition(commit);
        // A faster second navigation may supersede this transition before its first frame.
        void transition.ready.catch((reason: unknown) => {
          if (!(reason instanceof DOMException && reason.name === 'AbortError'))
            console.warn(reason);
        });
      } else commit();
    };
    light.addEventListener('change', media);
    window.addEventListener('hashchange', update);
    window.addEventListener('popstate', update);
    return () => {
      light.removeEventListener('change', media);
      window.removeEventListener('hashchange', update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  useEffect(() => {
    if (!preview || out || prefs.cadence === 'paused') return;
    const timer = setInterval(() => {
      if (!document.hidden) tick(current=>current?preview.advance(current):current);
    }, interval[prefs.cadence]);
    return () => clearInterval(timer);
  }, [prefs.cadence, out, preview]);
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
  if(!demo&&(!live.owner||!data))return <main><section className="panel signed" aria-busy={live.phase==='checking'||live.phase==='connecting'}><h1>TonimPanel</h1><p role={live.error?'alert':'status'}>{live.error??'Connecting to the TonimPanel daemon…'}</p>{live.error&&<button type="button" className="primary" onClick={live.retry}>Retry connection</button>}</section></main>;
  if(!data)return null;
  const visible = {
    ...data,
    servers: data.servers.filter((s) => !s.deleted),
    events: data.events.filter(
      (e) => e.serverId === 'vps' || data.servers.some((s) => s.id === e.serverId && !s.deleted),
    ),
  };
  const workspace = { data: visible, all: readInstances(visible) };
  return (
    <Preferences.Provider value={prefs}>
      <ToastProvider>
        <PromptProvider>
          <ContextMenu>
            <Operations data={data} update={setDemo} live={demo?undefined:live} onLocalOption={(id,patch)=>setLocalOptions(saveInstanceOptions(id,patch))}>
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
                  <Tools prefs={prefs} patch={patch} data={visible} owner={live.owner??undefined} signOut={demo?()=>session(true):live.logout}>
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
                  {!demo&&live.phase!=='connected'&&<output className="panel" style={{padding:'12px',marginBottom:'12px',display:'block'}}>{live.error??(live.phase==='connecting'?'Connecting to the daemon…':'Live connection interrupted. Showing only the last reported readings.')} <button type="button" className="button" onClick={live.retry}>Retry connection</button></output>}
                  <div key={page + id} className="route">
                    {page === 'server' ? (
                      <Detail key={id} {...workspace} id={id} tab={tab} />
                    ) : page === 'fleet' ? (
                      <Fleet {...workspace} />
                    ) : page === 'metrics' ? (
                      <Metrics {...workspace} />
                    ) : page === 'activity' ? (
                      <Activity {...workspace} />
                    ) : page === 'preferences' ? (
                      demo ? <p>This preview has no signed-in sessions.</p> : <Suspense fallback={<output className="panel">Loading sessions…</output>}><OwnerSessions /></Suspense>
                    ) : page === 'create' ? (
                      demo ? <p>Creating instances is available only on a connected TonimPanel.</p> : <Suspense fallback={<output className="panel">Loading instance setup…</output>}><CreateInstance /></Suspense>
                    ) : (
                      <Overview {...workspace} {...{ range, resize, series, change }} />
                    )}
                  </div>
                </main>
              </div>
              <SurfaceDepth />
              <OverlayScrollbar />
              <Tooltip />
            </Operations>
          </ContextMenu>
        </PromptProvider>
      </ToastProvider>
    </Preferences.Provider>
  );
}
function LiveLogin({login}:{login:(username:string,password:string,totp:string)=>Promise<unknown>}){
 const [failure,fail]=useState(''),[busy,setBusy]=useState(false);
 async function submit(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy)return;
  const form=event.currentTarget, values=new FormData(form);
  setBusy(true);fail('');
  try {await login(String(values.get('username')??''),String(values.get('password')??''),String(values.get('totp')??''));}
  catch {fail('Sign-in failed. Check your details, authenticator code, and connection.');}
  finally {setBusy(false);form.reset();}
 }
 return <main><section className="panel signed"><h1>TonimPanel</h1><p>Owner sign-in</p><form onSubmit={submit} style={{display:'grid',gap:'12px'}}><label>Username <input name="username" autoComplete="username" required/></label><label>Password <input name="password" type="password" autoComplete="current-password" required/></label><label>Authenticator code <input name="totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required/></label>{failure&&<p role="alert">{failure}</p>}<button type="submit" className="primary" disabled={busy}>{busy?'Signing in…':'Sign in'}</button></form></section></main>;
}
const root=document.getElementById('root');
if(root){
 const app=createRoot(root);
 const render=(preview?:DemoSource)=>app.render(<QueryClientProvider client={queryClient}><App preview={preview}/></QueryClientProvider>);
 if(import.meta.env.DEV&&new URLSearchParams(location.search).get('demo')==='1')void import('./demo').then(render).catch(()=>render());
 else render();
}
