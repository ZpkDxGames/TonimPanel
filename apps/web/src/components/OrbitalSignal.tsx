import { useEffect, useId, useRef, useState } from "react";

export function OrbitalSignal() {
	const prefix = useId();
	const scene = useRef<SVGSVGElement>(null);
	const [visible, setVisible] = useState(false);
	const [tabVisible, setTabVisible] = useState(!document.hidden);
	useEffect(() => {
		const node = scene.current;
		if (!node) return;
		const observer = new IntersectionObserver(([entry]) =>
			setVisible(entry?.isIntersecting ?? false),
		);
		observer.observe(node);
		const sync = () => setTabVisible(!document.hidden);
		document.addEventListener("visibilitychange", sync);
		return () => {
			observer.disconnect();
			document.removeEventListener("visibilitychange", sync);
		};
	}, []);
	return (
		<svg
			ref={scene}
			className="ops-orbit-scene"
			viewBox="0 0 360 260"
			aria-hidden="true"
			data-motion={visible && tabVisible ? "running" : "paused"}
		>
			<defs>
				<radialGradient id={`${prefix}-halo`}>
					<stop stopColor="var(--orbit-halo)" stopOpacity=".52" />
					<stop offset="1" stopColor="var(--orbit-halo)" stopOpacity="0" />
				</radialGradient>
				<radialGradient id={`${prefix}-core`} cx=".35" cy=".24" r=".85">
					<stop stopColor="var(--orbit-white)" />
					<stop offset=".3" stopColor="var(--orbit-light)" />
					<stop offset=".74" stopColor="var(--orbit-rich)" />
					<stop offset="1" stopColor="var(--orbit-deep)" />
				</radialGradient>
				<linearGradient id={`${prefix}-ring`} x1="0" y1="0" x2="1" y2="1">
					<stop stopColor="var(--orbit-cyan)" />
					<stop offset=".5" stopColor="var(--orbit-rich)" stopOpacity=".18" />
					<stop offset="1" stopColor="var(--orbit-light)" />
				</linearGradient>
			</defs>
			<circle cx="180" cy="130" r="122" fill={`url(#${prefix}-halo)`} />
			<circle
				cx="180"
				cy="130"
				r="103"
				fill="none"
				stroke="var(--orbit-track)"
				strokeDasharray="1 6"
			/>
			<g className="ops-orbit-long">
				<ellipse
					cx="180"
					cy="130"
					rx="143"
					ry="63"
					fill="none"
					stroke={`url(#${prefix}-ring)`}
					strokeWidth="1.6"
					transform="rotate(-29 180 130)"
				/>
				<ellipse
					cx="180"
					cy="130"
					rx="132"
					ry="54"
					fill="none"
					stroke="var(--orbit-track)"
					transform="rotate(-29 180 130)"
				/>
				<circle cx="303" cy="72" r="3.6" fill="var(--orbit-cyan)" />
			</g>
			<g className="ops-orbit-short">
				<ellipse
					cx="180"
					cy="130"
					rx="112"
					ry="47"
					fill="none"
					stroke={`url(#${prefix}-ring)`}
					strokeWidth="2"
					transform="rotate(54 180 130)"
				/>
				<circle cx="244" cy="216" r="3" fill="var(--orbit-light)" />
			</g>
			<g className="ops-orbit-core">
				<circle cx="180" cy="130" r="66" fill={`url(#${prefix}-core)`} />
				<circle
					cx="180"
					cy="130"
					r="66"
					fill="none"
					stroke="var(--orbit-light)"
					strokeOpacity=".5"
				/>
				<ellipse
					cx="162"
					cy="105"
					rx="25"
					ry="12"
					transform="rotate(-35 162 105)"
					fill="var(--orbit-white)"
					opacity=".17"
				/>
			</g>
		</svg>
	);
}
