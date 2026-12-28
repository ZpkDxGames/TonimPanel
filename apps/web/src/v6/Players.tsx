import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Instance } from "./live-adapters";
import {
	useAccessQuery,
	usePlayerRuntimeDetail,
	useRosterQueries,
} from "./live";
import {
	activeBackend,
	buildDirectory,
	coverage,
	detailFor,
	filterDirectory,
	javaBackends,
	observation,
	exactCurrentMembership,
	duplicatePresence,
	identityEvidence,
	identityReadBlock,
	playerActionBlock,
	blockedNicknameActions,
	rosterStateLabel,
	rosterGeneration,
	type DirectoryMode,
	type DirectoryPlayer,
	type LastGood,
} from "./player-directory";
import { PageHeader, Picker, SegmentedControl, tone } from "./UI";
import { Icon } from "./Icon";
import { PlayerSkin } from "./PlayerSkin";
import { SkeletonRows } from "./Skeleton";
import { useMenu, usePrefs } from "./Overlays";
import { useOperations } from "./Operations";
import { AccessCapabilities } from "./access-contracts";
import { NetworkAccess, PlayerPermissions } from "./PlayerAccess";

export type PlayersViewState = {
	mode: DirectoryMode;
	serverId: string;
	search: string;
	selected?: string;
	sort: "name" | "server" | "presence";
	descending: boolean;
};
export const defaultPlayersView: PlayersViewState = {
	mode: "online",
	serverId: "all",
	search: "",
	sort: "name",
	descending: false,
};
type Coverage = ReturnType<typeof coverage>;
export type PlayerInspectorRequest = { id: string; name: string };
type DirectoryProps = {
	instances: readonly Instance[];
	enabled: boolean;
	ready: boolean;
	connecting: boolean;
	privatePilot: boolean;
	view: PlayersViewState;
	change: (view: PlayersViewState) => void;
	requestedPlayer?: PlayerInspectorRequest;
	requestHandled?: () => void;
};
type SelectPlayer = (player: DirectoryPlayer) => void;
type AccessActions = {
	network?: (player?: DirectoryPlayer) => void;
	permissions?: (player: DirectoryPlayer) => void;
	permissionsName?: string;
	ready: boolean;
};
function eligible(player: DirectoryPlayer) {
	return !playerActionBlock(player, Date.now());
}
function permissionReadEligible(player: DirectoryPlayer) {
	return !identityReadBlock(player, Date.now());
}
function formatAt(at: number) {
	return at > 0
		? new Date(at).toLocaleTimeString(undefined, {
				hour: "2-digit",
				minute: "2-digit",
				second: "2-digit",
			})
		: "Not collected";
}
function presenceText(player: DirectoryPlayer, complete: boolean) {
	return player.online.length > 1
		? "Multiple servers"
		: duplicatePresence(player)
			? "Ambiguous presence"
			: player.online.length === 1
				? "Online"
				: player.stale.length
					? "Last reported"
					: complete
						? "Not online"
						: "Not verified";
}
function Presence({
	player,
	complete,
}: {
	player: DirectoryPlayer;
	complete: boolean;
}) {
	const status = presenceText(player, complete);
	const current = player.online.length === 1 && !duplicatePresence(player);
	return (
		<span
			className={`badge directory-presence ${current ? "good" : duplicatePresence(player) || player.stale.length ? "warn" : ""}`}
		>
			<i className="dot" />
			{status}
		</span>
	);
}
function roleFor(serverId: string) {
	const lower = serverId.toLowerCase();
	return lower.includes("lobby")
		? "lobby"
		: lower.includes("towny")
			? "towny"
			: lower.includes("smp") || lower.includes("survival")
				? "survival"
				: "accent";
}
function ServerBadge({
	id,
	name,
	stale = false,
}: {
	id: string;
	name: string;
	stale?: boolean;
}) {
	return (
		<span
			className="directory-server"
			style={tone(roleFor(id))}
			data-stale={stale || undefined}
		>
			<i className="dot" />
			{name}
			{stale && <small> · last reported</small>}
		</span>
	);
}
function ServerCell({ player }: { player: DirectoryPlayer }) {
	const members = player.online.length ? player.online : player.stale;
	if (members.length)
		return (
			<div className="directory-servers">
				{members.slice(0, 3).map((m) => (
					<ServerBadge
						key={m.serverId}
						id={m.serverId}
						name={m.serverName}
						stale={!m.current}
					/>
				))}
				{members.length > 3 && <small>+{members.length - 3} more</small>}
			</div>
		);
	return <span className="directory-muted">No confirmed current server</span>;
}
function RecordsCell({ player }: { player: DirectoryPlayer }) {
	const records = player.memberships.filter(
		(m) => m.allowlisted || m.operator || m.banned,
	);
	if (!records.length)
		return <span className="directory-muted">No reported records</span>;
	const fresh = records.filter((m) => m.current);
	const count = fresh.length || records.length;
	return (
		<span>
			{count} {count === 1 ? "backend" : "backends"}
			{!fresh.length && <small> · last reported</small>}
			{records.some((m) => m.current && m.banned) && (
				<small className="bad"> · ban record</small>
			)}
		</span>
	);
}
function RowName({
	player,
	selected,
	onSelect,
	menu,
}: {
	player: DirectoryPlayer;
	selected: boolean;
	onSelect: SelectPlayer;
	menu: ReturnType<ReturnType<typeof useMenu>>;
}) {
	return (
		<button
			className="directory-name"
			type="button"
			aria-label={`Inspect ${player.name} (${player.id})`}
			aria-pressed={selected}
			data-tip="View player · Right-click or Shift+F10 for actions"
			onClick={() => onSelect(player)}
			onKeyDown={menu.onKeyDown}
		>
			<PlayerSkin player={player} headOnly network={!player.conflictingName} />
			<span>
				<strong>{player.name}</strong>
				<small>
					{player.conflictingName
						? "Identity ambiguity"
						: `UUID · ${player.id.slice(0, 8)}…`}
				</small>
			</span>
			<Icon name="chevron" size={15} />
		</button>
	);
}
function rowMenu(
	menu: ReturnType<typeof useMenu>,
	player: DirectoryPlayer,
	select: SelectPlayer,
	copy: (text: string, what: string) => void,
	access: AccessActions,
) {
	const target = !player.conflictingName
		? exactCurrentMembership(player, Date.now())
		: undefined;
	return menu([
		{ label: "Info", icon: "chat-info", run: () => select(player) },
		{
			label: "Copy UUID",
			icon: "copy",
			run: () => copy(player.id, "Player UUID"),
		},
		{
			label: "Copy nickname",
			icon: "copy",
			run: () => copy(player.name, "Nickname"),
		},
		...(access.network
			? [
					{
						label: "Network whitelist",
						icon: "users",
						disabled: !access.ready || !eligible(player),
						run: () => access.network?.(player),
					},
				]
			: []),
		...(access.permissions
			? [
					{
						label: `${access.permissionsName ?? "Towny"} permissions`,
						icon: "settings",
						disabled: !access.ready || !permissionReadEligible(player),
						run: () => access.permissions?.(player),
					},
				]
			: []),
		...(target
			? [
					{
						label: `Open ${target.serverName} players`,
						icon: "users",
						run: () => {
							location.hash = `#server/${target.serverId}/players`;
						},
					},
				]
			: []),
	]);
}
type ListProps = {
	rows: DirectoryPlayer[];
	selected?: string;
	complete: boolean;
	narrow: boolean;
	sort: PlayersViewState["sort"];
	descending: boolean;
	select: SelectPlayer;
	sortBy: (sort: PlayersViewState["sort"]) => void;
	resetKey: string;
	access: AccessActions;
};
const columns = 5;
function PlayerList({
	rows,
	selected,
	complete,
	narrow,
	sort,
	descending,
	select,
	sortBy,
	resetKey,
	access,
}: ListProps) {
	const menu = useMenu(),
		ops = useOperations();
	const scroller = useRef<HTMLElement>(null);
	const virtual = rows.length > 80;
	const list = useVirtualizer({
		count: rows.length,
		enabled: virtual,
		getScrollElement: () => scroller.current,
		estimateSize: () => (narrow ? 116 : 62),
		overscan: 6,
		getItemKey: (index) => rows[index]?.id ?? index,
	});
	const lastReset = useRef(resetKey),
		lastNarrow = useRef(narrow);
	useLayoutEffect(() => {
		if (lastReset.current !== resetKey) scroller.current?.scrollTo({ top: 0 });
		lastReset.current = resetKey;
	}, [resetKey]);
	useLayoutEffect(() => {
		if (lastNarrow.current !== narrow) list.measure();
		lastNarrow.current = narrow;
	}, [narrow, list]);
	const items = list.getVirtualItems();
	const first = virtual ? (items[0]?.index ?? 0) : 0,
		end = virtual ? (items.at(-1)?.index ?? 19) + 1 : rows.length;
	const before = virtual ? (items[0]?.start ?? 0) : 0,
		after = virtual
			? Math.max(0, list.getTotalSize() - (items.at(-1)?.end ?? 0))
			: 0;
	const visible = rows.slice(first, end);
	return (
		<section
			className="directory-scroll"
			ref={scroller}
			data-virtual={virtual}
			aria-label="Player directory"
			tabIndex={virtual ? 0 : undefined}
		>
			{narrow ? (
				<ul className="directory-cards" aria-label="Players">
					{before > 0 && <li style={{ height: before }} aria-hidden="true" />}
					{visible.map((player, i) => {
						const rowActions = rowMenu(menu, player, select, ops.copy, access);
						return (
							<li
								key={player.id}
								className="directory-card"
								data-selected={player.id === selected}
								onContextMenu={rowActions.onContextMenu}
								tabIndex={-1}
								data-player-id={player.id}
								data-index={first + i}
								aria-setsize={rows.length}
								aria-posinset={first + i + 1}
								ref={virtual ? list.measureElement : undefined}
							>
								<div className="directory-card-head">
									<RowName
										player={player}
										selected={player.id === selected}
										onSelect={select}
										menu={rowActions}
									/>
									<Presence player={player} complete={complete} />
									<button
										type="button"
										className="square atlas-player-actions"
										aria-label={`Actions for ${player.name} (${player.id})`}
										onClick={rowActions.onContextMenu}
										onKeyDown={rowActions.onKeyDown}
									>
										<Icon name="settings" size={15} />
									</button>
								</div>
								<div className="directory-card-details">
									<div>
										<small>Current server</small>
										<ServerCell player={player} />
									</div>
									<div>
										<small>Backend records</small>
										<RecordsCell player={player} />
									</div>
								</div>
							</li>
						);
					})}
					{after > 0 && <li style={{ height: after }} aria-hidden="true" />}
				</ul>
			) : (
				<table
					className="directory-table"
					aria-label="Players"
					aria-rowcount={rows.length + 1}
				>
					<colgroup>
						<col className="directory-col-name" />
						<col className="directory-col-server" />
						<col className="directory-col-presence" />
						<col className="directory-col-records" />
						<col className="directory-col-actions" />
					</colgroup>
					<thead>
						<tr>
							{(
								[
									["name", "Player"],
									["server", "Current server"],
									["presence", "Presence"],
								] as const
							).map(([id, label]) => (
								<th
									key={id}
									scope="col"
									aria-sort={
										sort === id
											? descending
												? "descending"
												: "ascending"
											: undefined
									}
								>
									<button type="button" onClick={() => sortBy(id)}>
										{label}
										{sort === id && (
											<span aria-hidden="true">{descending ? "↓" : "↑"}</span>
										)}
									</button>
								</th>
							))}
							<th scope="col">Backend records</th>
							<th scope="col">
								<span className="visually-hidden">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{before > 0 && (
							<tr data-spacer="true">
								<td
									colSpan={columns}
									style={{ height: before, padding: 0, border: 0 }}
								/>
							</tr>
						)}
						{visible.map((player, i) => {
							const rowActions = rowMenu(
								menu,
								player,
								select,
								ops.copy,
								access,
							);
							return (
								<tr
									key={player.id}
									data-selected={player.id === selected}
									data-player-id={player.id}
									aria-rowindex={first + i + 2}
									data-index={first + i}
									onContextMenu={rowActions.onContextMenu}
									tabIndex={-1}
									ref={virtual ? list.measureElement : undefined}
								>
									<td>
										<RowName
											player={player}
											selected={player.id === selected}
											onSelect={select}
											menu={rowActions}
										/>
									</td>
									<td>
										<ServerCell player={player} />
									</td>
									<td>
										<Presence player={player} complete={complete} />
									</td>
									<td>
										<RecordsCell player={player} />
									</td>
									<td>
										<button
											type="button"
											className="square atlas-player-actions"
											aria-label={`Actions for ${player.name} (${player.id})`}
											onClick={rowActions.onContextMenu}
											onKeyDown={rowActions.onKeyDown}
										>
											<Icon name="settings" size={15} />
										</button>
									</td>
								</tr>
							);
						})}
						{after > 0 && (
							<tr data-spacer="true">
								<td
									colSpan={columns}
									style={{ height: after, padding: 0, border: 0 }}
								/>
							</tr>
						)}
					</tbody>
				</table>
			)}
		</section>
	);
}

function IdentityEvidence({
	player,
	directory,
	detail,
	now,
}: {
	player: DirectoryPlayer;
	directory: readonly DirectoryPlayer[];
	detail: ReturnType<typeof detailFor>;
	now: number;
}) {
	const ops = useOperations(),
		[page, setPage] = useState(0);
	const entries = identityEvidence(player, directory),
		perPage = 6,
		pages = Math.max(1, Math.ceil(entries.length / perPage)),
		activePage = Math.min(page, pages - 1);
	const block = playerActionBlock(player, now);
	return (
		<section
			className="directory-inspector-section identity-evidence"
			aria-label="Identity evidence"
		>
			<div className="row identity-evidence-heading">
				<h3>Identity evidence</h3>
				<span className={"badge " + (detail ? "good" : "")}>
					{detail ? "Exact sample matched" : "Profile evidence"}
				</span>
			</div>
			<p className="directory-muted">
				Native roster sources remain distinct. A nickname is never used to join
				gameplay telemetry or identities.
			</p>
			{block && (
				<div className="identity-action-lock">
					<Icon name="lock" size={15} />
					<span>
						<strong>Player actions locked</strong>
						<small>{block}. Read-only evidence remains available.</small>
					</span>
				</div>
			)}
			<div className="identity-evidence-list">
				{entries
					.slice(activePage * perPage, (activePage + 1) * perPage)
					.map((entry) => (
						<article
							className="identity-evidence-card"
							key={entry.id}
							data-selected={entry.selected}
						>
							<div className="row">
								<strong>{entry.name}</strong>
								<span className="badge">
									{entry.selected ? "Selected UUID" : "Separate UUID"}
								</span>
							</div>
							<div className="directory-uuid">
								<code>{entry.id}</code>
								<button
									type="button"
									className="square"
									aria-label={
										"Copy UUID for " + entry.name + " (" + entry.id + ")"
									}
									onClick={() => ops.copy(entry.id, "Player UUID")}
								>
									<Icon name="copy" size={14} />
								</button>
							</div>
							{entry.names.length > 1 && (
								<small>Reported names: {entry.names.join(", ")}</small>
							)}
							{entry.memberships.map((m) => (
								<div className="identity-source" key={m.serverId}>
									<div>
										<strong>{m.serverName}</strong>
										<small>
											{m.current
												? "Native roster · " +
													(m.online ? "Online" : "Access record")
												: rosterStateLabel(m.state)}
											{m.current && m.onlineReports > 1
												? " · duplicate UUID"
												: ""}
										</small>
									</div>
									<time
										dateTime={
											m.at > 0 ? new Date(m.at).toISOString() : undefined
										}
									>
										{m.at > 0
											? new Date(m.at).toLocaleString()
											: "Not collected"}
									</time>
								</div>
							))}
						</article>
					))}
			</div>
			{pages > 1 && (
				<div className="row">
					<button
						type="button"
						className="button"
						disabled={activePage === 0}
						onClick={() => setPage(activePage - 1)}
					>
						Previous
					</button>
					<small>
						UUIDs {activePage * perPage + 1}–
						{Math.min(entries.length, (activePage + 1) * perPage)} of{" "}
						{entries.length}
					</small>
					<button
						type="button"
						className="button"
						disabled={activePage === pages - 1}
						onClick={() => setPage(activePage + 1)}
					>
						Next
					</button>
				</div>
			)}
		</section>
	);
}
function PlayerInspector({
	player,
	directory,
	complete,
	ready,
	now,
	instances,
	poll,
	access,
	close,
}: {
	player: DirectoryPlayer;
	directory: readonly DirectoryPlayer[];
	complete: boolean;
	ready: boolean;
	now: number;
	instances: readonly Instance[];
	poll: boolean;
	access: AccessActions;
	close?: () => void;
}) {
	const serverId = exactCurrentMembership(player, now)?.serverId;
	const backend = instances.find((s) => s.id === serverId);
	const enabled =
		ready &&
		backend?.software === "paper" &&
		backend.pid != null &&
		backend.capabilities.deep_metrics_adapter &&
		activeBackend(backend);
	const details = usePlayerRuntimeDetail(
		serverId,
		enabled,
		poll,
		rosterGeneration(backend),
	);
	const detail = detailFor(
		player,
		serverId,
		details.data,
		now,
		details.isError,
		ready && enabled,
	);
	return (
		<div className="player-inspector-body atlas-player-inspector-body">
			<div className="directory-profile">
				<div className="directory-profile-head">
					<PlayerSkin
						player={player}
						headOnly
						network={!player.conflictingName}
					/>
				</div>
				<div>
					<h3>{player.name}</h3>
					<Presence player={player} complete={complete} />
				</div>
			</div>
			<section
				className="atlas-player-evidence"
				aria-label="Player evidence"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard access to scrollable evidence.
				tabIndex={0}
			>
				{player.conflictingName && (
					<p className="directory-notice">
						Nickname evidence is ambiguous. Read-only gameplay may still match
						an exact fresh UUID.
					</p>
				)}
				{duplicatePresence(player) && (
					<p className="directory-notice">
						Overlapping or duplicate UUID observations prevent verification of
						an exact current location.
					</p>
				)}
				<section className="directory-inspector-section">
					<h3>Current gameplay</h3>
					<ServerCell player={player} />
					{enabled && details.isPending ? (
						<SkeletonRows label="Loading player telemetry…" rows={2} />
					) : (
						<dl className="directory-detail-grid">
							<div className="directory-coordinates">
								<dt>Identity match</dt>
								<dd>
									{detail
										? "Exact UUID · " + (backend?.name ?? serverId)
										: "Not verified"}
								</dd>
							</div>
							<div>
								<dt>World</dt>
								<dd>{detail?.player.world_folder ?? "—"}</dd>
							</div>
							<div>
								<dt>Ping</dt>
								<dd>{detail ? `${detail.player.ping_ms} ms` : "—"}</dd>
							</div>
							<div className="directory-coordinates">
								<dt>Position (X / Y / Z)</dt>
								<dd>
									{detail
										? [detail.player.x, detail.player.y, detail.player.z]
												.map((value) => value.toFixed(2))
												.join(" / ")
										: "—"}
								</dd>
							</div>
							<div className="directory-coordinates">
								<dt>Telemetry sample</dt>
								<dd>{detail ? formatAt(detail.at) : "Not collected"}</dd>
							</div>
						</dl>
					)}
					{!detail && !(enabled && details.isPending) && (
						<p className="directory-muted">
							{details.isError
								? "Player detail request unavailable."
								: "Live world, position and ping require a unique fresh roster UUID and a fresh exact sample from that Paper process."}
						</p>
					)}
				</section>
				<IdentityEvidence
					key={player.id}
					player={player}
					directory={directory}
					detail={detail}
					now={now}
				/>
				<section className="directory-inspector-section">
					<h3>Backend records</h3>
					<p className="directory-muted">
						Recorded Paper/Java permissions are not the network whitelist or a
						LuckPerms rank.
					</p>
					{player.memberships.map((member) => (
						<div key={member.serverId} className="directory-membership">
							<div className="row">
								<ServerBadge
									id={member.serverId}
									name={member.serverName}
									stale={!member.current}
								/>
								<small>{formatAt(member.at)}</small>
							</div>
							<div className="directory-membership-tags">
								{member.online && (
									<span className="badge">
										{member.current ? "Observed online" : "Previously observed"}
									</span>
								)}
								{member.allowlisted && (
									<span className="badge">Allowlist entry</span>
								)}
								{member.operator && (
									<span className="badge">Operator entry</span>
								)}
								{member.banned && <span className="badge bad">Ban entry</span>}
							</div>
							{member.current && (
								<a
									className="link"
									href={`#server/${member.serverId}/players`}
									onClick={close}
								>
									Open instance player page <Icon name="arrow" size={14} />
								</a>
							)}
						</div>
					))}
				</section>
			</section>
			<section className="directory-inspector-section atlas-player-access">
				<h3>Access integrations</h3>
				<div className="directory-readout">
					<small>Network whitelist</small>
					{access.network ? (
						<button
							type="button"
							className="button"
							disabled={!access.ready || !eligible(player)}
							onClick={() => access.network?.(player)}
						>
							View nickname access <Icon name="chevron" size={14} />
						</button>
					) : (
						<p>Not collected · Velocity access is separate</p>
					)}
				</div>
				<div className="directory-readout">
					<small>LuckPerms rank</small>
					{access.permissions ? (
						<button
							type="button"
							className="button"
							disabled={!access.ready || !permissionReadEligible(player)}
							onClick={() => access.permissions?.(player)}
						>
							View {access.permissionsName ?? "Towny"} permissions{" "}
							<Icon name="chevron" size={14} />
						</button>
					) : (
						<p>Not collected · optional permission integration disabled</p>
					)}
				</div>
			</section>
		</div>
	);
}
function SummaryTile({
	label,
	value,
	detail,
}: {
	label: string;
	value: string | number;
	detail: string;
}) {
	return (
		<div>
			<dt>{label}</dt>
			<dd>{value}</dd>
			<small>{detail}</small>
		</div>
	);
}
function directorySort(
	rows: DirectoryPlayer[],
	sort: PlayersViewState["sort"],
	descending: boolean,
	complete: boolean,
) {
	return [...rows].sort((a, b) => {
		const key = (p: DirectoryPlayer) =>
			sort === "server"
				? (p.online[0]?.serverName ?? p.stale[0]?.serverName ?? "")
				: sort === "presence"
					? presenceText(p, complete)
					: p.name;
		const compare = key(a).localeCompare(key(b), undefined, {
			sensitivity: "base",
		});
		return (
			(descending ? -compare : compare) ||
			a.name.localeCompare(b.name) ||
			a.id.localeCompare(b.id)
		);
	});
}
function emptyMessage(
	mode: DirectoryMode,
	summary: Coverage,
	filtered: boolean,
	loading: boolean,
): string {
	if (loading && !summary.known) return "Loading backend roster…";
	if (filtered) return "No matching players in the reported records.";
	if (mode === "records")
		return summary.reporting
			? "No backend access records reported."
			: "Backend access records are unavailable.";
	return summary.complete
		? "No Java players online."
		: summary.known
			? "No current players observed in reporting backends. Other coverage is incomplete."
			: "No current roster available.";
}

export function Players({
	instances,
	enabled,
	ready,
	connecting,
	privatePilot,
	view,
	change,
	requestedPlayer,
	requestHandled,
}: DirectoryProps) {
	const capabilities = useAccessQuery(
		AccessCapabilities,
		"/api/access/capabilities",
		enabled && ready,
	);
	const [accessDialog, setAccessDialog] = useState<
		| { kind: "network"; name?: string; playerId?: string }
		| { kind: "permissions"; player: DirectoryPlayer }
		| null
	>(null);
	const accessConfig = capabilities.isError ? undefined : capabilities.data;
	const whitelistServer = instances.find(
		(s) =>
			s.id === accessConfig?.whitelist_instance_id && s.software === "velocity",
	);
	const permissionServer = instances.find(
		(s) =>
			s.id === accessConfig?.permissions_instance_id &&
			s.software === "paper" &&
			s.edition === "java",
	);
	const access: AccessActions = {
		ready: enabled && ready && !capabilities.isFetching,
		network: whitelistServer
			? (player) => {
					if (!player || eligible(player))
						setAccessDialog({
							kind: "network",
							name: player?.name,
							playerId: player?.id,
						});
				}
			: undefined,
		permissions: permissionServer
			? (player) => {
					if (permissionReadEligible(player))
						setAccessDialog({ kind: "permissions", player });
				}
			: undefined,
		permissionsName: permissionServer?.name,
	};
	const prefs = usePrefs();
	const poll = prefs.cadence !== "paused";
	const backends = useMemo(() => javaBackends(instances), [instances]);
	const queries = useRosterQueries(
		backends.map((s) => ({
			id: s.id,
			enabled: enabled && ready && activeBackend(s),
			generation: rosterGeneration(s),
		})),
		poll,
	);
	const lastGood = useRef(new Map<string, LastGood>());
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => {
			if (!document.hidden) setNow(Date.now());
		}, 2000);
		return () => window.clearInterval(timer);
	}, []);
	useEffect(() => {
		const ids = new Set(backends.map((s) => s.id));
		for (const key of lastGood.current.keys())
			if (!ids.has(key)) lastGood.current.delete(key);
		for (const [i, backend] of backends.entries()) {
			const query = queries[i];
			if (query?.data?.connected && !query.isError && query.dataUpdatedAt > 0)
				lastGood.current.set(backend.id, {
					data: query.data,
					at: query.dataUpdatedAt,
				});
		}
	}, [backends, queries]);
	const reports = backends.map((server, index) =>
		observation(
			server,
			queries[index],
			lastGood.current.get(server.id),
			now,
			ready && enabled,
		),
	);
	const directory = buildDirectory(reports);
	const summary = coverage(reports, directory);
	const permissionTarget =
		accessDialog?.kind === "permissions"
			? directory.find((p) => p.id === accessDialog.player.id)
			: undefined;
	const networkTarget =
		accessDialog?.kind === "network" && accessDialog.playerId
			? directory.find((p) => p.id === accessDialog.playerId)
			: undefined;
	const blockedNicknames = blockedNicknameActions(directory, now);
	const effectiveServer = backends.some((s) => s.id === view.serverId)
		? view.serverId
		: "all";
	const visible = directorySort(
		filterDirectory(directory, view.mode, effectiveServer, view.search),
		view.sort,
		view.descending,
		summary.complete,
	);
	const selected =
		visible.find((p) => p.id === view.selected) ??
		(view.selected ? undefined : visible[0]);
	const [drawer, setDrawer] = useState(false),
		[width, setWidth] = useState(0);
	const root = useRef<HTMLDivElement>(null),
		headingRef = useRef<HTMLHeadingElement>(null);
	const returnId = useRef<string | undefined>(undefined),
		focusDetail = useRef(false),
		restoreFocus = useRef(false);
	const closeDetail = useCallback(() => {
		restoreFocus.current = true;
		setDrawer(false);
	}, []);
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const update = () => {
			setWidth(el.clientWidth);
			if (el.clientWidth > 1000) setDrawer(false);
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	const narrow = width > 0 && width < 768,
		inline = width > 1000;
	const detailOpen = drawer && !inline && !!selected;
	// Chat hands off only an observed exact UUID. Wait for a directory row;
	// never synthesize identity or auto-select a different player on failure.
	useEffect(() => {
		if (
			!requestedPlayer ||
			width === 0 ||
			!selected ||
			selected.id !== requestedPlayer.id
		)
			return;
		if (!inline) {
			returnId.current = selected.id;
			focusDetail.current = true;
			setDrawer(true);
		}
		requestHandled?.();
	}, [requestedPlayer, width, selected, inline, requestHandled]);
	useEffect(() => {
		if (drawer && !selected) closeDetail();
	}, [drawer, selected, closeDetail]);
	useLayoutEffect(() => {
		if (detailOpen && focusDetail.current) {
			focusDetail.current = false;
			headingRef.current?.focus();
		} else if (!detailOpen && restoreFocus.current) {
			restoreFocus.current = false;
			const id = returnId.current;
			returnId.current = undefined;
			const row = Array.from(
				root.current?.querySelectorAll<HTMLElement>("[data-player-id]") ?? [],
			).find((e) => e.dataset.playerId === id);
			(
				row?.querySelector<HTMLElement>(".directory-name") ??
				root.current?.querySelector<HTMLElement>(
					'[aria-label="Search players"]',
				)
			)?.focus({ preventScroll: true });
		}
	}, [detailOpen]);
	useEffect(() => {
		if (!detailOpen) return;
		const key = (e: KeyboardEvent) => {
			if (
				e.key !== "Escape" ||
				e.defaultPrevented ||
				document.querySelector('dialog[open], [role="menu"]') ||
				!(e.target instanceof HTMLElement) ||
				!root.current?.contains(e.target)
			)
				return;
			e.preventDefault();
			closeDetail();
		};
		document.addEventListener("keydown", key);
		return () => document.removeEventListener("keydown", key);
	}, [detailOpen, closeDetail]);
	const loading =
		(enabled && connecting) || reports.some((o) => o.state === "loading");
	const records = directory.filter((p) =>
		p.memberships.some(
			(m) => m.current && (m.allowlisted || m.operator || m.banned),
		),
	).length;
	function patch(next: Partial<PlayersViewState>) {
		if (requestedPlayer) requestHandled?.();
		change({ ...view, ...next });
	}
	function select(player: DirectoryPlayer) {
		patch({ selected: player.id });
		if (!inline) {
			returnId.current = player.id;
			focusDetail.current = true;
			setDrawer(true);
		}
	}
	function sortBy(sort: PlayersViewState["sort"]) {
		patch({ sort, descending: sort === view.sort ? !view.descending : false });
	}
	function refresh() {
		if (ready && enabled) void capabilities.refetch();
		for (const [i, s] of backends.entries())
			if (ready && enabled && activeBackend(s)) void queries[i]?.refetch();
	}
	const activeFilter = effectiveServer !== "all" || !!view.search.trim();
	return (
		<div
			className="players-workspace atlas-players"
			ref={root}
			data-detail-open={detailOpen}
		>
			<PageHeader
				title="Players"
				subtitle="Java network · live player directory"
			>
				<span className="live">
					<i
						className={`dot ${ready && summary.complete && summary.reporting ? "good" : !ready || !summary.complete ? "warn" : ""}`}
					/>
					{!enabled
						? "Live data required"
						: !ready
							? connecting
								? "Connecting"
								: directory.length
									? "Last reported data"
									: "Connection unavailable"
							: !poll
								? "Polling paused"
								: summary.complete
									? summary.reporting
										? "Roster reporting"
										: "All backends stopped"
									: "Partial coverage"}
				</span>
				{access.network && (
					<button
						className="button"
						type="button"
						disabled={!access.ready}
						onClick={() => access.network?.()}
					>
						<Icon name="users" size={15} /> Network whitelist
					</button>
				)}
				<button
					type="button"
					className="button"
					disabled={
						!ready ||
						!enabled ||
						!backends.some(activeBackend) ||
						queries.some((q) => q.isFetching)
					}
					onClick={refresh}
				>
					<Icon name="restart" size={15} /> Refresh
				</button>
			</PageHeader>
			{requestedPlayer && !selected && (
				<div className="directory-handoff panel">
					<output>
						<strong>
							{loading
								? `Looking for ${requestedPlayer.name}…`
								: `${requestedPlayer.name} is not currently in the reported directory`}
						</strong>
						<small>
							Only a matching observed UUID can open the player inspector. The
							player may have disconnected or moved during the transition.
						</small>
					</output>
					<button
						className="button"
						type="button"
						onClick={() => patch({ selected: undefined })}
					>
						Dismiss
					</button>
				</div>
			)}
			<dl className="panel directory-summary" aria-label="Player coverage">
				<SummaryTile
					label={
						summary.complete ? "Java players online" : "Observed Java players"
					}
					value={summary.known ? summary.online : "—"}
					detail={
						summary.complete
							? "Unique UUIDs · all Java backends accounted for"
							: `${summary.reporting}/${summary.total} backends reporting`
					}
				/>
				<SummaryTile
					label="Roster coverage"
					value={`${summary.reporting}/${summary.total}`}
					detail={
						summary.stopped
							? `${summary.stopped} stopped · not counted as reporting`
							: "Native Java management protocol"
					}
				/>
				<SummaryTile
					label="Backend access records"
					value={summary.reporting ? records : "—"}
					detail="Observed unique UUIDs · not network whitelist"
				/>
				<SummaryTile
					label="Ambiguous presence"
					value={summary.reporting ? summary.ambiguous : "—"}
					detail="Overlapping or duplicate UUID observations"
				/>
			</dl>
			<section
				className="directory-coverage panel"
				aria-label="Java backend roster availability"
			>
				<div className="row">
					<h2>Servers</h2>
					<small>
						Velocity proxy excluded
						{privatePilot || instances.some((s) => s.edition === "bedrock")
							? " · Bedrock roster not collected"
							: ""}
					</small>
				</div>
				<div className="directory-server-filters">
					<button
						type="button"
						aria-pressed={effectiveServer === "all"}
						className="directory-server-filter"
						onClick={() => patch({ serverId: "all", selected: undefined })}
					>
						<strong>All Java backends</strong>
						<small>{summary.total} backends</small>
					</button>
					{reports.map((report) => (
						<button
							key={report.server.id}
							type="button"
							className="directory-server-filter"
							style={tone(roleFor(report.server.id))}
							aria-pressed={effectiveServer === report.server.id}
							onClick={() =>
								patch({ serverId: report.server.id, selected: undefined })
							}
						>
							<strong>
								<i className="dot" />
								{report.server.name}
							</strong>
							<small>
								{report.state === "current"
									? `${new Set(report.roster?.online.map((p) => p.id) ?? []).size} online`
									: rosterStateLabel(report.state)}
							</small>
						</button>
					))}
				</div>
				{!backends.length && (
					<p>No Java game backends available for roster collection.</p>
				)}
			</section>
			<div className="directory-split" data-inline={inline}>
				{detailOpen && (
					<div className="atlas-player-back">
						<button type="button" className="button" onClick={closeDetail}>
							<Icon name="back" size={16} /> Back to players
						</button>
						<small>Exact UUID inspection</small>
					</div>
				)}
				<section
					className="panel directory-list"
					hidden={detailOpen}
					aria-label="Player roster"
				>
					<header className="atlas-player-list-heading">
						<div>
							<h2>Player roster</h2>
							<small>
								{visible.length} reported{" "}
								{visible.length === 1 ? "identity" : "identities"}
							</small>
						</div>
						<span>
							{view.mode === "online" ? "Observed presence" : "Backend records"}
						</span>
					</header>
					<header className="directory-toolbar">
						<SegmentedControl
							label="Player view"
							value={view.mode}
							options={[
								["online", "Online"],
								["records", "Access records"],
							]}
							change={(mode) => patch({ mode, selected: undefined })}
						/>
						<label className="field">
							<Icon name="search" size={17} />
							<input
								type="search"
								aria-label="Search players"
								placeholder="Search name, UUID or server…"
								value={view.search}
								onChange={(event) =>
									patch({ search: event.target.value, selected: undefined })
								}
							/>
						</label>
						{narrow && (
							<Picker
								label="Sort players"
								value={view.sort}
								items={[
									["name", "Name"],
									["server", "Server"],
									["presence", "Presence"],
								]}
								change={(value) =>
									patch({
										sort:
											value === "server" || value === "presence"
												? value
												: "name",
										descending: false,
									})
								}
							/>
						)}
						{narrow && (
							<button
								type="button"
								className="square"
								aria-label={
									view.descending ? "Sort ascending" : "Sort descending"
								}
								onClick={() => patch({ descending: !view.descending })}
							>
								{view.descending ? "↓" : "↑"}
							</button>
						)}
					</header>
					<div className="directory-list-note">
						<small>
							{view.mode === "records"
								? "Backend allowlist, operator and ban entries. Central Velocity access is not verified here."
								: "Fresh online players and explicitly labeled last-reported observations."}
						</small>
						<small>{visible.length} shown</small>
					</div>
					{visible.length ? (
						<PlayerList
							rows={visible}
							selected={selected?.id}
							complete={summary.complete}
							narrow={narrow}
							sort={view.sort}
							descending={view.descending}
							select={select}
							sortBy={sortBy}
							access={access}
							resetKey={`${view.mode}|${effectiveServer}|${view.search}|${view.sort}|${view.descending}`}
						/>
					) : loading && !summary.known && !activeFilter ? (
						<div className="directory-empty">
							<SkeletonRows
								label={
									connecting
										? "Connecting to live player rosters…"
										: "Loading Java player rosters…"
								}
								rows={4}
							/>
						</div>
					) : (
						<div className="directory-empty">
							<Icon name={activeFilter ? "search" : "users"} size={25} />
							<h3>{emptyMessage(view.mode, summary, activeFilter, loading)}</h3>
							{activeFilter ? (
								<button
									className="link"
									type="button"
									onClick={() =>
										patch({ serverId: "all", search: "", selected: undefined })
									}
								>
									Clear filters
								</button>
							) : (
								!summary.complete &&
								ready &&
								enabled && (
									<button type="button" className="link" onClick={refresh}>
										Refresh roster
									</button>
								)
							)}
						</div>
					)}
				</section>
				{(inline || detailOpen) && (
					<aside
						className="panel directory-inspector"
						aria-label="Player inspector"
					>
						<div className="atlas-player-inspector-heading">
							<h2 ref={headingRef} tabIndex={-1}>
								Player inspector
							</h2>
							<small>Identity evidence</small>
						</div>
						{selected ? (
							<PlayerInspector
								player={selected}
								directory={directory}
								complete={summary.complete}
								instances={instances}
								now={now}
								ready={ready && enabled}
								poll={poll}
								access={access}
							/>
						) : (
							<p className="directory-muted">
								Select a player to inspect current information and backend
								records.
							</p>
						)}
					</aside>
				)}
			</div>
			{accessDialog?.kind === "network" && whitelistServer && (
				<NetworkAccess
					ready={
						enabled &&
						ready &&
						(!accessDialog.playerId ||
							(!!networkTarget &&
								eligible(networkTarget) &&
								networkTarget.name === accessDialog.name))
					}
					blockedNicknames={blockedNicknames}
					instanceId={whitelistServer.id}
					initialName={accessDialog.name}
					dismiss={() => setAccessDialog(null)}
				/>
			)}
			{accessDialog?.kind === "permissions" && permissionServer && (
				<PlayerPermissions
					key={accessDialog.player.id}
					ready={
						enabled &&
						ready &&
						!!permissionTarget &&
						permissionReadEligible(permissionTarget)
					}
					player={permissionTarget ?? accessDialog.player}
					instanceId={permissionServer.id}
					instanceName={permissionServer.name}
					dismiss={() => setAccessDialog(null)}
				/>
			)}
			<p className="directory-footer">
				The directory reports observed identities. Optional network access and
				LuckPerms ranks are separate from native backend operations.{" "}
				{capabilities.isError
					? "Access capabilities could not be checked."
					: !whitelistServer && !permissionServer
						? "Access integrations are disabled."
						: ""}
			</p>
		</div>
	);
}
