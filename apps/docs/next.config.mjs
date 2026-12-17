import path from "path";
import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import("next").NextConfig} */
const nextConfig = {
  transpilePackages: [
    "@spineworkspace/ui",
    "@spineworkspace/sdk",
    "@spineworkspace/types",
    "@spineworkspace/config",
  ],
  turbopack: { root: path.resolve(__dirname, "../..") },
  images: { unoptimized: true },
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-tabs",
    ],
  },
  poweredByHeader: false,
};
export default nextConfig;
