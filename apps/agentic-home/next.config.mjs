/**
 * Agentic Home (ADR-2026-11-26-05): the agentic workspace for Twin
 * conversations, agents, models, tools, skills, workflows, memory, plans,
 * evidence and traces. It is an experience layer: sign-in comes from One Auth,
 * and every read and action goes through the shared Gateway. It holds no
 * credentials and has no backend of its own.
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@spineworkspace/config", "@spineworkspace/design-system"],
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
