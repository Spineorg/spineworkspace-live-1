import type { HttpBindings } from "@hono/node-server";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { serveStaticFiles } from "./lib/vite";

describe("Platform browser sign-in policy", () => {
  it("allows Clerk scripts on app responses while keeping unrelated script origins blocked", async () => {
    vi.stubEnv("CLERK_FRONTEND_HOST", "clerk.example.com");
    try {
      const app = new Hono<{ Bindings: HttpBindings }>();
      serveStaticFiles(app);
      app.get("/policy-check", c => c.text("ok"));
      const response = await app.request("/policy-check");
      const policy = response.headers.get("content-security-policy");
      expect(policy).toContain("script-src 'self' https://clerk.example.com ");
      expect(policy).toContain("frame-ancestors 'self'");
      expect(policy).not.toContain("script-src 'self' https:;");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
