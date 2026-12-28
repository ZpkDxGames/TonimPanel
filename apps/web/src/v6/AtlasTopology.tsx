import {
	useId,
	useMemo,
	useState,
	type CSSProperties,
	type ReactNode,
	type MouseEventHandler,
	type KeyboardEventHandler,
} from "react";
import {
	buildAtlasTopology,
	atlasRole,
	setAtlasAssignment,
	type AtlasMode,
	type AtlasRoutingMap,
	type AtlasGroup,
	type AtlasTopologyModel,
} from "./atlas-topology";
import { Icon } from "./Icon";
import { ServerIcon } from "./InstanceOptions";
import { cpuText, measured } from "./data-trust";
import { states, type SampledInstance } from "./model";
import { instanceRole, Modal, SegmentedControl, tone } from "./UI";

type AtlasTopologyProps = {
	instances: SampledInstance[];
	selectedId: string | undefined;
	onSelect: (id: string) => void;
	mode: AtlasMode;
	onModeChange: (mode: AtlasMode) => void;
	routing: AtlasRoutingMap;
	onRoutingChange: (map: AtlasRoutingMap) => void;
};
type NodeProps = Pick<AtlasTopologyProps, "selectedId" | "onSelect">;

function number(
	s: SampledInstance,
	value: number | null | undefined,
	digits = 0,
	unit = "",
) {
	return !s.telemetryStale && measured(value)
		? value.toFixed(digits) + unit
		: "—";
}
function players(s: SampledInstance) {
	const value = number(s, s.players),
		max = number(s, s.capacity);
	return value === "—" && max === "—" ? "Not collected" : value + " / " + max;
}
function performance(s: SampledInstance): [string, string] {
	const role = atlasRole(s);
	if (role === "proxy")
		return ["VPS-to-proxy RTT", number(s, s.ping, 2, " ms")];
	if (role === "bedrock") return ["Local UDP RTT", number(s, s.ping, 2, " ms")];
	if (role === "java")
		return [
			"TPS · MSPT",
			number(s, s.tps, 1) + " · " + number(s, s.mspt, 1, " ms"),
		];
	return ["Performance", "Not collected"];
}
function RuntimeStatus({ s }: { s: SampledInstance }) {
	const text = states[s.state] ?? "Unknown";
	if (s.telemetryStale)
		return (
			<span
				className="atlas-state"
				data-state="stale"
				title={"Last reported: " + text}
			>
				<span className="dot" />
				Stale <span className="visually-hidden">Last reported: {text}</span>
			</span>
		);
	const state =
		s.state === "online"
			? "good"
			: s.state === "crashed"
				? "bad"
				: s.state === "offline"
					? "neutral"
					: "warn";
	return (
		<span className="atlas-state" data-state={state}>
			<span className="dot" />
			{text}
		</span>
	);
}
function IdentityButton({
	s,
	selectedId,
	onSelect,
}: { s: SampledInstance } & NodeProps) {
	const role = atlasRole(s);
	// Reuse established decorative identity only. Route evidence never uses artwork or name.
	const accent =
		role === "bedrock"
			? "lobby"
			: role === "proxy"
				? "velocity"
				: role === "java"
					? instanceRole(s)
					: "accent";
	const artwork =
		s.artwork ??
		(role === "bedrock" ? "layers" : accent === "accent" ? "server" : accent);
	return (
		<button
			type="button"
			className="atlas-identity-button"
			aria-label={"Select " + s.name}
			aria-pressed={selectedId === s.id}
			onClick={() => onSelect(s.id)}
		>
			<span className="atlas-glyph" data-role={role} style={tone(accent)}>
				<ServerIcon server={{ ...s, artwork }} size={18} />
			</span>
			<span className="atlas-identity-text">
				<strong>{s.name}</strong>
				<small>
					{s.software} {s.version}
				</small>
			</span>
		</button>
	);
}
function ViewInstance({ s }: { s: SampledInstance }) {
	return (
		<a
			href={"#server/" + encodeURIComponent(s.id)}
			className="atlas-open"
			aria-label={"View " + s.name}
			title={"View " + s.name}
		>
			<Icon name="up" size={15} />
		</a>
	);
}
function Node({ s, selectedId, onSelect }: { s: SampledInstance } & NodeProps) {
	const role = atlasRole(s);
	const [label, value] = performance(s);
	return (
		<article
			className="atlas-node"
			data-selected={selectedId === s.id}
			data-role={role}
			data-instance={s.id}
		>
			<header className="atlas-node-head">
				<IdentityButton s={s} selectedId={selectedId} onSelect={onSelect} />
				<ViewInstance s={s} />
			</header>
			<div className="atlas-node-reading">
				<div className="atlas-primary-reading">
					<span>{role === "proxy" ? "Proxy slots" : "Players"}</span>
					<strong>{players(s)}</strong>
				</div>
				<RuntimeStatus s={s} />
			</div>
			<div className="atlas-node-performance">
				<span>{label}</span>
				<b>{value}</b>
			</div>
			{role === "bedrock" && (
				<small className="atlas-node-note">Independent telemetry</small>
			)}
		</article>
	);
}
function NodeGrid({
	items,
	...props
}: { items: SampledInstance[] } & NodeProps) {
	return (
		<ul className="atlas-grid">
			{items.map((s) => (
				<li key={s.id}>
					<Node s={s} {...props} />
				</li>
			))}
		</ul>
	);
}
function RoutedGroup({ group, ...props }: { group: AtlasGroup } & NodeProps) {
	const many = group.targets.length > 3;
	const style = {
		"--atlas-branch-count": group.targets.length,
	} as CSSProperties;
	return (
		<div
			className="atlas-routed-group"
			data-atlas-route={group.proxy.id}
			data-many={many}
			style={style}
		>
			<div className="atlas-source">
				<Node s={group.proxy} {...props} />
			</div>
			<div className="atlas-route-marker" aria-hidden="true" />
			<ul
				className="atlas-targets"
				aria-label={"Operator-defined routes from " + group.proxy.name}
			>
				{group.targets.map((s) => (
					<li key={s.id} data-atlas-target={s.id}>
						<Node s={s} {...props} />
					</li>
				))}
			</ul>
			<p className="atlas-route-caption">
				<span className="atlas-line-key" aria-hidden="true" />{" "}
				{group.targets.length} configured{" "}
				{group.targets.length === 1 ? "backend route" : "backend routes"} · not
				verified live
			</p>
		</div>
	);
}
function AtlasMap({
	topology,
	...props
}: { topology: AtlasTopologyModel } & NodeProps) {
	const mapped = topology.proxies.filter((g) => g.targets.length > 0);
	const freeProxies = topology.proxies
		.filter((g) => g.targets.length === 0)
		.map((g) => g.proxy);
	return (
		<div
			className="atlas-map"
			data-has-independent={topology.bedrock.length > 0}
		>
			<section className="atlas-lane atlas-java" aria-label="Java ecosystem">
				<div className="atlas-lane-head">
					<h3>Java ecosystem</h3>
					<span>
						{topology.proxies.length}{" "}
						{topology.proxies.length === 1 ? "proxy" : "proxies"} ·{" "}
						{topology.unassigned.length + topology.edgeCount} backends
					</span>
				</div>
				{mapped.map((g) => (
					<RoutedGroup key={g.proxy.id} group={g} {...props} />
				))}
				{freeProxies.length > 0 && (
					<div className="atlas-unconnected">
						<h4>Unassigned proxies</h4>
						<NodeGrid items={freeProxies} {...props} />
					</div>
				)}
				{topology.unassigned.length > 0 && (
					<div className="atlas-unconnected">
						<h4>Unassigned Java backends</h4>
						<NodeGrid items={topology.unassigned} {...props} />
					</div>
				)}
				{topology.proxies.length === 0 && topology.unassigned.length === 0 && (
					<p className="atlas-empty">No eligible Java instances reported.</p>
				)}
				{topology.edgeCount === 0 &&
					(topology.proxies.length > 0 || topology.unassigned.length > 0) && (
						<p className="atlas-route-caption">
							No route edges shown. Use Configure routing map to define a local
							presentation.
						</p>
					)}
			</section>
			{topology.bedrock.length > 0 && (
				<section
					className="atlas-lane atlas-independent"
					aria-label="Managed Bedrock runtimes"
				>
					<div className="atlas-lane-head">
						<h3>Independent runtime</h3>
						<span>{topology.bedrock.length} managed</span>
					</div>
					<NodeGrid items={topology.bedrock} {...props} />
					<p className="atlas-independent-note">
						Bedrock is outside the Java routing map. No route connector is
						inferred.
					</p>
				</section>
			)}
			{topology.other.length > 0 && (
				<section
					className="atlas-lane atlas-other"
					aria-label="Unclassified runtimes"
				>
					<div className="atlas-lane-head">
						<h3>Unclassified runtime</h3>
						<span>Route identity unavailable</span>
					</div>
					<NodeGrid items={topology.other} {...props} />
				</section>
			)}
		</div>
	);
}
export function AtlasInstanceListRow({
	s,
	selectedId,
	onSelect,
	fleet,
}: {
	s: SampledInstance;
	fleet?: {
		showDisk: boolean;
		handlers: {
			onContextMenu: MouseEventHandler<HTMLElement>;
			onKeyDown: KeyboardEventHandler<HTMLElement>;
		};
		actions: ReactNode;
	};
} & NodeProps) {
	const [label, value] = performance(s);
	return (
		<li
			{...fleet?.handlers}
			className="atlas-list-row"
			data-selected={selectedId === s.id}
			data-instance={s.id}
		>
			<div className="atlas-list-identity">
				<IdentityButton s={s} selectedId={selectedId} onSelect={onSelect} />
			</div>
			<RuntimeStatus s={s} />
			<dl className="atlas-list-data">
				<div>
					<dt>{atlasRole(s) === "proxy" ? "Proxy slots" : "Players"}</dt>
					<dd>{players(s)}</dd>
				</div>
				<div>
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
				<div>
					<dt>CPU · host</dt>
					<dd>
						{s.telemetryStale
							? "—"
							: cpuText(s.cpu) === "-"
								? "—"
								: cpuText(s.cpu)}
					</dd>
				</div>
				<div>
					<dt>RAM · RSS</dt>
					<dd>{number(s, s.memory, 1, " GiB")}</dd>
				</div>
				{fleet?.showDisk && (
					<div>
						<dt>Disk used</dt>
						<dd>{number(s, s.disk, 2, " GiB")}</dd>
					</div>
				)}
			</dl>
			{fleet?.actions ?? <ViewInstance s={s} />}
		</li>
	);
}
export function AtlasInstanceList({
	children,
	label,
}: {
	children: ReactNode;
	label?: string;
}) {
	return (
		<ul className="atlas-instance-list" aria-label={label}>
			{children}
		</ul>
	);
}
function AtlasList({
	topology,
	...props
}: { topology: AtlasTopologyModel } & NodeProps) {
	const groups: { key: string; title: string; items: SampledInstance[] }[] = [
		...topology.proxies.map((g) => ({
			key: "proxy:" + g.proxy.id,
			title:
				g.proxy.name +
				(g.targets.length
					? " · operator-defined group"
					: " · unassigned proxy"),
			items: [g.proxy, ...g.targets],
		})),
		{
			key: "java",
			title: "Unassigned Java backends",
			items: topology.unassigned,
		},
		{
			key: "bedrock",
			title: "Independent Bedrock runtimes",
			items: topology.bedrock,
		},
		{ key: "other", title: "Unclassified runtimes", items: topology.other },
	];
	return (
		<section className="atlas-list" aria-label="Instance comparison">
			{groups
				.filter((g) => g.items.length)
				.map((g) => (
					<section
						className="atlas-list-group"
						aria-label={g.title}
						key={g.key}
					>
						<h3>{g.title}</h3>
						<AtlasInstanceList>
							{g.items.map((s) => (
								<AtlasInstanceListRow s={s} {...props} key={s.id} />
							))}
						</AtlasInstanceList>
					</section>
				))}
			{groups.every((g) => !g.items.length) && (
				<p className="atlas-empty">
					No uniquely identified instances reported.
				</p>
			)}
		</section>
	);
}
function RoutingDialog({
	instances,
	routing,
	dismiss,
	save,
}: {
	instances: SampledInstance[];
	routing: AtlasRoutingMap;
	dismiss: () => void;
	save: (map: AtlasRoutingMap) => void;
}) {
	const initial = buildAtlasTopology(instances, routing);
	const [draft, setDraft] = useState<AtlasRoutingMap>(
		() => initial.currentRouting,
	);
	const [chosen, setChosen] = useState(
		() => initial.proxies[0]?.proxy.id ?? "",
	);
	const radioGroup = useId();
	const current = buildAtlasTopology(instances, draft);
	const proxies = current.proxies.map((p) => p.proxy);
	const backends = [
		...current.unassigned,
		...current.proxies.flatMap((p) => p.targets),
	].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
	const source = proxies.find((p) => p.id === chosen);
	const invalid =
		current.rejectedEdges > 0 || current.deferredEdges > 0 || current.stale;
	const assignment = new Map(
		Object.entries(current.currentRouting).flatMap(([proxy, ids]) =>
			ids.map((id) => [id, proxy] as const),
		),
	);
	return (
		<Modal
			title="Configure routing map"
			kind="atlas-routing-dialog"
			dismiss={dismiss}
		>
			{(close) => (
				<>
					<p className="atlas-config-intro">
						Build a visual relationship using exact current instance IDs. Stored
						only in this browser. This does not configure Velocity, change
						permissions or verify a live route.
					</p>
					{(initial.rejectedEdges > 0 || initial.deferredEdges > 0) && (
						<p className="atlas-config-warning">
							Previously saved invalid or unavailable routes are excluded from
							this draft. Saving replaces the local map.
						</p>
					)}
					<fieldset className="atlas-config-proxies">
						<legend>Select a proxy</legend>
						{proxies.length === 0 && (
							<p>No eligible unique Velocity instance reported.</p>
						)}
						{proxies.map((p) => (
							<label key={p.id}>
								<input
									type="radio"
									name={radioGroup}
									checked={source?.id === p.id}
									onChange={() => setChosen(p.id)}
									disabled={current.stale}
								/>
								<span>
									<strong>{p.name}</strong>
									<small>{p.id}</small>
								</span>
							</label>
						))}
					</fieldset>
					<fieldset
						className="atlas-config-worlds"
						disabled={!source || current.stale}
					>
						<legend>Java backend assignments</legend>
						{backends.length === 0 && (
							<p>No eligible unique Java backend reported.</p>
						)}
						{backends.map((b) => {
							const assigned = assignment.get(b.id);
							const checked =
								source?.id !== undefined && assigned === source.id;
							const elsewhere = !!assigned && !checked;
							return (
								<label key={b.id} data-assigned-elsewhere={elsewhere}>
									<input
										type="checkbox"
										checked={checked}
										disabled={elsewhere || !source || current.stale}
										onChange={(e) =>
											setDraft((prev) =>
												setAtlasAssignment(
													prev,
													b.id,
													e.target.checked && source ? source.id : "",
												),
											)
										}
									/>
									<span>
										<strong>{b.name}</strong>
										<small>
											{b.id}
											{elsewhere ? " · Assigned to " + assigned : ""}
										</small>
									</span>
								</label>
							);
						})}
					</fieldset>
					<div className="atlas-config-note">
						<small>
							{current.edgeCount} local{" "}
							{current.edgeCount === 1 ? "assignment" : "assignments"}
							{current.stale
								? " · Await fresh inventory"
								: current.rejectedEdges || current.deferredEdges
									? " · Inventory changed; review the draft before saving"
									: ""}
						</small>
						<button className="link" type="button" onClick={() => setDraft({})}>
							Clear draft
						</button>
						{(current.rejectedEdges > 0 || current.deferredEdges > 0) &&
							!current.stale && (
								<button
									type="button"
									className="link"
									onClick={() => setDraft(current.currentRouting)}
								>
									Keep valid routes only
								</button>
							)}
					</div>
					<div className="atlas-config-actions">
						<button type="button" className="button" onClick={close}>
							Cancel
						</button>
						<button
							type="button"
							className="primary"
							disabled={invalid}
							onClick={() => {
								save(current.currentRouting);
								close();
							}}
						>
							Save local map
						</button>
					</div>
				</>
			)}
		</Modal>
	);
}
export function AtlasTopology({
	instances,
	selectedId,
	onSelect,
	mode,
	onModeChange,
	routing,
	onRoutingChange,
}: AtlasTopologyProps) {
	const topology = useMemo(
		() => buildAtlasTopology(instances, routing),
		[instances, routing],
	);
	const [configuring, showConfig] = useState(false);
	const canConfigure =
		!topology.stale &&
		topology.proxies.length <= 64 &&
		topology.unassigned.length + topology.edgeCount <= 256 &&
		((topology.proxies.length > 0 &&
			topology.unassigned.length + topology.edgeCount > 0) ||
			Object.keys(routing).length > 0);
	const selected = [
		...topology.proxies.flatMap((g) => [g.proxy, ...g.targets]),
		...topology.unassigned,
		...topology.bedrock,
		...topology.other,
	].find((s) => s.id === selectedId);
	return (
		<section
			className="panel atlas-topology"
			aria-label="Network atlas"
			data-atlas-edges={topology.edgeCount}
			data-atlas-mode={mode}
		>
			<header className="atlas-topology-head">
				<div>
					<h2>Network atlas</h2>
					<p>Operator-defined routing map · not verified live</p>
				</div>
				<div className="atlas-topology-controls">
					<button
						type="button"
						className="button atlas-config-trigger"
						disabled={!canConfigure}
						aria-haspopup="dialog"
						onClick={() => showConfig(true)}
						title={
							canConfigure
								? "Local presentation only"
								: "Configuration requires fresh, uniquely identified Java instances"
						}
					>
						<Icon name="settings" size={15} />
						Configure routing map
					</button>
					<SegmentedControl
						label="Atlas view"
						value={mode}
						change={onModeChange}
						options={[
							["map", "Map"],
							["list", "List"],
						]}
					/>
				</div>
			</header>
			{(topology.rejectedEdges > 0 ||
				topology.ignoredInstances > 0 ||
				topology.stale) && (
				<output className="atlas-notice">
					{topology.stale
						? "Some readings are stale. Unavailable values and route endpoints are withheld. "
						: ""}
					{topology.deferredEdges > 0
						? topology.deferredEdges +
							" configured routes await fresh observations. "
						: ""}
					{topology.rejectedEdges > 0
						? topology.rejectedEdges +
							" invalid or ambiguous assignments not shown. "
						: ""}
					{topology.ignoredInstances > 0
						? topology.ignoredInstances +
							" inventory entries lack a valid unique ID."
						: ""}
				</output>
			)}
			{mode === "map" ? (
				<AtlasMap
					topology={topology}
					selectedId={selectedId}
					onSelect={onSelect}
				/>
			) : (
				<AtlasList
					topology={topology}
					selectedId={selectedId}
					onSelect={onSelect}
				/>
			)}
			<footer className="atlas-topology-foot">
				<span className="atlas-legend">
					<span>
						<i className="atlas-line-key" />
						Local route
					</span>
					<span>
						<i className="atlas-independent-key" />
						Separate runtime
					</span>
				</span>
				<small>
					{selected
						? "Selected: " + selected.name
						: "Select an instance to inspect"}
				</small>
			</footer>
			{configuring && (
				<RoutingDialog
					instances={instances}
					routing={routing}
					save={onRoutingChange}
					dismiss={() => showConfig(false)}
				/>
			)}
		</section>
	);
}
