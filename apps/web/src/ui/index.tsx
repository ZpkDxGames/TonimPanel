/** Shared controls. Supply visible names or an explicit label on every icon control. */
import {
	Component,
	type ComponentProps,
	type ReactNode,
	useRef,
	useState,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
	CircleCheck,
	CircleAlert,
	CircleMinus,
	LoaderCircle,
} from "lucide-react";
export {
	Modal as Dialog,
	Drawer as Sheet,
} from "../components/primitives/Modal";
export { NumberStepper } from "../components/primitives/NumberStepper";
export { Select } from "../components/primitives/Select";
export { PopupMenu as DropdownMenu } from "../components/primitives/PopupMenu";
export { Hint as Tooltip } from "../components/primitives/Hint";
export { CommandPalette } from "../components/primitives/CommandPalette";
export { ToastStack as Toast } from "../components/Notifications";
import "./ui.css";
type Props = { children: ReactNode };
type Action = ComponentProps<"button"> & {
	variant?: "primary" | "secondary" | "ghost" | "danger";
	size?: "sm" | "md";
	loading?: boolean;
};
export function Button({
	variant = "secondary",
	loading,
	size = "md",
	className = "",
	children,
	...props
}: Action) {
	return (
		<button
			type="button"
			{...props}
			className={`ui-action ${variant} ${size} ${className}`}
			aria-busy={loading}
			disabled={loading || props.disabled}
		>
			<span>{children}</span>
			{loading && <LoaderCircle aria-hidden />}
		</button>
	);
}
export function IconButton({ label, ...props }: Action & { label: string }) {
	return <Button {...props} aria-label={label} title={label} />;
}
export function Input(props: ComponentProps<"input">) {
	return <input className="ui-field" {...props} />;
}
export function Checkbox(props: ComponentProps<"input">) {
	return <Input {...props} type="checkbox" />;
}
export function Switch(props: ComponentProps<"input">) {
	return <Checkbox {...props} className="admin-toggle" role="switch" />;
}
export function OtpInput() {
	const [value, set] = useState("");
	const ref = useRef<HTMLInputElement>(null);
	return (
		<label className="digits">
			Authenticator code
			<span>
				<input
					ref={ref}
					aria-label="Authenticator code"
					name="totp"
					autoComplete="one-time-code"
					inputMode="numeric"
					required
					pattern="[0-9]{6}"
					value={value}
					onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 6))}
					onFocus={(e) => e.currentTarget.select()}
				/>
				{[0, 1, 2, 3, 4, 5].map((n) => (
					<b aria-hidden key={n} data-next={value.length === n}>
						{value[n]}
					</b>
				))}
			</span>
		</label>
	);
}
export function SegmentedControl<T extends string>({
	options,
	value,
	change,
	label,
}: {
	label: string;
	options: readonly T[];
	value: T;
	change: (v: T) => void;
}) {
	return (
		<fieldset aria-label={label} className="segments">
			{options.map((v) => (
				<button
					type="button"
					key={v}
					aria-pressed={value === v}
					onClick={() => change(v)}
				>
					{v}
				</button>
			))}
		</fieldset>
	);
}
export function Tabs({ children, label }: Props & { label: string }) {
	return (
		<nav className="studio-tabs" aria-label={label}>
			{children}
		</nav>
	);
}
export function Popover({ id, children }: Props & { id: string }) {
	return (
		<div id={id} popover="auto" className="ui-card">
			{children}
		</div>
	);
}
export function Card({
	children,
	className = "",
}: Props & { className?: string }) {
	return <section className={`ui-card ${className}`}>{children}</section>;
}
export function Kbd({ children }: Props) {
	return <kbd>{children}</kbd>;
}
export function Skeleton() {
	return (
		<div className="ui-card skeleton" aria-busy="true">
			<i />
			<i />
			<i />
		</div>
	);
}
export function Badge({ children }: Props) {
	return <span className="ui-badge">{children}</span>;
}
export function StatusPill({ state }: { state: string }) {
	const Icon =
		state === "online"
			? CircleCheck
			: state === "offline"
				? CircleMinus
				: CircleAlert;
	return (
		<span className="ui-badge state" data-status={state} aria-live="polite">
			<span key={state}>
				<Icon size={14} />
				{state === "online" ? "Running" : state}
			</span>
		</span>
	);
}
export function StatTile({
	label,
	value,
	points = [],
	detail,
	series = 1,
}: {
	label: ReactNode;
	value: string;
	points?: (number | null)[];
	detail: ReactNode;
	series?: number;
}) {
	const max = Math.max(1, ...points.map((p) => p ?? 0));
	return (
		<Card className="stat-tile">
			<span>{label}</span>
			<strong data-wide={value.length > 8}>{value}</strong>
			<small>{detail}</small>
			{points.length > 1 && (
				<svg aria-hidden="true" viewBox="0 0 100 36" preserveAspectRatio="none">
					<path
						fill="none"
						stroke={`var(--viz-${series})`}
						pathLength="1"
						strokeWidth="2"
						vectorEffect="non-scaling-stroke"
						d={points
							.map((p, i) =>
								p === null
									? ""
									: `${points[i - 1] == null ? "M" : "L"}${(100 * i) / (points.length - 1)},${34 - (32 * p) / max}`,
							)
							.join(" ")}
					/>
				</svg>
			)}
		</Card>
	);
}
export function DataTable({ children }: Props) {
	return (
		<div className="table-scroll">
			<table>{children}</table>
		</div>
	);
}
export function VirtualList<T>({
	items,
	render,
	identify,
	label,
}: {
	items: T[];
	render: (item: T) => ReactNode;
	identify: (item: T) => string | number;
	label: string;
}) {
	const ref = useRef<HTMLElement>(null);
	const list = useVirtualizer({
		getScrollElement: () => ref.current,
		count: items.length,
		estimateSize: () => 64,
		overscan: 6,
		getItemKey: (i) => identify(items[i] as T),
	});
	return (
		<section ref={ref} className="ui-list" aria-label={label}>
			<div style={{ height: list.getTotalSize() }}>
				{list.getVirtualItems().map((row) => (
					<div
						key={row.key}
						ref={list.measureElement}
						data-index={row.index}
						style={{ transform: `translateY(${row.start}px)` }}
					>
						{render(items[row.index] as T)}
					</div>
				))}
			</div>
		</section>
	);
}
export function Progress({ label, value }: { label: string; value?: number }) {
	return <progress aria-label={label} max={100} value={value} />;
}
export function Stepper({
	steps,
	current,
}: {
	steps: string[];
	current: number;
}) {
	return (
		<ol className="steps">
			{steps.map((s, n) => (
				<li key={s} aria-current={current === n ? "step" : undefined}>
					{n + 1}. {s}
				</li>
			))}
		</ol>
	);
}
export function EmptyState({ children }: Props) {
	return <p className="ui-empty">{children}</p>;
}
export function Banner({
	children,
	detail,
	retry,
}: Props & { detail?: string; retry?: () => void }) {
	return (
		<div className="ui-banner" role="alert">
			{children}
			{detail && (
				<details>
					<summary>Details</summary>
					{detail}
				</details>
			)}
			{retry && <Button onClick={retry}>Retry</Button>}
		</div>
	);
}
export class ErrorBoundaryView extends Component<Props, { failed: boolean }> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		return this.state.failed ? (
			<Banner
				detail="This view could not render. Reload to retrieve the latest interface."
				retry={() => location.reload()}
			>
				View unavailable
			</Banner>
		) : (
			this.props.children
		);
	}
}
