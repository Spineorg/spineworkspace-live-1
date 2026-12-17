import { defineConfig } from "vitest/config";

// Browser tests build the app and drive it with Playwright, so they run one file at a time with long timeouts.
export default defineConfig({
  test: {
    include: ["tests/**/*.spec.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});
