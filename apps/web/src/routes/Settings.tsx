import { DraftGuard } from "../components/DraftGuard";
import { ConfirmDialog } from "../components/primitives/Modal";
import { RequestError } from "../api/request";
import { useQuery } from "@tanstack/react-query";
import {
	CheckCircle2,
	LockKeyhole,
	Save,
	Settings2,
	ShieldCheck,
	Undo2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { request } from "../api/request";
import { ManageNumber, ManageSelect } from "../components/ManagementControls";
import {
	ManagementPanel,
	ManagementWorkspace,
} from "../components/ManagementWorkspace";
import { FileSettings } from "../contracts";
import { send, useJob } from "./FileTools";
import { revealSettingsFocus } from "./settingsFocus";

const groups = [
	["Server", "online-mode", "motd", "max-players", "white-list"],
	["World", "view-distance", "simulation-distance", "spawn-protection"],
	["Gameplay", "gamemode", "difficulty", "pvp", "allow-flight"],
] as const;
const settingLabels: Record<string, string> = {
	"online-mode": "Online authentication",
	motd: "Server list message",
	"max-players": "Player capacity",
	"white-list": "Allowlist required",
	"view-distance": "View distance",
	"simulation-distance": "Simulation distance",
	"spawn-protection": "Spawn protection",
	gamemode: "Game mode",
	difficulty: "Difficulty",
	pvp: "Player vs player",
	"allow-flight": "Allow flight",
};
const help: Record<string, string> = {
	"online-mode": "Authenticate players with Mojang",
	motd: "Server list description · up to 256 bytes",
	"max-players": "Player slots · 1–10,000",
	"white-list": "Restrict access to listed players",
	"view-distance": "Chunks sent to each player · 3–32",
	"simulation-distance": "Active chunks around players · 3–32",
	"spawn-protection": "Protected radius in blocks · 0–10,000",
	gamemode: "Default mode for new players",
	difficulty: "World difficulty",
	pvp: "Allow damage between players",
	"allow-flight": "Allow flight without a server kick",
};
export default function Settings({
	locked,
	base,
	isPublic,
}: {
	base: string;
	isPublic: boolean;
	locked: boolean;
}) {
	const q = useQuery({
		queryKey: [base, "settings"],
		queryFn: async () => FileSettings.parse(await request(`${base}/settings`)),
		refetchOnWindowFocus: false,
		retry: false,
	});
	const [edits, edit] = useState<Record<string, string>>({}),
		[agree, accept] = useState(false);
	const [review, show] = useState(false);
	const [original, begin] = useState<ReturnType<typeof FileSettings.parse>>();
	const form = useRef<HTMLFormElement>(null);
	const { run, busy, status } = useJob(
		`Server settings · ${base.split("/").at(-1)}`,
		locked,
	);
	useEffect(() => {
		function key(e: KeyboardEvent) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
				e.preventDefault();
				if (!document.querySelector("dialog[open]"))
					form.current?.requestSubmit();
			}
		}
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, []);
	const s = original ?? q.data;
	const conflict = !!original && original.revision !== q.data?.revision;
	const target = base.split("/").at(-1);
	if (!s)
		return (
			<ManagementWorkspace
				title="Server properties"
				description="Permitted configuration keys"
				Icon={Settings2}
			>
				<ManagementPanel
					title={q.isError ? "Settings unavailable" : "Reading settings…"}
					Icon={LockKeyhole}
				>
					{q.isError ? (
						<>
							<p role="alert">
								Settings could not be loaded. No changes were made.
							</p>
							<button
								type="button"
								onFocus={(event) => revealSettingsFocus(event.currentTarget)}
								onClick={() => q.refetch()}
							>
								Retry loading settings
							</button>
						</>
					) : (
						<output>Waiting for server configuration.</output>
					)}
				</ManagementPanel>
			</ManagementWorkspace>
		);
	const values = Object.fromEntries(s.entries.map((i) => [i.key, i.value]));
	const changes = s.entries
		.filter((i) => edits[i.key] !== undefined && edits[i.key] !== i.value)
		.map((i) => ({ key: i.key, value: edits[i.key] ?? "" }));
	return (
		<ManagementWorkspace
			title="Server properties"
			description="server.properties · Changes may require a restart."
			Icon={Settings2}
			summary={<span>{changes.length} unsaved</span>}
		>
			{status}
			<div className="manage-grid tp-settings-status" data-layout="equal">
				<ManagementPanel title="EULA & restart" Icon={ShieldCheck}>
					{s.restart_required && <strong>Restart required</strong>}
					{s.eula ? (
						<p className="manage-result-inline">
							<CheckCircle2 size={18} aria-hidden="true" /> EULA accepted
						</p>
					) : (
						<div className="manage-eula">
							<label className="manage-consent">
								<input
									type="checkbox"
									checked={agree}
									onChange={(e) => accept(e.target.checked)}
								/>
								I agree to the Minecraft EULA, which I have read separately on
								the official Minecraft site.
							</label>
							<button
								type="button"
								className="manage-primary"
								disabled={!agree || busy || locked}
								onClick={() =>
									run(async () => {
										await send(`${base}/eula`, { accept: true });
										await q.refetch();
									})
								}
							>
								Accept EULA
							</button>
						</div>
					)}
				</ManagementPanel>
				<ManagementPanel title="Daemon-owned configuration" Icon={LockKeyhole}>
					<p className="manage-note">Protected keys are read-only.</p>
					<div className="manage-locked-keys">
						{s.locked.map((key) => (
							<code key={key}>{key}</code>
						))}
					</div>
				</ManagementPanel>
			</div>
			<form
				className="fleet"
				ref={form}
				onFocusCapture={(event) => {
					if (event.target instanceof HTMLElement)
						revealSettingsFocus(event.target);
				}}
				onSubmit={(e) => {
					e.preventDefault();
					if (changes.length && !busy && !review) show(true);
				}}
			>
				<div className="manage-settings-grid">
					{groups.map(([title, ...keys]) => (
						<fieldset key={title} className="manage-panel" disabled={busy}>
							<legend>{title}</legend>
							{keys.map((key) => {
								const value = edits[key] ?? values[key] ?? "",
									change = (v: string) => {
										const next = { ...edits, [key]: v };
										if (v === values[key]) delete next[key];
										edit(next);
										begin(Object.keys(next).length ? s : undefined);
									};
								if (!(key in values) || s.locked.includes(key)) return null;
								const options =
									key === "gamemode"
										? ["survival", "creative", "adventure", "spectator"]
										: key === "difficulty"
											? ["peaceful", "easy", "normal", "hard"]
											: [
														"online-mode",
														"pvp",
														"white-list",
														"allow-flight",
													].includes(key)
												? ["true", "false"]
												: null;
								return (
									<div
										key={key}
										className="manage-setting-field"
										data-changed={changes.some((i) => i.key === key)}
									>
										<div className="manage-field-title">
											<label htmlFor={key}>
												<strong>{settingLabels[key] ?? key}</strong>
											</label>
											{changes.some((i) => i.key === key) && (
												<small className="manage-edited">Edited</small>
											)}
										</div>
										{options ? (
											<ManageSelect
												status={
													value === "true"
														? "enabled"
														: value === "false"
															? "disabled"
															: undefined
												}
												id={key}
												aria-label={key}
												aria-describedby={`${key}-help`}
												value={value}
												onValue={change}
											>
												{options.map((v) => (
													<option key={v} value={v}>
														{v === "true"
															? "Enabled"
															: v === "false"
																? "Disabled"
																: v.charAt(0).toUpperCase() + v.slice(1)}
													</option>
												))}
											</ManageSelect>
										) : key === "motd" ? (
											<div className="mg-text-meter">
												<input
													id={key}
													aria-label={key}
													aria-describedby={`${key}-help`}
													value={value}
													maxLength={256}
													onChange={(e) => {
														const v = e.target.value;
														e.target.setCustomValidity(
															v.trim() !== v ||
																v.includes("\\") ||
																new TextEncoder().encode(v).length > 256
																? "Use up to 256 bytes without backslashes or outer spaces"
																: "",
														);
														change(v);
													}}
												/>
												<span className="mg-byte-count">
													{new TextEncoder().encode(value).length}/256 bytes
												</span>
											</div>
										) : (
											<ManageNumber
												label={settingLabels[key] ?? key}
												unit={
													key.endsWith("distance")
														? "chunks"
														: key === "max-players"
															? "slots"
															: "blocks"
												}
												id={key}
												aria-label={key}
												aria-describedby={`${key}-help`}
												min={
													key === "spawn-protection"
														? 0
														: key === "max-players"
															? 1
															: 3
												}
												max={key.endsWith("distance") ? 32 : 10000}
												value={value}
												onValue={change}
											/>
										)}
										<small id={`${key}-help`}>{help[key]}</small>
										{isPublic && key === "online-mode" && value === "false" && (
											<strong role="alert">
												Public server with authentication disabled. Anyone can
												impersonate a player. Bind the backend privately before
												disabling online mode.
											</strong>
										)}
									</div>
								);
							})}
						</fieldset>
					))}
				</div>
				<details className="manage-panel tp-raw-settings">
					<summary>Raw file · editable keys only</summary>
					<pre>
						{s.entries.map((i, index) => (
							<span className="tp-config-line" key={i.key}>
								<span className="tp-config-number" aria-hidden="true">
									{index + 1}{" "}
								</span>
								<span className="tp-config-key">{i.key}</span>=
								<span
									className="tp-config-value"
									data-edited={
										edits[i.key] !== undefined && edits[i.key] !== i.value
									}
								>
									{edits[i.key] ?? i.value}
								</span>
								{"\n"}
							</span>
						))}
					</pre>
				</details>
				{!!changes.length && (
					<div className="manage-changebar changes">
						<div className="manage-change-copy">
							{isPublic &&
								(edits["online-mode"] ?? values["online-mode"]) === "false" && (
									<strong role="alert">
										Warning: public server allows unauthenticated players.{" "}
									</strong>
								)}
							<strong>
								{changes.length} unsaved{" "}
								{changes.length === 1 ? "change" : "changes"}
							</strong>
							{conflict && (
								<strong role="alert">
									Server file changed. Review both versions before discarding.
								</strong>
							)}
						</div>
						<div className="manage-change-actions">
							<button
								type="button"
								disabled={busy}
								onClick={() => {
									form.current
										?.querySelector<HTMLInputElement>("#motd")
										?.setCustomValidity("");
									edit({});
									begin(undefined);
									show(false);
									void q.refetch();
								}}
							>
								<Undo2 size={16} aria-hidden="true" /> Discard
							</button>
							<button type="submit" className="manage-primary" disabled={busy}>
								<Save size={16} aria-hidden="true" /> Review changes
							</button>
						</div>
					</div>
				)}
			</form>
			<DraftGuard
				dirty={!!changes.length}
				busy={busy}
				label={`server.properties · ${target}`}
			/>
			{review && changes.length > 0 && (
				<ConfirmDialog
					title="Review changes"
					description={`server.properties · ${target}`}
					close={() => show(false)}
					busy={busy}
					footerHint={
						locked
							? "Waiting for current server state."
							: conflict
								? "Reload the file before saving."
								: "Saving does not restart the server."
					}
					action={
						<button
							type="button"
							disabled={busy || locked || conflict || q.isError}
							onClick={async () => {
								if (
									location.pathname !== `/instances/${target}/settings` ||
									busy ||
									conflict
								)
									return;
								const ok = await run(async () => {
									try {
										await send(
											`${base}/settings`,
											{ revision: s.revision, changes },
											"PATCH",
										);
									} catch (e) {
										if (e instanceof RequestError && e.status === 409)
											await q.refetch();
										throw e;
									}
									edit({});
									begin(undefined);
									show(false);
									await q.refetch();
								}, "Properties saved");
								if (!ok && q.isError) show(false);
							}}
						>
							{busy ? "Saving…" : "Save changes"}
						</button>
					}
				>
					{isPublic &&
						(edits["online-mode"] ?? values["online-mode"]) === "false" && (
							<p role="alert">
								Authentication is disabled. Anyone can impersonate a player on
								this public server.
							</p>
						)}
					{conflict && (
						<p role="alert">
							The server file changed. Your edits are preserved.
						</p>
					)}
					{q.isError && (
						<button type="button" onClick={() => q.refetch()}>
							Retry reading server file
						</button>
					)}
					<ul className="property-diff">
						{changes.map((i) => (
							<li key={i.key}>
								<strong>{settingLabels[i.key] ?? i.key}</strong>{" "}
								<code>{i.key}</code>
								<span className="tp-diff-values">
									<del>
										<span className="sr-only">Before </span>
										{values[i.key] || "(empty)"}
									</del>
									<span aria-hidden="true">→</span>
									<ins>
										<span className="sr-only">Proposed </span>
										{i.value || "(empty)"}
									</ins>
								</span>
								{conflict && (
									<small>
										Current server value ·{" "}
										{q.data?.entries.find((v) => v.key === i.key)?.value ??
											"Unavailable"}
									</small>
								)}
							</li>
						))}
					</ul>
					{status}
				</ConfirmDialog>
			)}
		</ManagementWorkspace>
	);
}
