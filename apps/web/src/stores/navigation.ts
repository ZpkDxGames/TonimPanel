export const pages = [
	"Overview",
	"Daemon health",
	"Instances",
	"Activity",
	"Preferences",
] as const;
export type Page = (typeof pages)[number];
export const routes: Record<Page, string> = {
	Overview: "/overview",
	"Daemon health": "/health",
	Instances: "/instances",
	Activity: "/activity",
	Preferences: "/preferences",
};
export function selected(): Page {
	return (
		pages.find((p) => routes[p] === `/${location.pathname.split("/")[1]}`) ??
		"Overview"
	);
}
