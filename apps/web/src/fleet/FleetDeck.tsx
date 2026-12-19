import { List, ListCollapse, Plus, Search } from "lucide-react";
import { Select } from "../components/primitives/Select";
import { HostCapacity } from "../components/HostCapacity";
import { CpuTrendChart } from "../components/CpuTrendChart";
import { InventoryAge, Roster } from "./Roster";
import {
	countByStatus,
	formatStateLegend,
	orderFleet,
	type FleetServer,
	STATUS_ORDER,
	gib,
} from "./fleetModel";
export function FleetDeck({
	servers,
	isLoading,
	isStaleError,
	isErrorWithoutData,
	sampledAt,
	search,
	filter,
	sort,
	dense,
	pins,
	startingId,
	errorMessage,
	onSearch,
	onFilter,
	onSort,
	onToggleDense,
	onOpenNew,
	onStartInstance,
	onTogglePin,
	onRetryList,
}: {
	servers: readonly FleetServer[] | undefined;
	isLoading: boolean;
	isStaleError: boolean;
	isErrorWithoutData: boolean;
	sampledAt: number;
	search: string;
	filter: string;
	sort: "name" | "status";
	dense: boolean;
	pins: readonly string[];
	startingId: string;
	errorMessage: string;
	onSearch: (v: string) => void;
	onFilter: (v: string) => void;
	onSort: (v: "name" | "status") => void;
	onToggleDense: () => void;
	onOpenNew: () => void;
	onStartInstance: (instanceId: string) => void;
	onTogglePin: (instanceId: string) => void;
	onRetryList: () => void;
}) {
	const list = servers ?? [],
		needle = search.trim().toLowerCase();
	const rows = orderFleet(
		list.filter(
			(s) =>
				(!filter || s.status === filter) &&
				[s.name, s.id, s.software, s.address].some((v) =>
					v.toLowerCase().includes(needle),
				),
		),
		pins,
		sort,
	);
	const allocated = list.reduce(
		(sum, s) => sum + (s.pid !== null ? s.resources.ram_allocated_bytes : 0),
		0,
	);
	return (
		<div className="fleet-page">
			<div className="tp-head">
				<div>
					<h1>Fleet</h1>
					<small>
						{servers
							? formatStateLegend(countByStatus(list), list.length)
							: "Java instances"}
					</small>
				</div>
				<button
					type="button"
					className="tp-action"
					disabled={!servers || isStaleError}
					onClick={onOpenNew}
				>
					<Plus size={17} />
					New instance
				</button>
			</div>
			<section className="tp-panel">
				{isLoading && (
					<div aria-busy="true">
						Reading inventory…
						<div className="tp-skeleton" />
						<div className="tp-skeleton" />
					</div>
				)}
				{(isStaleError || isErrorWithoutData) && (
					<div role="alert" className="tp-recovery">
						{isStaleError
							? "Showing last inventory. Start is locked until refresh."
							: "Inventory unavailable."}
						<button type="button" onClick={onRetryList}>
							Retry
						</button>
					</div>
				)}
				{errorMessage && (
					<p role="alert" className="tp-recovery">
						{errorMessage}
					</p>
				)}
				{servers && list.length === 0 && (
					<p>Create your first Java server or Velocity proxy.</p>
				)}
				{list.length > 0 && (
					<>
						<div className="roster-tools">
							<label>
								<Search size={17} aria-hidden="true" />
								<input
									type="search"
									value={search}
									placeholder="Search servers"
									aria-label="Search instances"
									onChange={(e) => onSearch(e.target.value)}
								/>
							</label>
							<Select
								value={filter}
								label="Filter status"
								onValue={onFilter}
								options={[
									{ value: "", label: "All states" },
									...STATUS_ORDER.map((value) => ({
										value,
										label: value[0]?.toUpperCase() + value.slice(1),
									})),
								]}
							/>
							<Select
								value={sort}
								label="Sort"
								onValue={(v) => onSort(v === "name" ? "name" : "status")}
								options={[
									{ value: "name", label: "By name" },
									{ value: "status", label: "Incidents first" },
								]}
							/>
							<button
								type="button"
								aria-label="Compact rows"
								aria-pressed={dense}
								title={dense ? "Roomy rows" : "Compact rows"}
								onClick={onToggleDense}
							>
								{dense ? <List /> : <ListCollapse />}
							</button>
						</div>
						{rows.length ? (
							<Roster
								key={JSON.stringify([search, filter, sort])}
								{...{ rows, pins, dense, sort, onSort }}
								controls={{
									start: onStartInstance,
									busy: startingId,
									togglePin: onTogglePin,
									disabled: isStaleError,
								}}
							/>
						) : (
							<div className="tp-head">
								No matching servers.
								<button
									type="button"
									className="tp-text"
									onClick={() => {
										onFilter("");
										onSearch("");
									}}
								>
									Clear filters
								</button>
							</div>
						)}
						<footer className="tp-head">
							<InventoryAge at={sampledAt} failed={isStaleError} />
							<small>
								{isStaleError ? "Last known · " : ""}
								{gib(allocated)} configured heap across running processes
							</small>
						</footer>
					</>
				)}
			</section>
			<div className="host-grid">
				<section className="tp-panel">
					<h2>Host CPU</h2>
					<CpuTrendChart />
				</section>
				<HostCapacity />
			</div>
		</div>
	);
}
