import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));

/** Unit tests: fast, no database, no network. Run on every PR. */
export default defineConfig({
  resolve: {
    alias: {
      "@": src,
      // `server-only` throws outside a React Server environment; it is a no-op in tests.
      "server-only": fileURLToPath(new URL("./tests/support/empty-module.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/domain/**", "src/server/services/**", "src/server/auth/guards.ts", "src/lib/**"],
      reporter: ["text", "html", "lcov"],
    },
  },
});
