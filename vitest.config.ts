import { defineConfig } from "vitest/config";

// Not UTC, so that a wrong time zone shows.
process.env.TZ = "Europe/Berlin";

export default defineConfig({
    test: {
        projects: [
            {
                extends: "./vite.config.ts",
                test: {
                    name: "core",
                    include: ["tests/integration/**/*.test.ts", "tests/contract/fake.contract.test.ts"],
                    environment: "node",
                },
            },
            {
                extends: "./vite.config.ts",
                test: {
                    name: "ui",
                    include: ["tests/ui/**/*.test.tsx"],
                    environment: "jsdom",
                    setupFiles: ["tests/support/uiSetup.ts"],
                    // A whole way through the window takes some seconds, and longer on a busy computer.
                    testTimeout: 20_000,
                },
            },
            {
                extends: "./vite.config.ts",
                test: { name: "live", include: ["tests/contract/live.contract.test.ts"], environment: "node", testTimeout: 60_000, hookTimeout: 120_000 },
            },
        ],
    },
});
