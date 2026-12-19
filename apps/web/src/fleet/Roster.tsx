import "./fleet.css";
import {
	ArrowUpRight,
	Box,
	Network,
	Pin,
	Play,
	SquareTerminal,
	Users,
} from "lucide-react";
import { useRef, useState } from "react";
import { Link, go } from "../components/Link";
import { PopupMenu } from "../components/primitives/PopupMenu";
import { ageLabel, useClock } from "../components/TelemetryFreshness";
import { StateChip } from "../deck/StateChip";
import {
	type FleetServer,
	formatCrashDetail,
	keepOrder,
	gib,
} from "./fleetModel";

export function InventoryAge({ at, failed }: { at: number; failed: boolean }) {
	const now = useClock(!!at);
	if (!at)
		return <small>Inventory {failed ? "unavailable" : "loading…"}</small>;
	const age = Math.max(0, (now - at) / 1000);
	return (
		<small className="roster-age" data-stale={failed || age > 15}>
			{failed || age > 15 ? "Last inventory" : "Inventory"} · {ageLabel(age)}{" "}
			ago
		</small>
	);
}
type Controls = {
	start: (id: string) => void;
	busy: string;
	togglePin: (id: string) => void;
	disabled: boolean;
};
export function Roster({
	rows,
	pins,
	controls,
	dense = false,
	sort,
	onSort,
}: {
	rows: readonly FleetServer[];
	pins: readonly string[];
	controls?: Controls;
	dense?: boolean;
	sort?: "name" | "status";
	onSort?: (s: "name" | "status") => void;
}) {
	const [held, hold] = useState<string[] | null>(null);
	const [size, setSize] = useState(24);
	const mouse = useRef(false),
		focus = useRef(false);
	const full = Boolean(controls);
	const sorted = keepOrder(rows, held);
	const visible = sorted.slice(0, full ? size : 6);
	function freeze() {
		if (!held) hold(rows.map((s) => s.id));
	}
	function release() {
		if (!mouse.current && !focus.current) hold(null);
	}
	return (
		<>
			<fieldset
				aria-label="Server rows"
				className="server-roster"
				data-full={full}
				data-dense={dense}
				onPointerEnter={(e) => {
					if (e.pointerType === "mouse") {
						mouse.current = true;
						freeze();
					}
				}}
				onPointerLeave={() => {
					mouse.current = false;
					release();
				}}
				onFocus={() => {
					focus.current = true;
					freeze();
				}}
				onBlur={(e) => {
					if (!e.currentTarget.contains(e.relatedTarget)) {
						focus.current = false;
						release();
					}
				}}
			>
				<table aria-label="Server inventory">
					<thead>
						<tr>
							<th
								scope="col"
								aria-sort={sort === "name" ? "ascending" : undefined}
							>
								{onSort ? (
									<button
										type="button"
										onClick={() => {
											hold(null);
											onSort("name");
										}}
									>
										Instance {sort === "name" ? "↑" : ""}
									</button>
								) : (
									"Instance"
								)}
							</th>
							<th
								scope="col"
								aria-sort={sort === "status" ? "other" : undefined}
							>
								{onSort ? (
									<button
										type="button"
										onClick={() => {
											hold(null);
											onSort("status");
										}}
									>
										State {sort === "status" ? "↓" : ""}
									</button>
								) : (
									"State"
								)}
							</th>
							<th scope="col">Players</th>
							<th scope="col" className="row-cpu">
								CPU · 1 core
							</th>
							{full && (
								<>
									<th scope="col">Process RSS</th>
									<th scope="col">JVM heap max</th>
								</>
							)}
							<th scope="col">
								<span className="sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{visible.map((s) => {
							const path = `/instances/${s.id}`,
								pinned = pins.includes(s.id),
								crash = s.status === "crashed",
								running = s.pid !== null;
							const Icon = s.software === "velocity" ? Network : Box;
							const players =
								running && s.capabilities.management_protocol
									? s.players.online
									: null;
							const startable = !running && (crash || s.status === "offline");
							return (
								<tr key={s.id} data-state={s.status} data-server={s.id}>
									<th scope="row">
										<Link className="roster-name" href={path} title={s.name}>
											<span className="server-symbol">
												<Icon size={21} aria-hidden="true" />
											</span>
											<span>
												<strong>
													{s.name}
													{pinned && <Pin size={13} aria-label="Pinned" />}
												</strong>
												<small>
													{s.software} {s.version}
													{full && (
														<>
															{" "}
															· <code>{s.address}</code>
														</>
													)}
												</small>
												{crash && (
													<small className="row-crash">
														{formatCrashDetail(s, Date.now())}
													</small>
												)}
												{s.headroom_warning && (
													<small className="row-warning">
														Heap allocation exceeds host budget
													</small>
												)}
											</span>
										</Link>
									</th>
									<td className="row-state">
										<StateChip
											key={s.status}
											status={s.status}
											reason={s.status_reason}
										/>
									</td>
									<td className="row-players">
										<Users size={14} aria-hidden="true" />
										<span className="cell-label">Players</span>
										{players == null ? (
											<span title="Not collected">
												—<span className="sr-only"> Not collected</span>
											</span>
										) : (
											<>
												{players}
												{s.players.max != null && (
													<span> / {s.players.max}</span>
												)}
											</>
										)}
										{full &&
											players != null &&
											s.players.max != null &&
											s.players.max > 0 && (
												<span className="player-capacity" aria-hidden="true">
													<i
														style={{
															transform: `scaleX(${Math.min(1, players / s.players.max)})`,
														}}
													/>
												</span>
											)}
									</td>
									<td className="row-cpu">
										<span className="cell-label">CPU · 1 core </span>
										{running && s.resources.cpu_percent != null
											? `${s.resources.cpu_percent.toFixed(0)}%`
											: "—"}
									</td>
									{full && (
										<>
											<td className="row-rss">
												<span className="cell-label">Process RSS </span>
												{gib(running ? s.resources.ram_used_bytes : null)}
											</td>
											<td className="row-heap">
												<span className="cell-label">JVM heap max </span>
												{gib(s.resources.ram_allocated_bytes)}
											</td>
										</>
									)}
									<td className="row-actions">
										<div>
											{controls && startable && (
												<button
													type="button"
													className="tp-text"
													aria-label={`Start ${s.name}`}
													disabled={!!controls.busy || controls.disabled}
													onClick={() => controls.start(s.id)}
												>
													<Play size={14} />
													{controls.busy === s.id ? "Starting…" : "Start"}
												</button>
											)}
											<Link
												className={crash ? "tp-action" : "tp-text"}
												href={`${path}/console`}
												aria-label={`${crash ? "Crash log" : "Console"} · ${s.name}`}
											>
												<SquareTerminal size={16} />
												{crash ? "Crash log" : "Console"}
											</Link>
											{controls ? (
												<PopupMenu
													accessibleLabel={`More actions for ${s.name}`}
													items={[
														{
															label: pinned ? "Unpin server" : "Pin server",
															action: () => controls.togglePin(s.id),
														},
														{ label: "Dashboard", action: () => go(path) },
														...(s.software === "velocity"
															? []
															: [
																	{
																		label: "Worlds & backups",
																		action: () => go(`${path}/worlds`),
																	},
																]),
														{
															label: "Settings",
															action: () => go(`${path}/settings`),
														},
													]}
												/>
											) : null}
										</div>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</fieldset>
			{sorted.length > visible.length &&
				(full ? (
					<button
						type="button"
						className="tp-text"
						onClick={() => setSize((n) => n + 24)}
					>
						Show more · {sorted.length - visible.length} remaining
					</button>
				) : (
					<Link href="/instances" className="tp-text">
						All {sorted.length} servers <ArrowUpRight size={16} />
					</Link>
				))}
		</>
	);
}
