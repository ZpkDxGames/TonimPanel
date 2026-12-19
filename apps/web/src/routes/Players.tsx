import { useNotify } from "../components/Notifications";
import {
	Card,
	Switch,
	NumberStepper,
	Banner,
	Button,
	Skeleton,
	EmptyState,
} from "../ui";
import { CopyValue } from "../components/CopyValue";
import { ConfirmDialog } from "../components/primitives/Modal";
import { PopupMenu } from "../components/primitives/PopupMenu";
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
	ListFilter,
	ShieldAlert,
	ShieldCheck,
	ShieldMinus,
	ShieldPlus,
	UserCheck,
	UserMinus,
	UserPlus,
	UserRound,
	Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { request } from "../api/request";
import { ManageSearch } from "../components/ManagementControls";
import {
	ManagementPanel,
	ManagementWorkspace,
} from "../components/ManagementWorkspace";
import { type Action, type Player, type Roster, Rules } from "../contracts";

type User = ReturnType<typeof Player.parse>;
type Op = ReturnType<typeof Action.parse>["action"];
type Target = { player: User; action: Op };
const labels = {
	kick: "Kick",
	ban: "Ban",
	unban: "Unban",
	op: "Op",
	deop: "Deop",
	allowlist_add: "Add to allowlist",
	allowlist_remove: "Remove from allowlist",
};
const actionDescriptions: Record<Op, string> = {
	kick: "Disconnect this player from the current server.",
	ban: "Prevent this player from joining the server.",
	unban: "Remove this player’s ban.",
	op: "Grant this player operator permissions.",
	deop: "Remove this player’s operator permissions.",
	allowlist_add: "Permit this player to join when the allowlist is enforced.",
	allowlist_remove: "Remove this player from the allowlist.",
};
const actionIcons = {
	kick: UserMinus,
	ban: ShieldAlert,
	unban: UserCheck,
	op: ShieldPlus,
	deop: ShieldMinus,
	allowlist_add: UserPlus,
	allowlist_remove: UserMinus,
};
const groups = {
	online: "Online players",
	allowlist: "Allowlist",
	operators: "Operators",
	bans: "Bans",
};
const inverse: Partial<Record<Op, Op>> = {
	ban: "unban",
	allowlist_remove: "allowlist_add",
	allowlist_add: "allowlist_remove",
	op: "deop",
};
export default function Players({
	base,
	data,
	refresh,
}: {
	base: string;
	data: ReturnType<typeof Roster.parse> | undefined;
	refresh: () => void;
}) {
	if (!data?.connected)
		return (
			<ManagementWorkspace
				title="Players · Not connected"
				description="Player management requires the native protocol."
				Icon={Users}
			>
				<ManagementPanel title="Connection unavailable" Icon={ShieldCheck}>
					<p>
						Management protocol disabled or unavailable. Check the server
						version and running state.
					</p>
					<button type="button" onClick={refresh}>
						Refresh players
					</button>
				</ManagementPanel>
			</ManagementWorkspace>
		);
	return <Connected base={base} data={data} refresh={refresh} />;
}
function Connected({
	base,
	data,
	refresh,
}: {
	base: string;
	data: ReturnType<typeof Roster.parse>;
	refresh: () => void;
}) {
	const [group, choose] = useState<keyof typeof groups>("online"),
		[query, search] = useState(""),
		[selected, select] = useState<User>(),
		[pending, confirm] = useState<Target>(),
		[undo, offer] = useState<Target>(),
		[message, notify] = useState(""),
		[busy, lock] = useState(false);
	const actions = useRef<HTMLDivElement>(null);
	const inline = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (pending && inline.current) {
			inline.current.scrollIntoView({ block: "nearest" });
			inline.current.querySelector("button")?.focus();
		}
	}, [pending]);
	useEffect(() => {
		if (selected) actions.current?.querySelector("button")?.focus();
	}, [selected]);
	const scroll = useRef<HTMLDivElement>(null);
	const rows = data[group].filter(
		(p) =>
			p.name.toLowerCase().includes(query.toLowerCase()) ||
			p.id.includes(query),
	);
	const virtual = useVirtualizer({
		count: rows.length,
		getScrollElement: () => scroll.current,
		estimateSize: () => 72,
		overscan: 4,
		getItemKey: (i) => rows[i]?.id ?? i,
	});
	function rowOptions(player: User): Op[] {
		const member = (list: User[]) => list.some((p) => p.id === player.id);
		const options: Op[] = [];
		if (member(data.online)) options.push("kick");
		options.push(
			member(data.bans) ? "unban" : "ban",
			member(data.operators) ? "deop" : "op",
			member(data.allowlist) ? "allowlist_remove" : "allowlist_add",
		);
		return options;
	}
	const options = selected ? rowOptions(selected) : [];
	async function apply(t: Target) {
		if (busy || location.pathname !== `${base.slice(4)}/players`) return;
		lock(true);
		notify("");
		try {
			await request(`${base}/players/action`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ ...t, confirm: true }),
			});
			const next = inverse[t.action];
			offer(next ? { player: t.player, action: next } : undefined);
			notify(`${labels[t.action]} accepted for ${t.player.name}`);
			select(undefined);
			refresh();
		} catch {
			notify("Request failed. Check current server state before retrying.");
		} finally {
			confirm(undefined);
			lock(false);
		}
	}
	return (
		<ManagementWorkspace
			title="Players"
			description="Manage access, permissions and moderation."
			Icon={Users}
			summary={
				<>
					<span>
						<strong>{data.online.length}</strong> online
					</span>
					<span>Management protocol connected</span>
				</>
			}
		>
			<div className="manage-grid tp-player-layout">
				<ManagementPanel
					title="Player directory"
					description="Select a list, then search by name or UUID."
					Icon={ListFilter}
				>
					<div className="manage-tabs">
						{(Object.keys(groups) as (keyof typeof groups)[]).map((k) => (
							<button
								type="button"
								key={k}
								aria-pressed={group === k}
								onClick={() => {
									choose(k);
									select(undefined);
									search("");
									scroll.current?.scrollTo(0, 0);
								}}
							>
								<span>{groups[k]}</span> <strong>{data[k].length}</strong>
							</button>
						))}
					</div>
					<ManageSearch
						placeholder="Search name or UUID"
						label="Search players"
						value={query}
						onValue={(value) => {
							search(value);
							select(undefined);
							scroll.current?.scrollTo(0, 0);
						}}
					/>
					<div ref={scroll} className="manage-scroll">
						{!rows.length ? (
							<p>{query ? "No matching players" : "No entries in this list"}</p>
						) : (
							<table
								className="roster"
								aria-label={groups[group]}
								aria-rowcount={rows.length + 1}
							>
								<thead>
									<tr>
										<th>Player / UUID</th>
										<th>Actions</th>
									</tr>
								</thead>
								<tbody
									style={{
										display: "block",
										height: virtual.getTotalSize(),
										position: "relative",
									}}
								>
									{virtual.getVirtualItems().map((v) => {
										const p = rows[v.index];
										if (!p) return null;
										return (
											<tr
												key={p.id}
												aria-rowindex={v.index + 2}
												style={{
													position: "absolute",
													top: v.start,
													height: 72,
												}}
											>
												<td>
													<span className="tp-player-identity">
														<span
															className="tp-player-avatar"
															aria-hidden="true"
														>
															{p.name.slice(0, 2).toUpperCase()}
														</span>
														<span className="tp-player-text">
															<strong>{p.name}</strong>
															<small title={p.id}>{p.id}</small>
														</span>
													</span>
													<span className="tp-player-tags">
														<small>{base.split("/").at(-1)}</small>
														{data.online.some((i) => i.id === p.id) && (
															<small data-tone="ok">Online</small>
														)}
														{data.operators.some((i) => i.id === p.id) && (
															<small data-tone="warn">Operator</small>
														)}
														{data.bans.some((i) => i.id === p.id) && (
															<small data-tone="crit">Banned</small>
														)}
														{data.allowlist.some((i) => i.id === p.id) && (
															<small>Allowlisted</small>
														)}
													</span>
												</td>
												<td>
													<PopupMenu
														accessibleLabel={`Actions for ${p.name}`}
														disabled={busy}
														items={[
															{
																label: "Review player",
																action: () => select(p),
															},
															...rowOptions(p).map((action) => {
																const Icon = actionIcons[action];
																return {
																	label: labels[action],
																	icon: <Icon size={16} aria-hidden="true" />,
																	danger: [
																		"kick",
																		"ban",
																		"deop",
																		"allowlist_remove",
																	].includes(action),
																	action: () => confirm({ action, player: p }),
																};
															}),
														]}
													/>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						)}
					</div>
				</ManagementPanel>
				<ManagementPanel
					title="Player actions"
					description="Select a player to see available actions."
					Icon={UserRound}
				>
					{!selected && <p className="manage-note">No player selected.</p>}
					{message && <output>{message}</output>}
					{undo && (
						<button type="button" onClick={() => confirm(undo)}>
							Undo · {labels[undo.action]} {undo.player.name}
						</button>
					)}
					{selected && (
						<div ref={actions} className="manage-actions">
							<strong>{selected.name}</strong>
							{options.map((action) => {
								const Icon = actionIcons[action];
								return (
									<button
										type="button"
										key={action}
										className={
											["kick", "ban", "deop", "allowlist_remove"].includes(
												action,
											)
												? "manage-danger"
												: ""
										}
										onClick={() => confirm({ action, player: selected })}
									>
										<Icon size={16} aria-hidden="true" /> {labels[action]}
									</button>
								);
							})}
						</div>
					)}
				</ManagementPanel>
			</div>
			{pending && (pending.action === "kick" || pending.action === "ban") ? (
				<div ref={inline} className="player-confirm" role="alert">
					<strong>
						{labels[pending.action]} {pending.player.name} on{" "}
						{base.split("/").at(-1)}?
					</strong>
					<Button disabled={busy} onClick={() => confirm(undefined)}>
						Cancel
					</Button>
					<Button
						variant="danger"
						loading={busy}
						onClick={() => apply(pending)}
					>
						Confirm {labels[pending.action].toLowerCase()}
					</Button>
				</div>
			) : (
				pending && (
					<ConfirmDialog
						title={`${labels[pending.action]} ${pending.player.name}?`}
						description={`Server · ${base.split("/").at(-1)} · ${actionDescriptions[pending.action]}`}
						danger={["kick", "ban", "deop", "allowlist_remove"].includes(
							pending.action,
						)}
						busy={busy}
						close={() => confirm(undefined)}
						action={
							<button
								type="button"
								disabled={busy}
								onClick={() => apply(pending)}
							>
								{busy ? "Applying…" : labels[pending.action]}
							</button>
						}
					>
						{["kick", "ban", "deop", "allowlist_remove"].includes(
							pending.action,
						) && (
							<div className="manage-risk">
								<ShieldAlert size={18} />
								<p>
									{actionDescriptions[pending.action]} Review the player
									identity before confirming.
								</p>
							</div>
						)}
						<div className="mg-target-card">
							<UserRound size={24} aria-hidden="true" />
							<div>
								<small>Selected player</small>
								<strong>{pending.player.name}</strong>
								<CopyValue label="player UUID" value={pending.player.id} />
							</div>
						</div>
					</ConfirmDialog>
				)
			)}
		</ManagementWorkspace>
	);
}
export function GameRules({ base }: { base: string }) {
	const rules = useQuery({
		queryKey: [base, "rules"],
		queryFn: async () => Rules.parse(await request(`${base}/gamerules`)),
		refetchInterval: 3000,
	});

	const notify = useNotify();
	const [draft, edit] = useState<Record<string, string>>({});
	const [saving, lock] = useState("");
	const [category, choose] = useState("All");
	const [term, search] = useState("");
	const list = rules.data?.rules ?? [];
	function group(key: string) {
		return /mob|spawn|entity|creeper/i.test(key)
			? "Entities"
			: /player|inventory|damage|death|sleep/i.test(key)
				? "Players"
				: /time|tick|weather|fire|daylight/i.test(key)
					? "World"
					: "Other";
	}
	function change(key: string, value?: string) {
		edit((old) => {
			const next = { ...old };
			if (value === undefined) delete next[key];
			else next[key] = value;
			return next;
		});
	}
	async function apply(key: string, value: string) {
		if (
			saving ||
			!rules.data?.connected ||
			location.pathname !== `${base.slice(4)}/gamerules`
		)
			return;
		lock(key);
		change(key, value);
		try {
			await request(`${base}/gamerules`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ key, value }),
			});
			notify({ title: key, detail: "Rule update accepted", tone: "success" });
			await rules.refetch();
		} catch {
			notify({
				title: key,
				detail:
					"Update failed. Previous value restored. Check the server and retry.",
				tone: "error",
			});
		} finally {
			change(key);
			lock("");
		}
	}
	const filtered = list.filter(
		(r) =>
			(category === "All" || category === group(r.key)) &&
			r.key.toLowerCase().includes(term.toLowerCase()),
	);
	if (rules.isPending) return <Skeleton />;
	if (rules.isError || !rules.data?.connected)
		return (
			<Banner
				detail="Requires a running backend and a connected management protocol."
				retry={() => rules.refetch()}
			>
				Rules unavailable
			</Banner>
		);
	return (
		<Card>
			<div className="rule-head">
				<h2>Gamerules</h2>
				<select
					className="ui-field"
					aria-label="Rule category"
					value={category}
					onChange={(e) => choose(e.target.value)}
				>
					{["All", "World", "Entities", "Players", "Other"].map((c) => (
						<option key={c}>{c}</option>
					))}
				</select>
				<input
					className="ui-field"
					aria-label="Search gamerules"
					placeholder="Find a rule"
					value={term}
					onChange={(e) => search(e.target.value)}
				/>
			</div>
			{!filtered.length && <EmptyState>No matching gamerules.</EmptyState>}
			{filtered.map(({ key, value, type }) => {
				const current = draft[key] ?? value;
				return (
					<div className="rule-row" key={key}>
						<div>
							<strong>{key}</strong>
							<small>
								{group(key)}{" "}
								{saving === key
									? "· Saving…"
									: current !== value
										? "· Modified"
										: ""}
							</small>
						</div>
						{type === "boolean" ? (
							<label htmlFor={key}>
								<Switch
									id={key}
									aria-label={key}
									disabled={!!saving}
									checked={current === "true"}
									onChange={(e) => apply(key, String(e.target.checked))}
								/>
								{current === "true" ? "On" : "Off"}
							</label>
						) : (
							<form
								onSubmit={(e) => {
									e.preventDefault();
									void apply(key, current);
								}}
							>
								<NumberStepper
									disabled={!!saving}
									label={key}
									min={-2147483648}
									max={2147483647}
									unit=""
									value={current}
									onValue={(v) => change(key, v)}
								/>
								<Button type="submit" disabled={!!saving || current === value}>
									Apply
								</Button>
							</form>
						)}
					</div>
				);
			})}
		</Card>
	);
}
