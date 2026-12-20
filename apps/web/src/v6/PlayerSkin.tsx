import { useState } from "react";
import type { Player } from "./fixtures";

// Original pixel portraits for offline fixtures. A supplied skin overrides the sample.
const offlinePreview =
	import.meta.env.DEV &&
	new URLSearchParams(location.search).get("demo") === "1";
const looks = [
	[
		"#542e21",
		"#914621",
		"#f4bb89",
		"#177357",
		"hhhhhaaa",
		"ahhssssh",
		"hhsssssh",
	],
	[
		"#38283c",
		"#714362",
		"#a66347",
		"#56b1cf",
		"hhhhahhh",
		"hahhhhhh",
		"hasssshh",
	],
	[
		"#243853",
		"#3866a0",
		"#ffd1a6",
		"#305984",
		"aaaahhaa",
		"ahhhhhha",
		"hhssshhh",
	],
	[
		"#3e2823",
		"#624132",
		"#bd825d",
		"#533b2d",
		"ahhhaahh",
		"hhaahhhh",
		"hssssssh",
	],
	[
		"#795231",
		"#d99b41",
		"#edaf84",
		"#597d31",
		"haahaaah",
		"ahhahhha",
		"hhsshssh",
	],
] as const;
type Portrait = Pick<Player, "name" | "skin">;
function Head({ player, network }: { player: Portrait; network: boolean }) {
	const [broken, failed] = useState(false);
	const supplied = (window as Window & { tonimSkins?: Record<string, string> })
		.tonimSkins;
	const skin = player.skin ?? supplied?.[player.name];
	if (
		!broken &&
		typeof skin === "string" &&
		/^(data:image\/png;base64,|blob:)/i.test(skin)
	) {
		// The face and hat occupy the same atlas coordinates on 64×32 and 64×64 skins.
		const layer = (x: number) => (
			<svg
				aria-hidden="true"
				viewBox={`${x} 8 8 8`}
				width="100%"
				height="100%"
				overflow="hidden"
			>
				<image
					href={skin}
					width="64"
					height="64"
					preserveAspectRatio="xMinYMin meet"
					onError={() => failed(true)}
				/>
			</svg>
		);
		return (
			<svg aria-hidden="true" viewBox="0 0 8 8">
				{layer(8)}
				{layer(40)}
			</svg>
		);
	}
	if (!broken && network && /^[A-Za-z0-9_]{1,16}$/.test(player.name)) {
		return (
			<img
				alt=""
				src={`/api/chat/avatar/${encodeURIComponent(player.name)}`}
				referrerPolicy="no-referrer"
				loading="lazy"
				decoding="async"
				onError={() => failed(true)}
			/>
		);
	}
	if (!offlinePreview) {
		return (
			<svg aria-hidden="true" viewBox="0 0 8 8" shapeRendering="crispEdges">
				<path fill="currentColor" opacity=".26" d="M2 1h4v3H2zM1 5h6v3H1z" />
			</svg>
		);
	}
	const [h, a, s, e, top, fringe, bangs] =
		looks[
			Math.max(
				0,
				["Arden", "Cinder", "Juno", "Mica", "Rowan"].indexOf(player.name),
			)
		] ?? looks[0];
	const colors: Record<string, string> = {
		h,
		a,
		s,
		e,
		w: "#fff6ea",
		m: "#894636",
	};
	const pixels = new Map<string, string>();
	for (const [y, row] of [
		top,
		fringe,
		bangs,
		"hssssssh",
		"swessews",
		"sssaasss",
		"sssmmsss",
		"ssssssss",
	].entries()) {
		for (const [x, symbol] of Array.from(row).entries()) {
			pixels.set(symbol, `${pixels.get(symbol) ?? ""}M${x} ${y}h1v1h-1z`);
		}
	}
	return (
		<svg aria-hidden="true" viewBox="0 0 8 8" shapeRendering="crispEdges">
			{Array.from(pixels, ([symbol, d]) => (
				<path key={symbol} d={d} fill={colors[symbol]} />
			))}
			<path fill="#281308" opacity=".13" d="M0 0h1v7h7v1H0z" />
		</svg>
	);
}
export function PlayerSkin({
	player,
	headOnly = false,
	network = false,
}: {
	player: Portrait;
	headOnly?: boolean;
	network?: boolean;
}) {
	return (
		<span className="player-name">
			<span className="skin" role="img" aria-label={`${player.name} avatar`}>
				<Head key={player.skin ?? player.name} player={player} network={network} />
			</span>
			{!headOnly && player.name}
		</span>
	);
}
