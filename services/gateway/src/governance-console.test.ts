import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import govern from "../../govern/src/index";
import { reviewFixture } from "../../govern/test/review-fixture";
import { handleGovernanceConsoleGateway } from "./governance-console";
const scope = { tenantId: "tenant", workspaceId: "workspace", actorId: "reviewer", membershipRole: "admin", productSessionVerified: true };
const fixtures: Awaited<ReturnType<typeof reviewFixture>>[] = [];
async function fixture() {
  const f = await reviewFixture(); fixtures.push(f);
  f.raw.exec(readFileSync(new URL("../../govern/migrations/002_console_policy_changes.sql", import.meta.url), "utf8"));
  return { ...f, deps: { govern: { fetch: vi.fn(async (request: Request) => govern.request(request, undefined, f.env)) }, serviceSecret: "fixture-service" } };
}
afterEach(() => { for (const f of fixtures.splice(0)) f.raw.close(); });
function request(view = "audit", method = "GET", body?: unknown) { return new Request(`https://gateway/api/v1/governance-console/${view}`, {
  method, headers: { "x-expected-workspace-id": "workspace", "x-service-secret": "forged", "x-actor-id": "forged", "x-actor-roles": "owner" },
  ...(body ? { body: JSON.stringify(body) } : {}),
}); }
it("reads real owner approval/claim records through verified scope and strips browser identity assertions", async () => {
  const f = await fixture(); await f.decide(); await f.claim();
  const response = await handleGovernanceConsoleGateway(request(), scope, f.deps);
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toMatchObject({ rows: [{ planId: f.plan.id, outcome: { complete: false, execution: { receipt: null } } }] });
  const sent = f.deps.govern.fetch.mock.calls[0][0];
  expect(sent.headers.get("x-actor-id")).toBe("reviewer"); expect(sent.headers.get("x-service-secret")).toBe("fixture-service");
});
it("rejects missing session, foreign workspace, member governance reads, and actual membership revocation", async () => {
  const f = await fixture();
  expect((await handleGovernanceConsoleGateway(request(), { ...scope, productSessionVerified: false }, f.deps)).status).toBe(401);
  expect((await handleGovernanceConsoleGateway(request(), { ...scope, workspaceId: "other" }, f.deps)).status).toBe(409);
  expect((await handleGovernanceConsoleGateway(request(), { ...scope, membershipRole: "member" }, f.deps)).status).toBe(403);
  expect(f.deps.govern.fetch).not.toHaveBeenCalled();
  f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='reviewer'");
  expect((await handleGovernanceConsoleGateway(request(), scope, f.deps)).status).toBe(403);
});
it("records a real policy change but confirms its effective value only in a separate GET", async () => {
  const f = await fixture();
  const initial = await (await handleGovernanceConsoleGateway(request("policies"), scope, f.deps)).json() as { policy: { id: string; hash: string } };
  const input = { expectedPolicyId: initial.policy.id, expectedPolicyHash: initial.policy.hash, idempotencyKey: "gateway-policy-fixture",
    reason: "Fixture review window", decisionTtlSeconds: 90, approverRoles: ["Owner", "Admin"], blockedCapabilityIds: [] };
  const response = await handleGovernanceConsoleGateway(request("policies", "PUT", input), scope, f.deps);
  expect(response.status).toBe(200); const ack = await response.json();
  expect(ack).toMatchObject({ accepted: true, version: "console-1" }); expect(ack).not.toHaveProperty("policy");
  expect(await (await handleGovernanceConsoleGateway(request("policies"), scope, f.deps)).json()).toMatchObject({ policy: { decisionTtlSeconds: 90 }, policyChanges: [{ changedBy: "reviewer" }] });
});
it("refuses corrupted or unavailable owner evidence instead of a success-shaped empty panel", async () => {
  const f = await fixture();
  for (const value of [{}, { scope: { tenantId: "foreign" }, rows: [] }]) {
    f.deps.govern.fetch.mockImplementationOnce(async () => Response.json(value));
    expect((await handleGovernanceConsoleGateway(request(), scope, f.deps)).status).toBe(503);
  }
  f.deps.govern.fetch.mockRejectedValueOnce(new Error("fixture outage"));
  expect((await handleGovernanceConsoleGateway(request(), scope, f.deps)).status).toBe(503);
});
