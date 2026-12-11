import { afterEach, expect, it } from "vitest";
import { reviewFixture } from "./review-fixture";
import { assertCurrentWorkDomain, readWorkDomainAuthority, workDomainTarget, domainResolutionIdentity } from "../src/work-domain-authority";
const fixtures: Awaited<ReturnType<typeof reviewFixture>>[] = [];
async function fixture() { const f = await reviewFixture("sales"); fixtures.push(f); return f; }
afterEach(() => { for (const f of fixtures.splice(0)) f.raw.close(); });
const prepare = { capability_id: "crm.account.update", entity_id: "account-canonical", work_id: "work-same-item",
  input: {accountId:"sf-123",fields:{name:"Fixture"}}, expected_effects:[{targetId:"sf-123",description:"Update",assertions:{name:"Fixture"}}] };
it("uses POST and originating actor, and pins canonical target inside the hashed plan", async () => {
  const f = await fixture(); let request: Request | undefined;
  const owner = f.env.SPINE!;
  f.env.SPINE = { fetch(value: Request) { request=value; return owner.fetch(value); } };
  await assertCurrentWorkDomain(f.env.SPINE,"fixture-service",f.plan);
  expect(request?.method).toBe("POST"); expect(request?.headers.get("x-actor-id")).toBe("actor");
  expect(await request?.json()).toEqual({capabilityId:"crm.account.update",entityId:"account-canonical",provider:"salesforce",providerRecordId:"sf-123"});
  expect(f.plan.domainAuthority?.target).toMatchObject({canonicalId:"account-canonical",entityVersion:1,providerRecordId:"sf-123"});
});
it.each(["entityVersion", "intakeEventId", "providerRecordId", "domainId"])("refuses current %s drift before approval", async field => {
  const f=await fixture(); const original=f.env.SPINE!;
  f.env.SPINE={async fetch(request:Request) {
    const response=await original.fetch(request); const body=await response.json() as {authority:{target:Record<string,unknown>}};
    body.authority.target[field]=field==="entityVersion"?2:field==="intakeEventId"?"c".repeat(64):"other";
    return Response.json(body);
  }};
  const response=await f.decide(); expect([409,503]).toContain(response.status);
  expect(f.raw.prepare("SELECT * FROM governance_human_decisions").all()).toHaveLength(0);
});
it("does not persist a second plan if resolution changes while awaiting canonical attribution", async () => {
  const f=await fixture(); const owner=f.env.SPINE!;
  f.env.SPINE={async fetch(request:Request) {
    const result=await owner.fetch(request);
    f.raw.exec("UPDATE tenant_connections SET status='revoked'"); return result;
  }};
  const result=await f.request("/v1/capability/prepare",prepare,{"x-actor-id":"actor","x-actor-roles":"Member"});
  expect(result.status).toBe(409); expect(f.raw.prepare("SELECT * FROM execution_plans").all()).toHaveLength(1);
});
it("refuses unsupported target capability under explicit roles instead of assigning the selected Work domain", async () => {
  const f=await fixture();
  f.raw.exec(`UPDATE tenant_connections SET connector_id='google',connection_type='google_workspace',provider='gmail',granted_scopes='["https://www.googleapis.com/auth/gmail.send"]'`);
  const response=await f.request("/v1/capability/prepare",{capability_id:"email.send",work_id:"work-same-item",
    input:{to:["fixture@example.test"],subject:"Fixture",body:"Fixture"},expected_effects:[{description:"Send"}]},
    {"x-actor-id":"actor","x-actor-roles":"Member"});
  expect(response.status).toBe(409); expect(f.raw.prepare("SELECT * FROM execution_plans").all()).toHaveLength(1);
});
it("rejects a provider's wrong canonical readback and excludes the authority stamp alone from resolution identity", async () => {
  const f=await fixture(); const target=workDomainTarget(f.plan,"salesforce")!;
  await expect(readWorkDomainAuthority({async fetch(){return Response.json({scope:{tenantId:"tenant",workspaceId:"workspace"},
    authority:{...f.plan.domainAuthority,target:{...f.plan.domainAuthority!.target,canonicalId:"other"}}});}},"fixture-service",
    {tenantId:"tenant",workspaceId:"workspace",actorId:"actor",workId:"work-same-item"},target)).rejects.toThrow("scope_mismatch");
  expect(domainResolutionIdentity({...f.plan,domainAuthority:undefined})).toBe(domainResolutionIdentity(f.plan));
  expect(domainResolutionIdentity({...f.plan,normalizedInput:{...f.plan.normalizedInput,accountId:"other"}})).not.toBe(domainResolutionIdentity(f.plan));
});
