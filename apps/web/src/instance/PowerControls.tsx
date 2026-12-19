import { OctagonX, Play, Power, RotateCw, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	useMutation,
	useIsMutating,
	useQueryClient,
} from "@tanstack/react-query";
import { Link, go } from "../components/Link";
import { useNotify } from "../components/Notifications";
import {
	type PowerIntent,
	powerAllowed,
} from "../components/primitives/CommandPalette";
import { trapTab } from "../components/primitives/focus";
import { PopupMenu } from "../components/primitives/PopupMenu";
import { request } from "../api/request";
import type { InstanceSummary } from "./instanceModel";
import { describeInstanceSection } from "./instanceModel";

type Action = PowerIntent["action"];
type Review = {
	id: string;
	pid: number | null;
	name: string;
	section: string;
	action: Action;
};
export function canReview(review: Review, s: InstanceSummary, section: string) {
	return (
		review.id === s.id &&
		review.pid === s.pid &&
		review.name === s.name &&
		review.section === section &&
		powerAllowed(s.pid, s.status, review.action)
	);
}
export type PowerProps = {
	server: InstanceSummary;
	section: string;
	sampledAt: number;
	powerIntent?: PowerIntent;
	consumePowerIntent: () => void;
};
export function PowerControls({
	server: s,
	section,
	sampledAt,
	powerIntent,
	consumePowerIntent,
}: PowerProps) {
	const base = `/instances/${s.id}`,
		consoleOpen = section === "console",
		proxy = s.software === "velocity";
	const [review, setReview] = useState<Review>(),
		[typed, type] = useState(""),
		[holding, setHolding] = useState(false),
		[late, setLate] = useState(false);
	const timer = useRef<number | undefined>(undefined),
		dialog = useRef<HTMLDialogElement>(null),
		more = useRef<HTMLDialogElement>(null),
		lock = useRef(false);
	const client = useQueryClient(),
		notify = useNotify();
	const mutationKey = ["power", s.id];
	const busy = useIsMutating({ mutationKey }) > 0;
	const mutation = useMutation({
		mutationKey,
		retry: false,
		mutationFn: async ({
			id,
			action,
			delay,
		}: {
			id: string;
			action: Action | "start";
			delay: number;
		}) => {
			await request(`/api/instances/${id}/action`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					action,
					confirm: true,
					confirm_name: null,
					countdown_seconds: delay,
					reason: "Owner request",
				}),
			});
		},
		onSettled: async (_data, error, variables) => {
			notify({
				title: `${s.name} · ${variables.action}`,
				detail: error
					? "Request failed. Check current state before retrying."
					: "Request acknowledged. Check the latest process state.",
				tone: error ? "error" : "success",
			});
			try {
				await Promise.all([
					client.invalidateQueries({ queryKey: ["instances", variables.id] }),
					client.invalidateQueries({ queryKey: ["palette"] }),
				]);
			} finally {
				lock.current = false;
			}
		},
	});
	const cancel = useCallback(() => {
		clearTimeout(timer.current);
		timer.current = undefined;
		setHolding(false);
	}, []);
	const close = useCallback(() => {
		cancel();
		dialog.current?.close();
		setReview(undefined);
		type("");
	}, [cancel]);
	const open = useCallback(
		(action: Action) => {
			if (busy || !powerAllowed(s.pid, s.status, action)) return;
			more.current?.close();
			setReview({ action, id: s.id, name: s.name, pid: s.pid, section });
		},
		[s.id, s.pid, s.name, s.status, section, busy],
	);
	useEffect(() => {
		if (!review) return;
		if (!canReview(review, s, section)) {
			close();
			return;
		}
		if (!dialog.current?.open) {
			dialog.current?.showModal();
			dialog.current
				?.querySelector<HTMLButtonElement>("[data-cancel]")
				?.focus();
		}
	}, [review, s, section, close]);
	useEffect(() => {
		window.addEventListener("blur", cancel);
		window.addEventListener("offline", close);
		document.addEventListener("visibilitychange", cancel);
		return () => {
			cancel();
			window.removeEventListener("blur", cancel);
			window.removeEventListener("offline", close);
			document.removeEventListener("visibilitychange", cancel);
		};
	}, [cancel, close]);
	useEffect(() => {
		if (!busy) {
			setLate(false);
			return;
		}
		const id = window.setTimeout(() => setLate(true), 30000);
		return () => clearTimeout(id);
	}, [busy]);
	useEffect(() => {
		if (!powerIntent || powerIntent.id !== s.id) return;
		if (Date.now() - powerIntent.issuedAt > 5000) {
			consumePowerIntent();
			notify({
				title: s.name,
				tone: "error",
				detail: "Review expired. Reopen the action.",
			});
			return;
		}
		if (Date.now() - sampledAt > 3500) return;
		consumePowerIntent();
		if (busy || !powerAllowed(s.pid, s.status, powerIntent.action)) {
			notify({
				title: s.name,
				tone: "error",
				detail: "Power action unavailable for the current state.",
			});
			return;
		}
		open(powerIntent.action);
	}, [powerIntent, s, sampledAt, busy, consumePowerIntent, notify, open]);
	const startable =
		s.pid === null && (s.status === "offline" || s.status === "crashed");
	function act(action: Action | "start", delay = 0) {
		if (lock.current || busy) return;
		if (
			action === "start"
				? !startable
				: !review ||
					action !== review.action ||
					!dialog.current?.open ||
					!canReview(review, s, section)
		)
			return;
		if (
			Date.now() - sampledAt > 3500 ||
			!navigator.onLine ||
			location.pathname.replace(/^(\/instances\/[^/]+)\/dashboard$/, "$1") !==
				(section ? `${base}/${section}` : base)
		) {
			close();
			notify({
				title: s.name,
				tone: "error",
				detail: "State changed or stale. Refresh before retrying.",
			});
			return;
		}
		lock.current = true;
		close();
		more.current?.close();
		mutation.mutate({ id: s.id, action, delay: proxy ? 0 : delay });
	}
	function hold() {
		if (review?.action !== "kill" || busy || timer.current !== undefined)
			return;
		setHolding(true);
		timer.current = window.setTimeout(() => act("kill"), 1500);
	}
	const restart = powerAllowed(s.pid, s.status, "restart");
	const stop = powerAllowed(s.pid, s.status, "stop");
	const startButton = (
		<button
			type="button"
			className="tp-action"
			disabled={busy}
			onClick={() => act("start")}
		>
			<Play size={16} />
			Start
		</button>
	);
	const restartButton = (
		<button type="button" disabled={busy} onClick={() => open("restart")}>
			<RotateCw size={16} />
			Restart
		</button>
	);
	const logs = (
		<Link
			href={`${base}/console`}
			className={startable ? "tp-text" : "tp-action"}
		>
			<SquareTerminal size={16} />
			{s.status === "crashed" ? "Crash log" : "Console"}
		</Link>
	);
	return (
		<>
			<div className="instance-power desktopPower">
				{!consoleOpen && logs}
				{startable && startButton}
				{restart && restartButton}
				{s.pid !== null && (
					<PopupMenu
						accessibleLabel={`Power options for ${s.name}`}
						disabled={busy}
						items={[
							...(stop
								? [
										{
											label: "Stop gracefully",
											danger: true,
											icon: <Power size={16} />,
											action: () => open("stop"),
										},
									]
								: []),
							{
								label: "Force kill…",
								danger: true,
								icon: <OctagonX size={16} />,
								action: () => open("kill"),
							},
						]}
					/>
				)}
			</div>
			<div className={consoleOpen ? "mobilePower" : "quick"}>
				{!consoleOpen && (
					<>
						{startable ? (
							startButton
						) : restart ? (
							restartButton
						) : (
							<span>{s.status}</span>
						)}
						{logs}
					</>
				)}
				<button
					type="button"
					aria-haspopup="dialog"
					onClick={() => more.current?.showModal()}
				>
					{consoleOpen ? "Power & sections" : "Sections"}
				</button>
			</div>
			{busy && (
				<output>
					{late ? "Still waiting for acknowledgement." : "Request pending…"} ·{" "}
					{s.name}
				</output>
			)}
			<dialog
				className="sheet"
				ref={more}
				onKeyDown={trapTab}
				aria-label="Instance sections"
			>
				<div className="tp-head">
					<h2>{s.name}</h2>
					<button type="button" onClick={() => more.current?.close()}>
						Close
					</button>
				</div>
				<div className="tiles">
					{["", "console", "players", "worlds", "mods", "settings"].map((t) => (
						<button
							type="button"
							key={t}
							aria-current={section === t ? "page" : undefined}
							onClick={() => {
								more.current?.close();
								go(t ? `${base}/${t}` : base);
							}}
						>
							{describeInstanceSection(t)}
						</button>
					))}
				</div>
				{startable && startButton}
				{s.pid !== null && (
					<fieldset>
						<legend>Power controls</legend>
						{restart && restartButton}
						{stop && (
							<button
								type="button"
								disabled={busy}
								onClick={() => open("stop")}
							>
								Stop
							</button>
						)}
						<button
							type="button"
							className="kill-trigger"
							disabled={busy}
							onClick={() => open("kill")}
						>
							Force kill…
						</button>
					</fieldset>
				)}
			</dialog>
			<dialog
				className="power-confirm"
				ref={dialog}
				aria-modal="true"
				aria-labelledby="power-title"
				data-power-action={review?.action}
				onKeyDown={trapTab}
				onCancel={close}
				onClose={cancel}
			>
				{review && (
					<form
						key={review.action}
						onSubmit={(e) => {
							e.preventDefault();
							if (review.action !== "kill" || typed === review.name)
								act(
									review.action,
									Number(new FormData(e.currentTarget).get("delay")),
								);
						}}
					>
						<div className="power-confirm-heading">
							<span className="notice-icon">
								<Power size={23} />
							</span>
							<div>
								<small>
									{review.id} · PID {review.pid}
								</small>
								<h2 id="power-title">
									Confirm{" "}
									{review.action === "kill" ? "force kill" : review.action} ·{" "}
									{review.name}
								</h2>
							</div>
						</div>
						{review.action === "kill" ? (
							<>
								<p>
									Force kill skips shutdown and can discard unsaved world
									changes.
								</p>
								<button
									type="button"
									disabled={busy}
									className={holding ? "holding" : undefined}
									onPointerDown={(e) => {
										if (e.button === 0) hold();
									}}
									onPointerLeave={cancel}
									onPointerUp={cancel}
									onPointerCancel={cancel}
									onBlur={cancel}
									onKeyDown={(e) => {
										if ([" ", "Enter"].includes(e.key)) {
											e.preventDefault();
											if (!e.repeat) hold();
										}
									}}
									onKeyUp={cancel}
								>
									Hold Kill · 1.5s
								</button>
								<label>
									Or type {review.name} to force exit
									<input
										name="name"
										value={typed}
										onChange={(e) => type(e.target.value)}
										autoComplete="off"
										required
									/>
								</label>
							</>
						) : (
							<>
								<p>
									{s.players.online === null
										? "Player count unavailable"
										: `${s.players.online} online`}
									.{" "}
									{proxy
										? "The proxy disconnects clients immediately."
										: "Connected players will be disconnected."}
								</p>
								<label>
									Countdown seconds
									<input
										type="number"
										min={0}
										max={300}
										defaultValue={proxy ? 0 : 30}
										disabled={proxy}
										name="delay"
										required
									/>
								</label>
							</>
						)}
						<button
							type="submit"
							disabled={
								busy || (review.action === "kill" && typed !== review.name)
							}
						>
							Confirm {review.action}
						</button>
						<button type="button" data-cancel="" onClick={close}>
							Cancel
						</button>
					</form>
				)}
			</dialog>
		</>
	);
}
