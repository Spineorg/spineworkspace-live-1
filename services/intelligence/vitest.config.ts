import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export default defineConfig({
  test: {
    environment: "node",
  },
  resolve: {
    alias: {
      "@spineworkspace/cloudflare-adapters": path.join(root, "packages/cloudflare-adapters/src/index.ts"),
    },
  },
});
