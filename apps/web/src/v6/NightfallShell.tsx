import { useCallback, useEffect, useRef, useState } from "react";
import { atlasRole, selectableAtlasInstances } from "./atlas-topology";
import { Icon } from "./Icon";
import { ServerIcon } from "./InstanceOptions";
import { healthUnknown, resourceWarnings, states, type SampledInstance, type Workspace } from "./model";
import { usePrefs } from "./Overlays";
import type { Status } from "./fixtures";
import network from "./assets/network.webp";
import networkMobile from "./assets/network-mobile.webp";
import lobby from "./assets/lobby.webp";
import lobbyMobile from "./assets/lobby-mobile.webp";
import smp from "./assets/smp.webp";
import smpMobile from "./assets/smp-mobile.webp";
import towny from "./assets/towny.webp";
import townyMobile from "./assets/towny-mobile.webp";
import bedrock from "./assets/bedrock.webp";
import bedrockMobile from "./assets/bedrock-mobile.webp";

export type WorkspaceArea = "network" | "host" | "instance" | "chat" | "settings";
export function workspaceArea(page: string): WorkspaceArea {
	if (["metrics", "activity", "processes", "services"].includes(page)) return "host";
	if (page === "server" || page === "bedrock") return "instance";
	if (page === "chat") return "chat";
	if (page === "preferences" || page === "recovery" || page === "create") return "settings";
	return "network";
}
export function stateSummary(s: SampledInstance): [kind: string, label: string] {
	if (s.telemetryStale) return ["unknown", "Stale · current state unconfirmed"];
	if (s.state === "crashed") return ["bad", states[s.state]];
	if (s.state === "offline") return ["idle", states[s.state]];
	if (s.state !== "online" || s.runtimeIssue || resourceWarnings(s).length) return ["warn", states[s.state] + (s.runtimeIssue || resourceWarnings(s).length ? " · needs attention" : "")];
	if (healthUnknown(s)) return ["unknown", "Running · health unverified"];
	return ["good", states[s.state]];
}
export function NightfallBrand() {
	return <a className="nf-brand" href="#overview" aria-label="TonimPanel network"><span className="nf-brand-mark" aria-hidden="true"><Icon name="brand" size={26}/></span><strong>TonimPanel</strong></a>;
}
export function Panorama({world="network"}:{world?:string}) {
	const art:Record<string,readonly [string,string]>={network:[network,networkMobile],lobby:[lobby,lobbyMobile],smp:[smp,smpMobile],towny:[towny,townyMobile],bedrock:[bedrock,bedrockMobile]};
	const [full,compact]=art[world]??[network,networkMobile];
	return <picture className="nf-panorama"><source media="(max-width:720px)" srcSet={compact}/><img src={full} alt="" decoding="async" width={1200} height={220}/></picture>;
}
function NavInstance({ s, selected, close }: {s:SampledInstance;selected:boolean;close:()=>void}) {
	const [kind, label] = stateSummary(s);
	const href="#server/"+encodeURIComponent(s.id);
	return <a className="nf-nav-item" href={href} aria-current={selected?"page":undefined} onClick={close} title={s.name+" · "+label}><ServerIcon server={s} size={20}/><span className="nf-nav-label">{s.name}</span><i className="nf-status" data-state={kind}/><span className="visually-hidden"> · {label}</span></a>;
}
function pilotState(status: Status | undefined, stale: boolean): [string,string] {
	if (!status || stale) return ["unknown","Current state unconfirmed"];
	return [status==="online"?"good":status==="offline"?"idle":status==="crashed"?"bad":"warn", states[status] ?? "Unknown"];
}
/** Only presentation order. Never assume a route based on a server name. */
export function sortedJavaInstances(all: SampledInstance[]) {
	const priority=(s:SampledInstance)=>s.proxy?0:/^(tonim)?lobby$/i.test(s.id)?1:/^(tonim)?smp$|^survival$/i.test(s.id)?2:/^(tonim)?towny$/i.test(s.id)?3:4;
	return all.slice().sort((a,b)=>priority(a)-priority(b)||a.name.localeCompare(b.name));
}
/** For small screens, disclose the same destinations; Escape restores focus. */
export function NightfallNavigation({ page, id, all, pilot }: Pick<Workspace,"all"|"pilot"> & {page:string;id:string}) {
	const [open,setOpen]=useState(false);
	const prefs=usePrefs();
	const button=useRef<HTMLButtonElement>(null);
	const area=workspaceArea(page);
	const valid=selectableAtlasInstances(all);
	const separate=pilot&&!all.some(s=>!s.deleted&&s.id==="tonimbedrock")?pilot:null;
	const groups=[
		["Java network", sortedJavaInstances(valid.filter(s=>atlasRole(s)==="proxy"||atlasRole(s)==="java"))],
		["Bedrock", valid.filter(s=>atlasRole(s)==="bedrock")],
		["Other runtimes", valid.filter(s=>atlasRole(s)==="other")],
	] as const;
	const selection=valid.find(s=>s.id===id);
	const label=area==="instance"?(page==="bedrock"?"TonimBedrock":selection?.name??"Instance unavailable"):area==="network"?"Network":area==="host"?"Host":area==="chat"?"Network chat":"Settings";
	const close=useCallback(()=>setOpen(false),[]);
	useEffect(()=>{
		if (!open) return;
		function key(e:KeyboardEvent){if(e.key==="Escape"){setOpen(false);button.current?.focus({preventScroll:true});}}
		window.addEventListener("keydown",key);
		window.addEventListener("hashchange",close);
		return()=>{window.removeEventListener("keydown",key);window.removeEventListener("hashchange",close)};
	},[open,close]);
	function link(href:string,name:string,icon:string,active:boolean) {
		return <a href={href} className="nf-nav-item" title={name} aria-current={active?"page":undefined} onClick={close}><Icon name={icon} size={20}/><span className="nf-nav-label">{name}</span></a>;
	}
	return <aside className="nf-navigation" data-open={open} data-compact={prefs.navigation==="compact"}>
		<button ref={button} className="nf-mobile-nav button" type="button" aria-controls="nf-primary-navigation" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><Icon name="layers" size={18}/><strong>{label}</strong><Icon name="chevron" size={16}/></button>
		<nav id="nf-primary-navigation" aria-label="Workspace" className="nf-sidebar">
			<div className="nf-group"><h2>Workspace</h2>{link("#overview","Network","server",area==="network")}{link("#metrics","Host","system",area==="host")}</div>
			{groups.map(([name,items])=>(items.length||name==="Bedrock"&&separate)?<div className="nf-group" key={name}><h2>{name}</h2>{items.map(s=><NavInstance key={s.id} s={s} selected={page==="server"&&s.id===id} close={close}/>)}{name==="Bedrock"&&separate&&(()=>{const [kind,state]=pilotState(separate.sample?.status,!!separate.stale);const href="#bedrock";return <a className="nf-nav-item" href={href} aria-current={page==="bedrock"?"page":undefined} onClick={close} title={"TonimBedrock · "+state+" · Read-only pilot"}><Icon name="layers" size={20}/><span className="nf-nav-label">TonimBedrock</span><i className="nf-status" data-state={kind}/><span className="visually-hidden"> · {state} · Read-only pilot</span></a>})()}</div>:null)}
			<div className="nf-group nf-bottom">{link("#chat","Network chat","chat",area==="chat")}{link("#preferences","Settings","settings",area==="settings")}</div>
		</nav>
	</aside>;
}
export type AreaTab={href:string;label:string;active:boolean};
export function AreaTabs({tabs,label}:{tabs:AreaTab[];label:string}) {
	return <nav className="nf-area-tabs" aria-label={label}>{tabs.map(t=><a key={t.href} href={t.href} aria-current={t.active?"page":undefined}>{t.label}</a>)}</nav>;
}
