import { useState } from "react";
import { Icon } from "./Icon";
import { Modal } from "./UI";
import type { Snapshot } from "./fixtures";
import { clock, eventTarget, type SampledInstance } from "./model";
import { graceSeconds, type Incident } from "./incidents";

function Row({ incident: i, name }: { incident: Incident; name: string }) {
	const span = Math.max(0, Math.floor((i.at - i.onset) / 1000));
	return (
		<a
			className="incident-row"
			data-phase={i.phase}
			href={eventTarget(i.scope)}
		>
			<span className="incident-spine" />
			<div>
				<small>
					{name} · {i.phase}
				</small>
				<strong>{i.label}</strong>
				<span>{i.evidence}</span>
			</div>
			<div className="incident-stamp">
				<small>{i.severity}</small>
				<time
					dateTime={new Date(i.at).toISOString()}
					title={
						"First observed " +
						new Date(i.onset).toLocaleString() +
						" · Last observed " +
						new Date(i.at).toLocaleString()
					}
				>
					{span < 60 ? span + "s" : Math.floor(span / 60) + "m"} observed
				</time>
				<small>Seen {clock(i.at)}</small>
			</div>
		</a>
	);
}
export function IncidentDesk({
	data,
	instances,
}: {
	data: Snapshot;
	instances: SampledInstance[];
}) {
	const [open, set] = useState(false),
		issues = (data.incidents ?? []).filter(
			(i) => i.scope === "vps" || instances.some((s) => s.id === i.scope),
		),
		active = issues.filter((i) => i.phase === "Active").length;
	const papers = instances.filter((i) => i.software.toLowerCase() === "paper"),
		warming = papers.filter(
			(i) =>
				["starting", "restarting", "stopping"].includes(i.state) ||
				(i.uptimeSeconds != null &&
					i.uptimeSeconds < graceSeconds &&
					i.state === "online"),
		).length;
	const uncertain =
		!!data.hostData?.stale ||
		!!data.instanceReadingsStale ||
		!data.authoritative;
	const hasHost = !!data.hostData?.rows.at(-1) && !data.hostData.stale;
	const observed = papers.filter(
		(i) =>
			!i.telemetryStale &&
			(i.state === "online" || i.state === "degraded") &&
			i.tps != null,
	).length;
	const keys = new Set(data.observedSignals ?? []),
		required = [
			"vps:cpu",
			"vps:ram",
			"vps:disk",
			...papers
				.filter((i) => i.state === "online" || i.state === "degraded")
				.map((i) => i.id + ":tps"),
		];
	const complete =
		required.every((k) => keys.has(k)) && !warming && !uncertain && hasHost;
	const scope = (i: Incident) =>
		instances.find((s) => s.id === i.scope)?.name ?? "VPS";
	return (
		<section className="panel incident-desk" aria-label="Incident centre">
			<div className="incident-heading">
				<div>
					<small className="studio-kicker">
						<Icon name="activity" size={13} /> Operations
					</small>
					<h2>Incident centre</h2>
				</div>
				<a className="link" href="#history">
					History <Icon name="arrow" size={14} />
				</a>
			</div>
			{issues.length ? (
				<div className="incident-list">
					{issues.slice(0, 2).map((i) => (
						<Row key={i.key} incident={i} name={scope(i)} />
					))}
					{issues.length > 2 && (
						<button type="button" className="link" onClick={() => set(true)}>
							Review all {issues.length} signals <Icon name="arrow" size={12} />
						</button>
					)}
				</div>
			) : (
				<div className="incident-quiet">
					<span className="incident-symbol">
						<Icon name={complete ? "check" : "activity"} size={19} />
					</span>
					<div>
						<strong>
							{complete
								? "No open incidents"
								: uncertain || !hasHost
									? "Awaiting live evidence"
									: "Gathering live evidence"}
						</strong>
						<p>
							{!data.authoritative
								? "Session alerts require the live collector."
								: complete
									? "No sustained host pressure or Paper tick-rate alert in this session."
									: "Each signal needs a continuous observation window. Missing readings are not a health check."}
						</p>
					</div>
				</div>
			)}
			<footer className="studio-footer">
				<span>
					<i className={"dot " + (active ? "warn" : "")} />
					{active} active
				</span>
				<small>
					{warming
						? warming + " in startup / transition"
						: observed + "/" + papers.length + " Paper feeds"}{" "}
					· session only
				</small>
			</footer>
			{open && (
				<Modal
					title="Incident centre"
					kind="incidents"
					dismiss={() => set(false)}
				>
					{() => (
						<>
							<p>
								Current session · latest observations at {clock(data.updatedAt)}
								. Missing measurements cannot confirm recovery.
							</p>
							{issues.map((i) => (
								<Row key={i.key} incident={i} name={scope(i)} />
							))}
						</>
					)}
				</Modal>
			)}
		</section>
	);
}
