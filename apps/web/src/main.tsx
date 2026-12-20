/// <reference types="vite/client" />

// Every browser entry point loads the same v6 application and its own assets.
import "./v6/main";

// Update only the root worker shipped by the former panel; never register one
// for a fresh v6 browser or touch other same-origin applications' workers.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
	void navigator.serviceWorker
		.getRegistration("/")
		.then(async (registration) => {
			if (registration?.scope !== new URL("/", location.href).href) return;
			const oldWorker = registration.active;
			if (oldWorker?.scriptURL !== new URL("/sw.js", location.href).href)
				return;
			await registration.update();
		})
		.catch(() => console.warn("Old TonimPanel shell cache could not be retired."));
}
