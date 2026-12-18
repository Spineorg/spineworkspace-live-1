const path = require("path");
const devServer = process.env.NODE_ENV === "production" ? null : require("@hono/vite-dev-server").default;
const react = require("@vitejs/plugin-react").default;
const vite = require("vite");

module.exports = vite.defineConfig({
  base: process.env.PLATFORM_DEV_BASE || "/",
  plugins: [
    {
      name: "kimi-preview-host",
      config(config) {
        const hosts = config.server?.allowedHosts;
        if (hosts === true || hosts?.includes("3000.proxy.internal")) return;
        return { server: { allowedHosts: ["3000.proxy.internal"] } };
      },
    },
    devServer ? devServer({ entry: "api/boot.ts", exclude: [/^\/(?!api\/).*$/] }) : null,
    react(),
  ],
  server: {
    port: 3001,
    strictPort: true,
    allowedHosts: true,
  },
  ssr: {
    external: ["@spineworkspace/database", "mysql2", "postgres"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@contracts": path.resolve(__dirname, "./contracts"),
      "@db": path.resolve(__dirname, "./db"),
      db: path.resolve(__dirname, "./db"),
    },
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
});
