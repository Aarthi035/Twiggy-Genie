import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Database tests must not run in parallel: they share one TEST_DATABASE_URL.
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 60_000
  }
});
