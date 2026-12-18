import { ArrowLeftRight, ChevronDown, Server, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiInstanceList } from "../contracts";
import { useStream } from "../stores/telemetry";
import {
	ReadingAge,
	SignalStatus,
	useClock,
	useSignalKind,
} from "./TelemetryFreshness";
import { trapTab } from "./primitives/focus";
import "../deck/deck.css";
import "./desktop-sidebar.css";

type ServerList = ReturnType<typeof ApiInstanceList.parse>["instances"];

export function SidebarServerSwitcher({
	servers,
	current,
	listState,
	sampledAt,
	onNavigate,
}: {
	servers: ServerList;
	current?: string;
	listState: "loading" | "error" | "ready";
	sampledAt: number;
	onNavigate: (url: string) => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const input = useRef<HTMLInputElement>(null),
		trigger = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	const now = useClock(open);
	const retained = listState === "error" || now - sampledAt > 20000;
	const position = useCallback(() => {
		const r = trigger.current?.getBoundingClientRect(),
			el = dialog.current;
		if (!r || !el) return;
		const width = Math.min(360, innerWidth - 16);
		el.style.left = `${Math.max(8, Math.min(r.right + 10, innerWidth - width - 8))}px`;
		el.style.top = `${Math.max(8, Math.min(r.top, innerHeight - Math.min(el.getBoundingClientRect().height, innerHeight - 16) - 8))}px`;
	}, []);
	useEffect(() => {
		if (!open) return;
		const observer = new ResizeObserver(position);
		if (dialog.current) observer.observe(dialog.current);
		window.addEventListener("resize", position);
		window.visualViewport?.addEventListener("resize", position);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", position);
			window.visualViewport?.removeEventListener("resize", position);
		};
	}, [open, position]);
	const [search, setSearch] = useState("");
	useEffect(() => {
		const desktop = window.matchMedia("(min-width: 1024px)");
		const closeOnMobile = () => {
			if (!desktop.matches) dialog.current?.close();
		};
		desktop.addEventListener("change", closeOnMobile);
		return () => desktop.removeEventListener("change", closeOnMobile);
	}, []);
	const selected = servers.find((server) => server.id === current);
	const terms = search.trim().toLowerCase().split(/\s+/);
	const matches = servers.filter((server) =>
		terms.every((term) =>
			[server.name, server.id, server.software, server.status]
				.join(" ")
				.toLowerCase()
				.includes(term),
		),
	);
	return (
		<div className="rail-switcher">
			<button
				className="rail-switcher-trigger"
				type="button"
				aria-haspopup="dialog"
				aria-expanded={open}
				aria-controls="server-switcher-dialog"
				ref={trigger}
				title={`Switch server ${selected?.name ?? "Choose server"}`}
				onClick={() => {
					setSearch("");
					setOpen(true);
					dialog.current?.showModal();
					position();
					input.current?.focus();
				}}
			>
				<ArrowLeftRight aria-hidden="true" size={18} />
				<span className="rail-label">
					<small>Switch server</small>{" "}
					<strong>{selected?.name ?? "Choose server"}</strong>
				</span>
				<ChevronDown size={16} className="tp-rail-chevron" aria-hidden="true" />
			</button>
			<dialog
				ref={dialog}
				className="rail-switcher-dialog"
				id="server-switcher-dialog"
				aria-modal="true"
				onKeyDown={trapTab}
				onClose={() => {
					setOpen(false);
					trigger.current?.focus({ preventScroll: true });
				}}
				aria-labelledby="rail-picker-title"
			>
				<div className="rail-picker-head">
					<h2 id="rail-picker-title">Switch server</h2>
					<button type="button" onClick={() => dialog.current?.close()}>
						<X size={16} aria-hidden="true" /> Close
					</button>
				</div>
				<input
					ref={input}
					type="search"
					aria-label="Search servers"
					placeholder="Search by name or status"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Escape" && !event.nativeEvent.isComposing) {
							event.preventDefault();
							dialog.current?.close();
						}
					}}
				/>
				{listState === "error" && (
					<output>
						Could not refresh the server list.
						{servers.length > 0 && " Showing the last known list."}
					</output>
				)}
				{listState === "loading" && <output>Loading servers.</output>}
				{listState === "ready" && !matches.length && (
					<output>
						{servers.length
							? "No matching servers."
							: "No servers registered yet."}
					</output>
				)}
				{sampledAt > 0 && (
					<p className="tp-switcher-age">
						<ReadingAge
							timestamp={new Date(sampledAt).toISOString()}
							prefix={retained ? "Retained list" : "List refreshed"}
						/>
					</p>
				)}
				<ul className="rail-server-list">
					{matches.map((server) => {
						const href = `/instances/${encodeURIComponent(server.id)}`;
						return (
							<li key={server.id}>
								<a
									href={href}
									aria-current={server.id === current ? "true" : undefined}
									onClick={(event) => {
										if (
											event.metaKey ||
											event.ctrlKey ||
											event.shiftKey ||
											event.altKey ||
											event.button !== 0
										)
											return;
										event.preventDefault();
										dialog.current?.close();
										onNavigate(href);
									}}
								>
									<span className="tp-switcher-name">
										<i
											className="tp-instance-dot"
											data-state={retained ? "retained" : server.status}
											aria-hidden="true"
										/>
										<strong>{server.name}</strong>
									</span>
									<span className="tp-switcher-meta">
										<span className="tp-software-tag">{server.software}</span>
										<small>
											{retained ? "Last known · " : ""}
											{server.status}
										</small>
									</span>
								</a>
							</li>
						);
					})}
				</ul>
			</dialog>
		</div>
	);
}

export function SidebarHostStatus({ hostname }: { hostname?: string }) {
	const kind = useSignalKind();
	const sample = useStream((s) => s.sample?.payload);
	const memory = sample?.memory;
	const cpu = sample?.cpu.total_percent;
	const ram =
		memory?.total_bytes && memory.used_bytes != null
			? (100 * memory.used_bytes) / memory.total_bytes
			: null;
	return (
		<div
			className="rail-host"
			data-signal={kind}
			title={`${hostname ?? "Host"} · ${kind === "retained" ? "Retained telemetry" : kind}`}
		>
			<div className="tp-rail-host-heading">
				<Server size={18} aria-hidden="true" />
				<span className="rail-label">
					<small>Daemon telemetry</small>
					<strong>{hostname ?? sample?.hostname ?? "Host"}</strong>
				</span>
			</div>
			<div className="tp-rail-reading">
				<SignalStatus />
			</div>
			<div className="tp-rail-metrics">
				<span>
					CPU<strong>{cpu == null ? "—" : `${cpu.toFixed(0)}%`}</strong>
				</span>
				<span>
					Host RAM<strong>{ram == null ? "—" : `${ram.toFixed(0)}%`}</strong>
				</span>
			</div>
		</div>
	);
}
