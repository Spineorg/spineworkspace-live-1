import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import devServer from "@hono/vite-dev-server";

export default defineConfig({
  plugins: [
    react(),
    devServer({ entry: "api/boot.ts", exclude: [/^\/(?!api\/).*$/] }),
  ],
  server: { host: "0.0.0.0", port: 3000, allowedHosts: ["3000.proxy.internal"] },
  build: { outDir: "dist/public" },
});
