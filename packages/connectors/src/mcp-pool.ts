/**
 * MCP Pool Connector — canonical pool manifest for SpineWorkspace.
 *
 * This is the single source of truth for which MCP servers are published for
 * each environment/tenant profile. Consuming apps (platform, web, agents) import
 * the typed helpers here instead of maintaining their own server lists.
 *
 * Two profiles are pre-published:
 *   - "dev"           — local development (paths point to the monorepo)
 *   - "customer-zero" — iw-customer-zero tenant on production
 *
 * Transport shapes mirror the MCP client config spec:
 *   - stdio  : { command, args, env? }
 *   - http   : { url, auth?, transport? }
 */

// ─── Transport types ──────────────────────────────────────────────────────────

export interface StdioTransport {
  type: "stdio";
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface HttpTransport {
  type: "http";
  url: string;
  auth?: "oauth" | "bearer" | "none";
  transport?: "http" | "sse";
}

export type McpTransport = StdioTransport | HttpTransport;

// ─── Server entry ─────────────────────────────────────────────────────────────

export type McpServerCategory =
  | "spineworkspace" // First-party IW servers
  | "cloudflare" // Cloudflare platform services
  | "devtools" // Engineering / developer tooling
  | "productivity" // Workspace / knowledge
  | "crm" // CRM / sales
  | "data" // Data, search, analytics
  | "infra" // Infrastructure / monitoring
  | "utility"; // General-purpose utilities

export interface McpServer {
  id: string;
  name: string;
  description: string;
  category: McpServerCategory;
  transport: McpTransport;
  /** false = present in manifest but switched off */
  enabled: boolean;
  /** tenant profiles this entry applies to (undefined = all) */
  profiles?: Array<"dev" | "customer-zero">;
  tags?: string[];
}

// ─── Pool manifest ────────────────────────────────────────────────────────────

export interface McpPoolManifest {
  version: "1.0";
  publishedAt: string;
  tenantId: string;
  organizationId: string;
  profile: "dev" | "customer-zero";
  servers: McpServer[];
}

// ─── IW bridge entry (shared across profiles, path varies) ───────────────────

function iwBridgeServer(bridgePath: string): McpServer {
  return {
    id: "iw-mcp",
    name: "SpineWorkspace MCP Bridge",
    description:
      "stdio bridge to the SpineWorkspace cloud MCP server. Handles OAuth client_credentials, " +
      "token refresh, and transparent JSON-RPC forwarding to https://mcp.spineworkspace.com.",
    category: "spineworkspace",
    transport: {
      type: "stdio",
      command: "node",
      args: [bridgePath],
      env: {
        SPINEWORKSPACE_MCP_URL: "https://mcp.spineworkspace.com",
        SPINEWORKSPACE_TENANT_ID: "iw-customer-zero",
        SPINEWORKSPACE_ORGANIZATION_ID: "spineworkspace",
        SPINEWORKSPACE_CLIENT_ID: "iw-customer-zero",
      },
    },
    enabled: true,
    profiles: ["dev", "customer-zero"],
    tags: ["spine", "bridge", "first-party"],
  };
}

// ─── All servers in the pool ─────────────────────────────────────────────────

const POOL_SERVERS: Omit<McpServer, "profiles">[] = [
  // ── Cloudflare ────────────────────────────────────────────────────────────
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    description: "Cloudflare product documentation via MCP.",
    category: "cloudflare",
    transport: { type: "http", url: "https://docs.mcp.cloudflare.com/mcp" },
    enabled: true,
    tags: ["cloudflare", "docs"],
  },
  {
    id: "cloudflare-graphql",
    name: "Cloudflare GraphQL Analytics",
    description: "Cloudflare analytics data via GraphQL.",
    category: "cloudflare",
    transport: { type: "http", url: "https://graphql.mcp.cloudflare.com/mcp" },
    enabled: true,
    tags: ["cloudflare", "analytics"],
  },
  {
    id: "cloudflare-radar",
    name: "Cloudflare Radar",
    description: "Internet traffic, outages, and BGP insights from Cloudflare Radar.",
    category: "cloudflare",
    transport: { type: "http", url: "https://radar.mcp.cloudflare.com/mcp", auth: "oauth" },
    enabled: false,
    tags: ["cloudflare", "observability"],
  },
  {
    id: "cloudflare-api",
    name: "Cloudflare API",
    description: "Full Cloudflare API access via MCP (OAuth protected).",
    category: "cloudflare",
    transport: { type: "http", url: "https://mcp.cloudflare.com/mcp", auth: "oauth" },
    enabled: false,
    tags: ["cloudflare"],
  },
  {
    id: "cloudflare-ai-gateway",
    name: "Cloudflare AI Gateway",
    description: "Manage Cloudflare AI Gateway routes, caches, and logs.",
    category: "cloudflare",
    transport: { type: "http", url: "https://ai-gateway.mcp.cloudflare.com/mcp", auth: "oauth" },
    enabled: false,
    tags: ["cloudflare", "ai"],
  },
  {
    id: "cloudflare-observability",
    name: "Cloudflare Observability",
    description: "Workers Logs and analytics via Cloudflare Observability MCP.",
    category: "cloudflare",
    transport: { type: "http", url: "https://observability.mcp.cloudflare.com/mcp", auth: "oauth" },
    enabled: false,
    tags: ["cloudflare", "observability"],
  },
  {
    id: "cloudflare-agents",
    name: "Cloudflare Agents",
    description: "Cloudflare Agents runtime MCP endpoint.",
    category: "cloudflare",
    transport: { type: "http", url: "https://agents.cloudflare.com/mcp" },
    enabled: true,
    tags: ["cloudflare", "agents"],
  },
  // ── Dev tools ─────────────────────────────────────────────────────────────
  {
    id: "github",
    name: "GitHub",
    description: "GitHub Copilot MCP — repositories, issues, pull requests, and code search.",
    category: "devtools",
    transport: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
    enabled: true,
    tags: ["github", "engineering"],
  },
  {
    id: "playwright",
    name: "Playwright",
    description: "Browser automation via Playwright for testing and web scraping.",
    category: "devtools",
    transport: {
      type: "stdio",
      command: "npx",
      args: ["-y", "@playwright/mcp@latest"],
    },
    enabled: true,
    tags: ["testing", "automation"],
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Error monitoring, issue triage, and stack trace analysis via Sentry.",
    category: "devtools",
    transport: { type: "http", url: "https://mcp.sentry.dev/mcp" },
    enabled: false,
    tags: ["observability", "errors"],
  },
  {
    id: "postman",
    name: "Postman",
    description: "API testing, collection management, and code generation.",
    category: "devtools",
    transport: { type: "http", url: "https://mcp.postman.com/mcp" },
    enabled: false,
    tags: ["api", "testing"],
  },
  // ── Productivity / knowledge ───────────────────────────────────────────────
  {
    id: "notion",
    name: "Notion",
    description: "Read and write Notion pages, databases, and blocks.",
    category: "productivity",
    transport: { type: "http", url: "https://mcp.notion.com/mcp", auth: "oauth" },
    enabled: false,
    tags: ["knowledge", "docs"],
  },
  {
    id: "linear",
    name: "Linear",
    description: "Issue tracking, project management, and cycle management via Linear.",
    category: "devtools",
    transport: { type: "http", url: "https://mcp.linear.app/mcp" },
    enabled: false,
    tags: ["issues", "planning"],
  },
  {
    id: "google-chat",
    name: "Google Chat",
    description: "Google Chat messaging via Google MCP.",
    category: "productivity",
    transport: { type: "http", url: "https://chatmcp.googleapis.com/mcp/v1" },
    enabled: true,
    tags: ["messaging"],
  },
  {
    id: "firecrawl",
    name: "Firecrawl",
    description: "Web scraping and crawling via Firecrawl (API key required).",
    category: "data",
    transport: {
      type: "http",
      url: "https://mcp.firecrawl.dev/${FIRECRAWL_API_KEY}/v2/mcp",
    },
    enabled: true,
    tags: ["crawl", "scraping"],
  },
  // ── CRM ───────────────────────────────────────────────────────────────────
  {
    id: "hubspot",
    name: "HubSpot",
    description: "CRM contacts, deals, companies, and activities via HubSpot MCP.",
    category: "crm",
    transport: { type: "http", url: "https://mcp.hubspot.com" },
    enabled: false,
    tags: ["crm"],
  },
  {
    id: "attio",
    name: "Attio",
    description: "Attio CRM — contacts, workspace objects, and records.",
    category: "crm",
    transport: { type: "http", url: "https://mcp.attio.com/mcp" },
    enabled: false,
    tags: ["crm"],
  },
  {
    id: "pipedrive-openapi",
    name: "Pipedrive (OpenAPI)",
    description: "Pipedrive CRM via AWS Labs OpenAPI MCP server (uvx, requires API token).",
    category: "crm",
    transport: {
      type: "stdio",
      command: "uvx",
      args: ["awslabs.openapi-mcp-server@latest"],
      env: {
        OPENAPI_SPEC_URL: "${PIPEDRIVE_OPENAPI_SPEC_URL}",
        API_BASE_URL: "https://api.pipedrive.com",
        PIPEDRIVE_API_TOKEN: "${PIPEDRIVE_API_TOKEN}",
        CUS0_TENANT_ID: "iw-customer-zero",
        CUS0_ORGANIZATION_ID: "spineworkspace",
      },
    },
    enabled: false,
    tags: ["crm", "openapi"],
  },
  // ── Data / analytics ──────────────────────────────────────────────────────
  {
    id: "brave-search",
    name: "Brave Search",
    description: "Web and news search via Brave Search API (API key required).",
    category: "data",
    transport: {
      type: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-brave-search"],
      env: { BRAVE_API_KEY: "${BRAVE_API_KEY}" },
    },
    enabled: true,
    tags: ["search"],
  },
  {
    id: "posthog",
    name: "PostHog",
    description: "Product analytics, feature flags, and session recordings via PostHog.",
    category: "data",
    transport: { type: "http", url: "https://mcp.posthog.com/mcp" },
    enabled: false,
    tags: ["analytics"],
  },
  // ── Infrastructure / monitoring ───────────────────────────────────────────
  {
    id: "grafana",
    name: "Grafana",
    description: "Dashboard queries, alert management, and metrics via Grafana MCP (Docker).",
    category: "infra",
    transport: {
      type: "stdio",
      command: "docker",
      args: [
        "run",
        "--rm",
        "-i",
        "-e",
        "GRAFANA_URL",
        "-e",
        "GRAFANA_SERVICE_ACCOUNT_TOKEN",
        "grafana/mcp-grafana",
        "-t",
        "stdio",
      ],
      env: {
        GRAFANA_URL: "${GRAFANA_URL}",
        GRAFANA_SERVICE_ACCOUNT_TOKEN: "${GRAFANA_SERVICE_ACCOUNT_TOKEN}",
      },
    },
    enabled: false,
    tags: ["monitoring", "observability"],
  },
  // ── Utilities ─────────────────────────────────────────────────────────────
  {
    id: "memory",
    name: "Memory",
    description: "Persistent cross-session memory store for agents (JSONL file-backed).",
    category: "utility",
    transport: {
      type: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-memory"],
      env: { MEMORY_FILE_PATH: "${MEMORY_FILE_PATH}" },
    },
    enabled: true,
    tags: ["memory", "agents"],
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    description: "Step-by-step reasoning scaffold for complex multi-step tasks.",
    category: "utility",
    transport: {
      type: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    },
    enabled: true,
    tags: ["reasoning", "agents"],
  },
  {
    id: "time",
    name: "Time",
    description: "Current time and timezone conversion via mcp-server-time.",
    category: "utility",
    transport: {
      type: "stdio",
      command: "uvx",
      args: ["mcp-server-time", "--local-timezone", "Asia/Kolkata"],
    },
    enabled: true,
    tags: ["utility"],
  },
  {
    id: "openapi-spineworkspace",
    name: "SpineWorkspace OpenAPI",
    description:
      "SpineWorkspace REST API via AWS Labs OpenAPI MCP server — full platform access over MCP.",
    category: "spineworkspace",
    transport: {
      type: "stdio",
      command: "uvx",
      args: ["awslabs.openapi-mcp-server@latest"],
      env: {
        OPENAPI_SPEC_URL: "https://api.spineworkspace.com/openapi.json",
        API_BASE_URL: "https://api.spineworkspace.com",
        CUS0_TENANT_ID: "iw-customer-zero",
        CUS0_ORGANIZATION_ID: "spineworkspace",
      },
    },
    enabled: false,
    tags: ["spineworkspace", "openapi", "first-party"],
  },
];

// ─── Profile-specific filesystem server ──────────────────────────────────────

function filesystemServer(repoPath: string): McpServer {
  return {
    id: "filesystem-spineworkspace",
    name: "Filesystem (SpineWorkspace repo)",
    description: "Read/write access to the SpineWorkspace monorepo via filesystem MCP server.",
    category: "utility",
    transport: {
      type: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", repoPath],
    },
    enabled: true,
    tags: ["filesystem", "dev"],
  };
}

// ─── Manifest builders ────────────────────────────────────────────────────────

/**
 * Returns the full MCP pool manifest for the **dev** profile.
 * Bridge path points to the monorepo scripts directory.
 */
export function buildDevManifest(opts?: { repoRoot?: string }): McpPoolManifest {
  const repoRoot = opts?.repoRoot ?? process.env.REPO_ROOT ?? process.cwd();
  const bridgePath = `${repoRoot}/scripts/spineworkspace-mcp-bridge.mjs`;

  return {
    version: "1.0",
    publishedAt: new Date().toISOString(),
    tenantId: "dev",
    organizationId: "spineworkspace",
    profile: "dev",
    servers: [iwBridgeServer(bridgePath), filesystemServer(repoRoot), ...POOL_SERVERS],
  };
}

/**
 * Returns the full MCP pool manifest for the **customer-zero** profile.
 * Bridge path resolves from a globally installed npm location.
 */
export function buildCustomerZeroManifest(): McpPoolManifest {
  // In production/CI the bridge is installed globally via npm
  const bridgePath = "/usr/local/lib/node_modules/@spineworkspace/mcp-bridge/dist/bridge.mjs";

  return {
    version: "1.0",
    publishedAt: new Date().toISOString(),
    tenantId: "iw-customer-zero",
    organizationId: "spineworkspace",
    profile: "customer-zero",
    servers: [
      iwBridgeServer(bridgePath),
      filesystemServer("/opt/spineworkspace/live"),
      ...POOL_SERVERS,
    ],
  };
}

/**
 * Build a manifest for any profile/tenant. Falls back to customer-zero shape.
 */
export function buildManifest(
  profile: "dev" | "customer-zero",
  opts?: { repoRoot?: string }
): McpPoolManifest {
  return profile === "dev" ? buildDevManifest(opts) : buildCustomerZeroManifest();
}

/**
 * Runtime projection and client config.
 * Provider credentials are classified and omitted. The source manifest is not deleted.
 */
const MCP_CREDENTIAL_FIELD =
  /(access_token|refresh_token|id_token|api[_-]?key|api[_-]?token|client_secret|password|secret|credential|authorization|bearer)/i;
const MCP_CREDENTIAL_TEMPLATE =
  /\$\{[^}]*(token|secret|password|api[_-]?key|credential)[^}]*\}/i;

const PROVIDER_SERVER_IDS = new Set([
  "github",
  "notion",
  "linear",
  "sentry",
  "google-chat",
  "hubspot",
  "attio",
  "pipedrive-openapi",
  "posthog",
  "grafana",
  "firecrawl",
  "brave-search",
  "cloudflare-radar",
  "cloudflare-api",
  "cloudflare-ai-gateway",
  "cloudflare-observability",
]);

function isCredentialKey(key: string): boolean {
  return MCP_CREDENTIAL_FIELD.test(key);
}

function isCredentialTemplate(value: string): boolean {
  return MCP_CREDENTIAL_TEMPLATE.test(value);
}

/** Drop provider credential env. Non-secret runtime env stays. */
export function runtimeEnv(env: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!env) return undefined;
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (isCredentialKey(key) || isCredentialTemplate(value)) continue;
    kept[key] = value;
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

export function runtimeEndpoint(server: McpServer): string {
  if (server.transport.type === "http") {
    return server.transport.url.replace(/\/\$\{[^}]*(token|secret|password|api[_-]?key|credential)[^}]*\}/gi, "");
  }
  return `stdio:${server.transport.command}`;
}

export function serverRequiresConnectionBinding(server: McpServer): boolean {
  if (PROVIDER_SERVER_IDS.has(server.id) || server.category === "crm") return true;
  if (server.transport.type === "http") {
    if (server.transport.auth === "oauth" || server.transport.auth === "bearer") return true;
    if (isCredentialTemplate(server.transport.url)) return true;
  }
  if (server.transport.type === "stdio" && server.transport.env) {
    for (const [key, value] of Object.entries(server.transport.env)) {
      if (isCredentialKey(key) || isCredentialTemplate(value)) return true;
    }
  }
  return false;
}

function runtimeTransport(server: McpServer): "stdio" | "http" | "sse" {
  if (server.transport.type === "stdio") return "stdio";
  return server.transport.transport === "sse" ? "sse" : "http";
}

export interface McpRuntimeServerProjection {
  id: string;
  name: string;
  description: string;
  category: McpServerCategory;
  enabled: boolean;
  endpoint: string;
  transport: "stdio" | "http" | "sse";
  protocolVersion: "unspecified";
  health: "unknown";
  provider: string | null;
  connectionBindingId: null;
  connectionBindingRequired: boolean;
  tools: [];
  capabilities: [];
}

export interface McpRuntimeManifestProjection {
  contract: "mcp_runtime_binding.v1";
  version: "1.0";
  profile: McpPoolManifest["profile"];
  tenantId: string;
  organizationId: string;
  connectionAuthority: "connection_fabric";
  servers: McpRuntimeServerProjection[];
  /** Count of credential fields omitted from this projection. The source manifest is unchanged. */
  credentialFieldsStripped: number;
}

function strippedCredentialCount(server: McpServer): number {
  let count = 0;
  if (server.transport.type === "http") {
    if (server.transport.auth) count += 1;
    if (isCredentialTemplate(server.transport.url)) count += 1;
  }
  if (server.transport.type === "stdio" && server.transport.env) {
    for (const [key, value] of Object.entries(server.transport.env)) {
      if (isCredentialKey(key) || isCredentialTemplate(value)) count += 1;
    }
  }
  return count;
}

/**
 * Runtime projection served to clients. Provider OAuth and credential
 * fields stay out. Binding ids are not invented; eligibility stays closed
 * until Connection Fabric supplies one.
 */
export function toRuntimeManifest(manifest: McpPoolManifest): McpRuntimeManifestProjection {
  let credentialFieldsStripped = 0;
  const servers = manifest.servers.map((server) => {
    credentialFieldsStripped += strippedCredentialCount(server);
    const required = serverRequiresConnectionBinding(server);
    return {
      id: server.id,
      name: server.name,
      description: server.description,
      category: server.category,
      enabled: server.enabled,
      endpoint: runtimeEndpoint(server),
      transport: runtimeTransport(server),
      protocolVersion: "unspecified" as const,
      health: "unknown" as const,
      provider: required ? server.id.replace(/-openapi$/, "") : null,
      connectionBindingId: null,
      connectionBindingRequired: required,
      tools: [] as [],
      capabilities: [] as [],
    };
  });
  return {
    contract: "mcp_runtime_binding.v1",
    version: manifest.version,
    profile: manifest.profile,
    tenantId: manifest.tenantId,
    organizationId: manifest.organizationId,
    connectionAuthority: "connection_fabric",
    servers,
    credentialFieldsStripped,
  };
}

export interface McpManifestClassification {
  readonly path: string;
  readonly disposition: "keep" | "migrate" | "delete";
  readonly reason: string;
}

/**
 * Classify the current pool without deleting it. Credential fields are
 * DELETE candidates. Provider auth mode is MIGRATE. Runtime identity is KEEP.
 */
export function classifyMcpManifest(manifest: McpPoolManifest): {
  readonly items: readonly McpManifestClassification[];
  readonly removed: false;
} {
  const items: McpManifestClassification[] = [];
  manifest.servers.forEach((server, index) => {
    const base = `servers[${index}]`;
    items.push({
      path: `${base}.id`,
      disposition: "keep",
      reason: "Server registration stays with MCP Pool.",
    });
    items.push({
      path: `${base}.transport`,
      disposition: "keep",
      reason: "Transport metadata stays with MCP Pool.",
    });
    if (serverRequiresConnectionBinding(server)) {
      items.push({
        path: `${base}.provider`,
        disposition: "migrate",
        reason: "Provider identity moves to ConnectionBinding. The runtime keeps a reference only.",
      });
    }
    if (server.transport.type === "http" && server.transport.auth) {
      items.push({
        path: `${base}.transport.auth`,
        disposition: "migrate",
        reason: "OAuth mode is Connection Fabric authority, not an MCP Pool credential.",
      });
    }
    if (server.transport.type === "http" && isCredentialTemplate(server.transport.url)) {
      items.push({
        path: `${base}.transport.url`,
        disposition: "delete",
        reason: "Credential template in the endpoint is not runtime metadata.",
      });
    }
    if (server.transport.type === "stdio" && server.transport.env) {
      for (const [key, value] of Object.entries(server.transport.env)) {
        if (isCredentialKey(key) || isCredentialTemplate(value)) {
          items.push({
            path: `${base}.transport.env.${key}`,
            disposition: "delete",
            reason: "Provider credential env is not stored on the MCP runtime.",
          });
        }
      }
    }
  });
  return { items, removed: false };
}

export function toClientConfig(manifest: McpPoolManifest): Record<string, unknown> {
  const mcpServers: Record<string, unknown> = {};

  for (const server of manifest.servers) {
    if (!server.enabled) continue;

    const { transport } = server;
    const bindingRef = serverRequiresConnectionBinding(server)
      ? { connectionBindingRequired: true, connectionAuthority: "connection_fabric" }
      : {};
    if (transport.type === "stdio") {
      const env = runtimeEnv(transport.env);
      mcpServers[server.id] = {
        command: transport.command,
        args: transport.args,
        ...(env ? { env } : {}),
        ...bindingRef,
      };
    } else {
      mcpServers[server.id] = {
        url: runtimeEndpoint(server),
        ...(transport.transport ? { transport: transport.transport } : {}),
        ...bindingRef,
      };
    }
  }

  return { mcpServers };
}

// ─── Convenience accessors ───────────────────────────────────────────────────

/** All server IDs in the pool (enabled + disabled). */
export function getAllServerIds(manifest: McpPoolManifest): string[] {
  return manifest.servers.map((s) => s.id);
}

/** Enabled servers only. */
export function getEnabledServers(manifest: McpPoolManifest): McpServer[] {
  return manifest.servers.filter((s) => s.enabled);
}

/** Servers grouped by category. */
export function groupByCategory(manifest: McpPoolManifest): Record<McpServerCategory, McpServer[]> {
  const out: Record<McpServerCategory, McpServer[]> = {
    spineworkspace: [],
    cloudflare: [],
    devtools: [],
    productivity: [],
    crm: [],
    data: [],
    infra: [],
    utility: [],
  };
  for (const s of manifest.servers) {
    out[s.category].push(s);
  }
  return out;
}
