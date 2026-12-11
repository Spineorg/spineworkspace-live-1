/** OAuth scopes supported by the SpineWorkspace MCP resource server. */
export const MCP_OAUTH_SCOPES = [
  "mcp:tools",
  "mcp:resources",
  "tenant:read",
  "tenant:write",
  "memory:read",
  "memory:write",
  "continuity:read",
  "continuity:observe",
  "continuity:think",
  "continuity:write",
  "continuity:approve",
  "context:share",
] as const;

export type McpOAuthScope = (typeof MCP_OAUTH_SCOPES)[number];

export function resolveOAuthIssuer(hostname: string, configured?: string): string {
  if (configured?.trim()) return configured.trim();
  if (hostname.startsWith("mcp.")) {
    return `https://${hostname.replace("mcp.", "auth.")}`;
  }
  return `https://${hostname}`;
}

export function resolveOAuthResource(hostname: string, configured?: string): string {
  if (configured?.trim()) return configured.trim();
  if (hostname.startsWith("auth.")) {
    return `https://${hostname.replace("auth.", "mcp.")}`;
  }
  return `https://${hostname}`;
}

/** Paths that MUST be publicly accessible (no auth) per OAuth spec */
export function isPublicOAuthPath(path: string): boolean {
  return (
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp" ||
    path === "/.well-known/oauth-authorization-server" ||
    path === "/.well-known/openid-configuration" ||
    path === "/.well-known/jwks.json" ||
    path === "/oauth/authorize" ||
    path === "/oauth/authorize/confirm" ||
    path === "/oauth/token" ||
    path === "/oauth/register" || // RFC 7591 Dynamic Client Registration
    path === "/oauth/revoke" ||
    path === "/health" ||
    path === "/sse" || // SSE initial connection (auth on /sse/message)
    path === "/" // Root info endpoint (GET only)
  );
}

export function isProtectedMcpPath(path: string): boolean {
  return (
    path === "/tools" ||
    path.startsWith("/tools/") ||
    path === "/invoke" ||
    path.startsWith("/invoke") ||
    path === "/mcp" ||
    path.startsWith("/mcp/") ||
    path === "/sessions" ||
    path.startsWith("/sessions/") ||
    path === "/config/mcp-server" ||
    path.startsWith("/config/") ||
    path.startsWith("/v1/mcp/") ||
    path.startsWith("/v1/spine-network/")
  );
}

export function protectedResourceMetadataUrl(resource: string): string {
  return `${resource.replace(/\/$/, "")}/.well-known/oauth-protected-resource`;
}

/** Canonical resource ChatGPT and other path-scoped clients request for this server. */
export function mcpEndpointResource(resource: string): string {
  return `${resource.replace(/\/$/, "")}/mcp`;
}

/**
 * RFC 9728 path insertion. A client configured with
 * https://host/mcp discovers metadata at
 * https://host/.well-known/oauth-protected-resource/mcp, not under /mcp.
 */
export function mcpEndpointProtectedResourceMetadataUrl(resource: string): string {
  return `${resource.replace(/\/$/, "")}/.well-known/oauth-protected-resource/mcp`;
}

/**
 * Map a dynamically registered MCP client to a host. Grok's custom connector
 * registers with a client id or name containing "grok" or "xai". Unknown
 * clients keep their own id and are not relabeled as ChatGPT.
 */
export function oauthClientHostId(clientId: string): string {
  const id = clientId.toLowerCase();
  if (id.includes("grok") || id.includes("xai")) return "grok";
  if (id.includes("openai") || id.includes("chatgpt")) return "openai-chatgpt";
  if (id.includes("cursor")) return "cursor";
  if (id.includes("claude")) return "claude-desktop";
  if (id.includes("devin")) return "devin";
  if (id.includes("windsurf")) return "windsurf";
  return clientId || "unknown-mcp-client";
}

export function acceptedMcpResources(resource: string): string[] {
  const origin = resource.replace(/\/$/, "");
  return [origin, mcpEndpointResource(origin)];
}

const DEFAULT_MCP_ISSUER = "https://auth.spineworkspace.com";
const DEFAULT_MCP_RESOURCE = "https://mcp.spineworkspace.com";

/**
 * Exact issuer/audience binding for MCP access tokens, applied after the
 * signature is verified. The shared Gateway verifier accepts a missing `iss`
 * or `aud` and any value containing "spineworkspace"; a resource server must
 * not. The defaults match verifyAuth's production boundary; test deployments
 * must explicitly configure their own issuer and resource.
 */
export function mcpAccessTokenClaimsAllowed(
  payload: Record<string, unknown>,
  expected: { issuer?: string; resource?: string }
): boolean {
  const issuer = typeof payload.iss === "string" ? payload.iss.replace(/\/$/, "") : "";
  const configuredIssuer = (expected.issuer?.trim() || DEFAULT_MCP_ISSUER).replace(/\/$/, "");
  if (!issuer || issuer !== configuredIssuer) return false;

  const rawAudiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!rawAudiences.length || !rawAudiences.every((value): value is string => typeof value === "string" && value.length > 0)) return false;
  const audiences = rawAudiences.map((value) => value.replace(/\/$/, ""));
  const configuredResource = expected.resource?.trim() || DEFAULT_MCP_RESOURCE;
  const audienceAllowed = audiences.some((value) => acceptedMcpResources(configuredResource).includes(value));
  if (!audienceAllowed) return false;

  // Verify the actual deadline here too: the shared verifier's truthiness
  // check skips zero and permits the exact expiry second.
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= Date.now() / 1000) return false;
  return (
    typeof payload.sub === "string" && payload.sub.trim().length > 0 &&
    typeof payload.tenant_id === "string" && payload.tenant_id.trim().length > 0
  );
}

/** Absent resource keeps the origin audience. An unknown resource is rejected. */
export function resolveRequestedMcpResource(
  configured: string,
  requested: string | null | undefined
): string | null {
  const origin = configured.replace(/\/$/, "");
  if (!requested?.trim()) return origin;
  const normalized = requested.trim().replace(/\/$/, "");
  return acceptedMcpResources(origin).includes(normalized) ? normalized : null;
}

export function wwwAuthenticateChallenge(
  resource: string,
  error?: string,
  errorDescription?: string,
  metadataUrl?: string
): string {
  const metadata = metadataUrl || protectedResourceMetadataUrl(resource);
  if (error) {
    return `Bearer error="${error}", error_description="${errorDescription || error}", resource_metadata="${metadata}"`;
  }
  return `Bearer resource_metadata="${metadata}"`;
}
