import type { ReactNode } from 'react';

// Static view slots, never keyed by a changing item index or interpreted as data.
const slots = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'] as const;

/** Passive, neutral geometry only: placeholders never imply real values or actions. */
export function SkeletonLine({ width = 'medium', size = 'label' }: {
  width?: 'short' | 'medium' | 'long' | 'full';
  size?: 'label' | 'value' | 'control' | 'avatar';
}) {
  return <span aria-hidden="true" className="sk-line" data-width={width} data-size={size} />;
}

export function SkeletonRows({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div className="sk-local" aria-busy="true">
      <output className="sk-status">{label}</output>
      <div className="sk-rows" aria-hidden="true">
        {slots.slice(0, rows).map(slot => (
          <div className="sk-row" key={slot}>
            <SkeletonLine size="avatar" />
            <div><SkeletonLine width="long" /><SkeletonLine width="medium" /></div>
            <SkeletonLine width="short" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ChatSkeleton() {
  return <div className="sk-chat" aria-hidden="true">
    <div><SkeletonLine size="avatar" /><span><SkeletonLine width="short" /><SkeletonLine width="long" size="control" /></span></div>
    <div><SkeletonLine size="avatar" /><span><SkeletonLine width="medium" /><SkeletonLine width="full" size="control" /></span></div>
    <div><span><SkeletonLine width="short" /><SkeletonLine width="long" size="control" /></span></div>
  </div>;
}

function KpiSkeleton({ count = 4 }: { count?: number }) {
  return <div className="kpis sk-kpis">
    {slots.slice(0, count).map(slot => <div className="panel kpi sk-kpi" key={slot}>
      <SkeletonLine width="medium" />
      <SkeletonLine width="short" size="value" />
      <SkeletonLine width="long" />
    </div>)}
  </div>;
}

function InstanceSkeleton() {
  return <article className="panel sk-instance">
    <div className="sk-identity"><SkeletonLine size="avatar" /><span><SkeletonLine width="long" /><SkeletonLine width="medium" /></span><SkeletonLine width="short" /></div>
    <div className="sk-instance-stats">{slots.slice(0, 3).map(slot => <div key={slot}><SkeletonLine width="long" /><SkeletonLine width="medium" size="value" /></div>)}</div>
    <div className="sk-instance-bottom"><SkeletonLine width="full"/><SkeletonLine size="avatar"/><SkeletonLine size="avatar"/></div>
  </article>;
}

function PanelSkeleton({ chart = false, children }: { chart?: boolean; children?: ReactNode }) {
  return <section className="panel sk-panel">
    <SkeletonLine width="medium" />
    {chart ? <div className="sk-chart" /> : <div className="sk-panel-lines">{children ?? <><SkeletonLine width="full" /><SkeletonLine width="long" /><SkeletonLine width="medium" /><SkeletonLine width="full" /></>}</div>}
  </section>;
}

/** Passive analytical workspace geometry matches the live Atlas strips and charts. */
function AnalysisStripSkeleton({count=4}:{count?:number}) {
  return <section className="panel sk-analysis-strip" data-cells={count}>{slots.slice(0,count).map(slot=><div key={slot}><SkeletonLine width="medium"/><SkeletonLine width="short" size="value"/><SkeletonLine width="long"/></div>)}</section>;
}
function MetricsGeometry() {
  return <div className="sk-atlas-metrics"><AnalysisStripSkeleton count={5}/><div className="sk-analysis-toolbar"><SkeletonLine width="medium"/><SkeletonLine width="medium" size="control"/></div><div className="sk-analysis-charts">{slots.slice(0,4).map(slot=><section key={slot} className="panel sk-analysis-chart"><div><SkeletonLine width="medium"/><SkeletonLine width="short" size="control"/></div><SkeletonLine width="short" size="value"/><div className="sk-chart"/><SkeletonLine width="long"/></section>)}</div><section className="panel sk-analysis-ledger"><SkeletonLine width="medium"/><div>{slots.slice(0,2).map(slot=><div key={slot}><SkeletonLine width="long"/><SkeletonLine width="full"/><SkeletonLine width="medium"/></div>)}</div></section></div>;
}
function ActivityGeometry() {
  return <div className="sk-atlas-activity"><AnalysisStripSkeleton/><section className="panel sk-activity-workbench">
    <div className="sk-activity-tools"><SkeletonLine width="medium" size="control"/><SkeletonLine width="medium" size="control"/></div>
    <div className="sk-activity-split"><div className="sk-activity-table"><SkeletonRows label="Loading task observations…" rows={5}/></div><div className="sk-activity-inspector"><SkeletonLine width="long" size="value"/><SkeletonLine width="full"/><SkeletonLine width="medium"/><div className="sk-chart"/></div></div>
    <div className="sk-loading-coverage"><SkeletonLine width="long"/><SkeletonLine width="short"/></div>
  </section></div>;
}
function PlayersGeometry() {
  return <div className="sk-atlas-players"><AnalysisStripSkeleton/><section className="panel sk-player-scope"><SkeletonLine width="medium"/><div>{slots.slice(0,4).map(slot=><span key={slot}><SkeletonLine width="long"/><SkeletonLine width="short"/></span>)}</div></section><div className="sk-player-workbench"><section className="panel sk-player-directory"><div className="sk-player-tools"><SkeletonLine width="medium" size="control"/><SkeletonLine width="full" size="control"/></div><SkeletonRows label="Loading player observations." rows={5}/></section><aside className="panel sk-player-inspector"><div className="sk-identity"><SkeletonLine size="avatar"/><span><SkeletonLine width="long" size="value"/><SkeletonLine width="short"/></span></div><SkeletonLine width="full" size="control"/><div className="sk-player-evidence">{slots.slice(0,4).map(slot=><div key={slot}><SkeletonLine width="medium"/><SkeletonLine width="long" size="value"/></div>)}</div><SkeletonLine width="full"/><SkeletonLine width="full" size="control"/></aside></div></div>;
}
function ChatGeometry() {
  return <section className="panel sk-chat-panel sk-atlas-chat">
    <div className="sk-chat-list"><SkeletonLine width="medium"/><div className="sk-chat-recent">{slots.slice(0,4).map(slot=><div key={slot}><SkeletonLine size="avatar"/><span><SkeletonLine width="long"/><SkeletonLine width="medium"/></span></div>)}</div><div className="sk-chat-roster"><SkeletonLine width="medium"/>{slots.slice(0,3).map(slot=><div key={slot}><SkeletonLine size="avatar"/><SkeletonLine width="long"/></div>)}</div></div>
    <div className="sk-chat-thread"><div className="sk-chat-heading"><SkeletonLine size="avatar"/><span><SkeletonLine width="medium"/><SkeletonLine width="long"/></span></div><ChatSkeleton/><div className="sk-chat-compose-area"><div className="sk-chat-compose-tools"><SkeletonLine width="short" size="control"/><SkeletonLine width="short" size="control"/></div><div className="sk-chat-compose"><SkeletonLine width="full" size="control"/><SkeletonLine size="avatar"/></div><SkeletonLine width="long"/></div></div>
  </section>;
}

function PageGeometry({ page, tab }: { page: string; tab?:string }) {
  switch (page) {
    case 'fleet':
      return <><KpiSkeleton /><div className="split sk-split"><div className="sk-fleet"><SkeletonLine width="medium" /><div className="instances">{slots.slice(0, 4).map(slot => <InstanceSkeleton key={slot}/>)}</div></div><PanelSkeleton><SkeletonLine width="long" size="value" /><div className="sk-chart" /></PanelSkeleton></div></>;
    case 'metrics':
      return <MetricsGeometry/>;
    case 'players':
      return <PlayersGeometry/>;
    case 'activity':
    case 'processes':
    case 'services':
      return <ActivityGeometry/>;
    case 'chat':
      return <ChatGeometry/>;
    case 'server':
    case 'bedrock':
      return <>
        {(!tab||tab==='overview')&&<div className="nf-sk-panorama" />}
        <div className="nf-sk-tabs"><SkeletonLine width="medium" size="control"/><SkeletonLine width="medium" size="control"/></div>
        <div className="nf-sk-instance">{tab==='console'?<><PanelSkeleton><div className="sk-chart"/>{slots.map(slot=><SkeletonLine key={slot} width="full"/>)}</PanelSkeleton><PanelSkeleton/></>:tab&&tab!=='overview'?<><PanelSkeleton/><PanelSkeleton/></>:<><PanelSkeleton chart/><PanelSkeleton/><PanelSkeleton/><PanelSkeleton/></>}</div>
      </>;
    case 'preferences':
    case 'create':
      return <div className="sk-forms"><PanelSkeleton/><PanelSkeleton/><PanelSkeleton/></div>;
    case 'events':
      return <PanelSkeleton><SkeletonRows label="Loading events…" rows={6}/></PanelSkeleton>;
    default:
      return <><div className="nf-sk-panorama"/><div className="nf-sk-tabs"><SkeletonLine width="medium" size="control"/></div>
        <div className="nf-sk-network"><section className="panel sk-panel nf-sk-comparison"><SkeletonLine width="medium"/><SkeletonRows label="Loading instances…" rows={5}/></section><section className="panel sk-panel nf-sk-roster"><SkeletonLine width="medium"/><SkeletonRows label="Loading player observations…" rows={4}/></section><section className="panel sk-panel nf-sk-chart"><SkeletonLine width="medium"/><div className="sk-chart"/></section><section className="panel sk-panel nf-sk-events"><SkeletonRows label="Loading recent events…" rows={4}/></section></div>
      </>;
  }
}

export function WorkspaceSkeleton({ page, tab, label = 'Loading workspace…', error, retry }: {
  page: string; tab?:string; label?: string; error?: string | null; retry?: () => void;
}) {
  return <div className="workspace-skeleton" data-loading-page={page} aria-busy={!error}>
    <div className="page-head sk-heading">
      <div><h1>{page === 'server' || page === 'bedrock' ? 'Instance' : page === 'preferences' ? 'Settings' : page === 'create' ? 'Create instance' : page.charAt(0).toUpperCase() + page.slice(1) || 'Overview'}</h1>
        <p role={error ? 'alert' : 'status'}>{error ?? label}</p></div>
      {error && retry ? <button type="button" className="button" onClick={retry}>Retry connection</button> : <span className="sk-header-control"><SkeletonLine size="control" width="full"/></span>}
    </div>
    {!error && <div aria-hidden="true"><PageGeometry page={page} tab={tab}/></div>}
  </div>;
}

/** The unauthenticated session check does not display identity, data or clickable controls. */
export function InitialWorkspaceSkeleton({ page, tab, error, retry }: {
  page: string; tab?:string; error?: string | null; retry: () => void;
}) {
  return <>
    <div className="bar glass nf-topbar sk-shell" aria-hidden="true">
      <div className="inner"><div className="sk-profile"><SkeletonLine size="avatar" /><SkeletonLine width="medium"/></div>
        <div className="sk-nav"><SkeletonLine width="full" size="control"/></div>
        <div className="sk-tools"><SkeletonLine size="avatar"/><SkeletonLine size="avatar"/></div>
      </div>
    </div>
    <div className="frame"><aside className="nf-navigation nf-sk-sidebar" aria-hidden="true"><div className="nf-sidebar">{slots.map(slot=><div className="nf-nav-item" key={slot}><SkeletonLine size="avatar"/><SkeletonLine width="medium"/></div>)}</div></aside><main id="content" tabIndex={-1}>
      <WorkspaceSkeleton page={page} tab={tab} label="Connecting to the TonimPanel daemon…" error={error} retry={retry}/>
    </main></div>
  </>;
}
