import { useSyncExternalStore } from "react";
const key = "pinned-instances";
function subscribe(fn: () => void) {
	window.addEventListener("pins", fn);
	window.addEventListener("storage", fn);
	return () => {
		window.removeEventListener("pins", fn);
		window.removeEventListener("storage", fn);
	};
}
export function usePins() {
	return useSyncExternalStore(subscribe, () => localStorage.getItem(key) ?? "")
		.split(",")
		.filter(Boolean);
}
export function pin(id: string) {
	const list = new Set(
		(localStorage.getItem(key) ?? "").split(",").filter(Boolean),
	);
	if (list.has(id)) list.delete(id);
	else list.add(id);
	localStorage.setItem(key, [...list].join(","));
	window.dispatchEvent(new Event("pins"));
}
