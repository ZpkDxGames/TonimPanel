import {
	CircleCheck,
	CircleSlash,
	LoaderCircle,
	OctagonX,
	TriangleAlert,
} from "lucide-react";
import type { FleetStatus } from "../fleet/fleetModel";

export function StateChip({
	status,
	reason,
	className = "",
}: {
	status: FleetStatus;
	reason?: string | null;
	className?: string;
}) {
	const transitional =
		status === "starting" || status === "stopping" || status === "restarting";
	const tone =
		status === "online"
			? "online"
			: status === "crashed"
				? "crashed"
				: status === "degraded" || transitional
					? "warn"
					: "idle";
	const Icon =
		status === "online"
			? CircleCheck
			: status === "crashed"
				? OctagonX
				: status === "degraded"
					? TriangleAlert
					: transitional
						? LoaderCircle
						: CircleSlash;

	return (
		<span
			className={`dk-chip ${className}`.trim()}
			data-tone={tone}
			data-transitional={transitional ? "true" : undefined}
			title={reason || undefined}
		>
			<Icon size={14} aria-hidden="true" />
			<span>{status}</span>
		</span>
	);
}
