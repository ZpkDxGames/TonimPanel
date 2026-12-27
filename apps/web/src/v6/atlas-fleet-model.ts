import { selectableAtlasInstances } from "./atlas-topology";
import {
	healthyInstance,
	healthUnknown,
	resourceWarnings,
	type SampledInstance,
} from "./model";

export type FleetFilter = "all" | "online" | "attention";
export function atlasFleetMatches(s: SampledInstance, filter: FleetFilter) {
	return (
		filter === "all" ||
		(filter === "online" && healthyInstance(s)) ||
		(filter === "attention" &&
			(s.state === "degraded" ||
				s.state === "crashed" ||
				resourceWarnings(s).length > 0 ||
				healthUnknown(s) ||
				(s.state === "online" && !healthyInstance(s))))
	);
}
export function atlasFleetSelection(
	list: readonly SampledInstance[],
	chosen: string | undefined,
	pilotVisible: boolean,
) {
	const exact = selectableAtlasInstances(list);
	if (chosen === "@pilot") return { pilot: pilotVisible, instance: undefined };
	if (chosen !== undefined)
		return { pilot: false, instance: exact.find((s) => s.id === chosen) };
	return { pilot: exact.length === 0 && pilotVisible, instance: exact[0] };
}
