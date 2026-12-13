import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef, useState } from "react";
import { request } from "../api/request";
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
			<section className="server">
				<h2>Players · Not connected</h2>
				<p>
					Management protocol disabled or unavailable. Check the server version
					and running state.
				</p>
			</section>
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
	const scroll = useRef<HTMLDivElement>(null),
		dialog = useRef<HTMLDialogElement>(null),
		cancel = useRef<HTMLButtonElement>(null);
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
	useEffect(() => {
		if (pending) {
			dialog.current?.showModal();
			cancel.current?.focus();
		}
	}, [pending]);
	const member = (list: User[]) => list.some((p) => p.id === selected?.id);
	const options: Op[] = [];
	if (selected) {
		if (member(data.online)) options.push("kick");
		options.push(
			member(data.bans) ? "unban" : "ban",
			member(data.operators) ? "deop" : "op",
			member(data.allowlist) ? "allowlist_remove" : "allowlist_add",
		);
	}
	async function apply(t: Target) {
		if (busy) return;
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
			dialog.current?.close();
			confirm(undefined);
			lock(false);
		}
	}
	return (
		<section className="server">
			<h2>Players</h2>
			<div className="tools">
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
						{groups[k]} · {data[k].length}
					</button>
				))}
			</div>
			<input
				type="search"
				placeholder="Search name or UUID"
				aria-label="Search players"
				value={query}
				onChange={(e) => {
					search(e.target.value);
					select(undefined);
					scroll.current?.scrollTo(0, 0);
				}}
			/>
			{message && <output>{message}</output>}
			{undo && (
				<button type="button" onClick={() => confirm(undo)}>
					Undo · {labels[undo.action]} {undo.player.name}
				</button>
			)}
			{selected && (
				<div ref={actions} className="tools">
					<strong>{selected.name}</strong>
					{options.map((action) => (
						<button
							type="button"
							key={action}
							onClick={() => confirm({ action, player: selected })}
						>
							{labels[action]}
						</button>
					))}
				</div>
			)}
			<div ref={scroll} style={{ maxHeight: "42vh", overflow: "auto" }}>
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
								<th>Operations</th>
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
										style={{ position: "absolute", top: v.start, height: 72 }}
									>
										<td>
											<strong>{p.name}</strong>
											<br />
											<small>{p.id}</small>
										</td>
										<td>
											<button
												type="button"
												aria-label={`Actions for ${p.name}`}
												aria-expanded={selected?.id === p.id}
												onClick={() =>
													select(selected?.id === p.id ? undefined : p)
												}
											>
												Actions
											</button>
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				)}
			</div>
			<dialog
				ref={dialog}
				aria-labelledby="op-title"
				onCancel={(e) => {
					if (busy) e.preventDefault();
					else confirm(undefined);
				}}
			>
				<h2 id="op-title">
					{pending && labels[pending.action]} {pending?.player.name}?
				</h2>
				<p>{pending?.player.id}</p>
				<button
					type="button"
					ref={cancel}
					disabled={busy}
					onClick={() => {
						dialog.current?.close();
						confirm(undefined);
					}}
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={busy}
					onClick={() => pending && apply(pending)}
				>
					{pending && labels[pending.action]}
				</button>
			</dialog>
			<GameRules base={base} />
		</section>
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
						if (busy) return;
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
					<label>
						Rule
						<select
							value={current.key}
							onChange={(e) => {
								choose(e.target.value);
								report("");
							}}
						>
							{rules.data?.rules.map((r) => (
								<option key={r.key}>{r.key}</option>
							))}
						</select>
					</label>
					<label htmlFor="rule-value" key={current.key + current.value}>
						Value
						{current.type === "boolean" ? (
							<select id="rule-value" name="value" defaultValue={current.value}>
								<option>true</option>
								<option>false</option>
							</select>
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
					<button type="submit" disabled={busy}>
						Update rule
					</button>
					<output>{message}</output>
				</form>
			)}
		</details>
	);
}
