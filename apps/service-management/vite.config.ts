import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@contracts": path.resolve(__dirname, "../../contracts") } },
  server: { port: 3010, strictPort: true },
  preview: { port: 3010, strictPort: true },
  build: { outDir: "dist" },
});
