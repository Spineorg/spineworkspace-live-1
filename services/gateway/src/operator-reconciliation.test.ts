import { expect, it, vi } from "vitest";
import { verifyContextGatewayAssertion, digestContextRequestBody } from "@spineworkspace/context-contracts";
import { handleOperatorReconciliationGateway } from "./operator-reconciliation";
const scope = { tenantId: "ops", workspaceId: "workspace", actorId: "operator", membershipRole: "admin", productSessionVerified: true };
const evidence = { version: "operator-reconciliation.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }, observedAt: new Date().toISOString(), authority: { role: "observer", verifiedAt: new Date().toISOString() }, failures: [], truncated: false };
const request = (expected = scope.workspaceId) => new Request("https://gateway/api/v1/control-reconciliation", { headers: { "x-expected-workspace-id": expected, "x-iw-gateway-assertion": "forged", "x-platform-operator": "true" } });
it("mints an exact Tenants-bound assertion rather than forwarding browser operator claims", async () => {
  const fetch = vi.fn(async (request: Request) => { const claim = await verifyContextGatewayAssertion("fixture-assertion", request.headers.get("x-iw-gateway-assertion") ?? ""); expect(claim).toMatchObject({ method: "GET", path: "/internal/control-console/access", principalId: scope.actorId, tenantId: scope.tenantId, workspaceId: scope.workspaceId, bodyDigest: await digestContextRequestBody("") }); expect(request.headers.has("x-platform-operator")).toBe(false); return Response.json(evidence); });
  const response = await handleOperatorReconciliationGateway(request(), scope, { pipeline: { fetch }, serviceSecret: "fixture", assertionSecret: "fixture-assertion" }); expect(response.status).toBe(200); expect(await response.json()).toEqual(evidence);
});
it("rejects membership-only, stale and unverified requests before owner dispatch", async () => {
  const fetch = vi.fn(), deps = { pipeline: { fetch }, serviceSecret: "fixture", assertionSecret: "fixture-assertion" };
  expect((await handleOperatorReconciliationGateway(request(), { ...scope, membershipRole: "member" }, deps)).status).toBe(403);
  expect((await handleOperatorReconciliationGateway(request("other"), scope, deps)).status).toBe(409);
  expect((await handleOperatorReconciliationGateway(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401); expect(fetch).not.toHaveBeenCalled();
});
it("propagates grant denial and rejects wrong-scope operational evidence", async () => {
  const deps = { serviceSecret: "fixture", assertionSecret: "fixture-assertion" };
  expect((await handleOperatorReconciliationGateway(request(), scope, { ...deps, pipeline: { fetch: async () => Response.json({}, { status: 403 }) } })).status).toBe(403);
  expect((await handleOperatorReconciliationGateway(request(), scope, { ...deps, pipeline: { fetch: async () => Response.json({ ...evidence, scope: { ...evidence.scope, tenantId: "other" } }) } })).status).toBe(503);
});
