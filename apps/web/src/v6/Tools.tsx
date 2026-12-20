import { createPortal } from 'react-dom';
import { useEventMenu, useOperations } from './Operations';
import { useToast } from './Overlays';
import { useEffect, useRef, useState, useLayoutEffect, useCallback, type ReactNode } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import type { Snapshot } from './fixtures';
import { Icon } from './Icon';
import { PreviewPortrait } from './PreviewPortrait';
import { SegmentedControl, Signal } from './UI';
import {
  readInstances,
  running,
  busy,
  eventTarget,
  loginProfile,
  defaults,
  switches,
  type Selection,
  ago,
  destinations,
  options,
  restore,
  readKey,
  eventId,
  save,
  type Prefs,
} from './model';

function Palette({ data, dismiss }: { data: Snapshot; dismiss: () => void }) {
  const [query, search] = useState(''),
    [index, pick] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  const ops = useOperations();
  const commands = readInstances(data).flatMap((s) => {
    if (busy(s)) return [];
    const power = running(s) ? (['Stop', 'Restart', 'Kill task'] as const) : (['Start'] as const);
    return [
      ...power.map((op) => ({
        name: op + ' · ' + s.name,
        icon: op === 'Kill task' ? 'stop' : op.toLowerCase(),
        group: 'Power',
        run: () => ops.power(s, op),
      })),
      ...data.players
        .filter((p) => running(s) && p.serverId === s.id)
        .flatMap((p) =>
          ops.playerActions(p).map((a) => ({
            name: a.label + ' · ' + p.name + ' · ' + s.name,
            icon: a.icon,
            group: 'Player',
            run: a.run,
          })),
        ),
    ];
  });
  const matches = [
    ...destinations.map(([id, name, icon]) => ({ href: '#' + id, name, icon, group: 'Workspace' })),
    ...data.servers.flatMap((s) => [
      { href: '#server/' + s.id, name: s.name, icon: s.id, group: 'Instance' },
      ...['Players', 'Worlds', 'Backups', 'Events'].map((group) => ({
        href: '#server/' + s.id + '/' + group.toLowerCase(),
        name: s.name + ' ' + group.toLowerCase(),
        icon:
          group === 'Worlds'
            ? 'layers'
            : group === 'Players'
              ? 'users'
              : group === 'Backups'
                ? 'snapshot'
                : 'activity',
        group,
      })),
      {
        href: '#server/' + s.id + '/console',
        name: s.name + ' console',
        icon: 'console',
        group: 'Console',
      },
    ]),
    ...commands,
  ].filter((v) =>
    query
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((w) =>
        (v.name + ' ' + v.group)
          .toLowerCase()
          .split(/\s+/)
          .some((word) => word.startsWith(w)),
      ),
  );
  function go(i: number) {
    if (matches[i]) {
      dismiss();
      const match = matches[i];
      if ('run' in match) match.run();
      else location.hash = match.href;
    }
  }
  return (
    <div className="inline-search">
      <div className="field">
        <Icon name="search" size={18} />
        <input
          ref={field}
          type="search"
          placeholder="Find pages or actions…"
          role="combobox"
          aria-label="Search destinations"
          aria-expanded="true"
          aria-controls="matches"
          aria-activedescendant={matches.length ? 'item' + index : undefined}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            pick(0);
            document.getElementById('matches')?.scrollTo(0, 0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              // Do not pass Enter through to a newly focused confirmation button.
              e.preventDefault();
              if (!e.repeat) go(index);
              return;
            }
            const n = matches.length;
            const next = (
              { ArrowDown: index + 1, ArrowUp: index + n - 1, Home: 0, End: n - 1 } as Record<
                string,
                number
              >
            )[e.key];
            if (n && next !== undefined) {
              e.preventDefault();
              pick(next % n);
              document.getElementById('item' + (next % n))?.scrollIntoView({ block: 'nearest' });
            }
          }}
        />
        <button type="button" className="square" data-no-tip aria-label="Close search" onClick={dismiss}>
          <Icon name="close" size={15} />
        </button>
      </div>
      <div className="suggestions">
        <div className="row">
          <strong>{query.trim() ? 'Results' : 'Quick navigation'}</strong>
          <small>{matches.length} results</small>
        </div>
        <div role="listbox" id="matches" aria-label="Destinations">
          {matches.map((m, i) => (
            <div
              role="option"
              id={'item' + i}
              aria-selected={index === i}
              key={'href' in m ? m.href : m.name}
              onPointerMove={() => pick(i)}
              tabIndex={-1} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();go(i);}}}
              onClick={() => go(i)}
            >
              <Icon name={m.icon} size={17} />
              {m.name}
              <small>{m.group}</small>
            </div>
          ))}
        </div>
        {!matches.length && <output>No matching destinations.</output>}
        <p className="keys">
          <kbd>↑↓</kbd> Select <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
        </p>
      </div>
    </div>
  );
}
type Props = {
  children: ReactNode;
  data: Snapshot;
  prefs: Prefs;

  patch: (v: Partial<Prefs>) => void;
  signOut: () => void | Promise<void>;
  owner?:{username:string};
};
const labels = {
  navigation: 'Navigation',
  theme: 'Theme',
  treatment: 'Color',
  cadence: 'Refresh',
  motion: 'Motion',
  density: 'Density',
  chartCurve: 'Chart curve',
};
const prefIcons = {
  navigation: 'layers',
  theme: 'sun',
  treatment: 'swatch',
  cadence: 'clock',
  motion: 'activity',
  density: 'density',
  chartCurve: 'chart',
  toasts: 'bell',
  autoScrollConsole: 'console',
  confirmDestructive: 'shield',
  alertSound: 'sound',
};
const tiles: Partial<Record<keyof Selection, string[]>> = {
  navigation: ['top', 'sidebar', 'rail'],
  theme: ['system', 'moon', 'sun'],
};
function AccountPortrait({ username, previewUrl }: { username?: string; previewUrl?: string }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'missing'>('loading');
  const src = username ? '/api/auth/avatar' : previewUrl;
  return (
    <span className="portrait account-portrait" aria-hidden="true">
      {username ? <span>{username.slice(0, 2).toUpperCase()}</span> : <PreviewPortrait />}
      {src && state !== 'missing' && (
        <img src={src} alt="" referrerPolicy="no-referrer"
          data-ready={state === 'loaded'}
          onLoad={() => setState('loaded')}
          onError={() => setState('missing')}
        />
      )}
    </span>
  );
}

function Profile({ prefs, patch, signOut, owner }: Omit<Props, 'children' | 'data'>) {
  const sub = useRef<HTMLDivElement>(null),
    parent = useRef<HTMLButtonElement>(null);
  const hover = useRef(0);
  const focusChild = useRef(false);
  function enterSettings() {
    cancelHover();
    if (sub.current) sub.current.focus({ preventScroll: true });
    else {
      focusChild.current = true;
      show('settings');
    }
  }
  function leaveSettings() {
    cancelHover();
    // The two floating panels have a small gap. Give the pointer time to cross it.
    hover.current = window.setTimeout(() => {
      if (
        !parent.current?.matches(':hover, :focus-visible') &&
        !sub.current?.matches(':hover, :focus-within') &&
        !document.querySelector('.scroll-thumb:hover')
      )
        show((v) => (v === 'settings' ? 'account' : v));
    }, 220);
  }
  const cancelHover = useCallback(() => clearTimeout(hover.current),[]);
  useEffect(() => cancelHover, [cancelHover]);
  const [ending, setEnding] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  async function logout() {
    if (ending) return;
    setEnding(true);setLogoutError(false);
    try {await signOut();}
    catch {setLogoutError(true);}
    finally {setEnding(false);}
  }
  const [previewUser] = useState(loginProfile);
  const displayName=owner?.username ?? previewUser.displayName;
  const [view, show] = useState<'account' | 'settings' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null),
    pop = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const close=useCallback(()=>{
    show(null);
    trigger.current?.focus({preventScroll:true});
  },[]);
  useLayoutEffect(() => {
    cancelHover();
    if (!view) return;
    const boxElement=pop.current,anchor=trigger.current;
    if(!boxElement||!anchor)return;const box:HTMLDivElement=boxElement;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      box.style.left = Math.max(8, Math.min(rect.left, innerWidth - box.offsetWidth - 8)) + 'px';
      box.style.top = rect.bottom + 8 + 'px';
      box.style.maxHeight = 'calc(100dvh - ' + (rect.bottom + 16) + 'px)';
      const child = sub.current;
      if (!child || !parent.current) return;
      const edge = box.offsetLeft + box.offsetWidth;
      const beside = edge + child.offsetWidth + 12 <= innerWidth;
      const y = box.offsetTop + parent.current.offsetTop - 6;
      const minTop = beside
        ? 8
        : Math.min(box.offsetTop + box.offsetHeight + 4, innerHeight * 0.43);
      child.style.left =
        (beside ? edge + 4 : Math.min(box.offsetLeft, innerWidth - child.offsetWidth - 8)) + 'px';
      child.style.maxHeight = innerHeight - minTop - 8 + 'px';
      child.style.top =
        (beside ? Math.max(minTop, Math.min(y, innerHeight - child.offsetHeight - 8)) : minTop) +
        'px';
    };
    place();
    box.scrollTop = 0;
    if (sub.current && focusChild.current) sub.current.focus({ preventScroll: true });
    else if (!sub.current && !box.contains(document.activeElement))
      box.focus({ preventScroll: true });
    focusChild.current = false;
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(box);
    if (sub.current) observer.observe(sub.current);
    const away = (e: Event) => {
      if (
        e.target instanceof Node &&
        !box.contains(e.target) &&
        !sub.current?.contains(e.target) &&
        !anchor.contains(e.target) &&
        !(e.target instanceof Element && e.target.closest('.scroll-thumb'))
      )
        show(null);
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (
        e.key === 'ArrowLeft' &&
        view === 'settings' &&
        !(e.target instanceof Element && e.target.closest('[role=radiogroup]'))
      ) {
        show('account');
        requestAnimationFrame(() => parent.current?.focus());
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') show(null);
    };
    const leave = () => show(null);
    function followFocus(e: FocusEvent) {
      away(e);
      if (e.target instanceof Node && box.contains(e.target) && e.target !== parent.current) {
        cancelHover();
        show('account');
      }
    }
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('focusin', followFocus, true);
    document.addEventListener('keydown', keys);
    window.addEventListener('resize', place);
    window.addEventListener('hashchange', leave);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('focusin', followFocus, true);
      document.removeEventListener('keydown', keys);
      window.removeEventListener('resize', place);
      window.removeEventListener('hashchange', leave);
    };
  }, [view, cancelHover, close]);
  return (
    <>
      <button type="button"
        ref={trigger}
        className="profile-card"
        aria-haspopup="dialog"
        aria-expanded={!!view}
        aria-label={'Profile and settings, ' + displayName}
        onClick={() => show(view ? null : 'account')}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            show('account');
          }
        }}
      >
        <AccountPortrait key={owner?.username ?? ''} username={owner?.username} previewUrl={previewUser.avatarUrl} />
        <span className="profile-copy">
          <strong>{displayName}</strong>
          <small data-tip={owner?"Signed in":"Online · Local preview"}>
            <i className="dot" />
            Online
          </small>
        </span>
        <Icon name="chevron" size={15} />
      </button>
      {view &&
        createPortal(
          <>
            <div
              role="dialog"
              aria-label="Profile"
              className="profile-pop"
              data-view="account"
              tabIndex={-1}
              ref={pop}
            >
              <header>
                {owner && <AccountPortrait key={owner.username} username={owner.username} />}
                <div>
                  <strong>{owner?owner.username:previewUser.email}</strong>
                  <p>{owner ? 'Signed in to TonimPanel' : 'Online · Local preview'}</p>
                </div>
                <button type="button" className="square" aria-label="Close profile" onClick={close}>
                  <Icon name="close" size={16} />
                </button>
              </header>
              <button type="button"
                className="option"
                ref={parent}
                aria-haspopup="dialog"
                aria-controls="prefs"
                aria-expanded={view === 'settings'}
                onClick={enterSettings}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'mouse') {
                    cancelHover();
                    hover.current = window.setTimeout(
                      () => show((v) => (v === 'account' ? 'settings' : v)),
                      180,
                    );
                  }
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === 'mouse') leaveSettings();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey && sub.current)) {
                    e.preventDefault();
                    enterSettings();
                  }
                }}
              >
                <Icon name="settings" size={17} />
                Settings
                <span>
                  <Icon name="chevron" size={15} />
                </span>
              </button>
              {logoutError && (
                <p role="alert" className="danger">
                  Sign-out failed. The VPS session may still be active.
                </p>
              )}
              {owner&&<a className="option" href="#preferences"><Icon name="shield" size={16}/>Manage active sessions</a>}
              <button type="button" className="option" onClick={logout} disabled={ending}>
                <Icon name="lock" size={17} />
                {ending ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
            {view === 'settings' && (
              <div
                className="profile-pop settings-child"
                data-view="settings"
                role="dialog"
                aria-label="Settings"
                id="prefs"
                tabIndex={-1}
                ref={sub}
                onPointerEnter={cancelHover}
                onPointerLeave={(e) => {
                  if (e.pointerType === 'mouse') leaveSettings();
                }}
                onBlur={leaveSettings}
              >
                <div className="pref-head">
                  <h2>Settings</h2>
                  <small>Saved on this device</small>
                </div>
                {(Object.keys(labels) as (keyof Selection)[]).map((key) => (
                  <div
                    key={key}
                    className="preference"
                    data-pref={key}
                    onPointerDown={(e) => {
                      if (key !== 'cadence' || e.button !== 0) return;
                      const track=e.currentTarget.querySelector<HTMLElement>('.segments');
                      if(!track||!(e.target instanceof Node)||!track.contains(e.target))return;
                      track.setPointerCapture(e.pointerId);
                      const move = (event: PointerEvent) => {
                        const r = track.getBoundingClientRect();
                        const i = Math.min(
                          3,
                          Math.max(0, Math.floor(((event.clientX - r.left) * 4) / r.width)),
                        );
                        const cadence=options.cadence[i]?.[0];if(cadence)patch({cadence});
                      };
                      move(e.nativeEvent);
                      track.addEventListener('pointermove', move);
                      track.addEventListener(
                        'lostpointercapture',
                        () => track.removeEventListener('pointermove', move),
                        { once: true },
                      );
                    }}
                  >
                    <span>
                      <Icon name={prefIcons[key]} size={16} />
                      {labels[key]}
                    </span>
                    <SegmentedControl<Selection[keyof Selection]>
                      label={labels[key]}
                      icons={tiles[key]}
                      options={options[key]}
                      value={prefs[key]}
                      change={(v) => patch({ [key]: v })}
                    />
                  </div>
                ))}
                {(Object.keys(switches) as (keyof typeof switches)[]).map((key) => (
                  <button type="button"
                    key={key}
                    role="switch"
                    aria-checked={prefs[key]}
                    className="switch-row"
                    onClick={() => patch({ [key]: !prefs[key] })}
                  >
                    <Icon name={prefIcons[key]} size={16} />
                    {switches[key]}
                    <i />
                  </button>
                ))}
                <div className="pref-footer">
                  <button type="button"
                    className="link"
                    onClick={() => {
                      patch(defaults);
                      toast({
                        title: 'Defaults restored',
                        detail: 'Preferences reset for this browser.',
                      });
                    }}
                  >
                    Reset defaults
                  </button>
                </div>
              </div>
            )}
          </>,
          document.body,
        )}
    </>
  );
}
const removedKey = 'orbit-preview-alerts-removed-v1';
function savedIds(key: string): string[] {
  const v = restore(key);
  return Array.isArray(v) ? v.filter((id) => typeof id === 'string') : [];
}
export function Tools({ children, data, prefs, patch, signOut, owner }: Props) {
  const searchBox = useRef<HTMLDivElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [expanded, open] = useState(false),
    [ids, mark] = useState(() => savedIds(readKey)),
    [removed, remove] = useState(() => savedIds(removedKey));
  const toast = useToast();
  useEffect(() => save(readKey, ids), [ids]);
  useEffect(() => save(removedKey, removed), [removed]);
  const inbox = data.events.filter((e) => !removed.includes(eventId(e)));
  const read = inbox.map(eventId).filter((id) => ids.includes(id));
  const unread = inbox.length - read.length;
  function clearRead(keys: string[]) {
    remove((prev) => [...new Set([...prev, ...keys])].slice(-256));
    notify(false);
    toast({
      title: keys.length === 1 ? 'Notification deleted' : 'Read notifications deleted',
      detail: 'The event history is unchanged.',
      icon: 'trash',
      action: {
        label: 'Undo',
        run: () => remove((prev) => prev.filter((id) => !keys.includes(id))),
      },
    });
  }
  const actions = useEventMenu();
  const [alerts, notify] = useState(false);
  useEffect(() => {
    function hotkey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!document.querySelector('dialog[open],[role=menu]')) {
          notify(false);
          open(true);
        }
      }
    }
    function close() {
      open(false);
      notify(false);
    }
    window.addEventListener('keydown', hotkey);
    window.addEventListener('hashchange', close);
    return () => {
      window.removeEventListener('keydown', hotkey);
      window.removeEventListener('hashchange', close);
    };
  }, []);
  const dismiss=useCallback(()=>{
    const hash = location.hash;
    open(false);
    requestAnimationFrame(() => {
      if (hash === location.hash && !document.querySelector('dialog[open]'))
        searchButton.current?.focus({ preventScroll: true });
    });
  },[]);
  useEffect(() => {
    if (!expanded) return;
    function away(e: Event) {
      if (
        e.target instanceof Node &&
        !searchBox.current?.contains(e.target) &&
        !(e.target instanceof Element && e.target.closest('.scroll-thumb'))
      )
        open(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') dismiss();
    }
    document.addEventListener('focusin', away, true);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('focusin', away, true);
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
    };
  }, [expanded,dismiss]);
  return (
    <>
      <Profile key={owner?.username ?? ''} {...{ prefs, patch, signOut, owner }} />
      {children}
      <div className="tools">
        <div className="finder" ref={searchBox}>
          <button type="button"
            ref={searchButton}
            className="square search"
            aria-label="Search"
            data-tip="Search destinations"
            data-shortcut="Ctrl / ⌘ K"
            aria-expanded={expanded}
            onClick={() => open(!expanded)}
          >
            <Icon name="search" size={21} />
          </button>
          {expanded && <Palette data={data} dismiss={dismiss} />}
        </div>
        <Menu.Root open={alerts} onOpenChange={notify} modal={false}>
          <Menu.Trigger className="square bell" aria-label={'Notifications, ' + unread + ' unread'}>
            <Icon name="bell" size={19} />
            {!!unread && <span className="count">{unread}</span>}
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              className="glass menu notifications"
              onCloseAutoFocus={(e) => {
                if (document.querySelector('.context-pop,.inline-search')) e.preventDefault();
              }}
              align="end"
              sideOffset={12}
              collisionPadding={10}
            >
              <div className="row">
                <h2>Alerts</h2>
                <small>{unread} unread</small>
              </div>
              <div className="inbox-actions">
                <Menu.Item
                  disabled={!unread}
                  onSelect={(e) => {
                    e.preventDefault();
                    mark((prev) => [...new Set([...prev, ...inbox.map(eventId)])].slice(-256));
                  }}
                >
                  Mark all read
                  <Icon name="check" size={15} />
                </Menu.Item>
                {read.length > 0 && (
                  <Menu.Item onSelect={() => clearRead(read)}>
                    <Icon name="trash" size={15} />
                    Delete read
                  </Menu.Item>
                )}
              </div>
              {!inbox.length && <p className="empty">No notifications</p>}
              {inbox.map((e) => (
                <div className="inbox-line" key={eventId(e)}>
                  <Menu.Item
                    onContextMenu={(ev) => {
                      actions(e).onContextMenu(ev);
                      notify(false);
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
                        actions(e).onKeyDown(ev);
                        notify(false);
                      }
                    }}
                    onSelect={() => {
                      mark((prev) => [...new Set([...prev, eventId(e)])].slice(-256));
                      location.hash = eventTarget(e.serverId);
                    }}
                  >
                    <Signal event={e} />
                    <div>
                      <strong>{e.title}</strong>
                      <p>{e.message}</p>
                      <small>{ago(e.at)}</small>
                    </div>
                    {!ids.includes(eventId(e)) && <i className="dot info" aria-hidden="true" />}
                  </Menu.Item>
                  {ids.includes(eventId(e)) && (
                    <Menu.Item
                      aria-label={'Delete notification: ' + e.title}
                      className="remove-read"
                      onSelect={() => clearRead([eventId(e)])}
                    >
                      <Icon name="trash" size={16} />
                    </Menu.Item>
                  )}
                </div>
              ))}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </>
  );
}
