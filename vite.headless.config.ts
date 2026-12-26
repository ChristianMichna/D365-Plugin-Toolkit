import { defineConfig } from "vite";
import { helperFile } from "./scripts/helperFile.ts";

/** The entry for AI agents: one CommonJS file next to the window, because PPTB loads it in Node. It ends in .cjs, because package.json says "module". */
export default defineConfig({
    publicDir: false,
    plugins: [helperFile()],
    build: {
        outDir: "dist",
        emptyOutDir: false,
        target: "node20",
        lib: { entry: "src/headless.ts", formats: ["cjs"], fileName: () => "headless.cjs" },
        rolldownOptions: { external: /^node:/ },
    },
});
