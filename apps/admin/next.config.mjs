/**
 * Platform Console.
 *
 * The console reads the estate on the server. The browser never calls the
 * gateway or the admin service directly, so there are no proxy rewrites and no
 * built-in service origins here — every origin resolves from environment
 * bindings inside the server adapters.
 *
 * Retired routes are redirected rather than dropped, so an existing bookmark
 * lands on the surface that replaced it.
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@spineworkspace/config", "@spineworkspace/design-system", "@spineworkspace/operator-auth"],
  async redirects() {
    return [
      { source: "/organizations", destination: "/tenants", permanent: true },
      { source: "/workspaces", destination: "/tenants", permanent: true },
      { source: "/users", destination: "/security", permanent: true },
      { source: "/connectors", destination: "/connections", permanent: true },
      { source: "/mcp-servers", destination: "/network/mcp", permanent: true },
      { source: "/status", destination: "/services", permanent: true },
      { source: "/approvals", destination: "/sentinels", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
