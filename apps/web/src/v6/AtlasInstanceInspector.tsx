import { useState, type ReactNode, type RefObject } from "react";
import { measured } from "./data-trust";
import { usageBand } from "./telemetry";
import { Icon } from "./Icon";
import {
	Bar,
	CompactMetric,
	Identity,
	HostCpuMetric,
	instanceRole,
	SegmentedControl,
	tone,
} from "./UI";
import {
	clock,
	fmt,
	healthUnknown,
	healthyInstance,
	running,
	states,
	type SampledInstance,
} from "./model";
import type { Snapshot } from "./fixtures";

function Gauge({
	label,
	icon,
	value,
	capacity,
	band,
	detail,
	children,
	color,
}: {
	label: string;
	icon: string;
	value: number | null;
	capacity: number | null;
	band: ReturnType<typeof usageBand>;
	detail: string;
	children: ReactNode;
	color: string;
}) {
	return (
		<div className="atlas-gauge" style={tone(color)} data-usage={band}>
			<div className="atlas-gauge-heading">
				<span>
					<Icon name={icon} size={15} />
					{label}
				</span>
				<b>{children}</b>
			</div>
			<Bar value={value ?? Number.NaN} limit={capacity ?? Number.NaN} />
			<small>{detail}</small>
		</div>
	);
}

type InspectorMode = "summary" | "resources" | "players" | "events";
export function AtlasInstanceInspector({
	instance: s,
	data,
	hostCores,
	headingRef,
	variant = "overview",
	resourceDetails,
	additionalActions,
	eventsContent,
}: {
	instance: SampledInstance;
	data: Snapshot;
	hostCores: number | null;
	headingRef?: RefObject<HTMLHeadingElement | null>;
	variant?: "overview" | "fleet";
	resourceDetails?: ReactNode;
	additionalActions?: ReactNode;
	eventsContent?: ReactNode;
}) {
	const [section, select] = useState<InspectorMode>("summary");
	const href = "#server/" + s.id,
		paper = s.software.toLowerCase() === "paper" && !s.bedrock;
	const state = s.telemetryStale
		? "stale"
		: !data.authoritative
			? "preview"
			: !running(s)
				? "inactive"
				: healthUnknown(s)
					? "partial"
					: healthyInstance(s)
						? "good"
						: "attention";
	const stateText = {
		stale: [
			"Last reported readings",
			"The collector is stale. Current health and instance readings are unconfirmed.",
		],
		preview: [
			"Preview data",
			"This local preview does not represent a live network.",
		],
		inactive: [
			states[s.state],
			"Reported process state. Live metrics may not be available during shutdown or startup.",
		],
		partial: [
			"Partial observation",
			"Some required health measurements are missing. Running does not establish health.",
		],
		good: [
			"Current readings available",
			"The observed resource and runtime measurements meet the existing health checks.",
		],
		attention: [
			"Readings need attention",
			"The current process or resource readings do not meet all health checks.",
		],
	}[state];
	const event = data.events.find((e) => e.serverId === s.id),
		rows = data.events.filter((e) => e.serverId === s.id).slice(0, 5);
	const supportsFiles = data.authoritative === true;
	const cpu = s.cpu,
		ram = s.memory,
		capacity = s.allocated;
	const cpuDetail =
		measured(s.cpuPerCore) && measured(hostCores) && hostCores > 0
			? fmt(s.cpuPerCore, "%", 1) + " of one vCPU · " + hostCores + " vCPUs"
			: "Share of total host CPU capacity";
	const occupants = s.proxy ? "Advertised slots" : "Players";
	const metricLabel = s.proxy
		? "VPS-to-proxy RTT"
		: s.bedrock
			? "Local UDP RTT"
			: "TPS · MSPT";
	return (
		<aside
			className={
				"panel atlas-inspector" +
				(variant === "fleet" ? " atlas-inspector--fleet" : "")
			}
			aria-label="Instance inspector"
			data-atlas-selected={s.id}
			style={tone(instanceRole(s))}
		>
			<div className="atlas-inspector-top">
				<h2 ref={headingRef} tabIndex={-1}>
					Instance inspector
				</h2>
				{variant === "overview" ? (
					<a className="link" href="#fleet" aria-label="Open fleet">
						Fleet <Icon name="arrow" size={14} />
					</a>
				) : (
					<a className="link" href={href} aria-label="Open instance overview">
						Overview <Icon name="arrow" size={14} />
					</a>
				)}
			</div>
			<Identity s={s} />
			<SegmentedControl<InspectorMode>
				label="Inspector view"
				options={[
					["summary", "Summary"],
					...(resourceDetails !== undefined
						? ([["resources", "Resources"]] as const)
						: []),
					["players", "Players"],
					["events", "Events"],
				]}
				value={section}
				change={select}
			/>
			<div
				className="atlas-inspector-content"
				{...(variant === "fleet"
					? {
							role: "region",
							"aria-label": "Instance inspection content",
							tabIndex: 0,
						}
					: {})}
			>
				{section === "summary" ? (
					<>
						<div className="atlas-inspector-metrics">
							<div>
								<small>{occupants}</small>
								<strong>
									<CompactMetric value={s.players} />
									<span>
										{" "}
										/ <CompactMetric value={s.capacity} />
									</span>
								</strong>
								<small>
									{s.proxy
										? "Proxy probe, not fleet total"
										: s.telemetryStale
											? "Last reported occupancy"
											: "Observed online"}
								</small>
							</div>
							<div>
								<small>{metricLabel}</small>
								{s.proxy || s.bedrock ? (
									<>
										<strong>
											<CompactMetric value={s.ping} unit=" ms" digits={2} />
										</strong>
										<small>
											{s.proxy ? "VPS loopback probe" : "Local UDP probe"}
										</small>
									</>
								) : (
									<>
										<strong>
											<CompactMetric value={s.tps} digits={1} />
										</strong>
										<small>
											{paper ? (
												<>
													<CompactMetric value={s.mspt} digits={1} unit=" ms" />{" "}
													per tick
												</>
											) : (
												"Tick telemetry only when collected"
											)}
										</small>
									</>
								)}
							</div>
						</div>
						<Gauge
							label="CPU · host share"
							icon="cpu"
							value={cpu}
							capacity={100}
							band={usageBand(cpu)}
							detail={cpuDetail}
							color="accent"
						>
							<HostCpuMetric value={cpu} coreValue={s.cpuPerCore} />
						</Gauge>
						<Gauge
							label="RAM · RSS"
							icon="ram"
							value={ram}
							capacity={capacity}
							band={usageBand(ram, capacity ?? 0)}
							detail={
								s.bedrock
									? "Resident process memory"
									: capacity === null
										? "Resident process memory · heap cap not reported"
										: "Resident memory / configured JVM heap"
							}
							color="memory"
						>
							<CompactMetric
								value={ram}
								digits={1}
								unit={s.bedrock || capacity === null ? " GiB" : ""}
							/>
							{!s.bedrock && capacity !== null && (
								<>
									{" "}
									/ <CompactMetric value={capacity} digits={1} unit=" GiB" />
								</>
							)}
						</Gauge>
						<div className="atlas-observation" data-state={state}>
							<span>
								<Icon
									name={
										state === "good"
											? "check"
											: state === "attention"
												? "activity"
												: "shield"
									}
									size={15}
								/>
								<strong>{stateText[0]}</strong>
							</span>
							<p>{stateText[1]}</p>
						</div>
						<dl className="atlas-inspector-facts">
							<div>
								<dt>Runtime</dt>
								<dd>
									{s.javaVersion
										? "Java " + s.javaVersion
										: (s.runtime ?? "Not reported")}
								</dd>
							</div>
							<div>
								<dt>Version</dt>
								<dd>{s.version || "Not reported"}</dd>
							</div>
							<div>
								<dt>Last event</dt>
								<dd>
									{event ? (
										<>
											<span>{event.title}</span>{" "}
											<small>· {clock(event.at)}</small>
										</>
									) : (
										"None in current window"
									)}
								</dd>
							</div>
							<div>
								<dt>Backups</dt>
								<dd>
									{s.proxy ? (
										"Not applicable"
									) : (
										<a className="link" href={href + "/backups"}>
											Open catalogue <Icon name="arrow" size={12} />
										</a>
									)}
								</dd>
							</div>
						</dl>
					</>
				) : section === "resources" && resourceDetails !== undefined ? (
					<div className="atlas-inspector-disclosure atlas-resource-details">
						{resourceDetails}
					</div>
				) : section === "players" ? (
					<div className="atlas-inspector-disclosure">
						<small className="studio-kicker">{occupants}</small>
						<strong className="atlas-disclosure-value">
							<CompactMetric value={s.players} />{" "}
							<span>
								/ <CompactMetric value={s.capacity} />
							</span>
						</strong>
						<p>
							{s.telemetryStale
								? "This is the last reported occupancy; current player presence is unconfirmed."
								: s.proxy
									? "Proxy-advertised occupancy is not added to backend player counts."
									: "Only the reported occupancy is shown here. Open the player workspace for detailed observations."}
						</p>
						<a className="button" href={href + "/players"}>
							Open instance players <Icon name="arrow" size={14} />
						</a>
					</div>
				) : (
					<div className="atlas-inspector-disclosure">
						<small className="studio-kicker">Recorded instance events</small>
						{eventsContent !== undefined ? (
							eventsContent
						) : rows.length ? (
							<ul className="atlas-inspector-events">
								{rows.map((e) => (
									<li key={e.id}>
										<i
											className={
												"dot " +
												(e.level === "warn"
													? "warn"
													: e.level === "good"
														? "good"
														: "")
											}
										/>
										<span>
											<strong>{e.title}</strong>
											<small>
												{clock(e.at)} · {e.category}
											</small>
										</span>
									</li>
								))}
							</ul>
						) : (
							<p>No matching events in the loaded history window.</p>
						)}
						<a className="button" href={href + "/events"}>
							Open event history <Icon name="arrow" size={14} />
						</a>
					</div>
				)}
			</div>
			<footer className="atlas-inspector-actions">
				<a className="primary atlas-open-instance" href={href}>
					<Icon name="up" size={15} /> Open instance
				</a>
				<div>
					<a className="button" href={href + "/console"}>
						<Icon name="console" size={15} /> Console
					</a>
					{supportsFiles ? (
						<a className="button" href={href + "/files"}>
							<Icon name="folder" size={15} /> Files
						</a>
					) : (
						<span className="atlas-unavailable">
							Files unavailable in preview
						</span>
					)}
				</div>
				{additionalActions !== undefined && (
					<div className="atlas-inspector-extra-actions">
						{additionalActions}
					</div>
				)}
				<small>
					{variant === "overview" ? "Navigation only. " : ""}Power, access and
					file actions retain their existing guards.
				</small>
			</footer>
		</aside>
	);
}
