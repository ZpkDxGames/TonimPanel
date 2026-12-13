import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../api/request";
import { AuditPage } from "../contracts";
import "./admin.css";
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
	const last = q.data?.items.at(-1);
	return (
		<section className="admin">
			<h2>Owner activity</h2>
			<form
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
				<label>
					Outcome
					<select name="outcome">
						<option value="">All outcomes</option>
						<option>success</option>
						<option>failure</option>
						<option>requested</option>
					</select>
				</label>
				<button type="submit">Apply filters</button>
				<button
					type="reset"
					onClick={() => {
						filter("");
						move([]);
					}}
				>
					Reset
				</button>
			</form>
			{q.isError ? (
				<p role="alert">
					Could not load activity.{" "}
					<button type="button" onClick={() => q.refetch()}>
						Retry
					</button>
				</p>
			) : !q.data ? (
				<p>Reading activity…</p>
			) : !last ? (
				<p>No matching activity. Reset filters to see all records.</p>
			) : (
				<table>
					<thead>
						<tr>
							{["Time (UTC)", "Instance", "Action", "Summary", "Outcome"].map(
								(k) => (
									<th key={k}>{k}</th>
								),
							)}
						</tr>
					</thead>
					<tbody>
						{q.data.items.map((i) => (
							<tr key={i.id}>
								<td>
									<time dateTime={i.timestamp}>
										{i.timestamp.slice(0, 19).replace("T", " ")} UTC
									</time>
								</td>
								<td>{i.instance_id || "Panel"}</td>
								<td>{i.action}</td>
								<td>{i.summary}</td>
								<td>
									<span data-outcome={i.outcome}>{i.outcome}</span>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			<div>
				<button
					type="button"
					disabled={!pages.length}
					onClick={() => move(pages.slice(0, -1))}
				>
					Newer
				</button>{" "}
				Page {pages.length + 1}{" "}
				<button
					type="button"
					disabled={!q.data?.more}
					onClick={() => last && move([...pages, last.id])}
				>
					Older
				</button>
			</div>
		</section>
	);
}
