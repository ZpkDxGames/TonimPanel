import { defineConfig } from "vite";

export default defineConfig({
	build: {
		outDir: "../daemon/internal/webui/dist",
		emptyOutDir: true,
		rollupOptions: {
			output: {
				manualChunks(id) {
					// Keep dependency caching independent of the single v6 workspace.
					if (id.includes("/node_modules/")) return "vendor";
				},
			},
		},
	},
});
