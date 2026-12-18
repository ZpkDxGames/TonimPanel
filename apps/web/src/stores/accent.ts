import { useSyncExternalStore } from "react";

export const accentPresets = ["sapphire", "cyber-mint", "indigo"] as const;
export type AccentPreset = (typeof accentPresets)[number];
export const accentPreferenceKey = "tonimpanel.accent";

export function normalizeAccent(value: unknown): AccentPreset {
	return value === "cyber-mint" || value === "indigo" ? value : "sapphire";
}

const listeners = new Set<() => void>();

function snapshot(): AccentPreset {
	return normalizeAccent(document.documentElement.dataset.theme);
}

function applyAccent(accent: AccentPreset) {
	document.documentElement.dataset.theme = accent;
	for (const notify of listeners) notify();
}

function onStorage(event: StorageEvent) {
	if (event.key === accentPreferenceKey || event.key === null)
		applyAccent(normalizeAccent(event.newValue));
}

function subscribe(notify: () => void) {
	if (listeners.size === 0) window.addEventListener("storage", onStorage);
	listeners.add(notify);
	return () => {
		listeners.delete(notify);
		if (listeners.size === 0) window.removeEventListener("storage", onStorage);
	};
}

export function setAccent(accent: AccentPreset) {
	applyAccent(normalizeAccent(accent));
	try {
		localStorage.setItem(accentPreferenceKey, accent);
	} catch {
		// The current accent still applies without persistence.
	}
}

export function useAccent() {
	return useSyncExternalStore(subscribe, snapshot, () => "sapphire");
}
