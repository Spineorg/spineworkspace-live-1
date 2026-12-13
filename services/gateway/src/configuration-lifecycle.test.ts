import { afterEach, expect, it, vi } from "vitest";
import { configurationLifecycleFixture } from "../../tenants/src/workspace-configuration-lifecycle.fixture";
import { TEST_ASSERTION_SECRET } from "../../tenants/src/test-harness";
import { verifyContextGatewayAssertion, digestContextRequestBody } from "@spineworkspace/context-contracts";
import { handleConfigurationLifecycleGateway } from "./configuration-lifecycle";
const fixtures: ReturnType<typeof configurationLifecycleFixture>[] = [];
afterEach(() => fixtures.splice(0).forEach(f => f.close()));
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "user-a", membershipRole: "admin", productSessionVerified: true };
const request = (suffix = "/versions", body?: unknown, expected: string | null = "workspace-a") => new Request(`https://gateway/api/v1/configuration-lifecycle${suffix}`, {
  method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(expected === null ? {} : { "x-expected-workspace-id": expected }), "x-user-id": "forged", "x-workspace-id": "forged", "x-iw-gateway-assertion": "forged" },
});
it("binds current identity, exact workspace path and request body, ignoring caller identity headers", async () => {
  const f=configurationLifecycleFixture();fixtures.push(f);
  const fetch=vi.fn(async (next:Request) => {
    const claim=await verifyContextGatewayAssertion(TEST_ASSERTION_SECRET,next.headers.get("x-iw-gateway-assertion")!);
    expect(claim).toMatchObject({tenantId:"tenant-a",workspaceId:"workspace-a",principalId:"user-a",method:"POST",
      path:"/v1/tenants/tenant-a/workspaces/workspace-a/configuration/lifecycle/drafts",bodyDigest:await digestContextRequestBody(await next.clone().text())});
    expect(next.headers.has("x-user-id")).toBe(false);expect(next.headers.has("x-workspace-id")).toBe(false);
    return f.app.fetch(next,f.env);
  });
  const response=await handleConfigurationLifecycleGateway(request("/drafts",{payload:{workspace:{name:"Gateway"}}}),scope,{tenants:{fetch},assertionSecret:TEST_ASSERTION_SECRET});
  expect(response.status).toBe(201);expect(fetch).toHaveBeenCalledTimes(1);
});
it.each([null,"workspace-other"])("requires exact expected workspace (%s) before any owner request",async expected=>{
  const fetch=vi.fn();expect((await handleConfigurationLifecycleGateway(request("/versions",undefined,expected),scope,{tenants:{fetch},assertionSecret:TEST_ASSERTION_SECRET})).status).toBe(409);expect(fetch).not.toHaveBeenCalled();
});
it("refuses host/unverified sessions, nonadmin writes, oversized bodies and invalid routes before forwarding",async()=>{
  const fetch=vi.fn(),deps={tenants:{fetch},assertionSecret:TEST_ASSERTION_SECRET};
  expect((await handleConfigurationLifecycleGateway(request(),{...scope,productSessionVerified:false},deps)).status).toBe(401);
  expect((await handleConfigurationLifecycleGateway(request(),{...scope,membershipRole:"host"},deps)).status).toBe(403);
  expect((await handleConfigurationLifecycleGateway(request("/drafts",{}),{...scope,membershipRole:"member"},deps)).status).toBe(403);
  expect((await handleConfigurationLifecycleGateway(request("/drafts",{large:"x".repeat(17000)}),scope,deps)).status).toBe(413);
  expect((await handleConfigurationLifecycleGateway(request("/versions?tenant=other"),scope,deps)).status).toBe(404);expect(fetch).not.toHaveBeenCalled();
});
it("rejects wrong workspace, malformed evidence and missing owner instead of reporting empty success",async()=>{
  const fetch=vi.fn(async()=>Response.json({format:"configuration-lifecycle.v1",scope:{tenantId:"tenant-a",workspaceId:"workspace-b",principalId:"user-a"},asOf:new Date().toISOString(),data:{versions:[],activeVersionId:null,truncated:false}}));
  expect((await handleConfigurationLifecycleGateway(request(),scope,{tenants:{fetch},assertionSecret:TEST_ASSERTION_SECRET})).status).toBe(503);
  expect((await handleConfigurationLifecycleGateway(request(),scope,{})).status).toBe(503);
});
