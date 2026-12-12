/**
 * The published endpoint surface of the intelligence service.
 *
 * The worker dispatches by path prefix inside a single fetch handler, so the
 * endpoint surface otherwise exists only as control flow. This registry is the
 * declarative source of truth: it is served at /v1/contract and /v1/openapi.json,
 * and a conformance test asserts every entry resolves to the owner that actually
 * handles it. A route that is registered on a sub-app but never dispatched fails
 * that test instead of silently returning 404 in production.
 */

export type RouteOwner =
  | "contract"
  | "health"
  | "act"
  | "govern"
  | "memory"
  | "ops"
  | "swarm"
  | "triage"
  | "knowledge"
  | "agents"
  | "cognitive"
  | "think";

/** `public` needs no headers, `tenant` requires x-tenant-id, `service` requires x-service-auth. */
export type RouteAuth = "public" | "tenant" | "service";

export interface PublishedRoute {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  owner: RouteOwner;
  auth: RouteAuth;
  summary: string;
  tag: string;
}

export const PUBLISHED_ROUTES: readonly PublishedRoute[] = [
  // Contract and health
  { method: "GET", path: "/health", owner: "health", auth: "public", tag: "health", summary: "Liveness and component status." },
  { method: "GET", path: "/v1/contract", owner: "contract", auth: "public", tag: "contract", summary: "This endpoint surface as a route manifest." },
  { method: "GET", path: "/v1/openapi.json", owner: "contract", auth: "public", tag: "contract", summary: "This endpoint surface as an OpenAPI 3.1 document." },

  // Intelligence
  { method: "POST", path: "/v1/summarize", owner: "think", auth: "tenant", tag: "intelligence", summary: "Summarize supplied content." },
  { method: "POST", path: "/v1/extract-patterns", owner: "think", auth: "tenant", tag: "intelligence", summary: "Extract recurring patterns from supplied content." },
  { method: "POST", path: "/v1/decide", owner: "think", auth: "tenant", tag: "intelligence", summary: "Produce a decision recommendation from context." },
  { method: "POST", path: "/v1/think/analyze", owner: "think", auth: "tenant", tag: "intelligence", summary: "Analyze a signal or entity." },
  { method: "GET", path: "/v1/signals", owner: "think", auth: "tenant", tag: "intelligence", summary: "List business signals." },
  { method: "GET", path: "/v1/situations", owner: "think", auth: "tenant", tag: "intelligence", summary: "List open situations." },
  { method: "GET", path: "/v1/success/intelligence", owner: "think", auth: "tenant", tag: "intelligence", summary: "Success intelligence summary." },

  // Context and cognitive
  { method: "POST", path: "/v1/brainstorm", owner: "cognitive", auth: "tenant", tag: "context", summary: "Brainstorm from assembled context." },
  { method: "POST", path: "/v1/cognitive/context-to-truth", owner: "cognitive", auth: "tenant", tag: "context", summary: "Extract entities, signals, recommendations and memories from a conversation." },
  { method: "GET", path: "/v1/cognitive/context-to-truth/:sessionId", owner: "cognitive", auth: "tenant", tag: "context", summary: "Read a stored context-to-truth session." },
  { method: "GET", path: "/v1/insights", owner: "cognitive", auth: "tenant", tag: "context", summary: "List insights." },
  { method: "GET", path: "/v1/insights/daily", owner: "cognitive", auth: "tenant", tag: "context", summary: "Daily insight digest." },
  { method: "GET", path: "/v1/insights/workflow-ideas", owner: "cognitive", auth: "tenant", tag: "context", summary: "Suggested workflow ideas." },
  { method: "GET", path: "/v1/status", owner: "cognitive", auth: "tenant", tag: "context", summary: "Tenant-scoped cognitive state counts." },
  { method: "GET", path: "/v1/entity360/:entity_type/:entity_id", owner: "cognitive", auth: "tenant", tag: "context", summary: "Assembled 360 view of one entity." },
  { method: "POST", path: "/v1/outcome/feedback", owner: "cognitive", auth: "tenant", tag: "context", summary: "Record outcome feedback." },
  { method: "GET", path: "/v1/outcome/effectiveness", owner: "cognitive", auth: "tenant", tag: "context", summary: "Outcome effectiveness report." },

  // Twin
  { method: "POST", path: "/v1/twin/chat", owner: "cognitive", auth: "tenant", tag: "twin", summary: "Stream a Twin conversation turn." },
  { method: "POST", path: "/v1/twin/act", owner: "cognitive", auth: "tenant", tag: "twin", summary: "Request a governed Twin action." },
  { method: "POST", path: "/v1/twin/evaluate", owner: "think", auth: "tenant", tag: "twin", summary: "Evaluate a Twin response." },
  { method: "GET", path: "/v1/twin/360/:entityId", owner: "think", auth: "tenant", tag: "twin", summary: "Twin 360 view for an entity, with evaluated triggers." },
  { method: "GET", path: "/v1/twin/triggers", owner: "think", auth: "tenant", tag: "twin", summary: "Registered Twin triggers." },
  { method: "GET", path: "/v1/twin/proactive", owner: "cognitive", auth: "tenant", tag: "twin", summary: "Proactive Twin suggestions." },
  { method: "GET", path: "/v1/twin/memories", owner: "cognitive", auth: "tenant", tag: "twin", summary: "Memories visible to the Twin." },
  { method: "GET", path: "/v1/twin/config", owner: "cognitive", auth: "tenant", tag: "twin", summary: "Read Twin configuration." },
  { method: "POST", path: "/v1/twin/config", owner: "cognitive", auth: "tenant", tag: "twin", summary: "Update Twin configuration." },

  // Model intelligence
  { method: "GET", path: "/v1/ai/models", owner: "cognitive", auth: "public", tag: "models", summary: "Approved model catalog and default configuration." },
  { method: "GET", path: "/v1/ai/config", owner: "cognitive", auth: "tenant", tag: "models", summary: "Read tenant model configuration." },
  { method: "POST", path: "/v1/ai/config", owner: "cognitive", auth: "tenant", tag: "models", summary: "Update tenant model configuration." },
  { method: "DELETE", path: "/v1/ai/config", owner: "cognitive", auth: "tenant", tag: "models", summary: "Reset tenant model configuration." },

  // Governance
  { method: "GET", path: "/v1/policies", owner: "govern", auth: "tenant", tag: "governance", summary: "List policies." },
  { method: "POST", path: "/v1/policies", owner: "govern", auth: "tenant", tag: "governance", summary: "Create a policy." },
  { method: "GET", path: "/v1/policies/:id", owner: "govern", auth: "tenant", tag: "governance", summary: "Read one policy." },
  { method: "PUT", path: "/v1/policies/:id", owner: "govern", auth: "tenant", tag: "governance", summary: "Replace a policy." },
  { method: "DELETE", path: "/v1/policies/:id", owner: "govern", auth: "tenant", tag: "governance", summary: "Delete a policy." },
  { method: "GET", path: "/v1/pending", owner: "govern", auth: "tenant", tag: "governance", summary: "Actions awaiting approval." },
  { method: "POST", path: "/v1/check", owner: "govern", auth: "tenant", tag: "governance", summary: "Check an action against policy." },
  { method: "POST", path: "/v1/approve", owner: "govern", auth: "tenant", tag: "governance", summary: "Approve a pending action." },
  { method: "POST", path: "/v1/reject", owner: "govern", auth: "tenant", tag: "governance", summary: "Reject a pending action." },
  { method: "GET", path: "/v1/audit", owner: "govern", auth: "tenant", tag: "governance", summary: "Audit trail entries." },
  { method: "GET", path: "/v1/audit/summary", owner: "govern", auth: "tenant", tag: "governance", summary: "Audit trail summary." },
  { method: "POST", path: "/v1/proposals", owner: "govern", auth: "tenant", tag: "governance", summary: "Create a proposal." },
  { method: "GET", path: "/v1/proposals", owner: "govern", auth: "tenant", tag: "governance", summary: "List proposals." },
  { method: "GET", path: "/v1/proposals/:id", owner: "govern", auth: "tenant", tag: "governance", summary: "Read one proposal." },
  { method: "POST", path: "/v1/proposals/:id/approve", owner: "govern", auth: "tenant", tag: "governance", summary: "Approve a proposal." },
  { method: "POST", path: "/v1/proposals/:id/reject", owner: "govern", auth: "tenant", tag: "governance", summary: "Reject a proposal." },
  { method: "POST", path: "/v1/proposals/:id/execute", owner: "govern", auth: "tenant", tag: "governance", summary: "Execute an approved proposal." },
  { method: "POST", path: "/v1/proposals/:id/complete", owner: "govern", auth: "tenant", tag: "governance", summary: "Mark a proposal complete." },
  { method: "POST", path: "/v1/proposals/:id/fail", owner: "govern", auth: "tenant", tag: "governance", summary: "Mark a proposal failed." },
  { method: "GET", path: "/v1/proposals/lineage/:lineage_id", owner: "govern", auth: "tenant", tag: "governance", summary: "Proposal lineage." },

  // Execution
  { method: "POST", path: "/execute", owner: "act", auth: "tenant", tag: "execution", summary: "Execute an approved action." },
  { method: "GET", path: "/act/proposals/:situation_id", owner: "act", auth: "tenant", tag: "execution", summary: "Proposals for a situation." },
  { method: "GET", path: "/act/health", owner: "act", auth: "public", tag: "execution", summary: "Execution component health." },

  // Memory, operations and knowledge sub-surfaces
  { method: "GET", path: "/v1/memory/{rest}", owner: "memory", auth: "tenant", tag: "memory", summary: "Read personal, conversational and organizational memory." },
  { method: "POST", path: "/v1/memory/{rest}", owner: "memory", auth: "tenant", tag: "memory", summary: "Write memory." },
  { method: "GET", path: "/v1/ops/{rest}", owner: "ops", auth: "tenant", tag: "operations", summary: "Sync status and system metrics." },
  { method: "POST", path: "/v1/ops/{rest}", owner: "ops", auth: "tenant", tag: "operations", summary: "Operations writes." },
  { method: "GET", path: "/v1/knowledge/{rest}", owner: "knowledge", auth: "tenant", tag: "knowledge", summary: "Organizational knowledge reads." },
  { method: "POST", path: "/v1/triage/{rest}", owner: "triage", auth: "tenant", tag: "triage", summary: "Autonomous triage workflow." },
  { method: "POST", path: "/v1/swarm/{rest}", owner: "swarm", auth: "tenant", tag: "operations", summary: "Bulk data cleanup." },
  { method: "GET", path: "/agents/{rest}", owner: "agents", auth: "tenant", tag: "agents", summary: "Agent runtime reads." },
  { method: "POST", path: "/agents/{rest}", owner: "agents", auth: "tenant", tag: "agents", summary: "Agent runtime actions." },

  // Accelerators
  { method: "GET", path: "/v1/accelerator/registry", owner: "think", auth: "tenant", tag: "accelerators", summary: "Available accelerators." },
  { method: "GET", path: "/v1/accelerator/health-score", owner: "think", auth: "tenant", tag: "accelerators", summary: "Account health score." },
  { method: "GET", path: "/v1/accelerator/churn-prediction", owner: "think", auth: "tenant", tag: "accelerators", summary: "Churn prediction." },
  { method: "GET", path: "/v1/accelerator/revenue-forecast", owner: "think", auth: "tenant", tag: "accelerators", summary: "Revenue forecast." },
  { method: "GET", path: "/v1/accelerator/pipeline-velocity", owner: "think", auth: "tenant", tag: "accelerators", summary: "Pipeline velocity." },
  { method: "GET", path: "/v1/accelerator/nps-analysis", owner: "think", auth: "tenant", tag: "accelerators", summary: "NPS analysis." },
  { method: "GET", path: "/v1/accelerator/data-quality", owner: "think", auth: "tenant", tag: "accelerators", summary: "Data quality report." },
];

/**
 * Which component handles a path. Mirrors the dispatch order in the worker
 * fetch handler; the conformance test keeps the two in step.
 */
export function resolveRouteOwner(pathname: string): RouteOwner {
  const is = (prefix: string) =>
    pathname === prefix || pathname.startsWith(`${prefix}/`);

  if (pathname === "/v1/contract" || pathname === "/v1/openapi.json") return "contract";
  if (pathname === "/health") return "health";
  if (pathname.startsWith("/api/v1/intelligence/action-loop")) return "act";
  if (is("/act") || is("/execute")) return "act";
  if (
    is("/policies") ||
    is("/approve") ||
    is("/audit") ||
    is("/govern") ||
    is("/v1/proposals") ||
    is("/v1/policies") ||
    is("/v1/check") ||
    is("/v1/approve") ||
    is("/v1/reject") ||
    is("/v1/pending") ||
    is("/v1/audit")
  ) {
    return "govern";
  }
  if (is("/v1/memory")) return "memory";
  if (is("/v1/ops")) return "ops";
  if (is("/v1/swarm")) return "swarm";
  if (is("/v1/triage")) return "triage";
  if (is("/v1/knowledge")) return "knowledge";
  if (is("/colony") || is("/agents")) return "agents";
  // Twin 360 and the trigger engine are served by the think app.
  if (
    pathname.startsWith("/v1/twin/360/") ||
    pathname === "/v1/twin/evaluate" ||
    pathname === "/v1/twin/triggers"
  ) {
    return "think";
  }
  if (
    pathname.startsWith("/v1/cognitive") ||
    pathname === "/v1/brainstorm" ||
    pathname.startsWith("/v1/decisions") ||
    pathname.startsWith("/v1/trust") ||
    pathname.startsWith("/v1/simulation") ||
    pathname.startsWith("/v1/drift") ||
    pathname.startsWith("/v1/twin") ||
    pathname === "/v1/insights" ||
    pathname.startsWith("/v1/insights/") ||
    is("/v1/ai") ||
    pathname === "/v1/status" ||
    is("/v1/outcome") ||
    is("/v1/entity360")
  ) {
    return "cognitive";
  }
  return "think";
}

const OPENAPI_TAGS = [
  "contract",
  "health",
  "intelligence",
  "context",
  "twin",
  "models",
  "governance",
  "execution",
  "memory",
  "operations",
  "knowledge",
  "triage",
  "agents",
  "accelerators",
];

function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function pathParameters(path: string): Array<Record<string, unknown>> {
  return [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => ({
    name: match[1],
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
}

/** OpenAPI 3.1 document for the published surface. */
const PUBLIC_PATHS = new Set(
  PUBLISHED_ROUTES.filter((route) => route.auth === "public").map((route) => route.path)
);

/** Routes a client may reach before it holds any credential. */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname);
}

export function buildOpenApiDocument(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of PUBLISHED_ROUTES) {
    const openApiPath = toOpenApiPath(route.path);
    const operation: Record<string, unknown> = {
      operationId: `${route.method.toLowerCase()}_${openApiPath
        .replace(/[^A-Za-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")}`,
      summary: route.summary,
      tags: [route.tag],
      responses: {
        "200": { description: "Success" },
        "400": { description: "Invalid request" },
        "401": { description: "Missing or invalid credentials" },
      },
    };

    const parameters = pathParameters(route.path);
    if (route.auth === "tenant") {
      parameters.push({
        name: "x-tenant-id",
        in: "header",
        required: true,
        schema: { type: "string" },
        description:
          "Tenant scope selector, not a credential. Must match the tenant bound to the API key.",
      });
    }
    if (parameters.length > 0) operation.parameters = parameters;

    // Declaring a scheme only makes it available for reference; each operation
    // must state which schemes it actually requires.
    if (route.auth === "public") {
      operation.security = [];
    } else if (route.auth === "service") {
      operation.security = [{ service: [] }];
    } else {
      operation.security = [{ apiKey: [] }];
      (operation.responses as Record<string, unknown>)["403"] = {
        description: "Credential does not authorize the requested tenant",
      };
    }

    paths[openApiPath] ??= {};
    paths[openApiPath][route.method.toLowerCase()] = operation;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Spine Intelligence Platform API",
      version: "1.0.0",
      description:
        "Published endpoint surface of the intelligence service. Every path here is dispatched by the worker; the conformance test asserts that. " +
        "Internal routes are deliberately not published: /v1/test/* and /v1/ai/agent require service-to-service authorization and are not part of the client contract. " +
        "No route here grants direct database or provider-credential access; clients act through these contracts under their own authorization.",
    },
    servers: [{ url: "https://intelligence.spineworkspace.com" }],
    tags: OPENAPI_TAGS.map((name) => ({ name })),
    components: {
      securitySchemes: {
        apiKey: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
          description:
            "Organization credential. Binds the request to exactly one tenant. When presented it is authoritative: a request claiming a different tenant is rejected with 403.",
        },
        service: {
          type: "apiKey",
          in: "header",
          name: "x-service-auth",
          description: "Service-to-service credential for internal routes.",
        },
      },
    },
    paths,
  };
}
