import { ActivityDialog } from './activity/ActivityDialog';
import { notifications, filterEvents, initialFilters, notificationTarget, remember, severity } from './activity/notifications';
import { categories, type Snapshot } from './fixtures';
import { eventId, restore, readKey, save, ago } from './model';
import { Signal, SegmentedControl } from './UI';
import { useEventMenu } from './Operations';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type MouseEvent as ReactMouse,
  type KeyboardEvent as ReactKey,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { clamp } from './orbit-chart-math';
import { defaults, type Prefs } from './model';
import { GraphMenu } from './GraphMenu';
import { fixedDiskGraph, graphToneFor, type GraphTarget } from './graph-colors';

export const Preferences = createContext(defaults);
export const usePrefs = () => useContext(Preferences);
const root = () =>
  Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1) ?? document.body;
function fitViewport(node: HTMLElement, x: number, y: number) {
  const box = node.offsetParent;
  const offset = box instanceof HTMLDialogElement ? box.getBoundingClientRect() : null;
  node.style.left = clamp(x, 8, innerWidth - node.offsetWidth - 8) - (offset?.left ?? 0) + 'px';
  node.style.top = clamp(y, 8, innerHeight - node.offsetHeight - 8) - (offset?.top ?? 0) + 'px';
}

// A single floating thumb follows the most recently used scroll container.
export function OverlayScrollbar() {
  const [host, setHost] = useState<HTMLElement>(document.body);
  const thumb = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLElement | null>(null);
  const drag = useRef<{ y: number; top: number; ratio: number } | null>(null);
  useLayoutEffect(() => {
    const barElement=thumb.current;if(!barElement)return;const bar:HTMLDivElement=barElement;
    let timeout = 0;
    function hide() {
      if (!drag.current) bar.dataset.show = 'false';
    }
    function paint() {
      const el = active.current;
      if (!el || !el.isConnected) {
        hide();
        return;
      }
      const viewport = el === document.documentElement,
        range = el.scrollHeight - el.clientHeight;
      if (range <= 1 || !el.clientHeight) {
        hide();
        return;
      }
      const rect = el.getBoundingClientRect(),
        height = el.clientHeight;
      const top = viewport ? 0 : rect.top + el.clientTop;
      const size = Math.min(height, Math.max(26, (height * height) / el.scrollHeight));
      const travel = height - size;
      bar.style.height = size + 'px';
      bar.style.left = (viewport ? innerWidth : rect.right) - 9 + 'px';
      bar.style.top = top + (travel * el.scrollTop) / range + 'px';
      if (host instanceof HTMLDialogElement) {
        const r = host.getBoundingClientRect();
        bar.style.left = parseFloat(bar.style.left) - r.left + 'px';
        bar.style.top = parseFloat(bar.style.top) - r.top + 'px';
      }
      bar.dataset.show = 'true';
      clearTimeout(timeout);
      if (!drag.current) timeout = window.setTimeout(hide, 900);
    }
    function handle(e: Event) {
      if (drag.current) {
        paint();
        return;
      }
      const next = root();
      let el =
        e.target instanceof HTMLElement
          ? e.target
          : e.target instanceof Element
            ? e.target.parentElement
            : null;
      if (el === bar) return;
      while (el && el !== document.body && el !== document.documentElement) {
        if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)
          break;
        el = el.parentElement;
      }
      if (!el || el === document.body) el = document.documentElement;
      if (next !== document.body && !next.contains(el)) return;
      if (e instanceof PointerEvent && e.type === 'pointermove') {
        const edge = el === document.documentElement ? innerWidth : el.getBoundingClientRect().right;
        if (Math.abs(edge - e.clientX) > 15) return;
      }
      active.current = el;
      if (next !== host) {
        setHost(next);
        return;
      }
      paint();
    }
    function reset() {
      drag.current = null;
      hide();
      active.current = null;
      setHost(document.body);
    }
    if (active.current) paint();
    const observer = new MutationObserver(() => {
      if ((active.current && !active.current.isConnected) || !host.isConnected) reset();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    function reposition(e: AnimationEvent) {
      if (
        bar.dataset.show === 'true' &&
        e.target instanceof Element &&
        active.current &&
        e.target.contains(active.current)
      )
        paint();
    }
    document.addEventListener('animationend', reposition);
    const kinds = ['scroll', 'wheel', 'pointermove'];
    kinds.forEach((k) => {document.addEventListener(k,handle,{capture:true,passive:true});});
    window.addEventListener('resize', reset);
    window.addEventListener('hashchange', reset);
    return () => {
      document.removeEventListener('animationend', reposition);
      observer.disconnect();
      clearTimeout(timeout);
      kinds.forEach((k) => {document.removeEventListener(k,handle,true);});
      window.removeEventListener('resize', reset);
      window.removeEventListener('hashchange', reset);
    };
  }, [host]);
  return createPortal(
    <div
      ref={thumb}
      className="scroll-thumb"
      aria-hidden="true"
      onPointerDown={(e) => {
        const el = active.current;
        if (!el) return;
        e.preventDefault();
        const bar = e.currentTarget;
        bar.setPointerCapture(e.pointerId);
        bar.dataset.show = 'true';
        drag.current = {
          y: e.clientY,
          top: el.scrollTop,
          ratio: (el.scrollHeight - el.clientHeight) / Math.max(1, el.clientHeight - bar.offsetHeight),
        };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d && active.current) active.current.scrollTop = d.top + (e.clientY - d.y) * d.ratio;
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        active.current?.dispatchEvent(new Event('scroll'));
      }}
    />,
    host,
  );
}

export function Tooltip() {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0,
      element: HTMLElement | null = null;
    const clear = () => {
      clearTimeout(timer);
      element = null;
      setTarget(null);
    };
    function check(e: Event) {
      const el =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>('[data-tip],.square[aria-label]')
          : null;
      if (el === element) return;
      if (e instanceof PointerEvent && e.pointerType === 'touch') {
        clear();
        return;
      }
      clear();
      if (
        !el ||
        el.matches(':disabled,[data-no-tip]') ||
        el.closest('[aria-expanded=true]') ||
        document.querySelector('.context-pop')
      )
        return;
      element = el;
      timer = window.setTimeout(() => {
        if (el.isConnected) setTarget(el);
      }, 120);
    }
    function exit(e: Event) {
      if (
        e instanceof PointerEvent &&
        e.relatedTarget instanceof Node &&
        element?.contains(e.relatedTarget)
      )
        return;
      clear();
    }
    const actions: [string, (e: Event) => void][] = [
      ['pointermove', check],
      ['pointerover', check],
      ['focusin', check],
      ['focusout', clear],
      ['pointerout', exit],
      ['pointerdown', clear],
      [
        'scroll',
        () => {
          if (!element?.closest('.bar')) clear();
        },
      ],
      ['keydown', clear],
      ['contextmenu', clear],
    ];
    actions.forEach(([k, f]) => {document.addEventListener(k,f,true);});
    window.addEventListener('resize', clear);
    window.addEventListener('hashchange', clear);
    return () => {
      clearTimeout(timer);
      actions.forEach(([k, f]) => {document.removeEventListener(k,f,true);});
      window.removeEventListener('resize', clear);
      window.removeEventListener('hashchange', clear);
    };
  }, []);
  useLayoutEffect(() => {
    if (!target || !ref.current) return;
    const b = target.getBoundingClientRect(),
      n = ref.current;
    const panel = target.closest('.panel')?.getBoundingClientRect();
    const x = b.left + (b.width - n.offsetWidth) / 2;
    const edge =
      panel && panel.width >= n.offsetWidth + 24
        ? clamp(x, panel.left + 12, panel.right - n.offsetWidth - 12)
        : x;
    const above = b.top - n.offsetHeight - 7;
    const preferAbove =
      target.closest('.command') ||
      b.bottom + n.offsetHeight + 14 > Math.min(innerHeight, panel?.bottom ?? innerHeight);
    fitViewport(n, edge, preferAbove && above >= 8 ? above : b.bottom + 7);
    const previous = target.getAttribute('aria-describedby');
    target.setAttribute('aria-describedby', 'hint');
    return () => {
      if (previous) target.setAttribute('aria-describedby', previous);
      else target.removeAttribute('aria-describedby');
    };
  }, [target]);
  if (!target?.isConnected) return null;
  return createPortal(
    <div id="hint" ref={ref} className="hover-tip" role="tooltip">
      {target.dataset.tip || target.ariaLabel}
      {target.dataset.shortcut && <kbd>{target.dataset.shortcut}</kbd>}
    </div>,
    root(),
  );
}

export type Action = {
  label: string;
  icon: string;
  run: () => void;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
};
type Popup = { x: number; y: number; anchor: HTMLElement | SVGSVGElement } & (
  { items: Action[] } | { graph: GraphTarget }
);
const Context = createContext<(p: Popup) => void>(() => {});
export function useMenu() {
  const open = useContext(Context);
  return (items: Action[]) => {
    function launch(e: ReactMouse<HTMLElement> | ReactKey<HTMLElement>) {
      e.preventDefault();
      e.stopPropagation();
      const anchor =
        e.target instanceof Element
          ? (e.target.closest<HTMLElement>('a,button,[tabindex]') ?? e.currentTarget)
          : e.currentTarget;
      const rect = anchor.getBoundingClientRect();
      open({
        items,
        anchor,
        x: 'clientX' in e && e.clientX ? e.clientX : rect.left + 12,
        y: 'clientY' in e && e.clientY ? e.clientY : rect.top + 12,
      });
    }
    return {
      onContextMenu: launch,
      onKeyDown: (e: ReactKey<HTMLElement>) => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) launch(e);
      },
    };
  };
}
export function useGraph(key: string, label: string, token: string, threshold: boolean) {
  const open = useContext(Context);
  const { graphColors } = usePrefs();
  const style = { '--tone': graphToneFor(key, token, graphColors[key]) } as CSSProperties;
  function launch(e: ReactMouse<HTMLElement> | ReactKey<HTMLElement>) {
    if ('key' in e && e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    e.preventDefault();
    e.stopPropagation();
    const anchor = e.currentTarget.querySelector<SVGSVGElement>('svg[role="slider"]') ?? e.currentTarget;
    const rect = anchor.getBoundingClientRect();
    const pointer = 'clientX' in e && e.type === 'contextmenu' && (e.clientX || e.clientY);
    open({
      graph: { key, label, token, threshold }, anchor,
      x: pointer ? e.clientX : rect.left + 8,
      y: pointer ? e.clientY : rect.top + 22,
    });
  }
  const fixed = fixedDiskGraph(key);
  const events = fixed ? {} : {onContextMenu: launch, onKeyDown: launch};
  const trigger = {
    ...events, onClick: launch, 'aria-label': 'Customize ' + label + ' graph',
    'aria-haspopup': 'dialog' as const, 'data-tip': 'Customize graph colors',
  };
  return {
    plot: {style, ...events}, style, trigger,
    button: fixed ? null : <button type="button" className="graph-edit" {...trigger}><Icon name="swatch" size={16} /></button>,
  };
}
export function ContextMenu({ children, patch }: { children: ReactNode; patch: (next:Partial<Prefs>)=>void }) {
  const prefs = usePrefs();
  const [popup, open] = useState<Popup | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => open(null), []);
  useLayoutEffect(() => {
    if (!popup) return;
    const box=ref.current;if(!box)return;
    fitViewport(box, popup.x, popup.y);
    box.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (e.target instanceof Node && !box.contains(e.target)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    const pending = requestAnimationFrame(() => document.addEventListener('scroll', outside, true));
    if ('graph' in popup) document.addEventListener('focusin', outside, true);
    // A native color picker can temporarily take focus away from the browser.
    if ('items' in popup) window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('hashchange', close);
    return () => {
      cancelAnimationFrame(pending);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('hashchange', close);
    };
  }, [popup, close]);
  function act(item?: Action) {
    popup?.anchor.focus({ preventScroll: true });
    close();
    item?.run();
  }
  return (
    <Context.Provider value={open}>
      {children}
      {popup && 'graph' in popup && createPortal(
        <GraphMenu ref={ref} target={popup.graph} colors={prefs.graphColors}
          update={(graphColors) => patch({graphColors})} dismiss={() => act()} />,
        root(),
      )}
      {popup && 'items' in popup &&
        createPortal(
          <div
            className="context-pop"
            role="menu"
            aria-label="Actions"
            ref={ref}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              const buttons = Array.from(
                  e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
                ),
                n = buttons.length,
                i = buttons.indexOf(document.activeElement as HTMLButtonElement);
              const next = (
                { ArrowDown: i + 1, ArrowUp: i + n - 1, Home: 0, End: n - 1 } as Record<string, number>
              )[e.key];
              if (next !== undefined) {
                e.preventDefault();
                buttons[next % n]?.focus();
              } else if (e.key === 'Escape' || e.key === 'Tab') {
                e.preventDefault();
                e.stopPropagation();
                act();
              } else if (!e.ctrlKey && !e.metaKey) {
                const hit = popup.items.find(
                  (it) => !it.disabled && it.shortcut?.toLowerCase() === e.key.toLowerCase(),
                );
                if (hit) {
                  e.preventDefault();
                  act(hit);
                }
              }
            }}
          >
            {popup.items.map((item) => (
              <div key={item.label} role="none">
                {item.divider && <hr />}
                <button type="button"
                  role="menuitem"
                  aria-label={item.label}
                  aria-keyshortcuts={item.shortcut}
                  tabIndex={-1}
                  disabled={item.disabled}
                  className={item.danger ? 'danger' : ''}
                  onClick={() => act(item)}
                >
                  <Icon name={item.icon} size={17} />
                  {item.label}
                  {item.shortcut && <kbd>{item.shortcut}</kbd>}
                </button>
              </div>
            ))}
          </div>,
          root(),
        )}
    </Context.Provider>
  );
}

type Notice = {
  replaceKey?: string;
  title: string;
  detail: string;
  icon?: string;
  action?: { label: string; run: () => void };
  critical?: boolean;
};
type Entry = Notice & { id: number };
const Notices = createContext<(item: Notice) => void>(() => {});
export const useToast = () => useContext(Notices);
function Toast({ item, remove }: { item: Entry; remove: (id: number) => void }) {
  const life = item.action ? 9000 : 4500;
  const [over, hover] = useState(false),
    [focus, focused] = useState(false),
    [leaving, leave] = useState(false);
  const remaining = useRef(life);
  useEffect(() => {
    if (leaving || over || focus) return;
    const at = performance.now(),
      timer = setTimeout(() => leave(true), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= performance.now() - at;
    };
  }, [over, focus, leaving]);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(
      () => remove(item.id),
      document.documentElement.dataset.motion === 'off' ||
        matchMedia('(prefers-reduced-motion:reduce)').matches
        ? 0
        : 180,
    );
    return () => clearTimeout(t);
  }, [leaving, item.id, remove]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The card pauses its timer on hover or focus; activation uses the real buttons inside it.
    <section
      className="toast"
      data-leaving={leaving}
      style={
        {
          '--life': life + 'ms',
          '--tone': item.critical ? 'var(--bad)' : 'var(--accent)',
        } as CSSProperties
      }
      onPointerEnter={() => hover(true)}
      onPointerLeave={() => hover(false)}
      onFocus={() => focused(true)}
      onBlur={() => focused(false)}
    >
      <Icon name={item.icon ?? (item.critical ? 'warning' : 'check')} size={21} />
      <div>
        <strong>{item.title}</strong>
        <p>{item.detail}</p>
      </div>
      {item.action && (
        <button type="button"
          className="link"
          disabled={leaving}
          onClick={() => {
            item.action?.run();
            leave(true);
          }}
        >
          {item.action.label}
        </button>
      )}
      <button type="button" className="square" aria-label="Dismiss notification" onClick={() => leave(true)}>
        <Icon name="close" size={16} />
      </button>
      <i className="toast-progress" />
    </section>
  );
}
function chime() {
  try {
    const audio = new AudioContext(),
      tone = audio.createOscillator(),
      gain = audio.createGain();
    tone.frequency.value = 660;
    gain.gain.value = 0.035;
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.24);
    tone.connect(gain).connect(audio.destination);
    tone.onended = () => void audio.close();
    tone.start();
    tone.stop(audio.currentTime + 0.26);
  } catch {
    /* Sound is optional. */
  }
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const { toasts, alertSound } = usePrefs();
  const [stack, update] = useState<Entry[]>([]),
    seq = useRef(0);
  const remove = useCallback((id: number) => update((items) => items.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (notice: Notice) => {
      if (notice.critical && alertSound) chime();
      if (
        !toasts &&
        (!notice.action || notice.action.label !== 'Undo') &&
        notice.title !== 'Defaults restored'
      )
        return;
      const item = { ...notice, id: ++seq.current };
      update((items) =>
        [item, ...items.filter((t) => !item.replaceKey || t.replaceKey !== item.replaceKey)].slice(0, 3),
      );
    },
    [toasts, alertSound],
  );
  useEffect(() => {
    if (!toasts) update((items) => items.filter((item) => item.action?.label === 'Undo'));
  }, [toasts]);
  return (
    <Notices.Provider value={push}>
      {children}
      {createPortal(
        <section
          className={toasts ? 'toast-stack' : 'undo-strip'}
          aria-label="Notifications"
          aria-live="polite"
        >
          {stack.map((item) => (
            <Toast key={item.id} item={item} remove={remove} />
          ))}
        </section>,
        document.body,
      )}
    </Notices.Provider>
  );
}

// Let the shadow and small artwork move independently of click targets and text.
export function SurfaceDepth() {
  const { motion } = usePrefs();
  useEffect(() => {
    if (motion === 'reduce') return;
    const enabled = matchMedia(
      '(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)',
    );
    let surface: HTMLElement | null = null,
      frame = 0;
    function reset() {
      cancelAnimationFrame(frame);
      surface?.style.removeProperty('--dx');
      surface?.style.removeProperty('--dy');
      surface = null;
    }
    function track(e: PointerEvent) {
      if (!enabled.matches || e.pointerType !== 'mouse') return;
      const next =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>(
              '.instance,.kpi,.context-pop,.profile-pop,.suggestions,.menu,dialog.glass,.toast',
            )
          : null;
      if (next !== surface) reset();
      if (!next) return;
      surface = next;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = next.getBoundingClientRect();
        next.style.setProperty('--dx', ((e.clientX - r.left) / r.width - 0.5) * 6 + 'px');
        next.style.setProperty('--dy', ((e.clientY - r.top) / r.height - 0.5) * 6 + 'px');
      });
    }
    enabled.addEventListener('change', reset);
    document.addEventListener('pointermove', track, { passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    return () => {
      reset();
      enabled.removeEventListener('change', reset);
      document.removeEventListener('pointermove', track);
      document.documentElement.removeEventListener('pointerleave', reset);
    };
  }, [motion]);
  return null;
}

const removedKey = 'orbit-preview-alerts-removed-v1';
function savedIds(key: string): string[] {
  const saved = restore(key);
  return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
}

export function Notifications({ data }: { data: Snapshot }) {
  const [ids, mark] = useState(() => savedIds(readKey));
  const [removed, remove] = useState(() => savedIds(removedKey));
  const [mode, show] = useState<'inbox' | 'history' | null>(() =>
    location.hash === '#history' ? 'history' : null,
  );
  const [filters, set] = useState(initialFilters);
  const [undo, setUndo] = useState<string[]>([]);
  const bell = useRef<HTMLButtonElement>(null);
  const actions = useEventMenu();
  useEffect(() => save(readKey, ids), [ids]);
  useEffect(() => save(removedKey, removed), [removed]);
  useEffect(() => {
    function route() {
      set(initialFilters);
      show(location.hash === '#history' ? 'history' : null);
    }
    window.addEventListener('hashchange', route);
    return () => window.removeEventListener('hashchange', route);
  }, []);
  const { unread, readIds, inbox, history } = notifications(data.events, ids, removed);
  const inHistory = mode === 'history';
  const filtered = mode ? filterEvents(inHistory ? history : inbox, data.servers, filters) : [];
  function clear(keys: string[]) {
    remove((prev) => remember(prev, keys));
    setUndo(keys);
  }
  function close() {
    show(null);
    set(initialFilters);
    if (location.hash === '#history') location.hash = '#overview';
  }
  const sources = [['vps', 'VPS'], ...data.servers.map((s) => [s.id, s.name])];
  return (
    <>
      <button
        type="button"
        ref={bell}
        className="square bell"
        aria-label={`Notifications, ${unread} unread`}
        aria-haspopup="dialog"
        aria-expanded={!!mode}
        onClick={() => show('inbox')}
      >
        <Icon name="bell" size={19} />
        {unread > 0 && <span className="count">{unread}</span>}
      </button>
      {mode && (
        <ActivityDialog title="Notifications" kind="notifications" close={close} origin={bell.current}>
          <div className="tv-inbox-toolbar">
            <SegmentedControl
              label="Notification view"
              options={[
                ['inbox', `Inbox (${unread} unread)`],
                ['history', 'Event history'],
              ]}
              value={mode}
              change={(value) => {
                show(value);
                set(initialFilters);
              }}
            />
            <label className="field">
              <Icon name="search" size={16} />
              <input
                type="search"
                placeholder="Search events…"
                aria-label="Search events"
                value={filters.query}
                onChange={(e) => set({ ...filters, query: e.target.value })}
              />
            </label>
            <div className="tv-filters">
              <select
                aria-label="Severity"
                value={filters.level}
                onChange={(e) => set({ ...filters, level: e.target.value })}
              >
                <option value="all">All severities</option>
                {Object.entries(severity).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Source"
                value={filters.source}
                onChange={(e) => set({ ...filters, source: e.target.value })}
              >
                <option value="all">All sources</option>
                {sources.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Category"
                value={filters.category}
                onChange={(e) => set({ ...filters, category: e.target.value })}
              >
                <option value="all">All categories</option>
                {categories.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <select
                aria-label="Urgency"
                value={filters.urgency}
                onChange={(e) => set({ ...filters, urgency: e.target.value })}
              >
                <option value="all">All priorities</option>
                {['High', 'Medium', 'Low'].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </div>
            <div className="tv-inbox-actions">
              <small>
                {filtered.length} {filtered.length === 1 ? 'event' : 'events'}
              </small>
              {inHistory ? (
                <button type="button" className="link" onClick={() => set(initialFilters)}>
                  Reset filters
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="link"
                    disabled={!unread}
                    onClick={() => mark((prev) => remember(prev, inbox.map(eventId)))}
                  >
                    Mark all read
                  </button>
                  <button
                    type="button"
                    className="link"
                    disabled={!readIds.length}
                    onClick={() => clear(readIds)}
                  >
                    Clear read
                  </button>
                </>
              )}
            </div>
            {!!undo.length && (
              <div className="tv-inbox-actions">
                <output>Cleared from inbox only</output>
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    remove((prev) => prev.filter((id) => !undo.includes(id)));
                    setUndo([]);
                  }}
                >
                  Undo
                </button>
              </div>
            )}
          </div>
          <div className="tv-feed" key={mode}>
            {!filtered.length && (
              <div className="tv-empty">
                <h3>{!inHistory && !inbox.length ? 'No notifications' : 'No matching events'}</h3>
                {Object.values(filters).some((v) => v && v !== 'all') && (
                  <button type="button" className="link" onClick={() => set(initialFilters)}>
                    Clear filters
                  </button>
                )}
              </div>
            )}
            {filtered.map((event) => {
              const id = eventId(event),
                read = ids.includes(id);
              const source = sources.find(([key]) => key === event.serverId)?.[1] ?? event.serverId;
              const date = new Date(event.at);
              return (
                <article key={id}>
                  <a
                    href={notificationTarget(event.serverId)}
                    {...actions(event)}
                    onClick={() => {
                      mark((prev) => remember(prev, [id]));
                      show(null);
                      set(initialFilters);
                    }}
                  >
                    <Signal event={event} />
                    <div>
                      <div className="tv-event-meta">
                        <span className={event.level}>{severity[event.level]}</span>
                        <span>{source}</span>
                        {!read && !inHistory && <span className="info">Unread</span>}
                      </div>
                      <strong>{event.title}</strong>
                      <p>{event.message}</p>
                      <small>
                        {event.category} · {event.urgency} priority ·{' '}
                      </small>
                      <time dateTime={date.toISOString()} data-tip={date.toString()}>
                        {inHistory ? date.toLocaleString() : ago(event.at)}
                      </time>
                    </div>
                  </a>
                  {!inHistory && (
                    <button
                      type="button"
                      className="square"
                      aria-label={`${read ? 'Clear notification' : 'Mark read'} · ${event.title}`}
                      onClick={() => (read ? clear([id]) : mark((prev) => remember(prev, [id])))}
                    >
                      <Icon name={read ? 'trash' : 'check'} size={16} />
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        </ActivityDialog>
      )}
    </>
  );
}
