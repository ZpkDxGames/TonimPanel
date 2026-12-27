import {
	useLayoutEffect,
	useRef,
	type CSSProperties,
	type ReactNode,
} from "react";
import { Icon } from "./Icon";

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
};
export function InstanceWorkspaceHeader({
	name,
	subtitle,
	status,
	icon,
	actions,
	address,
	tabs,
	current,
	style,
	notice,
}: Props) {
	const nav = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		const el = nav.current,
			active = el?.querySelector<HTMLElement>('a[aria-current="page"]');
		if (!el || !active || active.dataset.instanceTab !== current) return;
		const a = active.getBoundingClientRect(),
			b = el.getBoundingClientRect();
		if (a.left < b.left + 8) el.scrollLeft -= b.left + 8 - a.left;
		else if (a.right > b.right - 8) el.scrollLeft += a.right - b.right + 8;
	}, [current]);
	return (
		<header className="atlas-instance-header">
			<div className="atlas-instance-crumb">
				<a href="#fleet" className="link">
					<Icon name="back" size={15} /> Back to Fleet
				</a>
				<span aria-hidden="true">/</span>
				<span>Instance workspace</span>
			</div>
			<div className="panel atlas-instance-banner" style={style}>
				<div className="atlas-instance-identity">
					<span className="tile">{icon}</span>
					<div className="atlas-instance-name">
						<h1>{name}</h1>
						<p>{subtitle}</p>
					</div>
					<div className="atlas-instance-status">{status}</div>
				</div>
				{(address || actions) && (
					<div className="atlas-instance-controls">
						{address}
						{actions}
					</div>
				)}
			</div>
			{notice}
			<nav
				ref={nav}
				className="sections atlas-instance-tabs"
				aria-label="Instance sections"
			>
				{tabs.map((t) => (
					<a
						key={t.id}
						href={t.href}
						data-instance-tab={t.id}
						aria-current={current === t.id ? "page" : undefined}
					>
						{t.label}
					</a>
				))}
			</nav>
		</header>
	);
}
