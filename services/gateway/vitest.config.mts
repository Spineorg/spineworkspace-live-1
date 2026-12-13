import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    server: {
      deps: {
        inline: ["@neondatabase/serverless"],
      },
    },
  },
  resolve: {
    alias: {
      // The Workers runtime module does not exist under Node; index.ts imports
      // WorkerEntrypoint from it for the co-hosted One Access resolvers.
      "cloudflare:workers": path.resolve(__dirname, "../../vitest-stubs/cloudflare-workers.ts"),
      "@spineworkspace/spine-schema": path.resolve(__dirname, "../../packages/spine-schema/src/index.ts"),
      "@neondatabase/serverless": path.resolve(__dirname, "node_modules/@neondatabase/serverless"),
    },
  },
});
