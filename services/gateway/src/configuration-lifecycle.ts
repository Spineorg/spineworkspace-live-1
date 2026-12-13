import { parseConfigurationLifecycleReply, type ConfigurationReplyKind } from "@spineworkspace/contracts";
import { digestContextRequestBody, signContextGatewayAssertion } from "@spineworkspace/context-contracts";
import type { ApprovalReviewScope } from "./workspace-approval-review";

const prefix = "/api/v1/configuration-lifecycle";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
/** The product Gateway verifies session, membership and current workspace before entry. */
export async function handleConfigurationLifecycleGateway(request: Request, scope: ApprovalReviewScope,
  deps: { tenants?: { fetch(request: Request): Promise<Response> }; assertionSecret?: string }): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId)
    return reply({ error: "A verified product session is required" }, 401);
  if (scope.membershipRole.toLowerCase() === "host") return reply({ error: "Human membership is required" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId) return reply({ error: "Workspace changed; refresh before continuing" }, 409);
  const url = new URL(request.url), suffix = url.pathname.slice(prefix.length);
  const match = /^\/versions\/(cfg_[a-f0-9-]{36})(?:\/(validate|impact|apply|rollback|audit))?$/.exec(suffix);
  const operation = match ? match[2] ?? "version" : suffix.slice(1);
  if (!url.pathname.startsWith(prefix) || url.search || (!match && !["versions", "active", "drafts", "observe", "audit"].includes(operation)))
    return reply({ error: "Configuration route not found" }, 404);
  const method = ["versions", "active", "version", "impact", "audit"].includes(operation) ? "GET" : "POST";
  if (request.method !== method) return reply({ error: "Method not allowed" }, 405);
  if (method === "POST" && !["owner", "admin"].includes(scope.membershipRole.toLowerCase()))
    return reply({ error: "Owner or admin membership is required" }, 403);
  if (!deps.tenants || !deps.assertionSecret) return reply({ error: "Workspace configuration owner is unavailable" }, 503);
  try {
    const reader = request.body?.getReader();
    let body = "";
    if (reader) {
      const chunks: Uint8Array[] = []; let size = 0;
      try {
        while (true) { const next = await reader.read(); if (next.done) break;
          size += next.value.byteLength; if (size > 16_384) { void reader.cancel().catch(() => undefined); return reply({ error: "Configuration request exceeds 16 KiB" }, 413); }
          chunks.push(next.value); }
        const bytes = new Uint8Array(size); let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
        body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
      } finally { reader.releaseLock(); }
    }
    const path = `/v1/tenants/${encodeURIComponent(scope.tenantId)}/workspaces/${encodeURIComponent(scope.workspaceId)}/configuration/lifecycle${suffix}`;
    const now = Math.floor(Date.now() / 1000);
    const assertion = await signContextGatewayAssertion(deps.assertionSecret, { version: "context-gateway.v1",
      nonce: crypto.randomUUID(), issuedAt: now, expiresAt: now + 30, method, path,
      bodyDigest: await digestContextRequestBody(body), tenantId: scope.tenantId, workspaceId: scope.workspaceId,
      principalId: scope.actorId, sessionId: `verified-product:${crypto.randomUUID()}`, roles: [scope.membershipRole], permissions: [] });
    const response = await deps.tenants.fetch(new Request(`https://tenants${path}`, { method, body: body || undefined,
      headers: { "content-type": "application/json", "x-iw-gateway-assertion": assertion, "x-tenant-id": scope.tenantId },
      redirect: "manual", signal: AbortSignal.timeout(12_000) }));
    if (!response.ok) {
      // Owner errors are fixed categories; never return arbitrary upstream bodies.
      const status = [400, 401, 403, 404, 409, 413].includes(response.status) ? response.status : 503;
      return reply({ error: status === 400 ? "Only workspace.name and the exact reviewed baseline are supported" :
        status === 401 ? "Sign in again to continue" : status === 403 ? "Current workspace membership does not permit this operation" :
        status === 404 ? "Configuration version or workspace not found" : status === 409 ? "Configuration or workspace changed; refresh the version and preview" :
        status === 413 ? "Configuration request exceeds 16 KiB" : "Workspace configuration owner is unavailable" }, status);
    }
    const kind: ConfigurationReplyKind = operation === "drafts" || operation === "rollback" ? "version" : operation as ConfigurationReplyKind;
    const value: unknown = await response.json();
    const data = parseConfigurationLifecycleReply(value, { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }, kind);
    if (!data || (match && "version" in data && data.version && operation !== "rollback" && data.version.id !== match[1]) ||
      (match && "preview" in data && data.preview.versionId !== match[1]) ||
      (match && "events" in data && data.events.some(event => event.targetId !== match[1])))
      return reply({ error: "Workspace configuration owner returned invalid evidence" }, 503);
    return reply({ format: "configuration-lifecycle.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId },
      asOf: new Date().toISOString(), data }, response.status);
  } catch { return reply({ error: "Workspace configuration owner is unavailable" }, 503); }
}
