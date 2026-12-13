import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "node", exclude: ["**/node_modules/**"] },
  resolve: {
    // `server-only` throws outside a React Server Components build; tests run in plain Node.
    alias: { "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)) },
  },
});
