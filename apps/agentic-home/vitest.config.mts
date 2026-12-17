import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The workspace carries several React copies (18.3.1, 19.2.0, 19.2.6). A
// component rendered by one copy and serialised by another throws
// "Objects are not valid as a React child", so the test run is pinned to this
// app's own copies rather than whatever the workspace root resolves.
const require = createRequire(import.meta.url);
const reactDir = dirname(require.resolve("react/package.json"));
const reactDomDir = dirname(require.resolve("react-dom/package.json"));
// The design-system carries its own lucide-react, which resolves its own React.
// Point it at this app's copy so icons render with the same React as react-dom.
const lucideDir = dirname(require.resolve("lucide-react/package.json"));

export default defineConfig({
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    exclude: ["**/node_modules/**", "**/.next/**", "**/dist/**"],
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@spineworkspace/config/runtime-url-binding": fileURLToPath(
        new URL("../../packages/config/src/runtime-url-binding.ts", import.meta.url),
      ),
      "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)),
      react: reactDir,
      "react-dom": reactDomDir,
      "lucide-react": lucideDir,
    },
  },
});
