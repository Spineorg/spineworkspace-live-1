import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@spineworkspace/types": join(dirname(fileURLToPath(import.meta.url)), "../types/src/index.ts"),
    },
  },
  test: {
    environment: "node",
  },
});
