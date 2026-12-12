import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Route parity between this package's Worker entry and the live Worker
 * `spineworkspace-mcp-connector`.
 *
 * LIVE_ROUTES is the live route table in registration order. It was read from
 * the `app.<method>(path)` registrations of the deployed bundle (deployed
 * 2026-11-24); canonical spineworkspace-live@85430ae
 * services/mcp-connector/src/index.ts registers the same 32 routes in the same
 * order. auth.spineworkspace.com reaches the sign-in routes through the
 * Gateway's `/oauth/*` proxy, and the Gateway calls `POST /`, the SSE paths and
 * `/v1/continuity-bridge/*` over its MCP_CONNECTOR binding.
 */
const LIVE_ROUTES = [
  ["GET", "/.well-known/oauth-protected-resource"],
  ["GET", "/.well-known/oauth-protected-resource/mcp"],
  ["GET", "/.well-known/oauth-authorization-server"],
  ["GET", "/.well-known/openid-configuration"],
  ["GET", "/.well-known/jwks.json"],
  ["GET", "/oauth/authorize"],
  ["GET", "/oauth/login"],
  ["POST", "/oauth/login"],
  ["GET", "/oauth/callback"],
  ["GET", "/oauth/logout"],
  ["POST", "/oauth/authorize/confirm"],
  ["POST", "/oauth/token"],
  ["POST", "/oauth/register"],
  ["POST", "/oauth/revoke"],
  ["GET", "/"],
  ["GET", "/health"],
  ["GET", "/connectors/chatgpt"],
  ["GET", "/connectors/claude-desktop"],
  ["GET", "/config/mcp-server"],
  ["GET", "/tools"],
  ["POST", "/invoke"],
  ["POST", "/v1/continuity-bridge/active-context"],
  ["GET", "/v1/continuity-bridge/active-context"],
  ["POST", "/v1/continuity-bridge/resolve"],
  ["POST", "/v1/continuity-bridge/actions"],
  ["POST", "/v1/continuity-bridge/tools/:toolName"],
  ["POST", "/v1/mcp/save_session_memory"],
  ["POST", "/v1/mcp/capture_session"],
  ["POST", "/"],
  ["GET", "/sse"],
  ["POST", "/sse/message"],
  ["ALL", "/mcp"],
] as const;

// Registered around the routes by the live Worker: CORS, request id, the OAuth
// resource gate and the /invoke rate limit before them; the not-found fallback after.
const LIVE_MIDDLEWARE = [["ALL", "/*"], ["ALL", "/*"], ["ALL", "/*"], ["ALL", "/invoke"]];
const LIVE_FALLBACK = ["ALL", "/*"];

const AUTHORIZATION_SERVER_PATHS = /^\/(?:oauth\/|\.well-known\/(?:oauth-authorization-server|openid-configuration|jwks\.json)$)/;

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const wranglerToml = join(packageRoot, "wrangler.toml");
const wranglerConfig = existsSync(wranglerToml) ? readFileSync(wranglerToml, "utf8") : null;
const topLevel = (key: string) => wranglerConfig?.split(/^\[/m)[0].match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m"))?.[1] ?? null;
// `wrangler deploy --env prod` updates the live Worker; the top-level target is a development Worker.
const prodName = wranglerConfig?.split(/^\[env\.prod\]\s*$/m)[1]?.split(/^\[/m)[0].match(/^name\s*=\s*"([^"]+)"/m)?.[1] ?? null;

// The Worker entry is the module `wrangler deploy` bundles. Without a
// wrangler.toml, the package's only entry is the one service.json declares.
const entry = topLevel("main") ?? JSON.parse(readFileSync(join(packageRoot, "service.json"), "utf8")).entry;
const app = (await import(pathToFileURL(join(packageRoot, entry)).href)).default as {
  routes: { method: string; path: string }[];
  request: (input: string, init: RequestInit, env: Record<string, unknown>) => Response | Promise<Response>;
};

const describeRoute = ([method, path]: readonly [string, string]) => `${method} ${path}`;

describe("Worker route parity with the live spineworkspace-mcp-connector", () => {
  it("is the Worker spineworkspace-mcp-connector that wrangler.toml's [env.prod] declares", () => {
    expect(wranglerConfig, "services/mcp-connector/wrangler.toml is missing").not.toBeNull();
    expect(prodName).toBe("spineworkspace-mcp-connector");
    expect(topLevel("name"), "a bare wrangler deploy must not reach the live Worker").not.toBe(prodName);
    expect(entry).toBe(topLevel("main"));
  });

  it("registers each of the 32 live routes", () => {
    expect(LIVE_ROUTES).toHaveLength(32);
    const registered = new Set(app.routes.map((route) => `${route.method} ${route.path}`));
    const missing = LIVE_ROUTES.map(describeRoute).filter((route) => !registered.has(route));
    expect(missing, `${entry} does not register ${missing.length} of 32 live routes`).toEqual([]);
  });

  it("answers each live route from its own handler rather than the not-found fallback", async () => {
    // Sign-in stays switched off so the sign-in routes answer without side effects;
    // the resource gate is off so each request reaches its route handler.
    const env = {
      ENVIRONMENT: "test",
      OAUTH_ISSUER: "https://auth.spineworkspace.com",
      OAUTH_RESOURCE: "https://mcp.spineworkspace.com",
      MCP_OAUTH_REQUIRED: "false",
      MCP_EXTERNAL_OAUTH_ENABLED: "false",
    };
    const unanswered: string[] = [];
    for (const [method, path] of LIVE_ROUTES) {
      const origin = AUTHORIZATION_SERVER_PATHS.test(path) ? env.OAUTH_ISSUER : env.OAUTH_RESOURCE;
      const url = `${origin}${path.replace(":toolName", "get_my_continuity")}`;
      for (const verb of method === "ALL" ? ["GET", "POST", "PUT", "PATCH", "DELETE"] : [method]) {
        const response = await app.request(
          url,
          verb === "GET" ? { method: verb } : { method: verb, headers: { "content-type": "application/json" }, body: "{}" },
          env
        );
        await response.body?.cancel();
        if (response.status === 404) unanswered.push(`${verb} ${path}`);
      }
    }
    expect(unanswered, `${entry} answers ${unanswered.length} live route requests with 404`).toEqual([]);
  });

  it("registers no route, middleware or fallback the live Worker does not", () => {
    expect(app.routes.map((route) => [route.method, route.path])).toEqual([
      ...LIVE_MIDDLEWARE,
      ...LIVE_ROUTES.map(([method, path]) => [method, path]),
      LIVE_FALLBACK,
    ]);
  });
});
