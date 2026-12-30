import { formatRate, type diskUsageBand, usageBand } from "./telemetry";
import { ServerIcon } from "./InstanceOptions";
import { PlayerSkin } from "./PlayerSkin";
import { useInstanceMenu, useEventMenu } from "./Operations";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type CSSProperties,
	type ReactNode,
} from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Icon } from "./Icon";
import { restoreOverlayFocus } from "./overlay-position";
import {
	eventTarget,
	ago,
	fmt,
	states,
	resourceWarnings,
	healthUnknown,
	healthyInstance,
	type SampledInstance,
} from "./model";
import type { Event, Status } from "./fixtures";
import { clamp } from "./orbit-chart-math";
import { cpuText } from "./data-trust";

export const tone = (id: string) =>
	({ "--tone": "var(--" + id + ")" }) as CSSProperties;
export function PageHeader({
	title,
	subtitle,
	children,
}: {
	title: string;
	subtitle: string;
	children: ReactNode;
}) {
	return (
		<header className="page-head workspace-heading">
			<div className="workspace-title">
				<h1>{title}</h1>
				<p>{subtitle}</p>
			</div>
			<div className="context workspace-tools">{children}</div>
		</header>
	);
}
export function StatusPill({ state }: { state: Status }) {
	return (
		<span
			data-tip={states[state] + " · Reported process status"}
			className={
				"badge " +
				(state === "online" ? "good" : state === "crashed" ? "bad" : "warn")
			}
		>
			<i className="dot" />
			{states[state]}
		</span>
	);
}
export function SegmentedControl<T extends string | number>({
	label,
	icons,
	options,
	value,
	change,
}: {
	label: string;
	icons?: readonly string[];
	options: readonly (readonly [T, string])[];
	value: T;
	change: (value: T) => void;
}) {
	const index = options.findIndex(([key]) => key === value);
	return (
		<div
			role="radiogroup"
			className="segments"
			aria-label={label}
			style={{ "--n": options.length, "--i": index } as CSSProperties}
			onKeyDown={(e) => {
				const n = options.length;
				const next = (
					{
						ArrowLeft: index + n - 1,
						ArrowRight: index + 1,
						ArrowUp: index + n - 1,
						ArrowDown: index + 1,
						Home: 0,
						End: n - 1,
					} as Record<string, number>
				)[e.key];
				if (next === undefined) return;
				e.preventDefault();
				const target = options[next % n];
				if (!target) return;
				change(target[0]);
				e.currentTarget.querySelectorAll("button")[next % n]?.focus();
			}}
		>
			{options.map(([key, text], i) => (
				// biome-ignore lint/a11y/useSemanticElements: Custom segmented buttons implement the full radio keyboard semantics in the group.
				<button
					type="button"
					key={key}
					role="radio"
					tabIndex={key === value ? 0 : -1}
					aria-checked={key === value}
					onClick={() => change(key)}
				>
					{icons && <Icon name={icons[i] ?? "settings"} size={17} />} {text}
				</button>
			))}
		</div>
	);
}
type PickerProps = {
	label: string;
	items: ReadonlyArray<readonly string[]>;
	value: string;
	change: (key: string) => void;
	disabled?: boolean;
	id?: string;
	fullWidth?: boolean;
};
export function Picker({
	label,
	items,
	value,
	change,
	disabled = false,
	id,
	fullWidth = false,
}: PickerProps) {
	const title = items.find(([key]) => key === value)?.[1] ?? label;
	const trigger = useRef<HTMLButtonElement>(null);
	const [portal, setPortal] = useState<HTMLElement | null>(null);
	useLayoutEffect(() => {
		// A body portal would be behind the native dialog's top layer and inert.
		setPortal(trigger.current?.closest("dialog") ?? document.body);
	}, []);
	return (
		<Menu.Root modal={false}>
			<Menu.Trigger
				ref={trigger}
				id={id}
				type="button"
				aria-label={`${label}, ${title}`}
				className={`button picker${fullWidth ? " picker-field" : ""}`}
				disabled={disabled}
			>
				<span className="picker-title">{title}</span>
				<Icon name="chevron" size={14} />
			</Menu.Trigger>
			<Menu.Portal container={portal}>
				<Menu.Content
					align={fullWidth ? "start" : "end"}
					collisionPadding={12}
					sideOffset={6}
					className="glass menu picker-menu"
					data-field={fullWidth}
					onEscapeKeyDown={(event) => event.stopPropagation()}
				>
					<Menu.Label>{label}</Menu.Label>
					<Menu.RadioGroup value={value} onValueChange={change}>
						{items.map(([key, text]) =>
							key !== undefined && text !== undefined ? (
								<Menu.RadioItem value={key} key={key} textValue={text}>
									<span>{text}</span>
									<Menu.ItemIndicator className="picker-indicator">
										<Icon name="check" size={16} />
									</Menu.ItemIndicator>
								</Menu.RadioItem>
							) : null,
						)}
					</Menu.RadioGroup>
				</Menu.Content>
			</Menu.Portal>
		</Menu.Root>
	);
}
/** Keep native FormData values separate from the presentation; no form submission on selection. */
export function FormPicker({
	name,
	defaultValue,
	items,
	...props
}: Omit<PickerProps, "value" | "change"> & {
	name: string;
	defaultValue?: string;
}) {
	const [selected, setSelected] = useState(defaultValue ?? items[0]?.[0] ?? "");
	const value = items.some(([key]) => key === selected)
		? selected
		: (items[0]?.[0] ?? "");
	return (
		<>
			<input
				type="hidden"
				name={name}
				value={value}
				disabled={props.disabled}
			/>
			<Picker
				{...props}
				items={items}
				fullWidth
				value={value}
				change={setSelected}
			/>
		</>
	);
}
export function Modal({
	title,
	kind = "",
	dismiss,
	children,
}: {
	title: string;
	kind?: string;
	dismiss: () => void;
	children: (close: () => void) => ReactNode;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [closing, setClosing] = useState(false);
	const dismissed = useRef(false),
		dismissRef = useRef(dismiss);
	dismissRef.current = dismiss;
	const finishClose = useCallback(() => {
		if (!dismissed.current) {
			dismissed.current = true;
			dismissRef.current();
		}
	}, []);
	useEffect(() => {
		if (!closing) return;
		const fallback = window.setTimeout(finishClose, 600);
		return () => window.clearTimeout(fallback);
	}, [closing, finishClose]);
	useLayoutEffect(() => {
		const el = dialog.current,
			trigger = document.activeElement;
		if (!el) return;
		el.showModal();
		el.querySelector<HTMLElement>("[data-first]")?.focus();
		return () => {
			const owned =
				el.contains(document.activeElement) || document.activeElement === el;
			el.close();
			if (trigger instanceof HTMLElement)
				restoreOverlayFocus(trigger, el, owned);
		};
	}, []);
	function close() {
		if (closing || dismissed.current) return;
		const el = dialog.current;
		if (
			!el ||
			getComputedStyle(el).animationDuration === "0s" ||
			matchMedia("(prefers-reduced-motion:reduce)").matches ||
			document.documentElement.dataset.motion === "off"
		)
			finishClose();
		else setClosing(true);
	}
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Native dialog Escape is handled by onCancel; this click only handles backdrop pointer dismissal.
		<dialog
			ref={dialog}
			aria-label={title}
			className={"glass atlas-modal " + kind}
			data-close={closing}
			onAnimationEnd={(e) => {
				if (
					e.target === e.currentTarget &&
					closing &&
					e.animationName === "leave"
				)
					finishClose();
			}}
			onCancel={(e) => {
				e.preventDefault();
				close();
			}}
			onClick={(e) => {
				if (e.target === e.currentTarget) close();
			}}
		>
			<div className="modal-body">
				<div className="row">
					<h2>{title}</h2>
					<button
						type="button"
						className="square"
						aria-label="Close"
						onClick={close}
					>
						<Icon name="close" size={18} />
					</button>
				</div>
				{children(close)}
			</div>
		</dialog>
	);
}
export function Traffic({
	received,
	sent,
}: {
	received: number | null;
	sent: number | null;
}) {
	return (
		<span className="traffic">
			<span
				role="img"
				data-tip="Received"
				aria-label={"Received " + formatRate(received)}
			>
				<Icon name="received" size={16} />
				{formatRate(received)}
			</span>
			<span role="img" data-tip="Sent" aria-label={"Sent " + formatRate(sent)}>
				<Icon name="sent" size={16} />
				{formatRate(sent)}
			</span>
		</span>
	);
}
export function Bar({
	value,
	limit,
	second = 0,
}: {
	value: number;
	limit: number;
	second?: number;
}) {
	if (!Number.isFinite(value) || !Number.isFinite(limit) || limit <= 0)
		return <div className="meter" aria-hidden="true" />;
	return (
		<div className="meter" aria-hidden="true">
			<i style={{ width: clamp((value / (limit || 1)) * 100, 0, 100) + "%" }} />
			<i
				style={{ width: clamp((second / (limit || 1)) * 100, 0, 100) + "%" }}
			/>
		</div>
	);
}
export function Readout({
	label,
	children,
	band,
	diskBand,
}: {
	label: string;
	children: ReactNode;
	band?: ReturnType<typeof usageBand>;
	diskBand?: ReturnType<typeof diskUsageBand>;
}) {
	return (
		<div
			className="readout"
			data-tip={label}
			data-usage={band}
			data-disk-usage={diskBand}
		>
			<small>{label}</small>
			<b>{children}</b>
		</div>
	);
}
export function InstanceStatus({ s }: { s: SampledInstance }) {
	if (s.telemetryStale)
		return (
			<span
				className="badge"
				data-tip="Last reported process state; current health is unknown"
			>
				Stale<span className="visually-hidden"> · current health unknown</span>
			</span>
		);
	const warnings = s.state === "offline" ? [] : resourceWarnings(s);
	return warnings.length ? (
		<output
			className="badge resource-warning"
			data-tip={warnings.join(", ") + " · " + states[s.state]}
		>
			<i className="dot" />
			Warning
		</output>
	) : s.state === "online" && !healthyInstance(s) ? (
		<span
			className="badge"
			data-tip={
				healthUnknown(s)
					? "Running; some health measurements are not collected"
					: "Running; tick performance needs attention"
			}
		>
			Running<span className="visually-hidden"> · health unverified</span>
		</span>
	) : (
		<StatusPill state={s.state} />
	);
}
/** Keep missing telemetry as compact as the preview without removing its spoken meaning. */
export function CompactMetric({
	value,
	unit = "",
	digits = 0,
	reason = "Not collected in the current sample",
}: {
	value: number | null | undefined;
	unit?: string;
	digits?: number;
	reason?: string;
}) {
	return typeof value === "number" && Number.isFinite(value) ? (
		fmt(value, unit, digits)
	) : (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: Missing metric reasons must be available to keyboard focus as well as mouse hover.
		<span className="metric-missing" tabIndex={0} data-tip={reason}>
			<span aria-hidden="true">—</span>
			<span className="visually-hidden">{reason}</span>
		</span>
	);
}
export function HostCpuMetric({
	value,
	coreValue,
}: {
	value: number | null | undefined;
	coreValue?: number | null;
}) {
	const detail =
		typeof coreValue === "number" && Number.isFinite(coreValue)
			? `Share of total host CPU capacity · ${coreValue.toFixed(1)}% of one vCPU`
			: "Share of total host CPU capacity";
	return value == null ? (
		<CompactMetric
			value={null}
			reason="Host CPU share unavailable: process sample or host core count missing"
		/>
	) : (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: Focus exposes the alternate CPU basis without adding an unrelated control.
		<span data-tip={detail} tabIndex={0}>
			{cpuText(value)}
			<span className="visually-hidden"> · {detail}</span>
		</span>
	);
}
export function instanceRole(s: SampledInstance) {
	if (s.proxy) return "velocity";
	if (/^(smp|survival|tonimsmp)$/i.test(s.id)) return "survival";
	if (/^(towny|tonimtowny)$/i.test(s.id)) return "towny";
	if (/^(lobby|tonimlobby)$/i.test(s.id)) return "lobby";
	return "accent";
}
export function Identity({ s }: { s: SampledInstance }) {
	return (
		<div className="identity">
			<span className="tile">
				<ServerIcon
					server={{
						...s,
						artwork:
							s.artwork ??
							(s.bedrock
								? "layers"
								: instanceRole(s) === "accent"
									? "server"
									: instanceRole(s)),
					}}
					size={19}
				/>
			</span>
			<div>
				<h3>{s.name}</h3>
				<small>
					{s.software} {s.version}
					{s.bedrock && " · UDP"}
				</small>
			</div>
			<InstanceStatus s={s} />
		</div>
	);
}
export function RAM({ s }: { s: SampledInstance }) {
	return (
		<div className="memory" data-usage={usageBand(s.memory, s.allocated ?? 0)}>
			<div className="row">
				<small data-tip="Process resident memory; Java denominator is configured heap, not a hard RSS limit">
					RAM · RSS
				</small>
				<b>
					<CompactMetric
						value={s.memory}
						digits={1}
						unit={s.bedrock ? " GiB" : ""}
					/>
					{!s.bedrock && (
						<>
							{" "}
							/ <CompactMetric value={s.allocated} digits={1} unit=" GiB" />
						</>
					)}
				</b>
			</div>
			{s.bedrock ? (
				<small>Resident memory</small>
			) : s.memory != null &&
				Number.isFinite(s.memory) &&
				s.allocated != null &&
				s.allocated > 0 ? (
				<Bar value={s.memory} limit={s.allocated} />
			) : (
				<div className="meter" aria-hidden="true" />
			)}
		</div>
	);
}
export function InstanceCard({
	s,
	selected,
	select,
}: {
	s: SampledInstance;
	selected?: boolean;
	select?: () => void;
}) {
	const href = "#server/" + s.id;
	const actions = useInstanceMenu(s);
	return (
		<article
			{...actions}
			className="panel instance"
			style={tone(instanceRole(s))}
			data-selected={selected}
			data-stale={s.telemetryStale || undefined}
		>
			{select ? (
				<button
					type="button"
					className="cover"
					onDoubleClick={() => {
						location.hash = href;
					}}
					data-tip="Double-click to open · Right-click for actions"
					aria-label={"Select " + s.name}
					aria-pressed={selected}
					onClick={select}
				/>
			) : (
				<a
					className="cover"
					data-tip={states[s.state] + " · Right-click for instance actions"}
					aria-label={"View " + s.name}
					href={href}
				>
					<span className="visually-hidden">View {s.name}</span>
				</a>
			)}
			<Identity s={s} />
			<div className="stats">
				<Readout
					label={
						s.proxy ? "Proxy slots" : s.bedrock ? "Advertised slots" : "Players"
					}
				>
					<CompactMetric value={s.players} />/
					<CompactMetric value={s.capacity} />
				</Readout>
				<Readout
					label={
						s.bedrock
							? "Local UDP RTT"
							: s.proxy
								? "VPS-to-proxy RTT"
								: "TPS · MSPT"
					}
				>
					{s.proxy || s.bedrock ? (
						<span className={s.state === "degraded" ? "warn" : undefined}>
							<CompactMetric value={s.ping} digits={2} unit=" ms" />
						</span>
					) : (
						<>
							<CompactMetric value={s.tps} digits={1} /> ·{" "}
							<CompactMetric
								value={s.mspt}
								unit="ms"
								digits={1}
								reason="Mean MSPT not collected by the game adapter"
							/>
						</>
					)}
				</Readout>
				<Readout label="CPU · host" band={usageBand(s.cpu)}>
					<HostCpuMetric value={s.cpu} coreValue={s.cpuPerCore} />
				</Readout>
			</div>
			<div className="bottom">
				<RAM s={s} />
				<a
					href={href + "/console"}
					className="square"
					data-tip={"Console · " + s.name}
					aria-label={s.name + " console"}
				>
					<Icon name="console" size={17} />
				</a>
				<a
					className="square"
					href={href}
					data-tip={"Inspect " + s.name}
					aria-label={"Inspect " + s.name}
				>
					<Icon name="up" size={17} />
				</a>
			</div>
		</article>
	);
}
export function Signal({ event: e }: { event: Event }) {
	if (e.actor) return <PlayerSkin player={{ name: e.actor }} headOnly />;
	return (
		<span className={"signal " + e.level}>
			<Icon
				name={
					e.level === "warn"
						? "warning"
						: e.level === "good"
							? "check"
							: "activity"
				}
				size={16}
			/>
		</span>
	);
}
export function EventRow({
	event: e,
	brief = false,
}: {
	event: Event;
	brief?: boolean;
}) {
	const menu = useEventMenu();
	return (
		<a
			{...menu(e)}
			data-tip={e.message}
			className="event"
			href={
				brief ? (e.serverId==="vps"?"#events":eventTarget(e.serverId) + "/events") : eventTarget(e.serverId)
			}
		>
			<Signal event={e} />
			<span>{e.title}</span>
			{!brief && <small>{ago(e.at)}</small>}
		</a>
	);
}

type PromptOptions = {
	title: string;
	detail: string;
	accept: string;
	input?: string;
	exactInput?: boolean;
	initial?: string;
	danger?: boolean;
	/** Only force-kill uses a hold action; exact-name typing remains an alternative. */
	holdName?: string;
	countdown?: boolean;
};
type PromptRequest = PromptOptions & {
	id: number;
	resolve: (answer: string | null) => void;
};
const PromptContext = createContext<
	(config: PromptOptions) => Promise<string | null>
>(async () => null);
export const usePrompt = () => useContext(PromptContext);
function HoldConfirmation({ confirm }: { confirm: () => void }) {
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const activeRef = useRef(false);
	const [holding, setHolding] = useState(false);
	function cancel() {
		if (timer.current !== null) clearTimeout(timer.current);
		timer.current = null;
		activeRef.current = false;
		setHolding(false);
	}
	function begin() {
		if (activeRef.current) return;
		activeRef.current = true;
		setHolding(true);
		timer.current = setTimeout(() => {
			if (!activeRef.current) return;
			timer.current = null;
			activeRef.current = false;
			setHolding(false);
			confirm();
		}, 1500);
	}
	useEffect(() => {
		const stop = () => {
			if (timer.current !== null) clearTimeout(timer.current);
			timer.current = null;
			activeRef.current = false;
			setHolding(false);
		};
		window.addEventListener("blur", stop);
		document.addEventListener("visibilitychange", stop);
		return () => {
			window.removeEventListener("blur", stop);
			document.removeEventListener("visibilitychange", stop);
			if (timer.current !== null) clearTimeout(timer.current);
			activeRef.current = false;
		};
	}, []);
	return (
		<button
			type="button"
			className="button danger hold-confirm"
			data-holding={holding}
			onPointerDown={(e) => {
				if (e.button !== 0 || !e.isPrimary) return;
				e.preventDefault();
				e.currentTarget.focus();
				e.currentTarget.setPointerCapture(e.pointerId);
				begin();
			}}
			onPointerMove={(e) => {
				const r = e.currentTarget.getBoundingClientRect();
				if (
					e.clientX < r.left ||
					e.clientX > r.right ||
					e.clientY < r.top ||
					e.clientY > r.bottom
				)
					cancel();
			}}
			onPointerUp={cancel}
			onPointerCancel={cancel}
			onLostPointerCapture={cancel}
			onBlur={cancel}
			onKeyDown={(e) => {
				if (e.key === " " || e.key === "Enter") {
					e.preventDefault();
					if (!e.repeat) begin();
				} else if (e.key === "Escape") cancel();
			}}
			onKeyUp={(e) => {
				if (e.key === " " || e.key === "Enter") {
					e.preventDefault();
					cancel();
				}
			}}
			onClick={(e) => e.preventDefault()}
			aria-label="Hold Force kill for 1.5 seconds, or type the exact name below"
		>
			<span>{holding ? "Keep holding…" : "Hold to force kill (1.5 s)"}</span>
		</button>
	);
}
function PromptDialog({
	request,
	finish,
}: {
	request: PromptRequest;
	finish: (result: string | null) => void;
}) {
	const [text, set] = useState(request.initial ?? "");
	const [countdown, setCountdown] = useState(false);
	return (
		<Modal title={request.title} dismiss={() => finish(null)}>
			{(close) => (
				<form
					className="prompt-form"
					onSubmit={(e) => {
						e.preventDefault();
						if (request.holdName && text !== request.holdName) return;
						if (!request.input || text.trim())
							finish(
								request.input
									? request.exactInput
										? text
										: text.trim()
									: countdown
										? "countdown"
										: "yes",
							);
					}}
				>
					<p>{request.detail}</p>
					{request.holdName && (
						<>
							<HoldConfirmation
								confirm={() => finish(request.holdName ?? null)}
							/>
							<p>Alternatively, type the exact instance name below.</p>
						</>
					)}
					{request.countdown && (
						<label className="countdown-option">
							<input
								type="checkbox"
								checked={countdown}
								onChange={(e) => setCountdown(e.target.checked)}
							/>{" "}
							Warn in chat and wait 30 seconds before stopping
						</label>
					)}
					{request.input && (
						<label>
							{request.input}
							<span className="field">
								<input
									value={text}
									maxLength={100}
									onChange={(e) => set(e.target.value)}
									onFocus={(e) => e.currentTarget.select()}
								/>
							</span>
						</label>
					)}
					<div className="actions">
						<button type="button" data-first className="button" onClick={close}>
							Cancel
						</button>
						<button
							type="submit"
							className={request.danger ? "button danger" : "primary"}
							disabled={
								request.holdName
									? text !== request.holdName
									: !!request.input && !text.trim()
							}
						>
							{request.accept}
						</button>
					</div>
				</form>
			)}
		</Modal>
	);
}
export function PromptProvider({ children }: { children: ReactNode }) {
	const [request, set] = useState<PromptRequest | null>(null);
	const active = useRef<PromptRequest | null>(null),
		seq = useRef(0);
	const ask = useCallback(
		(config: PromptOptions) =>
			new Promise<string | null>((resolve) => {
				// Never let a second command replace a confirmation already being reviewed.
				if (active.current) {
					resolve(null);
					return;
				}
				const next = { ...config, id: ++seq.current, resolve };
				active.current = next;
				set(next);
			}),
		[],
	);
	const finish = useCallback((id: number, value: string | null) => {
		const current = active.current;
		if (!current || current.id !== id) return;
		active.current = null;
		set(null);
		current.resolve(value);
	}, []);
	useEffect(() => {
		const cancel = () => {
			const current = active.current;
			if (current) finish(current.id, null);
		};
		window.addEventListener("hashchange", cancel);
		return () => {
			window.removeEventListener("hashchange", cancel);
			const current = active.current;
			if (current) {
				active.current = null;
				current.resolve(null);
			}
		};
	}, [finish]);
	return (
		<PromptContext.Provider value={ask}>
			{children}
			{request && (
				<PromptDialog
					key={request.id}
					request={request}
					finish={(value) => finish(request.id, value)}
				/>
			)}
		</PromptContext.Provider>
	);
}
