import { Hono } from "hono";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router";
import { createContext } from "./context";
import { env } from "./lib/env";
import { log } from "./lib/logger";
import { handleClientLog } from "./lib/clientlog";
import { REQUEST_ID_HEADER, runWithRequestId } from "./lib/requestcontext";
import { createOrganizationMemoryRoutes, organizationMemoryRoutes } from "./routes/organization-memory";
import { createGovernedExecutionRoutes, governedExecutionRoutes } from "./routes/governed-execution";
import { createIngestionRoutes, ingestionRoutes } from "./routes/ingestion";
import { marketplaceOnboardingRoutes } from "./routes/marketplace-onboarding";
import { marketplaceCatalogRoutes } from "./routes/marketplace-catalog";
import { createWorkbenchBffRoutes, createWorkbenchSessionRoutes } from "./routes/workbench-bff";
import { billingRoutes } from "./routes/billing";
import { customerZeroRoutes } from "./routes/customer-zero";
import { createMappingStudioRoutes } from "./routes/mapping-studio";
import { createProfileToolkitRoutes } from "./routes/profile-toolkit";
import { knowledgeReadRoutes } from "./routes/knowledge-read";
import { repositorySyncRoutes } from "./routes/repository-sync";
import { createSchemaContextRoutes, type SchemaContextOptions } from "./routes/schema-context";
import { createRateLimit } from "./lib/rate-limit";
import { workbenchCors } from "./lib/workbench-cors";
import { observePlatformLiveness, observePlatformReadiness } from "./services/environment-configuration";
import { createCurrentMembershipResolver, openPlatformMembershipDatabase } from "./services/current-membership";
import { createOnboardingProvisioner, type OnboardingProvisioner } from "./services/onboarding-provisioning";
import type { KnowledgeRuntime } from "./services/knowledge-runtime";
export { createKnowledgeRuntime } from "./services/knowledge-runtime";
export { createPlatformKnowledgeAuthority } from "./services/knowledge-authority";

export type PlatformAppOptions = {
  knowledge?: Pick<KnowledgeRuntime, 'routes' | 'status'>
  executionAuthority?: Parameters<typeof createGovernedExecutionRoutes>[0]
  schemaContext?: SchemaContextOptions
  /** First-owner onboarding provisioning; absent keeps provisioning unavailable. */
  onboarding?: OnboardingProvisioner
}

// The same application factory serves production boot and isolated integration.
// Capability adapters are server-owned; absent authority remains fail closed.
export function createPlatformApp(options: PlatformAppOptions = {}) {
const app = new Hono<{ Bindings: HttpBindings }>();

app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("x-content-type-options", "nosniff");
  c.res.headers.set("referrer-policy", "no-referrer");
});

// This is a bounded per-instance guard. Edge or distributed rate limits remain
// a deployment responsibility when multiple Platform replicas are running.
app.use("/api/*", createRateLimit({ windowMs: 60_000, limit: 600 }));
// Separate frontend builds use the same exact origin allowlist and bearer auth.
app.use("/api/trpc/*", workbenchCors);
app.use("/api/health/*", workbenchCors);

// One middleware for both halves of request observability, because they need the
// same scope and the same id:
//   - G3 correlation: mint a request id, echo it on the response header (what the
//     browser logger reads), and run the rest of the request inside it so every
//     server log line carries it.
//   - G4 access log: one line per request with method/path/status/duration, so
//     "who called what and how long did it take" is answerable. Until now only
//     failures were logged at all, and success left no trace.
// /api/log is skipped: it is the browser's log sink, and an access line per
// POSTed batch would be self-amplifying noise in the very file it writes.
app.use("*", async (c, next) => {
  const requestId = crypto.randomUUID();
  if (c.req.path === "/api/log") {
    await next();
    return;
  }
  const start = Date.now();
  await runWithRequestId(requestId, async () => {
    await next();
    // Set the header AFTER next(): the tRPC route hands Hono a raw Response
    // built by fetchRequestHandler, which carries its own headers, so a
    // c.header() called before dispatch is dropped on that path. Setting it on
    // the resolved c.res covers every route, including the tRPC one.
    c.res.headers.set(REQUEST_ID_HEADER, requestId);
    // Only /api/* is logged. In production serveStaticFiles() registers a
    // catch-all AFTER this middleware, so a page load pulls in every asset as
    // its own request — logging those would bury the API calls the agent reads
    // this file for, and inflate the log for no diagnostic gain.
    if (!c.req.path.startsWith("/api/")) return;
    log.info("request", {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
    });
  });
});

// Scoped to the tRPC route, NOT global: on the dev server (@hono/vite-dev-server)
// a global bodyLimit breaks bodyless requests. Hono's bodyLimit reads any truthy
// request stream to the end and then rebuilds the Request with `new Request(raw,
// { body, duplex: "half" })`; the dev server's Response/Request class makes that
// rebuild throw `TypeError: Cannot read private member #state ...`, so every
// bodyless request (DELETE/PATCH on the app's own REST routes) 500s at dispatch.
// /api/log keeps its own 64KB caps in lib/clientlog.ts, so it needs no middleware.
app.use("/api/trpc/*", bodyLimit({ maxSize: 1024 * 1024, onError: c => c.body(null, 413) }));
app.get("/health", (c) => {
  const observedAt = process.env.SERVICE_OBSERVED_AT || null;
  return c.json({
    service: "platform",
    status: "declared",
    observed: Boolean(observedAt),
    evidence: observedAt ? "observed" : "declaration_only",
  });
});
app.get("/health/ready", (c) => {
  const observedAt = process.env.SERVICE_OBSERVED_AT || null;
  return c.json({
    service: "platform",
    status: observedAt ? "healthy" : "not_observed",
    evidence: observedAt ? "observed" : "declaration_only",
  });
});
app.get("/api/health", (c) => c.json(observePlatformLiveness()));
app.get("/api/health/ready", async (c) => {
  const observation = await observePlatformReadiness();
  const knowledge = options.knowledge?.status();
  // Configured adapters are a prerequisite, not proof of external authority.
  const activation = [
    { id: "current_membership", state: options.executionAuthority?.membership ? "configured" : "configuration_required", detail: "Current membership adapter registration" },
    { id: "human_approval", state: options.executionAuthority?.approveFrozenPlan ? "configured" : "configuration_required", detail: "Canonical human approval adapter registration" },
    { id: "knowledge_delivery", state: knowledge?.started && !knowledge.closed && !knowledge.lastError && knowledge.registeredSources > 0 ? "configured" : "configuration_required", detail: "Durable Knowledge runtime startup" },
  ];
  const ready = observation.ready && activation.every(check => check.state === "configured");
  return c.json({ ...observation, ready, status: ready ? "ready" : "configuration_required", checks: [...observation.checks, ...activation] }, ready ? 200 : 503);
});
app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext: opts => createContext(opts, options.executionAuthority?.membership,
      options.onboarding && { provisioner: options.onboarding, schema: options.schemaContext?.schema }),
  });
});
app.route("/api/organization-memory", options.executionAuthority ? createOrganizationMemoryRoutes(options.executionAuthority) : organizationMemoryRoutes);
app.route("/api/governed-execution", options.executionAuthority ? createGovernedExecutionRoutes(options.executionAuthority) : governedExecutionRoutes);
app.route("/api/ingestion", options.executionAuthority ? createIngestionRoutes(options.executionAuthority) : ingestionRoutes);
app.route("/api/marketplace-onboarding", marketplaceOnboardingRoutes);
app.route("/api/marketplace-catalog", marketplaceCatalogRoutes);
app.route("/api/session", createWorkbenchSessionRoutes(options.executionAuthority));
app.route("/api/workbench", createWorkbenchBffRoutes(options.executionAuthority));
app.route("/api/billing", billingRoutes);
app.route("/api/customer-zero", customerZeroRoutes);
app.route("/api/v1/mapping-studio", createMappingStudioRoutes(options.executionAuthority?.membership));
app.route("/api/v1", createSchemaContextRoutes(options.schemaContext, options.executionAuthority?.membership));
app.route("/api/profile-toolkit", createProfileToolkitRoutes({ membership: options.executionAuthority?.membership }));
if (options.knowledge) app.route("/", options.knowledge.routes);
else {
  app.route("/", knowledgeReadRoutes);
  app.route("/", repositorySyncRoutes);
}

// Browser-side log sink (see lib/clientlog.ts). Must be registered before the
// /api/* 404 catch-all below. bodyLimit guards it too: lib/clientlog.ts caps the
// body itself, but only AFTER Hono has read it into memory, and this route sits
// on the public preview URL — the cap has to bite before the read.
app.post(
  "/api/log",
  bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.body(null, 413) }),
  handleClientLog,
);
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

// Unhandled request errors must reach /tmp/kimi-logs/app.log, not just stdout:
// that file is what the building agent reads when a preview 500s, and without
// this the log looks clean while the request actually failed. Response stays a
// generic 500 (no stack leaked to the caller); the detail goes to the log only.
app.onError((err, c) => {
  log.error("unhandled request error", {
    method: c.req.method,
    path: c.req.path,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  return c.json({ error: "Internal Server Error" }, 500);
});

return app;
}

/**
 * Production adapters. Current membership is re-read from the Platform
 * PostgreSQL database on every call when that database is configured, and
 * onboarding may then provision a workspace's first owner into the same
 * membership store. Without that database, membership-gated routes stay fail
 * closed (503) and provisioning stays unavailable. No production human
 * approval adapter is registered here, so governed approvals remain 503.
 */
export function productionPlatformOptions(env: NodeJS.ProcessEnv = process.env): PlatformAppOptions {
  const database = openPlatformMembershipDatabase(env);
  if (!database) return {};
  return {
    executionAuthority: { membership: createCurrentMembershipResolver(database.memberships) },
    onboarding: createOnboardingProvisioner({ memberships: database.memberships, owners: database.owners }),
  };
}

const app = createPlatformApp(productionPlatformOptions());
export default app;

if (env.isProduction && process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite");
  serveStaticFiles(app);

  const port = parseInt(process.env.PORT || "3000");
  serve({ fetch: app.fetch, port }, () => {
    log.info(`Server running on http://localhost:${port}/`);
  });
}
