import type { ReactNode } from "react";
import { AtlasTopology } from "./AtlasTopology";
import { atlasRole, selectableAtlasInstances, type AtlasViewState } from "./atlas-topology";
import { cpuText, hostCPU, measured, measuredSum } from "./data-trust";
import { formatRate } from "./telemetry";
import { IncidentDesk } from "./IncidentDesk";
import { useGraph, usePrefs } from "./Overlays";
import { Icon } from "./Icon";
import { ServerIcon } from "./InstanceOptions";
import { PlayerSkin } from "./PlayerSkin";
import { useRosterQueries } from "./live";
import { activeBackend, buildDirectory, coverage, duplicatePresence, javaBackends, observation, rosterGeneration } from "./player-directory";
import { useBedrockRuntime } from "./BedrockRuntime";
import { useInstanceMenu, useOperations } from "./Operations";
import { Bar, CompactMetric, EventRow, HostCpuMetric, Picker, SegmentedControl, Traffic, tone } from "./UI";
import { clock, fmt, totals, type Workspace, type Prefs, type SampledInstance } from "./model";
import { TelemetryChart } from "./TelemetryChart";
import { chartWindow, hostChartPoint } from "./Metrics";
import { CAPACITY, WINDOWS, stats } from "./vps-metrics-fixture";
import { AreaTabs, Panorama, sortedJavaInstances, stateSummary } from "./NightfallShell";
import type { Series, Snapshot } from "./fixtures";

const signals = {
	cpu:["CPU","%","accent",1],
	memory:["RAM"," GiB","memory",1],
	network:["Network","", "towny",2],
	players:["Managed game players","","survival",0],
} as const;
type Props=Workspace & {
	series:Series;change:(s:Series)=>void;range:number;resize:(n:number)=>void;
	changeDensity?:(density:Prefs["density"])=>void;atlasView:AtlasViewState;changeAtlasView:(next:AtlasViewState)=>void;
};
const isCurrent=(s:SampledInstance,v:number|null|undefined)=>s.telemetryStale?null:v;
function Capacity({value,limit}: {value:number|null|undefined;limit:number|null|undefined}) {
	return <div className="nf-memory" style={tone("memory")}>
		{measured(value)&&measured(limit)&&limit>0?<Bar value={value} limit={limit}/>:<span className="nf-memory-empty"/>}
		<span><CompactMetric value={value} digits={1}/>{measured(limit)&&<> / <CompactMetric value={limit} digits={1}/></>} GiB</span>
	</div>;
}
function InstanceRow({s}:{s:SampledInstance}) {
	const handlers=useInstanceMenu(s);
	const title=s.proxy?"Proxy advertised slots":"Game players";
	const [statusKind,statusLabel]=stateSummary(s);
	return <tr data-nf-instance={s.id} {...handlers}>
		<td><a className="nf-identity" href={"#server/"+encodeURIComponent(s.id)}><ServerIcon server={s} size={20}/><strong>{s.name}</strong></a><span className="nf-row-state" data-exception={statusKind!=="good"}><i className="nf-status" data-state={statusKind}/>{statusLabel}</span></td>
		<td><span>{s.software} {s.version}</span><small>{s.telemetryStale?"Readings stale":s.proxy?"Java proxy":s.bedrock?"Bedrock":atlasRole(s)==="java"?"Java backend":"Runtime"}</small></td>
		<td className="nf-network-players"><span data-tip={title}><CompactMetric value={isCurrent(s,s.players)}/>{measured(s.capacity)&&<> / <CompactMetric value={isCurrent(s,s.capacity)}/></>}</span>{s.proxy&&<small>Proxy slots</small>}</td>
		<td><Capacity value={isCurrent(s,s.memory)} limit={s.bedrock?null:s.allocated}/></td>
		<td><HostCpuMetric value={isCurrent(s,s.cpu)} coreValue={isCurrent(s,s.cpuPerCore)}/></td>
		<td><button type="button" className="square nf-row-more" aria-label={"Actions for "+s.name} onClick={handlers.onContextMenu}><Icon name="more" size={16}/></button></td>
	</tr>;
}
function PrivateRow({pilot,cores}:{pilot:NonNullable<Workspace["pilot"]>;cores:number|null}) {
	const prefs=usePrefs();
	const { sample }=useBedrockRuntime(true,prefs.cadence!=="paused");
	const fresh=!!sample;
	const mem=fresh&&sample?.memory_bytes!=null?sample.memory_bytes/2**30:null;
	const limit=fresh&&sample?.memory_limit_bytes!=null&&sample.memory_limit_bytes>0?sample.memory_limit_bytes/2**30:null;
	const cpu=fresh?hostCPU(sample?.cpu_percent,cores):null;
	const pilotStatus=pilot.stale?null:pilot.sample?.status;
	const pilotKind=!pilotStatus?"unknown":pilotStatus==="online"?"good":pilotStatus==="offline"?"idle":pilotStatus==="crashed"?"bad":"warn";
	return <tr data-nf-instance="private-pilot">
		<td><a className="nf-identity" href="#bedrock"><Icon name="layers" size={20}/><strong>TonimBedrock</strong></a><span className="nf-row-state" data-exception={pilotKind!=="good"}><i className="nf-status" data-state={pilotKind}/>{!pilotStatus?"State unconfirmed":pilotStatus==="online"?"Running":pilotStatus}</span></td>
		<td><span>Bedrock {pilot.sample?.version??""}</span><small>Independent · read only</small></td>
		<td><CompactMetric value={fresh?sample?.players_online??null:null}/>{fresh&&measured(sample?.players_max)&&<> / {sample?.players_max}</>}</td>
		<td><Capacity value={mem} limit={limit}/></td>
		<td><HostCpuMetric value={cpu} coreValue={fresh?sample?.cpu_percent:null}/></td>
		<td><a className="square nf-row-more" href="#bedrock/console" aria-label="TonimBedrock console"><Icon name="console" size={16}/></a></td>
	</tr>;
}
function NetworkRoster({data,all,incomplete,openPlayer}:{data:Snapshot;all:SampledInstance[];incomplete:boolean;openPlayer?: (player:{id:string;name:string})=>void}) {
	const {live}=useOperations(),prefs=usePrefs();
	const ids=new Set(all.map(s=>s.id));
	const backends=javaBackends(live?.live.instances??[]).filter(s=>ids.has(s.id));
	const ready=!!live?.writeReady&&data.authoritative===true;
	const queries=useRosterQueries(backends.map(s=>({id:s.id,enabled:ready&&activeBackend(s),generation:rosterGeneration(s)})),prefs.cadence!=="paused");
	const reports=backends.map((s,i)=>observation(s,queries[i],undefined,Date.now(),ready));
	const players=buildDirectory(reports);
	const summary=coverage(reports,players);
	const java=all.filter(s=>atlasRole(s)==="java");
	const slots=incomplete?null:totals(java).slots;
	const ordered=sortedJavaInstances(java);
	const demo=import.meta.env.DEV && !data.authoritative;
	const complete=!incomplete && summary.complete && backends.length===java.length;
	return <section className="panel nf-roster">
		<div className="nf-panel-head"><h2><Icon name="users" size={19}/> Java sessions</h2><strong><CompactMetric value={demo?totals(java).players:complete&&summary.ambiguous===0?summary.online:null}/> / <CompactMetric value={slots}/></strong></div>
		<div className="nf-roster-body">
		{ordered.map(s=>{
			const found=reports.find(r=>r.server.id===s.id);
			const current=found?.state==="current";
			const entries=demo?data.players.filter(p=>p.serverId===s.id):players.flatMap(p=>p.online.some(m=>m.serverId===s.id)?[{id:p.id,name:p.name,serverId:s.id,ambiguous:duplicatePresence(p)||p.conflictingName}]:[]);
			if (!entries.length&&current) return null;
			if (!entries.length&&demo) return null;
			return <div key={s.id} className="nf-roster-group"><h3><ServerIcon server={s} size={18}/><a href={"#server/"+s.id+"/players"}>{s.name}</a></h3>
				{entries.slice(0,4).map(p=><div className="nf-session" key={p.id??p.name}>
					{"ambiguous" in p && p.ambiguous?<><PlayerSkin player={p} network={!demo}/><small>Ambiguous observation</small></>:p.id&&openPlayer&&current?<button type="button" className="link" onClick={()=>openPlayer({id:p.id??"",name:p.name})}><PlayerSkin player={p} network={true}/></button>:<PlayerSkin player={p} network={!demo}/>}
				</div>)}
				{entries.length>4&&<a className="link" href={"#server/"+s.id+"/players"}>View {entries.length-4} more</a>}
				{!entries.length&&<small>{found?.state==="stopped"?"Process stopped":found?.state==="loading"?"Loading roster…":"Roster unavailable"}</small>}
			</div>
		})}
		{!demo&&complete&&summary.online===0&&<p>No Java players currently reported online.</p>}
		{demo&&data.players.every(p=>!ordered.some(s=>s.id===p.serverId))&&<p>No preview Java players online.</p>}
		{!demo&&!complete&&<p className="nf-coverage">Roster coverage: {summary.reporting} reporting, {summary.stopped} stopped, {summary.total} Java backends.</p>}
		{summary.ambiguous>0&&<p className="warning">Overlapping presence detected. Inspect the player directory.</p>}
		{!ordered.length&&<p>No eligible Java backends reported.</p>}
		</div>
		<footer className="nf-panel-footer"><small>Bedrock excluded from the Java roster.</small><a className="link" href="#players">Players <Icon name="arrow" size={14}/></a></footer>
	</section>;
}
function PanelTitle({icon,children,actions}:{icon:string;children:ReactNode;actions?:ReactNode}) {
	return <div className="nf-panel-head"><h2><Icon name={icon} size={19}/>{children}</h2>{actions}</div>;
}
export function Overview({data,all,pilot,scopeLabel,series,change,range,resize,atlasView,changeAtlasView,openPlayer}: Props & {openPlayer?:(p:{id:string;name:string})=>void}) {
	const prefs=usePrefs();
	const valid=selectableAtlasInstances(all);
	const incomplete=valid.length!==all.filter(s=>!s.deleted).length;
	const independent=pilot&&!all.some(s=>!s.deleted&&s.id==="tonimbedrock")?pilot:null;
	const demo=import.meta.env.DEV&&!data.authoritative;
	const host=data.hostData?.rows.at(-1);
	const hostCores=demo?CAPACITY.vcpus:data.hostData?.vcpus??null;
	const hostRam=demo?CAPACITY.ramGiB:data.hostData?.ramGiB??null;
	const game=valid.filter(s=>!s.proxy);
	const players=incomplete||game.some(s=>s.telemetryStale)?null:measuredSum(game.map(s=>s.players));
	const slots=incomplete?null:measuredSum(game.map(s=>s.capacity));
	const readings=data.history.filter(p=>p.at>=data.updatedAt-range*1000&&p.at<=data.updatedAt).slice(-1800);
	const rawByTime=new Map(data.hostData?.rows.map(row=>[row.at,row]));
	const points=readings.map(p=>{
		const raw=rawByTime.get(p.at);
		return raw&&(series==="cpu"||series==="memory")?hostChartPoint(raw,series):{at:p.at,value:p[series],...(raw?.rollup?{aggregated:true}:{})};
	});
	const metrics={cpu:host?.cpu??(demo?data.host.cpu:null),memory:host?.memory??(demo?data.host.memory:null),network:Number.isFinite(data.host.network)?data.host.network:null,players};
	const [title,unit,color,digits]=signals[series];
	const graph=useGraph("host:"+series,title,color,series==="cpu"||series==="memory");
	const average=stats(points).average;
	const groups=[
		["Java network", sortedJavaInstances(valid.filter(s=>atlasRole(s)==="java"||atlasRole(s)==="proxy"))],
		["Bedrock",valid.filter(s=>atlasRole(s)==="bedrock")],
		["Other runtimes",valid.filter(s=>atlasRole(s)==="other")],
	] as const;
	return <div className="nf-network">
		<h1 className="visually-hidden">Network overview</h1>
		<Panorama/>
		<AreaTabs label="Network sections" tabs={[{href:"#overview",label:"Overview",active:true},{href:"#players",label:"Players",active:false},{href:"#events",label:"Events",active:false},{href:"#fleet",label:"Fleet details",active:false}]}/>
		{incomplete&&<p className="warning" role="alert">Some instance identities are missing or ambiguous. Uncertain observations are excluded and write actions are paused.</p>}
		<div className="nf-network-columns">
			<div className="nf-network-main">
			<section className="panel nf-comparison">
				<PanelTitle icon="system" actions={<small>{scopeLabel??"Managed instances"}</small>}>Instances</PanelTitle>
				<div className="nf-comparison-scroll">
					<table aria-label="Managed instance comparison" className="nf-comparison-table">
						<thead><tr><th>Name</th><th>Runtime</th><th>Players</th><th>RAM</th><th>CPU</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
						{groups.map(([title,list])=>(list.length||title==="Bedrock"&&independent)?<tbody key={title}>
							<tr className="nf-table-group"><th colSpan={6} scope="rowgroup">{title}</th></tr>
							{list.map(s=><InstanceRow key={s.id} s={s}/>)}
							{title==="Bedrock"&&independent&&<PrivateRow pilot={independent} cores={hostCores}/>}
						</tbody>:null)}
					</table>
					{!valid.length&&!independent&&<p className="empty">No verified instance inventory is available.</p>}
				</div>
				<footer className="nf-panel-footer"><small>CPU uses all host cores. Java RAM is RSS / configured heap; private runtime is excluded from managed totals.</small><a className="link" href="#fleet">Inspect fleet <Icon name="arrow" size={14}/></a></footer>
			</section>
			<section className="panel nf-network-activity" style={tone(color)}>
				<PanelTitle icon={series==="players"?"users":"chart"} actions={<div className="actions"><SegmentedControl label="Host series" options={[["players","Players"],["cpu","CPU"],["memory","RAM"],["network","Network"]]} value={series} change={change}/><Picker label="Time window" items={WINDOWS.map(w=>[String(w.ms/1000),w.label])} value={String(range)} change={v=>resize(Number(v))}/></div>}>{series==="players"?"Player activity":"Host pulse"}</PanelTitle>
				<div className="nf-chart-line"><strong>{title}</strong>{graph.button}<span>{series==="network"?formatRate(metrics[series]):series==="cpu"?cpuText(metrics[series]):fmt(metrics[series],unit,digits)}</span></div>
				<TelemetryChart graph={graph} key={series+range} points={chartWindow(points)} series={series} label={title} unit={unit} digits={digits} capacity={series==="players"?slots:series==="memory"?hostRam:null}/>
				<div className="caption">{series==="network"?<Traffic received={host?.networkRx??null} sent={host?.networkTx??null}/>:<span>Mean {fmt(average,unit,digits)}</span>}<small>{demo?"Preview":prefs.cadence==="paused"?"Paused":data.hostData?.stale?"Last reported":"Sampled"} · {host?clock(host.at):"—"}</small></div>
			</section>
			</div>
			<div className="nf-network-side">
			<NetworkRoster {...{data,openPlayer,incomplete}} all={valid}/>
			<section className="panel nf-network-events">
				<PanelTitle icon="activity" actions={<a className="link" href="#events">View all <Icon name="arrow" size={14}/></a>}>Recent events</PanelTitle>
				<div className="nf-event-list">{data.events.slice().sort((a,b)=>b.at-a.at).slice(0,5).map(e=><div className="nf-event-entry" key={e.id}><time>{clock(e.at)}</time><EventRow event={e} brief/></div>)}{!data.events.length&&<p className="empty">No recent events reported.</p>}</div>
			</section>
			</div>
		</div>
		<IncidentDesk data={data} instances={valid} compact identityIncomplete={incomplete}/>
		<details className="nf-topology-disclosure"><summary>Routing map <small>Operator-defined presentation, not verified network configuration</small></summary>
			<AtlasTopology instances={all} selectedId={atlasView.selectedId} onSelect={id=>changeAtlasView({...atlasView,selectedId:id})} mode={atlasView.mode} onModeChange={mode=>changeAtlasView({...atlasView,mode})} routing={atlasView.routing} onRoutingChange={routing=>changeAtlasView({...atlasView,routing})}/>
		</details>
	</div>;
}
