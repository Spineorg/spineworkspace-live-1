import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchBridgeTool, type ContinuityBridgeActor } from "./continuity-bridge";
import { semanticSearch } from "./handlers/spine-tools";
import { resolveKnowledgeAuthority } from "../../knowledge/src/knowledge-authority";

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const actor: ContinuityBridgeActor = { tenant_id: "tenant-a", user_id: "user-a", workspace_id: "workspace-a", roles: ["member"], scope: "continuity:read" };
const secret = "synthetic-knowledge-private-assertion";

describe("verified Bridge actor to Knowledge private authority", () => {
  let db: DatabaseSync;
  let fetchKnowledge: ReturnType<typeof vi.fn>;
  let env: any;
  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE tenant_users(id TEXT PRIMARY KEY, principal_id TEXT, tenant_id TEXT, status TEXT, role TEXT);
      CREATE TABLE workspaces(id TEXT PRIMARY KEY, tenant_id TEXT);
      INSERT INTO tenant_users VALUES('membership-a','user-a','tenant-a','active','member');
      INSERT INTO workspaces VALUES('workspace-a','tenant-a');`);
    const DB = { prepare: (sql: string) => ({ bind: (...values: SQLInputValue[]) => ({ first: async () => db.prepare(sql).get(...values) ?? null }) }) } as unknown as D1Database;
    fetchKnowledge = vi.fn(async (request: Request) => {
      const result = await resolveKnowledgeAuthority(request, { DB, GATEWAY_CONNECTOR_AUTH_SECRET: secret });
      if (!result.ok) return Response.json({ error: result.code }, { status: result.status });
      return Response.json({ success: true, data: { results: [{ id: "owned-result", owner: result.authority.userId }] } });
    });
    env = { KNOWLEDGE: { fetch: fetchKnowledge }, GATEWAY_CONNECTOR_AUTH_SECRET: secret };
  });
  afterEach(() => { db.close(); vi.clearAllMocks(); });

  it.each(["get_relevant_knowledge", "iw_kb_search", "iw_spine_entity_search", "iw_semantic_search"])("forwards verified authority for %s and ignores tool-authored identity", async (tool) => {
    const result = await dispatchBridgeTool(tool, tool === "get_relevant_knowledge" ? { query: "renewal" } : { query: "renewal", tenant_id: "forged-tenant", user_id: "forged-user", workspace_id: "forged-workspace" }, env, actor, log as any);
    expect(result).toMatchObject({ success: true, data: { results: [{ owner: "user-a" }] } });
    const request = fetchKnowledge.mock.calls[0][0] as Request;
    expect(request.headers.get("x-tenant-id")).toBe(actor.tenant_id);
    expect(request.headers.get("x-user-id")).toBe(actor.user_id);
    expect(request.headers.get("x-workspace-id")).toBe(actor.workspace_id);
    expect(request.headers.get("cf-worker")).toBe("spineworkspace-mcp-connector");
    expect(await request.json()).toMatchObject({ query: "renewal", approved_only: true });
  });
  it("rejects identity fields on the strict current tool instead of trusting them", async () => {
    await expect(dispatchBridgeTool("get_relevant_knowledge", { query: "renewal", tenant_id: "forged-tenant", user_id: "forged-user", workspace_id: "forged-workspace" }, env, actor, log as any)).rejects.toThrow("Unrecognized key");
    expect(fetchKnowledge).not.toHaveBeenCalled();
  });
  it.each([undefined, { ...actor, workspace_id: undefined }, { ...actor, tenant_id: "other-tenant" }])("refuses absent or mismatched server authority before issuing a request", async (authority) => {
    await expect(semanticSearch({ tenant_id: actor.tenant_id, q: "renewal" }, env, log as any, authority)).rejects.toThrow("Verified Knowledge actor");
    expect(fetchKnowledge).not.toHaveBeenCalled();
  });
  it("requires configured private authentication and supports a managed binding", async () => {
    env.GATEWAY_CONNECTOR_AUTH_SECRET = "";
    await expect(semanticSearch({ tenant_id: actor.tenant_id, q: "renewal" }, env, log as any, actor)).rejects.toThrow("authority is unavailable");
    expect(fetchKnowledge).not.toHaveBeenCalled();
    env.GATEWAY_CONNECTOR_AUTH_SECRET = { get: async () => secret };
    await expect(semanticSearch({ tenant_id: actor.tenant_id, q: "renewal" }, env, log as any, actor)).resolves.toMatchObject({ success: true });
  });
  it.each(["UPDATE tenant_users SET status='revoked'", "UPDATE workspaces SET tenant_id='other-tenant'", "UPDATE tenant_users SET principal_id='other-user'"])("honors downstream live authority revocation: %s", async (mutation) => {
    db.exec(mutation);
    await expect(semanticSearch({ tenant_id: actor.tenant_id, q: "renewal" }, env, log as any, actor)).rejects.toThrow("Knowledge service error: 403");
    expect(fetchKnowledge).toHaveBeenCalledTimes(1);
  });
});
