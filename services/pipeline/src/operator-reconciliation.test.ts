import { expect, it, vi } from "vitest";
import { handleOperatorReconciliation } from "./operator-reconciliation";
const scope = { tenantId: "ops", workspaceId: "workspace", principalId: "actor" };
const grant = () => ({ version: "control-console.v1", view: "access", scope, observedAt: new Date().toISOString(), authority: { role: "operator", grantedAt: "2026-01-01T00:00:00Z", grantedBy: "reviewed", expiresAt: null }, tenants: [], releases: [], incidents: [], events: [], truncated: false });
const request = (headers: Record<string, string> = {}) => new Request("https://pipeline/internal/operator/reconciliation", { headers: { "x-service-secret": "fixture", "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-iw-gateway-assertion": "signed-fixture", ...headers } });
it("a private secret and forged operator role cannot replace the actual Tenants grant", async () => {
  const fetch = vi.fn(async () => Response.json({}, { status: 403 })); const env = { SERVICE_SECRET: "fixture", TENANTS: { fetch }, DATABASE_URL: "postgresql://unreachable.fixture/never" };
  expect((await handleOperatorReconciliation(request({ "x-iw-gateway-assertion": "", "x-platform-operator": "true" }), env)).status).toBe(403); expect(fetch).not.toHaveBeenCalled();
  expect((await handleOperatorReconciliation(request(), env)).status).toBe(403); expect(fetch).toHaveBeenCalledOnce();
});
it("rejects expired, stale, foreign or malformed grants before any canonical connection", async () => {
  const value = grant();
  for (const body of [{}, { ...value, scope: { ...scope, principalId: "other" } }, { ...value, observedAt: "2000-01-01T00:00:00Z" }, { ...value, authority: { ...value.authority, expiresAt: "2000-01-01T00:00:00Z" } }]) expect((await handleOperatorReconciliation(request(), { SERVICE_SECRET: "fixture", DATABASE_URL: "postgresql://unreachable.fixture/never", TENANTS: { fetch: async () => Response.json(body) } })).status).toBe(403);
});
it("returns unavailable for missing operator binding instead of querying fleet data with customer authority", async () => {
  expect((await handleOperatorReconciliation(request(), { SERVICE_SECRET: "fixture", DATABASE_URL: "postgresql://unreachable.fixture/never" })).status).toBe(503);
});
