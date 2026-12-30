import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Panorama } from "./NightfallShell";

type WorkspaceTab = { id: string; label: string; href: string };
type Props = {
	name: string;
	subtitle: string;
	status: ReactNode;
	icon: ReactNode;
	actions?: ReactNode;
	address?: ReactNode;
	tabs: readonly WorkspaceTab[];
	current: string;
	style?: CSSProperties;
	notice?: ReactNode;
	panorama?: string;
};
export function primarySection(section: string): string {
	switch(section.toLowerCase()) {
		case "events": return "overview";
		case "worlds": case "mods": return "files";
		case "gamerules": return "settings";
		default: return section.toLowerCase();
	}
}
export function InstanceWorkspaceHeader({ name, subtitle, status, icon, actions, address, tabs, current, style, notice, panorama }: Props) {
	const nav = useRef<HTMLElement>(null);
	const selected = current.toLowerCase(), primary = primarySection(selected);
	const primaries = ["overview", "console", "files", "players", "backups", "settings"].flatMap(id => {
		const tab = tabs.find(t => t.id.toLowerCase() === id) ?? tabs.find(t => primarySection(t.id) === id);
		return tab ? [{ ...tab, id, label: id === "overview" ? "Summary" : id === "files" && tabs.some(t=>t.id.toLowerCase()==="files") ? "Files" : id === "settings" ? "Settings" : tab.label }] : [];
	});
	const primaryHref = primaries.find(t=>t.id===primary)?.href;
	const related = tabs.filter(t => primarySection(t.id) === primary && t.href !== primaryHref);
	useLayoutEffect(() => {
		const el = nav.current, active = el?.querySelector<HTMLElement>('a[aria-current="page"]');
		if (!el || !active || active.getAttribute("href") !== primaryHref) return;
		const a = active.getBoundingClientRect(), b = el.getBoundingClientRect();
		if (a.left < b.left + 8) el.scrollLeft -= b.left + 8 - a.left;
		else if (a.right > b.right - 8) el.scrollLeft += a.right - b.right + 8;
	}, [primaryHref]);
	return (
		<header className="atlas-instance-header nf-instance-header" style={style}>
			<h1 className="visually-hidden">{name}</h1>
			{selected === "overview" && panorama && <Panorama world={panorama}/>}
			<div className="nf-instance-primary">
				<nav ref={nav} className="sections atlas-instance-tabs" aria-label="Instance sections">
					{primaries.map(t => <a key={t.id} href={t.href} data-instance-tab={t.id === "overview" ? "Summary" : t.label} aria-current={primary === t.id ? "page" : undefined}>{t.label}</a>)}
				</nav>
				{actions}
			</div>
			<div className="nf-instance-subline">
				<div className="nf-instance-meta">{icon}<small>{subtitle}</small></div>
				<div className="nf-mobile-state">{status}</div>
				{!!related.length && <nav className="nf-instance-subtabs" aria-label="Related instance tools">{related.map(t => <a key={t.id} href={t.href} aria-current={selected === t.id.toLowerCase() ? "page" : undefined}>{t.label}</a>)}</nav>}
				{address && <div className="nf-instance-address">{address}</div>}
			</div>
			{notice}
		</header>
	);
}
