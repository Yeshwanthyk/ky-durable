import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "cards-eval",
    environment: "node",
    include: ["test/eval/cards/**/*.test.ts"],
    testTimeout: 600_000
  }
});
