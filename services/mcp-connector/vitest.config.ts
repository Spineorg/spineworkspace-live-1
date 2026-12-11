import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Node's runner owns test/*.test.ts. The archived pre-1.1.0 contract
    // suite lives outside src and is not evidence for the ratified 29-tool API.
    include: ["src/**/*.test.ts"],
  },
});
