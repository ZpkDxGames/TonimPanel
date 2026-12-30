import { BedrockRuntime, useBedrockRuntime } from "./BedrockRuntime";
import { Icon } from "./Icon";
import {
	Bar,
	CompactMetric,
	HostCpuMetric,
	Readout,
	StatusPill,
	tone,
} from "./UI";
import { InstanceWorkspaceHeader } from "./InstanceWorkspaceHeader";
import { usePilotFeed } from "./live";
import { usePrefs } from "./Overlays";
import { clock } from "./model";
import { usageBand } from "./telemetry";
import { hostCPU } from "./data-trust";

type Feed = NonNullable<ReturnType<typeof usePilotFeed>>;
type Props = { feed: Feed };

export function matchesPilot(
	feed: Feed | null,
	filter: string,
	cores?: number | null,
) {
	if (!feed) return false;
	const s = feed.sample;
	if (filter === "all") return true;
	const warning =
		!s ||
		s.status === "degraded" ||
		s.status === "crashed" ||
		hostCPU(s.cpu_percent, cores) == null ||
		s.rss_bytes == null ||
		s.rtt_ms == null ||
		usageBand(hostCPU(s.cpu_percent, cores)) === "critical";
	return filter === "attention" ? warning : s?.status === "online" && !warning;
}

function PilotIdentity({ feed: { sample, stale } }: Props) {
	return (
		<div className="identity">
			<span className="tile">
				<Icon name="layers" size={19} />
			</span>
			<div>
				<h3>TonimBedrock</h3>
				<small>Bedrock{sample && " " + sample.version} · Private pilot</small>
			</div>
			{sample ? (
				<StatusPill state={sample.status} />
			) : (
				<span className="badge warn">{stale ? "Stale" : "Unavailable"}</span>
			)}
		</div>
	);
}
export function PilotCard({
	feed,
	selected,
	select,
	cores,
}: Props & { selected?: boolean; select?: () => void; cores?: number | null }) {
	const { sample } = useBedrockRuntime();
	const cpu = hostCPU(sample?.cpu_percent, cores);
	const memory =
		sample?.memory_bytes == null ? null : sample.memory_bytes / 2 ** 30;
	const limit =
		sample?.memory_limit_bytes == null || sample.memory_limit_bytes <= 0
			? null
			: sample.memory_limit_bytes / 2 ** 30;
	const open = "#bedrock";
	return (
		<article
			className="panel instance"
			style={tone("survival")}
			data-selected={selected}
		>
			{select ? (
				<button
					type="button"
					className="cover"
					aria-label="Inspect TonimBedrock pilot"
					aria-pressed={selected}
					onClick={select}
					onDoubleClick={() => {
						location.hash = open;
					}}
				/>
			) : (
				<a className="cover" aria-label="View TonimBedrock" href={open}>
					<span className="visually-hidden">View TonimBedrock</span>
				</a>
			)}
			<PilotIdentity feed={feed} />
			<div className="stats">
				<Readout label="Players">
					<CompactMetric
						value={sample?.players_online ?? feed.sample?.players.online}
					/>
					/
					<CompactMetric
						value={sample?.players_max ?? feed.sample?.players.max}
					/>
				</Readout>
				<Readout label="Local UDP RTT">
					<CompactMetric value={feed.sample?.rtt_ms} digits={2} unit=" ms" />
				</Readout>
				<Readout label="CPU · host" band={usageBand(cpu)}>
					<HostCpuMetric value={cpu} coreValue={sample?.cpu_percent} />
				</Readout>
			</div>
			<div className="bottom">
				<div className="memory" data-usage={usageBand(memory, limit ?? 0)}>
					<div className="row">
						<small data-tip="Bedrock container RAM">
							Container<span className="visually-hidden"> RAM</span>
						</small>
						<b>
							<CompactMetric value={memory} digits={1} /> /{" "}
							<CompactMetric value={limit} digits={1} unit=" GiB" />
						</b>
					</div>
					{memory !== null && limit !== null ? (
						<Bar value={memory} limit={limit} />
					) : (
						<div className="meter" aria-hidden="true" />
					)}
				</div>
				<a
					className="square"
					href="#bedrock/console"
					aria-label="TonimBedrock console"
				>
					<Icon name="console" size={17} />
				</a>
				<a className="square" href={open} aria-label="Inspect TonimBedrock">
					<Icon name="up" size={17} />
				</a>
			</div>
		</article>
	);
}

export function PilotDetail({ consoleView }: { consoleView: boolean }) {
	const prefs = usePrefs();
	const feed = usePilotFeed(true, prefs.cadence === "paused");
	const sample = feed?.sample;
	return (
		<div
			className="atlas-instance-workspace atlas-pilot-workspace"
			data-instance-section={consoleView ? "console" : "overview"}
		>
			<InstanceWorkspaceHeader
				name="TonimBedrock"
				panorama="bedrock"
				subtitle={
					"Bedrock" +
					(sample ? " " + sample.version : "") +
					" · Separate private pilot"
				}
				icon={<Icon name="layers" size={23} />}
				style={tone("survival")}
				status={
					<>
						{sample && !feed?.stale ? (
							<StatusPill state={sample.status} />
						) : (
							<span className="badge warn">
								{feed?.stale ? "Stale" : "Unavailable"}
							</span>
						)}
						<small>Read-only pilot</small>
					</>
				}
				current={consoleView ? "console" : "overview"}
				tabs={[
					{ id: "overview", label: "Overview", href: "#bedrock" },
					{ id: "console", label: "Console", href: "#bedrock/console" },
				]}
			/>
			<div className="atlas-instance-content">
				{feed ? (
					<PilotInspector
						key={String(consoleView)}
						feed={feed}
						consoleView={consoleView}
					/>
				) : (
					<p>Bedrock pilot is not available.</p>
				)}
			</div>
		</div>
	);
}

export function PilotInspector({
	feed,
	consoleView,
}: Props & { consoleView?: boolean }) {
	const s = feed.sample;
	return (
		<section
			className="inspector pilot-inspector"
			style={tone("survival")}
			aria-label="Bedrock pilot details"
		>
			{consoleView === undefined && <PilotIdentity feed={feed} />}
			{!s && (
				<p>
					{feed.stale
						? "The last reading expired. Refresh to check the pilot."
						: "The private worker did not return a valid reading. Its game state is unknown."}
				</p>
			)}
			<div className="pilot-policy">
				<div className="row">
					<h3>Automatic updates</h3>
					<span className="badge">{s ? "Disabled" : "Unknown"}</span>
				</div>
				<p>
					{s
						? "The pilot runs a pinned build. No update checks or installations are scheduled."
						: "Update status requires a fresh report from the worker."}
				</p>
			</div>
			<BedrockRuntime
				fixedView={
					consoleView === undefined
						? undefined
						: consoleView
							? "console"
							: "stats"
				}
			/>
			<div className="pilot-note">
				<p>Private pilot · No panel power controls</p>
				<small>
					Managed separately on this host. Excluded from managed totals.
				</small>
			</div>
			<div className="row">
				<small>
					{s ? (
						<>
							Sampled{" "}
							<time dateTime={s.observed_at}>
								{clock(Date.parse(s.observed_at))}
							</time>
						</>
					) : (
						"No current sample"
					)}
				</small>
				<button
					type="button"
					className="button"
					disabled={feed.busy}
					onClick={feed.refresh}
				>
					Refresh status
				</button>
			</div>
		</section>
	);
}
