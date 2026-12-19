import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";

// The offline panel keeps vendor diagnostic IDs without links to external decoders.
export default defineConfig({
	plugins: [
		tailwind(),
		{
			name: "offline-diagnostic-text",
			apply: "build",
			renderChunk(code) {
				return code
					.replaceAll("https://react.dev/errors/", "React error #")
					.replaceAll("https://redux.js.org/Errors?code=", "Redux error #")
					.replaceAll(
						"https://redux-toolkit.js.org/Errors?code=",
						"Redux Toolkit error #",
					)
					.replaceAll("https://bit.ly/3cXEKWf", "Immer error reference");
			},
		},
	],
	build: {
		assetsInlineLimit: 0,
		outDir: "../daemon/internal/webui/dist",
		emptyOutDir: true,
	},
});
