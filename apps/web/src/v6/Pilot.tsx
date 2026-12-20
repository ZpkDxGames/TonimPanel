import { BedrockRuntime } from './BedrockRuntime';
import { Icon } from './Icon';
import { CompactMetric, Readout, StatusPill, tone } from './UI';
import type { usePilotFeed } from './live';
import { clock } from './model';
import { usageBand } from './telemetry';

type Feed = NonNullable<ReturnType<typeof usePilotFeed>>;
type Props = { feed: Feed };

export function matchesPilot(feed: Feed | null, filter: string) {
  if (!feed) return false;
  const s = feed.sample;
  if (filter === 'all') return true;
  const warning = !s || s.status === 'degraded' || s.status === 'crashed' ||
    usageBand(s.cpu_percent) === 'critical';
  return filter === 'attention' ? warning : s?.status === 'online' && !warning;
}

function PilotIdentity({feed: {sample, stale}}: Props) {
  return <div className="identity">
    <span className="tile"><Icon name="layers" size={19}/></span>
    <div>
      <h3>TonimBedrock</h3>
      <small>Bedrock{sample && ' ' + sample.version}</small>
    </div>
    {sample ? <StatusPill state={sample.status}/> :
      <span className="badge warn">{stale ? 'Stale' : 'Unavailable'}</span>}
  </div>;
}
function Metrics({feed: {sample: s}}: Props) {
  return <>
    <Readout label="Players"><CompactMetric value={s?.players.online}/> / <CompactMetric value={s?.players.max}/></Readout>
    <Readout label="Local UDP RTT"><CompactMetric value={s?.rtt_ms} digits={2} unit=" ms"/></Readout>
    <Readout label="CPU" band={usageBand(s?.cpu_percent ?? null)}><CompactMetric value={s?.cpu_percent} digits={1} unit="%"/></Readout>
  </>;
}

export function PilotCard({feed, selected, select}: Props & {selected: boolean; select: () => void}) {
  return <article className="panel instance pilot-card" style={tone('survival')} data-selected={selected}>
    <button type="button" className="cover" aria-label="Inspect TonimBedrock pilot"
      aria-pressed={selected} onClick={select}/>
    <PilotIdentity feed={feed}/>
    <div className="stats"><Metrics feed={feed}/></div>
    <div className="bottom"><small>Private pilot · Read only</small><Icon name="arrow" size={16}/></div>
  </article>;
}

export function PilotInspector({feed}: Props) {
  const s = feed.sample;
  return <section className="inspector pilot-inspector" style={tone('survival')} aria-label="Bedrock pilot details">
    <PilotIdentity feed={feed}/>
    {s ? <div className="health">
      <Metrics feed={feed}/>
      <Readout label="Observed process RSS"><CompactMetric value={s.rss_bytes == null ? null : s.rss_bytes / 2**30} digits={2} unit=" GiB"/></Readout>
    </div> : <p>{feed.stale ? 'The last reading expired. Refresh to check the pilot.' :
      'The private worker did not return a valid reading. Its game state is unknown.'}</p>}
    <div className="pilot-policy">
      <div className="row"><h3>Automatic updates</h3><span className="badge">{s ? 'Disabled' : 'Unknown'}</span></div>
      <p>{s ? 'The pilot runs a pinned build. No update checks or installations are scheduled.' :
        'Update status requires a fresh report from the worker.'}</p>
    </div>
    <BedrockRuntime/>
    <div className="pilot-note">
      <p>Private pilot · Read only</p>
      <small>Managed separately on this host. Excluded from managed totals.</small>
    </div>
    <div className="row">
      <small>{s ? <>Sampled <time dateTime={s.observed_at}>{clock(Date.parse(s.observed_at))}</time></> : 'No current sample'}</small>
      <button type="button" className="button" disabled={feed.busy} onClick={feed.refresh}>Refresh status</button>
    </div>
  </section>;
}
