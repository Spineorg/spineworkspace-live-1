import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "fs";
import path from "path";
import { withClerkPolicy } from "../../../../contracts/clerk-policy.mjs";

type App = Hono<{ Bindings: HttpBindings }>;

export function serveStaticFiles(app: App) {
  const distPath = path.resolve(import.meta.dirname, "../dist/public");
  // Clerk's sign-in script and its challenge frames come from the configured
  // Clerk frontend host; every other script origin stays blocked.
  const policy = withClerkPolicy(
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https: wss:; form-action 'self'",
    process.env.CLERK_FRONTEND_HOST || undefined,
  );

  app.use("*", async (c, next) => {
    if (c.req.path.split("/").some(segment => segment.startsWith("."))) {
      return c.body(null, 404);
    }
    await next();
    c.res.headers.set("x-frame-options", "SAMEORIGIN");
    c.res.headers.set("content-security-policy", policy);
  });

  app.use("*", serveStatic({ root: "./dist/public" }));

  app.notFound((c) => {
    const accept = c.req.header("accept") ?? "";
    if (!accept.includes("text/html")) {
      return c.json({ error: "Not Found" }, 404);
    }
    const indexPath = path.resolve(distPath, "index.html");
    const content = fs.readFileSync(indexPath, "utf-8");
    return c.html(content);
  });
}
