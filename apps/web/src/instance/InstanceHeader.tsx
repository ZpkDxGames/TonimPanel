import "./instance-deck.css";
import "./workspace-v2.css";
import {
	LayoutDashboard,
	SquareTerminal,
	Users,
	Archive,
	Folder,
	Settings2,
	Layers3,
	Copy,
	Check,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "../components/Link";
import { StatusPill } from "../ui";
import { ChartSpline, SlidersHorizontal } from "lucide-react";
import { describeInstanceSection } from "./instanceModel";
import { PowerControls, type PowerProps } from "./PowerControls";
const tabs = [
	["", LayoutDashboard],
	["console", SquareTerminal],
	["players", Users],
	["gamerules", SlidersHorizontal],
	["worlds", Archive],
	["mods", Folder],
	["settings", Settings2],
	["metrics", ChartSpline],
] as const;
export function InstanceHeader(
	props: PowerProps & { retained: boolean; checking: boolean },
) {
	const { server: s, section } = props,
		base = `/instances/${s.id}`;
	const [copied, copy] = useState(false),
		bar = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		const nav = bar.current,
			active = nav?.querySelector<HTMLElement>(
				`a[href="${section ? `${base}/${section}` : base}"]`,
			);
		if (!nav || !active) return;
		function measure() {
			if (!nav || !active) return;
			nav.style.setProperty("--tab-x", `${active.offsetLeft}px`);
			nav.style.setProperty("--tab-w", `${active.offsetWidth}px`);
			const x = active.offsetLeft;
			if (
				x < nav.scrollLeft ||
				x + active.offsetWidth > nav.scrollLeft + nav.clientWidth
			)
				nav.scrollLeft = x - 6;
		}
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(nav);
		ro.observe(active);
		return () => ro.disconnect();
	}, [base, section]);
	return (
		<div className="instance-shell" data-section={section || "dashboard"}>
			<section className="instance-hero" data-state={s.status}>
				<div className="instance-id">
					<div className="instance-title">
						<h1>{s.name}</h1>
						{props.retained ? (
							<output>Last known · {s.status}</output>
						) : (
							<StatusPill state={s.status} />
						)}
					</div>
					<div className="instance-meta">
						<span>
							{s.software} {s.version}
						</span>
						<span>{s.exposure}</span>
						{s.software !== "velocity" && (
							<span>
								{s.capabilities.deep_metrics_adapter
									? "Adapter connected"
									: "Adapter unavailable"}
							</span>
						)}
						<button
							type="button"
							aria-label={`Copy ${s.address}`}
							onClick={async (e) => {
								const a = e.currentTarget;
								try {
									await navigator.clipboard.writeText(s.address);
									copy(true);
									setTimeout(() => copy(false), 1500);
								} catch {
									const r = document.createRange();
									r.selectNodeContents(a.firstChild ?? a);
									window.getSelection()?.removeAllRanges();
									window.getSelection()?.addRange(r);
								}
							}}
						>
							<code>{s.address}</code>
							{copied ? <Check size={14} /> : <Copy size={14} />}
							<span aria-live="polite" className="sr-only">
								{copied ? "Copied" : ""}
							</span>
						</button>
						{s.pid !== null && <span>PID {s.pid}</span>}
					</div>
				</div>
				{props.checking ? (
					<output aria-busy="true">Checking process…</output>
				) : (
					!props.retained && <PowerControls {...props} />
				)}
				{s.status_reason && (
					<p className="instance-reason">{s.status_reason}</p>
				)}
				{s.headroom_warning && (
					<p className="instance-reason" role="alert">
						Allocated heaps exceed 21 GiB.
					</p>
				)}
				{s.status === "offline" && (
					<small>
						Before first start, stage a trusted server.jar in {s.id}/.{" "}
						{s.software !== "velocity" && "Review the Minecraft EULA."}
					</small>
				)}
			</section>
			<nav ref={bar} className="tp-instance-tabs" aria-label="Instance tabs">
				<Link href="/instances">
					<Layers3 size={16} />
					Fleet
				</Link>
				{tabs
					.filter(
						([id]) =>
							s.software !== "velocity" ||
							!["players", "gamerules", "worlds"].includes(id),
					)
					.map(([id, Icon]) => (
						<Link key={id} href={id ? `${base}/${id}` : base}>
							<Icon size={16} />
							{id === "mods"
								? "Files & JARs"
								: id === "worlds"
									? "Worlds"
									: describeInstanceSection(id)}
						</Link>
					))}
			</nav>
		</div>
	);
}
