import { defineConfig } from "tsup";

export default defineConfig({
	entry: ["src/index.ts", "src/sveltekit.ts"],
	format: ["esm", "cjs"],
	dts: { entry: ["src/index.ts", "src/sveltekit.ts", "src/build.ts"] },
	sourcemap: true,
	clean: true,
	target: "node18",
});
