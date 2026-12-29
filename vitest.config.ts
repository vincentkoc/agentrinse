import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      include: ["src/**/*.ts"],
      provider: "v8",
    },
    environment: "node",
    globalSetup: ["test/helpers/native-process-sample.ts"],
    include: ["test/**/*.test.ts"],
    maxWorkers: 8,
    testTimeout: 10_000,
  },
});
