import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "webkit",
    testTimeout: 45_000,
    expect: { poll: { timeout: 10_000 } },
    maxWorkers: process.env.CI ? 2 : undefined,
    env: {
      PAPRIKA_BROWSER: "webkit",
    },
  },
});
