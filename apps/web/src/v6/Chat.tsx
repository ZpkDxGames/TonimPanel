import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, type FormEvent, Fragment, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { request, RequestError } from '../api/request';
import { ApiChatClearResult, ApiChatMessage, type ApiChatSegment, ApiChatSnapshot } from '../contracts';
import { Icon } from './Icon';
import { liveErrorMessage, useRosterQueries } from './live';
import { activeBackend, currentRoster, rosterGeneration } from './player-directory';
import { usePrefs } from './Overlays';
import type { Instance } from './live-adapters';
import { PlayerSkin } from './PlayerSkin';
import { ChatSkeleton, SkeletonRows } from './Skeleton';
import { useChatViewport } from './chat-viewport';
import { Modal, Picker, usePrompt } from './UI';
import { dayLabel, localDay, rosterSummary } from './presentation-groups';

type Message = z.infer<typeof ApiChatMessage>;
type Segment = z.infer<typeof ApiChatSegment>;
const deliveryLabels = {
  received: '', queued: 'Queued', sending: 'Sending', delivered: 'Delivered',
  partial: 'Partially delivered', failed: 'Delivery failed', no_recipients: 'No players online',
  unavailable: 'Server unavailable', denied: 'Server declined delivery', unknown: 'Delivery unconfirmed',
};
const named: Record<string, string> = {
  black: '#000000', dark_blue: '#0000aa', dark_green: '#00aa00', dark_aqua: '#00aaaa',
  dark_red: '#aa0000', dark_purple: '#aa00aa', gold: '#ffaa00', gray: '#aaaaaa',
  dark_gray: '#555555', blue: '#5555ff', green: '#55ff55', aqua: '#55ffff',
  red: '#ff5555', light_purple: '#ff55ff', yellow: '#ffff55', white: '#ffffff',
};
const luminance = (rgb: number[]) => rgb.reduce((result, value, index) => {
  const channel = value / 255;
  return result + (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) * ([0.2126, 0.7152, 0.0722][index] ?? 0);
}, 0);
function readableColor(rgb: number[], background: number[], edge: number) {
  const bg = luminance(background);
  for (let i = 0; i <= 20; i++) {
    const candidate = rgb.map(value => Math.round(value + (edge - value) * i / 20));
    const fg = luminance(candidate);
    if ((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) >= 4.5) return `rgb(${candidate.join(' ')})`;
  }
}
function SegmentText({ part }: { part: Segment }) {
  const rgb = part.color && (Object.hasOwn(named, part.color) ? named[part.color] : part.color);
  const channels = rgb && /^#[\da-f]{6}$/i.test(rgb) ? [1, 3, 5].map(i => Number.parseInt(rgb.slice(i, i + 2), 16)) : null;
  const style = {
    ...(channels ? {
      '--chat-color-dark': readableColor(channels, [30, 41, 61], 255),
      '--chat-color-light': readableColor(channels, [227, 234, 249], 0),
    } : {}),
    fontWeight: part.bold ? 700 : undefined,
    fontStyle: part.italic ? 'italic' : undefined,
    textDecorationLine: [part.underlined && 'underline', part.strikethrough && 'line-through'].filter(Boolean).join(' ') || undefined,
  } as CSSProperties;
  return <span className="chat-segment" style={style}>{part.text}</span>;
}
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
function time(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : timeFormat.format(date);
}

function PlayerRoster({ data, selected, stale, instances }: { data: z.infer<typeof ApiChatSnapshot> | undefined; selected: string; stale: boolean; instances: readonly Instance[] }) {
  const servers = data?.targets.filter(item => selected === 'universal' || selected === item.id) ?? [];
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 2000);
    return () => window.clearInterval(timer);
  }, []);
  const prefs = usePrefs();
  const managed=new Map(instances.map(server=>[server.id,server]));
  const canRead=(id:string)=>{const instance=managed.get(id);return !instance||activeBackend(instance)};
  const queries = useRosterQueries(servers.map(server=>({
    id:server.id,enabled:server.connected&&!stale&&!!data?.available&&canRead(server.id),generation:rosterGeneration(managed.get(server.id)),
  })),prefs.cadence!=='paused');
  const rows = servers.map((server, index) => {
    const players = queries[index];
    const names = players?.data?.connected ? Array.from(new Map(players.data.online.map(player => [player.id, player])).values()) : null;
    const fresh = currentRoster(players?.data,players?.dataUpdatedAt??0,now,players?.isError??false,!!data?.available&&!stale&&server.connected&&canRead(server.id));

    return { server, players, names, fresh, ids: names?.map(player => player.id) ?? [] };
  });
  const summary = rosterSummary(rows);
  const count = summary.complete ? `${summary.count} online` : summary.reporting ? `${summary.count} observed online · ${summary.reporting}/${summary.total} targets reporting` : 'Online count unavailable';
  return (
    <aside className="chat-roster" aria-labelledby="chat-roster-title">
      <header><Icon name="users" size={17} /><h2 id="chat-roster-title">Players by chat target</h2></header>
      <div className="chat-roster-summary"><strong>{count}</strong><small>{selected === 'universal' ? 'Java chat targets · unique player IDs' : 'Selected Java chat target'}</small></div>
      {rows.length ? rows.map(({server,players,names,fresh}) => {
        const status = fresh ? `${names?.length ?? 0} online` : names ? `Last reported: ${names.length} online` :
          !server.connected ? 'Chat connection offline' : !canRead(server.id) ? 'Server not running' : players?.isPending && !stale ? 'Loading roster…' : 'Roster unavailable';
        return <section key={server.id} className="chat-roster-group" aria-label={server.name}>
          <h3>{server.name}</h3><p>{status}</p>
          {!names && players?.isPending && server.connected && !stale && canRead(server.id) && <SkeletonRows label="Loading roster…" rows={2}/>}
          {names && names.length > 0 && <ul aria-label={fresh ? 'Online players' : 'Last reported players'}>
            {names.map(player => <li key={player.id}><PlayerSkin player={player} network /></li>)}
          </ul>}
        </section>;
      }) : <p>{!data?.available ? 'Player lists are unavailable.' : 'No player roster for this destination.'}</p>}
    </aside>
  );
}

const detailTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
function MessageInfo({ item, scope, dismiss }: { item: Message; scope: string | null; dismiss: () => void }) {
  const peers = item.destinations ?? [];
  const counts = new Map<(typeof peers)[number]['status'], number>();
  for (const peer of peers) counts.set(peer.status, (counts.get(peer.status) ?? 0) + 1);
  const stamp = new Date(item.at);
  return (
    <Modal title="Message info" kind="chat-info" dismiss={dismiss}>
      {() => <>
        <dl className="chat-info-fields">
          <div><dt>{item.kind === 'player' ? 'Source' : 'Destination'}</dt><dd>{scope ?? 'Not reported'}</dd></div>
          <div><dt>Time</dt><dd>{Number.isNaN(stamp.valueOf()) ? 'Not reported' : <time dateTime={item.at}>{detailTime.format(stamp)}</time>}</dd></div>
          <div><dt>Overall status</dt><dd>{item.delivery === 'received' ? 'Received from Minecraft' : deliveryLabels[item.delivery]}</dd></div>
        </dl>
        <section aria-labelledby="chat-info-delivery">
          <h3 id="chat-info-delivery">Delivery by server</h3>
          {item.kind === 'player' ? <p>Per-server delivery is not tracked for incoming Minecraft messages.</p> :
            !peers.length ? <p>No per-server delivery details were reported.</p> : <>
              <p>Counts are by server, not player.</p>
              <ul className="chat-info-totals" aria-label="Server counts by result">{Array.from(counts, ([status, count]) =>
                <li key={status}>{deliveryLabels[status]}: <strong>{count}</strong></li>)}</ul>
              <ul className="chat-info-peers" aria-label="Per-server delivery">{peers.map(peer =>
                <li key={peer.id}><strong>{peer.name}</strong><span>{deliveryLabels[peer.status]}</span></li>)}</ul>
            </>}
        </section>
      </>}
    </Modal>
  );
}
function ChatMessage({ item, scope, retryReady, retryBusy, retry, clearReady, clear }: {
  item: Message;
  scope: string | null;
  retryReady: boolean;
  retryBusy: boolean;
  retry: () => void;
  clearReady: boolean;
  clear: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const afterMenu = useRef<(() => void) | null>(null);
  const canOffer = retryReady && item.retryable && item.kind !== 'player';
  const isDashboard = item.kind === 'dashboard';
  return (
    <Menu.Root modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Every message has keyboard access to its context menu. */}
      <li ref={row} tabIndex={0} className={`chat-line chat-line--${item.kind}`}
        aria-haspopup="menu" aria-keyshortcuts="Shift+F10 ContextMenu"
        onContextMenu={event => {
          const messageArea = event.target instanceof Element && event.target.closest(".chat-entry, .player-name");
          if (!messageArea || !row.current?.contains(messageArea)) return;
          event.preventDefault();
          row.current?.focus({ preventScroll: true });
          setMenuOpen(true);
        }}
        onKeyDown={event => {
          if (event.target === row.current && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
            event.preventDefault();
            setMenuOpen(true);
          }
        }}>
        {item.kind === 'player' && <PlayerSkin player={{ name: item.author }} headOnly network />}
        <div className="chat-entry">
          <Menu.Trigger asChild><span className="chat-menu-anchor" tabIndex={-1} aria-hidden="true" /></Menu.Trigger>
          <header className="chat-byline">
            {!isDashboard && <strong>{item.kind === 'announcement' ? 'System message' : item.author}</strong>}
            {item.channel === 'universal' && <span className="chat-channel" role="img" aria-label="Universal chat">[U]</span>}
            {scope && <span>{scope}</span>}
            {time(item.at) && <time dateTime={item.at}>{time(item.at)}</time>}
          </header>
          <div className="chat-bubble">
            {isDashboard && <span className="chat-in-game-prefix"><b>[Dashboard]</b>{' '}<span className="chat-author">{item.author}</span>{' '}<span className="chat-arrow" aria-hidden="true">»</span>{' '}</span>}
            {item.segments.map((part, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a style run has no identity beyond its immutable position within this message.
              <SegmentText key={index} part={part} />
            ))}
          </div>
          {item.delivery !== 'received' && <div className="chat-receipt"><small className="chat-delivery" data-state={item.delivery}>{deliveryLabels[item.delivery]}</small></div>}
        </div>
        {infoOpen && <MessageInfo item={item} scope={scope} dismiss={() => setInfoOpen(false)} />}
      </li>
      <Menu.Portal>
        <Menu.Content align="end" collisionPadding={10} sideOffset={6} className="glass menu"
          onCloseAutoFocus={event => {
            event.preventDefault();
            const action = afterMenu.current;
            afterMenu.current = null;
            if (action || document.activeElement === document.body) row.current?.focus({ preventScroll: true });
            action?.();
          }}>
          <Menu.Item onSelect={() => { afterMenu.current = () => setInfoOpen(true); }}><Icon name="chat-info" size={16} />Info</Menu.Item>
          {canOffer && <Menu.Item disabled={retryBusy} onSelect={retry}><Icon name="retry" size={16} />Resend to undelivered servers</Menu.Item>}
          {clearReady && <Menu.Item onSelect={() => { afterMenu.current = clear; }}><Icon name="trash" size={16} />Clear chat history</Menu.Item>}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function Chat({ enabled, writeReady, scopeLabel, privatePilot, instances }: { enabled: boolean; writeReady: boolean; scopeLabel?: string; privatePilot?: boolean; instances:readonly Instance[] }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['v6-chat'],
    queryFn: async ({ signal }) => ApiChatSnapshot.parse(await request('/api/chat', { cache: 'no-store', signal })),
    enabled,
    refetchInterval: 3000,
    refetchOnReconnect: true,
    gcTime: 0,
  });
  const ask = usePrompt();
  const ref = useRef<HTMLOListElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  useChatViewport(composer);
  const follow = useRef(true);
  const [target, setTarget] = useState('universal');
  const [requestedKind, setKind] = useState<'chat' | 'announcement'>('chat');
  const [draft, setDraft] = useState('');
  const [lastSent, setLastSent] = useState<Message['id'] | null>(null);
  const [retrying, setRetrying] = useState<Message['id'] | null>(null);
  const retryLock = useRef(false);
  const [retryError, setRetryError] = useState('');
  const [isClearing, setClearing] = useState(false);
  const clearing = useRef(false);
  const [clearStatus, setClearStatus] = useState<{ text: string; error: boolean } | null>(null);
  const [submission, setSubmission] = useState<{ pending: boolean; status?: string; error?: boolean }>({ pending: false });
  const [optimistic, setOptimistic] = useState<Message[]>([]);
  const data = query.data;
  const targets = data?.targets ?? [];
  const kind = data?.can_announce ? requestedKind : 'chat';
  const destination = targets.find(item => item.id === target);
  const onlineCount = targets.filter(item => item.connected).length;
  const targetItems = [
    ['universal', 'Universal'],
    ...(target !== 'universal' && !destination ? [[target, `${target} · unavailable`]] : []),
    ...targets.map(server => [server.id, server.connected ? server.name : `${server.name} · offline`]),
  ];
  const kindItems = data?.can_announce ? [['chat', 'Chat message'], ['announcement', 'Announcement']] : [['chat', 'Chat message']];
  const permitted = kind === 'chat' ? data?.can_send : data?.can_announce;
  const ready = Boolean(enabled && writeReady && !query.isError && data?.available && permitted && (target === 'universal' ? onlineCount > 0 : destination?.connected));
  const readyNow = useRef(ready);
  useEffect(() => { readyNow.current = ready; }, [ready]);
  const serverMessages = data?.messages;
  const messages = [...(serverMessages ?? []), ...optimistic.filter(item => !serverMessages?.some(row => row.id === item.id))];
  const newest = messages.at(-1)?.id;
  const lastDelivery = lastSent === null ? null : messages.find(item => item.id === lastSent)?.delivery;
  const retryReady = Boolean(enabled && writeReady && data?.available && !query.isError && !isClearing);
  const clearReady = Boolean(enabled && writeReady && data?.available && !query.isError && !isClearing && !submission.pending && retrying === null);
  const canClearNow = useRef(clearReady);
  useEffect(() => { canClearNow.current = clearReady || (isClearing && enabled && writeReady && !!data?.available && !query.isError); }, [clearReady, isClearing, enabled, writeReady, data, query.isError]);
  async function clearHistory() {
    if (!clearReady || clearing.current) return;
    clearing.current = true;
    setClearing(true);
    setClearStatus(null);
    try {
      if (!await ask({
        title: 'Clear chat history?',
        detail: 'This clears only the dashboard history for all servers, not Minecraft logs or messages already sent. Pending sends will still continue.',
        accept: 'Clear history',
        danger: true,
      })) return;
      if (!canClearNow.current) {
        setClearStatus({ text: 'The panel connection changed. Chat history was not cleared.', error: true });
        return;
      }
      await request('/api/chat/history', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      }).then(result => ApiChatClearResult.parse(result));
      await queryClient.cancelQueries({ queryKey: ['v6-chat'], exact: true });
      queryClient.setQueryData<z.infer<typeof ApiChatSnapshot>>(['v6-chat'], latest => latest ? { ...latest, messages: [] } : latest);
      setOptimistic([]);
      setLastSent(null);
      setRetryError('');
      setSubmission({ pending: false });
      setClearStatus({ text: 'Dashboard chat history cleared.', error: false });
      void query.refetch();
    } catch (error) {
      setClearStatus({ text: error instanceof RequestError && error.status < 500 ? liveErrorMessage(error) : 'Could not confirm the history was cleared. Reconnect to check before trying again.', error: true });
      void query.refetch();
    } finally {
      clearing.current = false;
      setClearing(false);
    }
  }
  async function retry(item: Message) {
    if (!retryReady || !item.retryable || item.kind === 'player' || retryLock.current) return;
    const id = String(item.id);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return;
    retryLock.current = true;
    setRetrying(item.id);
    setRetryError('');
    try {
      const result = ApiChatMessage.parse(await request(`/api/chat/${encodeURIComponent(id)}/retry`, { method: 'POST' }));
      if (String(result.id) !== id) throw new Error('Unexpected receipt');
      const cached = await query.refetch();
      if (cached.isError) setRetryError('Retry accepted. The updated receipt is unavailable until chat reconnects.');
    } catch {
      setRetryError('Retry could not be confirmed. Check delivery by server before trying again.');
      void query.refetch();
    } finally {
      retryLock.current = false;
      setRetrying(null);
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: only follow when a new message arrives, not when existing messages update.
  useEffect(() => {
    if (follow.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [newest]);
  useEffect(() => {
    if (!serverMessages?.length) return;
    setOptimistic(rows => rows.filter(item => !serverMessages.some(row => row.id === item.id)));
  }, [serverMessages]);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || submission.pending || clearing.current || !draft.trim()) return;
    setSubmission({ pending: true });
    try {
      if (kind === 'announcement' && target === 'universal') {
        const audience = onlineCount === 1 ? '1 connected server' : `${onlineCount} connected servers`;
        const confirmed = await ask({
          title: 'Send a universal announcement?',
          detail: `This sends a System message to all connected Minecraft servers (currently ${audience}). Players on those servers will see it in chat.`,
          accept: 'Send announcement',
        });
        if (!confirmed || !readyNow.current) {
          setSubmission(confirmed ? { pending: false, error: true, status: 'The chat connection changed. The announcement was not sent.' } : { pending: false });
          return;
        }
      }
      const result = ApiChatMessage.parse(await request('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, kind, message: draft.trim() }),
      }));
      follow.current = true;
      setOptimistic(items => [...items.slice(-19), result]);
      setDraft('');
      setLastSent(result.id);
      setSubmission({ pending: false });
      void query.refetch();
    } catch (error) {
      setSubmission({
        pending: false,
        error: true,
        status: error instanceof RequestError && error.status < 500 ? liveErrorMessage(error) : 'Delivery could not be confirmed. Check the conversation before trying again.',
      });
    }
  }
  const qstatus = !enabled ? 'Chat is not available in preview.' : query.isPending ? 'Loading chat…' :
    query.isError ? (data ? 'Chat connection interrupted. Showing the last received messages.' : liveErrorMessage(query.error)) :
    !data?.available ? 'Chat is not enabled on this server.' : !targets.some(item => item.connected) ?
    'No game servers are connected to chat.' : 'Connected';
  return (
    <section className="panel chat-panel" aria-labelledby="chat-heading">
      <header className="chat-header">
        <div><h1 id="chat-heading">Chat</h1><p>{scopeLabel ? scopeLabel + " · " : ""}Configured Java chat targets{privatePilot ? " · Private pilot not connected to chat" : ""}.</p></div>
        <output className="chat-connection"><Icon name="chat" />{qstatus}</output>
      </header>
      {query.isError && <div className="chat-retry"><button className="button" type="button" onClick={() => void query.refetch()}>Retry chat connection</button></div>}
      <div className="chat-room">
      <PlayerRoster instances={instances} data={data} selected={target} stale={query.isError || !enabled || !writeReady} />
      <div className="chat-conversation">
      <ol className="chat-stream" aria-label="Conversation" role="log" aria-relevant="additions" aria-busy={enabled && query.isPending}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the scrollable history must be reachable by keyboard.
        ref={ref} tabIndex={0}
        onScroll={event => { const list = event.currentTarget; follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 36; }}>
        {!messages.length && (enabled && query.isPending ? <li aria-hidden="true"><ChatSkeleton/></li> : <li className="chat-empty">{data?.available ? 'No messages yet. New game chat will appear here.' : qstatus}</li>)}
        {messages.map((item, index) => {
          const scope = item.kind === 'player' ? item.server_name || item.server_id : item.target === 'universal' ? 'Universal' : targets.find(server => server.id === item.target)?.name ?? item.server_name ?? item.target;
          const previous = messages[index - 1];
          const newDay = !previous || localDay(previous.at) !== localDay(item.at);
          return <Fragment key={item.id}>{newDay && <li className="chat-date-divider"><span>{dayLabel(item.at)}</span></li>}<ChatMessage item={item} scope={scope} retryReady={retryReady} retryBusy={retrying !== null} retry={() => void retry(item)} clearReady={clearReady} clear={() => void clearHistory()} /></Fragment>;
        })}
      </ol>
      <form className="chat-composer" onSubmit={send}>
        <div className="chat-options">
          <div className="chat-option"><span>Destination</span>
            <Picker label="Destination" items={targetItems} value={target} change={setTarget} disabled={!data?.available || submission.pending} />
          </div>
          <div className="chat-option"><span>Message type</span>
            <Picker label="Message type" items={kindItems} value={kind} change={value => setKind(value === 'announcement' ? 'announcement' : 'chat')}
              disabled={!data?.can_announce || !data.available || submission.pending} />
          </div>
        </div>
        <div className="chat-send">
          <label>Message
            <textarea ref={composer} value={draft} onChange={event => setDraft(event.target.value)} maxLength={400} rows={2} readOnly={submission.pending}
              aria-describedby="chat-hint" placeholder={kind === 'announcement' ? 'Write a system announcement…' : 'Write a message to Minecraft…'} />
          </label>
          <button className="button primary chat-plane" type="submit" aria-label={submission.pending ? 'Sending…' : kind === 'announcement' ? 'Announce' : 'Send'} disabled={!ready || submission.pending || isClearing || !draft.trim()}>
            <Icon name="send" size={21} />
          </button>
        </div>
        <p id="chat-hint">{data?.available && !ready ? 'Sending is currently unavailable for this destination or message type.' : 'Send to one server or to all connected servers.'}<br />MiniMessage supports colors and text styling like bold and italic. Click actions and commands are not supported.</p>
        {submission.status && <p role={submission.error ? 'alert' : 'status'}>{submission.status}</p>}
        {retryError && <p role="alert">{retryError}</p>}
        {clearStatus && (clearStatus.error ? <p role="alert">{clearStatus.text}</p> : <output>{clearStatus.text}</output>)}
        <output className="chat-live-receipt">{lastDelivery ? deliveryLabels[lastDelivery] : ''}</output>
      </form>
      </div>
      </div>
    </section>
  );
}
