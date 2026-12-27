import { useRef, useState, type FormEvent } from "react";
import {
	accentPresets,
	adaptiveAccentPreview,
	adaptiveGraphColor,
	readAccentColor,
} from "./color-scheme";
import { graphPalette, original } from "./graph-colors";
import { Icon } from "./Icon";
import type { Prefs } from "./model";
import "./styles/color-scheme.css";

const graphs = [
	["host:cpu", "CPU", "accent", true],
	["host:memory", "RAM", "memory", true],
	["host:load", "Load", "accent", false],
	["host:network", "Network", "towny", false],
	["host:networkRx", "Received", "survival", false],
	["host:networkTx", "Sent", "towny", false],
	["host:diskRead", "Disk read", "velocity", false],
	["host:diskWrite", "Disk write", "velocity", false],
	["host:players", "Players", "survival", false],
] as const;

type Graph = (typeof graphs)[number];

function HexField({
	name,
	color,
	change,
}: {
	name: string;
	color: string | null;
	change: (color: string) => void;
}) {
	const [edit, setEdit] = useState<{
		base: string | null;
		text: string;
	} | null>(null);
	const input = useRef<HTMLInputElement>(null);
	const draft = edit?.base === color ? edit.text : null;
	const value = draft ?? color?.toUpperCase() ?? "";
	const parsed = readAccentColor(value);
	const invalid = draft !== null && draft.length > 0 && parsed === null;
	function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (parsed) {
			change(parsed);
			setEdit(null);
			input.current?.focus({ preventScroll: true });
		}
	}
	return (
		<form className="scheme-hex" onSubmit={submit}>
			<label>
				{name}
				<input
					ref={input}
					type="text"
					spellCheck={false}
					autoComplete="off"
					maxLength={7}
					aria-invalid={invalid}
					placeholder="Default"
					value={value}
					onChange={(event) =>
						setEdit({ base: color, text: event.currentTarget.value })
					}
				/>
			</label>
			<button
				className="button"
				type="submit"
				aria-label={`Apply ${name.toLowerCase()}`}
				disabled={!parsed || parsed === color}
			>
				Apply
			</button>
			{invalid && (
				<output>Enter a six-digit hex color, such as #508BFF.</output>
			)}
		</form>
	);
}
export function ColorSchemeEditor({
	prefs,
	patch,
}: {
	prefs: Prefs;
	patch: (next: Partial<Prefs>) => void;
}) {
	const [graph, choose] = useState<Graph>(graphs[0]);
	const [key, label, token, threshold] = graph;
	const current = prefs.graphColors[key] ?? original;
	function updateGraph(color: string | null, dynamic = current.dynamic) {
		const graphColors = { ...prefs.graphColors };
		if (color === null && dynamic) delete graphColors[key];
		else graphColors[key] = { color, dynamic };
		patch({ graphColors });
	}
	return (
		<details className="color-scheme atlas-color-scheme" data-scheme-editor>
			<summary className="scheme-summary">
				<Icon name="swatch" size={16} />
				<span>Color scheme</span>
				<i
					className="scheme-summary-swatch"
					aria-hidden="true"
					style={{ background: "var(--accent)" }}
				/>
				<small className="scheme-summary-label">
					{accentPresets.find(
						([, color]) => color === prefs.accentColor,
					)?.[0] ?? "Custom"}
				</small>
				<Icon name="chevron" size={13} />
			</summary>
			<div className="scheme-controls">
				<h3>Workspace accent</h3>
				<p>Navigation, focus and primary controls. Status colors stay fixed.</p>
				<div className="scheme-presets">
					{accentPresets.map(([name, color]) => (
						<button
							type="button"
							key={name}
							aria-pressed={prefs.accentColor === color}
							onClick={() => patch({ accentColor: color })}
						>
							<i
								aria-hidden="true"
								style={{
									background: color
										? adaptiveAccentPreview(color)
										: "var(--base-accent)",
								}}
							/>
							{name}
						</button>
					))}
				</div>
				<HexField
					name="Custom accent hex"
					color={prefs.accentColor}
					change={(accentColor) => patch({ accentColor })}
				/>
				<div className="scheme-sample atlas-scheme-preview">
					<div>
						<small>Workspace preview</small>
						<span className="scheme-link">Active link</span>
					</div>
					<span className="primary">Action preview</span>
				</div>
				<p>
					Custom hues adjust automatically for contrast in light and dark mode.
				</p>
				<h3 className="scheme-chart-title">Host graph colors</h3>
				<p>
					Choose a resource. Instance graphs can still be customized
					individually from their graph menu.
				</p>
				<fieldset className="scheme-graphs">
					<legend className="visually-hidden">Host graph</legend>
					{graphs.map((item) => (
						<button
							key={item[0]}
							type="button"
							aria-pressed={key === item[0]}
							onClick={() => choose(item)}
						>
							{item[1]}
						</button>
					))}
				</fieldset>
				<div className="scheme-graph-choice">
					<span>
						<i
							aria-hidden="true"
							style={{
								background: current.color
									? adaptiveGraphColor(current.color)
									: `var(--${token})`,
							}}
						/>
						{label} graph
					</span>
					<button
						className="link"
						type="button"
						disabled={current.color === null && current.dynamic}
						onClick={() => updateGraph(null, true)}
					>
						Reset graph
					</button>
				</div>
				<div
					className="atlas-graph-color-preview"
					aria-hidden="true"
					style={{
						color: current.color
							? adaptiveGraphColor(current.color)
							: `var(--${token})`,
					}}
				>
					<span>Color sample</span>
					<svg
						aria-hidden="true"
						viewBox="0 0 100 28"
						preserveAspectRatio="none"
					>
						<path
							d="M0 22L18 15 33 20 52 9 67 13 82 5 100 9"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							vectorEffect="non-scaling-stroke"
						/>
					</svg>
				</div>
				<div className="scheme-swatches">
					{graphPalette.map(([name, color]) => (
						<button
							key={color}
							type="button"
							data-tip={name}
							aria-label={`${name} ${label} graph`}
							aria-pressed={current.color === color}
							onClick={() => updateGraph(color)}
						>
							<i
								aria-hidden="true"
								style={{ background: adaptiveGraphColor(color) }}
							/>
						</button>
					))}
				</div>
				<HexField
					key={key}
					name={`${label} graph hex`}
					color={current.color}
					change={updateGraph}
				/>
				{threshold && (
					<button
						className="switch-row scheme-dynamic"
						type="button"
						role="switch"
						aria-checked={current.dynamic}
						onClick={() => updateGraph(current.color, !current.dynamic)}
					>
						Dynamic graph warnings
						<i />
					</button>
				)}
				<p>
					Disk Used remains green, yellow and red according to capacity; its
					colors aren't editable.
				</p>
				<button
					type="button"
					className="button scheme-reset"
					disabled={
						prefs.accentColor === null &&
						Object.keys(prefs.graphColors).length === 0
					}
					onClick={() => patch({ accentColor: null, graphColors: {} })}
				>
					<Icon name="restart" size={16} />
					Reset color scheme
				</button>
			</div>
		</details>
	);
}
