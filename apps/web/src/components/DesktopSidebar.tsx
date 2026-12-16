import { ArrowLeftRight, Server } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ApiInstanceList } from "../contracts";
import { useStream } from "../stores/telemetry";
import "../deck/deck.css";
import "./desktop-sidebar.css";

type ServerList = ReturnType<typeof ApiInstanceList.parse>["instances"];

export function SidebarServerSwitcher({
	servers,
	current,
	listState,
	onNavigate,
}: {
	servers: ServerList;
	current?: string;
	listState: "loading" | "error" | "ready";
	onNavigate: (url: string) => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const input = useRef<HTMLInputElement>(null);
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
				aria-label={
					selected ? `Switch server: ${selected.name}` : "Switch server"
				}
				aria-haspopup="dialog"
				title="Switch server"
				onClick={() => {
					setSearch("");
					dialog.current?.showModal();
					input.current?.focus();
				}}
			>
				<ArrowLeftRight aria-hidden="true" size={18} />
				<span className="rail-label">
					<small>Switch server</small>
					<strong>{selected?.name ?? "Choose an instance"}</strong>
				</span>
			</button>
			<dialog
				ref={dialog}
				className="rail-switcher-dialog"
				aria-labelledby="rail-picker-title"
			>
				<div className="rail-picker-head">
					<h2 id="rail-picker-title">Switch server</h2>
					<button type="button" onClick={() => dialog.current?.close()}>
						Close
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
									<strong>{server.name}</strong>
									<small>
										{server.software} · {server.status}
									</small>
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
	const hasSample = useStream((stream) => stream.sample !== null);
	const stale = useStream((stream) => stream.stale);
	const status = useStream((stream) => stream.status);
	const live = status === "connected" && !stale && hasSample;
	const label = live
		? "Telemetry live"
		: hasSample
			? "Telemetry stale"
			: status === "disconnected"
				? "Telemetry unavailable"
				: "Connecting";
	return (
		<div
			className="rail-host"
			data-live={live}
			title={label + (hostname ? ` · ${hostname}` : "")}
		>
			<Server size={18} aria-hidden="true" />
			<span className="rail-label">
				<strong>{hostname ?? "Host"}</strong>
				<small>{label}</small>
			</span>
		</div>
	);
}
