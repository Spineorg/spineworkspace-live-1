import { afterEach, describe, expect, it, vi } from "vitest";
import { configurationLifecycleFixture } from "./workspace-configuration-lifecycle.fixture";
import { parseConfigurationLifecycleReply, type ConfigurationReplyKind } from "@spineworkspace/contracts";

const fixtures: ReturnType<typeof configurationLifecycleFixture>[] = [];
const fixture = () => { const value = configurationLifecycleFixture(); fixtures.push(value); return value; };
afterEach(() => { fixtures.splice(0).forEach(f => f.close()); vi.useRealTimers(); });
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "user-a" };
async function read<K extends ConfigurationReplyKind>(response: Response, kind: K) {
  const body: unknown = await response.json();
  expect(response.ok, JSON.stringify(body)).toBe(true);
  const data = parseConfigurationLifecycleReply(body, scope, kind); expect(data, JSON.stringify(body)).not.toBeNull(); return data!;
}
async function prepared(f: ReturnType<typeof fixture>, name = "After") {
  const { version } = await read(await f.request("/drafts", { payload: { workspace: { name } } }), "version");
  await read(await f.request(`/versions/${version.id}/validate`, {}), "validate");
  const { preview } = await read(await f.request(`/versions/${version.id}/impact`), "impact");
  const command = { payloadHash: preview.payloadHash, expectedActiveVersionId: preview.activeVersionId, expectedRuntimeRevision: preview.runtimeRevision };
  return { id: version.id, command };
}
const name = (f: ReturnType<typeof fixture>) => f.raw.prepare("SELECT name FROM workspaces WHERE id='workspace-a'").get()?.name;

describe("Tenants durable workspace metadata lifecycle (real SQLite)", () => {
  it("saves, validates, previews, atomically applies and independently observes without exposing settings", async () => {
    const f = fixture(), ready = await prepared(f);
    expect(name(f)).toBe("Before");
    const result = await read(await f.request(`/versions/${ready.id}/apply`, ready.command), "apply");
    expect(result.version.status).toBe("active"); expect(result.version.observation).toBeNull(); expect(name(f)).toBe("After");
    const observed = await read(await f.request("/observe", {}), "observe");
    expect(observed.version.status).toBe("observed"); expect(observed.observation.state).toBe("verified");
    const events = await read(await f.request(`/versions/${ready.id}/audit`), "audit");
    expect(events.events.map(event => event.action).sort()).toEqual(["configuration.apply", "configuration.draft.create", "configuration.observe", "configuration.validate"]);
    expect(JSON.stringify(result)).not.toContain("fixture-never-return");
    expect(String(f.raw.prepare("SELECT settings FROM workspaces WHERE id='workspace-a'").get()?.settings)).toContain("fixture-never-return");
  });
  it("retries an applied exact version without new audit effects and never revives it after newer application", async () => {
    const f = fixture(), first = await prepared(f);
    await read(await f.request(`/versions/${first.id}/apply`, first.command), "apply");
    await read(await f.request(`/versions/${first.id}/apply`, first.command), "apply");
    expect((await read(await f.request(`/versions/${first.id}/audit`), "audit")).events).toHaveLength(3);
    const second = await prepared(f, "Newest");
    await read(await f.request(`/versions/${second.id}/apply`, second.command), "apply");
    expect((await f.request(`/versions/${first.id}/apply`, first.command)).status).toBe(409); expect(name(f)).toBe("Newest");
  });
  it("arbitrates two concurrent applies against the same independent preview baseline", async () => {
    const f = fixture(), a = await prepared(f, "A"), b = await prepared(f, "B");
    const results = await Promise.all([a,b].map(item => f.request(`/versions/${item.id}/apply`, item.command)));
    expect(results.map(result => result.status).sort()).toEqual([200,409]);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM workspace_configuration_applies").get()?.n).toBe(1);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM workspace_configuration_versions WHERE status='active'").get()?.n).toBe(1);
  });
  it.each(["name", "membership", "tenant"])("rechecks %s at the atomic write boundary", async changed => {
    const f = fixture(), ready = await prepared(f);
    f.hooks.beforeWrite = sql => { if (!sql.includes("INSERT INTO workspace_configuration_applies")) return; delete f.hooks.beforeWrite;
      f.raw.exec(changed === "name" ? "UPDATE workspaces SET name='Concurrent' WHERE id='workspace-a'" : changed === "tenant"
        ? "UPDATE tenants SET status='disabled' WHERE id='tenant-a'" : "UPDATE tenant_users SET status='revoked'"); };
    expect((await f.request(`/versions/${ready.id}/apply`, ready.command)).status).toBe(409);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM workspace_configuration_applies").get()?.n).toBe(0);
    expect(name(f)).toBe(changed === "name" ? "Concurrent" : "Before");
  });
  it.each(["preview", "commit"])("rejects a frozen-clock external A→B→A change at %s", async boundary => {
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-11-10T00:00:00Z"));
    const f=fixture(),ready=await prepared(f);
    const change=()=>f.raw.exec("UPDATE workspaces SET name='Temporary' WHERE id='workspace-a'; UPDATE workspaces SET name='Before' WHERE id='workspace-a'");
    if(boundary==="preview")change();else f.hooks.beforeWrite=sql=>{if(!sql.includes("INSERT INTO workspace_configuration_applies"))return;delete f.hooks.beforeWrite;change();};
    expect((await f.request(`/versions/${ready.id}/apply`,ready.command)).status).toBe(409);expect(name(f)).toBe("Before");
    expect(f.raw.prepare("SELECT revision FROM workspace_configuration_runtime_revisions WHERE workspace_id='workspace-a'").get()?.revision).toBe(2);
  });
  it("rejects an observation when the workspace changes and returns to the same name before recording",async()=>{
    const f=fixture(),ready=await prepared(f);await read(await f.request(`/versions/${ready.id}/apply`,ready.command),"apply");
    f.hooks.beforeWrite=sql=>{if(!sql.includes("configuration.observe"))return;delete f.hooks.beforeWrite;
      f.raw.exec("UPDATE workspaces SET name='Temporary' WHERE id='workspace-a'; UPDATE workspaces SET name='After' WHERE id='workspace-a'");};
    expect((await f.request("/observe",{})).status).toBe(409);
    expect((await read(await f.request(`/versions/${ready.id}`),"version")).version.observation).toBeNull();
  });
  it("denies disabled-tenant reads even with an active member and refuses draft/validation after tenant revocation",async()=>{
    const f=fixture();f.raw.exec("UPDATE tenants SET status='disabled' WHERE id='tenant-a'");
    expect((await f.request("/versions")).status).toBe(403);expect((await f.request("/audit")).status).toBe(403);
    f.raw.exec("UPDATE tenants SET status='active' WHERE id='tenant-a'");
    f.hooks.beforeWrite=()=>{delete f.hooks.beforeWrite;f.raw.exec("UPDATE tenants SET status='disabled' WHERE id='tenant-a'");};
    expect((await f.request("/drafts",{payload:{workspace:{name:"Blocked"}}})).ok).toBe(false);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM workspace_configuration_versions").get()?.n).toBe(0);
  });
  it("rolls back workspace, applied version and claim when durable audit insertion fails", async () => {
    const f = fixture(), ready = await prepared(f);
    f.raw.exec(`CREATE TRIGGER fail_fixture_audit BEFORE INSERT ON workspace_configuration_audit WHEN NEW.action='configuration.apply' BEGIN SELECT RAISE(ABORT,'fixture_audit_failure'); END;`);
    expect((await f.request(`/versions/${ready.id}/apply`, ready.command)).status).toBe(503); expect(name(f)).toBe("Before");
    expect((await read(await f.request(`/versions/${ready.id}`), "version")).version.status).toBe("validated");
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM workspace_configuration_applies").get()?.n).toBe(0);
  });
  it("records independent drift and refuses fabricated observation input", async () => {
    const f = fixture(), ready = await prepared(f); await read(await f.request(`/versions/${ready.id}/apply`, ready.command), "apply");
    f.raw.exec("UPDATE workspaces SET name='External' WHERE id='workspace-a'");
    const observed = await read(await f.request("/observe", {}), "observe");
    expect(observed.observation.state).toBe("partial"); expect(observed.version.status).toBe("active");
    expect((await f.request("/observe", { state: "verified" })).status).toBe(400);
  });
  it("restores a previous name through a new draft, validation and exact apply, preserving history", async () => {
    const f = fixture(), first = await prepared(f, "First"); await read(await f.request(`/versions/${first.id}/apply`, first.command), "apply");
    const next = await prepared(f, "Second"); await read(await f.request(`/versions/${next.id}/apply`, next.command), "apply");
    const rollback = await read(await f.request(`/versions/${first.id}/rollback`, {}), "version");
    expect(rollback.version).toMatchObject({ status: "draft", rollbackOf: first.id, version: 3 }); expect(name(f)).toBe("Second");
    await read(await f.request(`/versions/${rollback.version.id}/validate`, {}), "validate");
    const { preview } = await read(await f.request(`/versions/${rollback.version.id}/impact`), "impact");
    await read(await f.request(`/versions/${rollback.version.id}/apply`, { payloadHash: preview.payloadHash, expectedActiveVersionId: preview.activeVersionId, expectedRuntimeRevision: preview.runtimeRevision }), "apply");
    expect(name(f)).toBe("First"); expect((await read(await f.request("/observe", {}), "observe")).observation.state).toBe("verified");
  });
  it.each(["member", "guest", "operator"])("allows current %s scoped reads but denies all writes", async role => {
    const f = fixture(), ready = await prepared(f); f.raw.prepare("UPDATE tenant_users SET role=?").run(role);
    expect((await f.request("/versions")).status).toBe(200);
    for (const suffix of ["/drafts", "/observe", ...["validate","apply","rollback"].map(op => `/versions/${ready.id}/${op}`)])
      expect((await f.request(suffix, {})).status).toBe(403);
    expect(name(f)).toBe("Before");
  });
  it("rejects header-only, different path/body/workspace assertions and other tenants", async () => {
    const f = fixture();
    for (const options of [{ noAuth:true }, { claimPath:"/other" }, { claimWorkspace:"workspace-a2" }, { tenant:"tenant-b",workspace:"workspace-b" }])
      expect((await f.request("/versions", undefined, options)).ok).toBe(false);
    expect((await f.request("/drafts", { payload:{workspace:{name:"Blocked"}} }, { claimBody:"{}" })).status).toBe(401);
    expect((await f.request("/versions", undefined, {workspace:"workspace-a2", claimWorkspace:"workspace-a"})).status).toBe(403);
    f.raw.exec("UPDATE tenant_users SET status='revoked'"); expect((await f.request("/versions")).status).toBe(403);
  });
  it("keeps workspace versions and audit isolated within a tenant", async () => {
    const f = fixture(), ready = await prepared(f);
    expect((await f.request(`/versions/${ready.id}`,undefined,{workspace:"workspace-a2"})).status).toBe(404);
    const body = await (await f.request("/audit",undefined,{workspace:"workspace-a2"})).json() as {data:{events:unknown[]}};
    expect(body.data.events).toEqual([]);
  });
  it.each([{ workspace:{name:""} },{workspace:{name:"x".repeat(201)}},{workspace:{name:"A"},connections:[]},{workspace:{name:"A",secret:"fixture"}}])("rejects unsupported draft payload %j", async payload => {
    const f=fixture(); expect((await f.request("/drafts",{payload})).status).toBe(400);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM workspace_configuration_versions").get()?.n).toBe(0);
  });
  it("fails closed on unavailable storage and does not fabricate an empty list or successful save", async () => {
    const f=fixture(); f.hooks.failAll=true; expect((await f.request("/versions")).ok).toBe(false); f.hooks.failAll=false;
    f.hooks.failWrite=true; expect((await f.request("/drafts",{payload:{workspace:{name:"A"}}})).status).toBe(503);
  });
  it("allocates concurrent draft versions and repeat migration preserves durable history", async () => {
    const f=fixture(); const versions=await Promise.all(["A","B"].map(async value=>(await read(await f.request("/drafts",{payload:{workspace:{name:value}}}),"version")).version));
    expect(versions.map(value=>value.version).sort()).toEqual([1,2]); f.raw.exec(f.migration);
    expect((await read(await f.request("/versions"),"versions")).versions).toHaveLength(2);
    expect(()=>f.raw.exec("DELETE FROM workspace_configuration_audit")).toThrow("configuration_audit_immutable");
  });
});
