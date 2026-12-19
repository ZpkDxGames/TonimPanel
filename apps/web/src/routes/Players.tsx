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
import { ManageSearch, ManageSelect } from "../components/ManagementControls";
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
					<GameRules base={base} />
				</ManagementPanel>
			</div>
			{pending && (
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
								{actionDescriptions[pending.action]} Review the player identity
								before confirming.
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
			)}
		</ManagementWorkspace>
	);
}
function GameRules({ base }: { base: string }) {
	const rules = useQuery({
		queryKey: [base, "rules"],
		queryFn: async () => Rules.parse(await request(`${base}/gamerules`)),
		refetchInterval: 3000,
	});
	const [key, choose] = useState(""),
		[busy, lock] = useState(false),
		[message, report] = useState("");
	const current =
		rules.data?.rules.find((r) => r.key === key) ?? rules.data?.rules[0];
	return (
		<details>
			<summary>Gamerules</summary>
			{!current || rules.isError ? (
				<p>Rules unavailable</p>
			) : (
				<form
					className="tools"
					onSubmit={async (e) => {
						e.preventDefault();
						if (busy || location.pathname !== `${base.slice(4)}/players`)
							return;
						const value = new FormData(e.currentTarget).get("value");
						lock(true);
						try {
							await request(`${base}/gamerules`, {
								method: "PATCH",
								headers: { "Content-Type": "application/json" },
								body: JSON.stringify({ key: current.key, value }),
							});
							report("Rule update accepted");
							await rules.refetch();
						} catch {
							report("Update failed. Check the value and connection.");
						} finally {
							lock(false);
						}
					}}
				>
					<label htmlFor="rule-key">
						Rule
						<ManageSelect
							id="rule-key"
							value={current.key}
							onValue={(value) => {
								choose(value);
								report("");
							}}
						>
							{rules.data?.rules.map((r) => (
								<option key={r.key}>{r.key}</option>
							))}
						</ManageSelect>
					</label>
					<label htmlFor="rule-value" key={current.key + current.value}>
						Value
						{current.type === "boolean" ? (
							<ManageSelect
								id="rule-value"
								name="value"
								defaultValue={current.value}
							>
								<option>true</option>
								<option>false</option>
							</ManageSelect>
						) : (
							<input
								id="rule-value"
								name="value"
								required
								type="number"
								defaultValue={current.value}
							/>
						)}
					</label>
					<button type="submit" className="manage-primary" disabled={busy}>
						Update rule
					</button>
					<output>{message}</output>
				</form>
			)}
		</details>
	);
}
