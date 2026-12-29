import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      include: ["src/**/*.ts"],
      provider: "v8",
    },
    environment: "node",
    // Native Linux fixtures deliberately make their process information unavailable.
    // Keep them separate from consumer tests that inspect the whole PID namespace.
    fileParallelism: process.platform !== "linux",
    include: ["test/**/*.test.ts"],
    maxWorkers: 8,
    testTimeout: 10_000,
  },
});
