import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
  },
  resolve: {
    alias: {
      "@spineworkspace/spine-schema": path.resolve(
        __dirname,
        "../../packages/spine-schema/src/index.ts"
      ),
    },
  },
});
