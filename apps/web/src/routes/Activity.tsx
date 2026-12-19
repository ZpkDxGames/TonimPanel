import { VirtualList, Badge } from "../ui";
import { useQuery } from "@tanstack/react-query";
import {
	Activity as ActivityIcon,
	AlertTriangle,
	CheckCircle2,
	ChevronLeft,
	ChevronRight,
	Clock3,
	Filter,
	RefreshCw,
	ListFilter,
} from "lucide-react";
import { useState } from "react";
import { request } from "../api/request";
import { AdminIntro, AdminPanel, UtcTime } from "../components/AdminSurface";
import { ManageSelect } from "../components/ManagementControls";
import { AuditPage } from "../contracts";
export default function Activity() {
	const [query, filter] = useState(""),
		[pages, move] = useState<number[]>([]);
	const params = new URLSearchParams(query),
		before = pages.at(-1);
	if (before) params.set("before", String(before));
	const q = useQuery({
		queryKey: ["audit", params.toString()],
		queryFn: async () => AuditPage.parse(await request(`/api/audit?${params}`)),
		retry: false,
	});
	const items = q.isError ? undefined : q.data?.items,
		last = items?.at(-1);
	return (
		<section className="admin sapphire-admin">
			<AdminIntro
				Icon={ActivityIcon}
				eyebrow="AUDIT LOG"
				title="Owner activity"
				description="Server actions and outcomes · UTC"
				action={
					<button
						type="button"
						className="admin-primary"
						disabled={q.isFetching}
						onClick={() => void q.refetch()}
					>
						<RefreshCw size={16} aria-hidden="true" />{" "}
						{q.isFetching ? "Refreshing…" : "Refresh"}
					</button>
				}
			/>
			<section className="admin-audit-kpis" aria-label="Current page summary">
				{[
					{
						label: "Records on page",
						icon: ActivityIcon,
						count: items?.length,
						tone: "neutral",
					},
					{
						label: "Succeeded",
						icon: CheckCircle2,
						count: items?.filter((i) => i.outcome === "success").length,
						tone: "success",
					},
					{
						label: "Failed",
						icon: AlertTriangle,
						count: items?.filter((i) => i.outcome === "failure").length,
						tone: "failure",
					},
					{
						label: "Requested",
						icon: Clock3,
						count: items?.filter((i) => i.outcome === "requested").length,
						tone: "requested",
					},
				].map(({ label, icon: Icon, count, tone }) => (
					<div className="admin-audit-kpi" key={label} data-tone={tone}>
						<span className="admin-icon">
							<Icon size={19} aria-hidden="true" />
						</span>
						<div>
							<small>{label}</small>
							<strong>{count ?? "—"}</strong>
						</div>
					</div>
				))}
			</section>
			<AdminPanel
				Icon={Filter}
				title="Filter records"
				description="Apply exact instance ID, action and outcome filters."
			>
				<form
					className="admin-filter"
					onSubmit={(e) => {
						e.preventDefault();
						const p = new URLSearchParams();
						new FormData(e.currentTarget).forEach((v, k) => {
							if (v) p.set(k, String(v).trim());
						});
						filter(p.toString());
						move([]);
						if (!pages.length && query === p.toString()) void q.refetch();
					}}
				>
					<label>
						Instance ID
						<input
							name="instance_id"
							maxLength={63}
							placeholder="All instances"
						/>
					</label>
					<label>
						Action
						<input name="action" maxLength={128} placeholder="instance.start" />
					</label>
					<label htmlFor="audit-outcome">
						Outcome
						<ManageSelect id="audit-outcome" name="outcome">
							<option value="">All outcomes</option>
							<option value="success">Success</option>
							<option value="failure">Failure</option>
							<option value="requested">Requested</option>
						</ManageSelect>
					</label>
					<div className="admin-filter-actions">
						<button type="submit" className="admin-primary">
							<ListFilter size={16} aria-hidden="true" />
							Apply filters
						</button>
						<button
							type="reset"
							onClick={() => {
								filter("");
								move([]);
							}}
						>
							Reset
						</button>
					</div>
				</form>
			</AdminPanel>
			<AdminPanel
				Icon={ActivityIcon}
				title="Event timeline"
				description={
					query
						? "Filtered audit records · newest first"
						: "Recorded operations · newest first"
				}
			>
				{q.isError ? (
					<div className="admin-empty" role="alert">
						<AlertTriangle size={24} aria-hidden="true" />
						Could not load activity.{" "}
						<button type="button" onClick={() => q.refetch()}>
							Retry
						</button>
					</div>
				) : !items ? (
					<output className="admin-empty">Reading activity…</output>
				) : !last ? (
					<p className="admin-empty">
						No matching activity. Reset filters to see all records.
					</p>
				) : (
					<VirtualList
						key={params.toString()}
						items={items}
						label="Audit records"
						identify={(i) => i.id}
						render={(i) => {
							const elapsed = Math.floor(
								(Date.now() - Date.parse(i.timestamp)) / 1000,
							);
							const relative =
								elapsed < 0
									? "Clock skew"
									: elapsed < 60
										? `${elapsed}s ago`
										: elapsed < 3600
											? `${Math.floor(elapsed / 60)}m ago`
											: elapsed < 86400
												? `${Math.floor(elapsed / 3600)}h ago`
												: `${Math.floor(elapsed / 86400)}d ago`;
							return (
								<details className="audit-event">
									<summary>
										<span>
											<UtcTime value={i.timestamp} />
											<small>{relative}</small>
										</span>
										<span>
											{i.instance_id || "Panel"}
											<small>Actor unavailable</small>
										</span>
										<Badge>{i.action}</Badge>
										<span>{i.summary}</span>
										<span className="admin-outcome" data-outcome={i.outcome}>
											{i.outcome}
										</span>
									</summary>
									<pre>{JSON.stringify(i, null, 2)}</pre>
								</details>
							);
						}}
					/>
				)}
				<div className="admin-pagination">
					<button
						type="button"
						disabled={!pages.length || q.isFetching}
						onClick={() => move(pages.slice(0, -1))}
					>
						<ChevronLeft size={17} aria-hidden="true" />
						Newer
					</button>
					<span>Page {pages.length + 1}</span>
					<button
						type="button"
						disabled={!q.data?.more || q.isFetching || q.isError}
						onClick={() => last && move([...pages, last.id])}
					>
						Older
						<ChevronRight size={17} aria-hidden="true" />
					</button>
				</div>
			</AdminPanel>
		</section>
	);
}
