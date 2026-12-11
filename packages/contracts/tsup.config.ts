import { defineConfig } from "tsup";

/**
 * One entry per public subpath in package.json "exports", so every import path the package advertises exists in
 * dist. The internal @spineworkspace/context-contracts and @spineworkspace/types packages are not published: their
 * code and declarations are bundled in, so the published package installs on its own.
 */
const subpaths = ["surfaces", "projections", "commands", "events", "capabilities", "availability", "errors", "runtime-status", "infrastructure", "platform-runtime"];

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "tenant-mcp-pool": "src/tenant-mcp-pool.ts",
    ...Object.fromEntries(subpaths.map((name) => [`${name}/index`, `src/${name}/index.ts`])),
  },
  format: ["esm", "cjs"],
  dts: { resolve: [/^@spineworkspace\//] },
  noExternal: [/^@spineworkspace\//],
  splitting: false,
  sourcemap: false,
  clean: true,
});
