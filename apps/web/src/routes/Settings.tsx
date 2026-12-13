import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { request } from "../api/request";
import { FileSettings } from "../contracts";
import { send, useJob } from "./FileTools";

const groups = [
	["Server", "online-mode", "motd", "max-players", "white-list"],
	["World", "view-distance", "simulation-distance", "spawn-protection"],
	["Gameplay", "gamemode", "difficulty", "pvp", "allow-flight"],
] as const;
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
	base,
	isPublic,
}: {
	base: string;
	isPublic: boolean;
}) {
	const q = useQuery({
		queryKey: [base, "settings"],
		queryFn: async () => FileSettings.parse(await request(`${base}/settings`)),
		refetchOnWindowFocus: false,
		retry: false,
	});
	const [edits, edit] = useState<Record<string, string>>({}),
		[agree, accept] = useState(false);
	const form = useRef<HTMLFormElement>(null);
	const { run, busy, status } = useJob();
	useEffect(() => {
		function key(e: KeyboardEvent) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
				e.preventDefault();
				form.current?.requestSubmit();
			}
		}
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, []);
	if (q.isError)
		return (
			<button type="button" onClick={() => q.refetch()}>
				Retry loading settings
			</button>
		);
	const s = q.data;
	if (!s) return <p>Reading settings…</p>;
	const values = Object.fromEntries(s.entries.map((i) => [i.key, i.value]));
	const changes = s.entries
		.filter((i) => edits[i.key] !== undefined && edits[i.key] !== i.value)
		.map((i) => ({ key: i.key, value: edits[i.key] ?? "" }));
	return (
		<section className="server">
			<h2>Server settings</h2>
			{status}
			{s.restart_required && <strong>Restart required</strong>}
			{s.eula ? (
				<p>EULA accepted</p>
			) : (
				<div className="tools">
					<label>
						<input
							type="checkbox"
							checked={agree}
							onChange={(e) => accept(e.target.checked)}
						/>
						I agree to the{" "}
						<a
							href="https://www.minecraft.net/eula"
							target="_blank"
							rel="noreferrer"
						>
							Minecraft EULA
						</a>
					</label>
					<button
						type="button"
						disabled={!agree || busy}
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
			<p>Locked by daemon · {s.locked.join(" · ")}</p>
			<form
				className="fleet"
				ref={form}
				onSubmit={(e) => {
					e.preventDefault();
					if (changes.length)
						void run(async () => {
							await send(
								`${base}/settings`,
								{ revision: s.revision, changes },
								"PATCH",
							);
							edit({});
							await q.refetch();
						});
				}}
			>
				{groups.map(([title, ...keys]) => (
					<fieldset key={title} className="cards" disabled={busy}>
						<legend>{title}</legend>
						{keys.map((key) => {
							const value = edits[key] ?? values[key] ?? "",
								change = (v: string) => edit({ ...edits, [key]: v });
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
								<label htmlFor={key} key={key}>
									{key}
									{options ? (
										<select
											id={key}
											aria-label={key}
											value={value}
											onChange={(e) => change(e.target.value)}
										>
											{options.map((v) => (
												<option key={v}>{v}</option>
											))}
										</select>
									) : key === "motd" ? (
										<input
											id={key}
											aria-label={key}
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
									) : (
										<input
											type="number"
											required
											id={key}
											aria-label={key}
											min={
												key === "spawn-protection"
													? 0
													: key === "max-players"
														? 1
														: 3
											}
											max={key.endsWith("distance") ? 32 : 10000}
											value={value}
											onChange={(e) => change(e.target.value)}
										/>
									)}
									<small>{help[key]}</small>
									{isPublic && key === "online-mode" && value === "false" && (
										<strong role="alert">
											Public server with authentication disabled. Anyone can
											impersonate a player. Bind the backend privately before
											disabling online mode.
										</strong>
									)}
								</label>
							);
						})}
					</fieldset>
				))}
				<details>
					<summary>Raw file · editable keys only</summary>
					<pre>
						{s.entries
							.map((i) => `${i.key}=${edits[i.key] ?? i.value}`)
							.join("\n")}
					</pre>
				</details>
				{!!changes.length && (
					<div className="tools changes">
						<span>
							{isPublic &&
								(edits["online-mode"] ?? values["online-mode"]) === "false" && (
									<strong role="alert">
										Warning: public server allows unauthenticated players.{" "}
									</strong>
								)}
							Unsaved ·{" "}
							{changes
								.map((i) => `${i.key}: ${values[i.key]} → ${i.value}`)
								.join(", ")}
						</span>
						<button
							type="button"
							disabled={busy}
							onClick={() => {
								edit({});
								void q.refetch();
							}}
						>
							Discard
						</button>
						<button type="submit" disabled={busy}>
							Save changes
						</button>
					</div>
				)}
			</form>
		</section>
	);
}
