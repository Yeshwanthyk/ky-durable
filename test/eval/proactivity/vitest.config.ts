import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "proactivity-eval",
    environment: "node",
    include: ["test/eval/proactivity/**/*.test.ts"],
    testTimeout: 400_000
  }
});
