import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchService } from "./service";
import worker from "../index";
vi.mock("cloudflare:workers", () => ({ DurableObject: class DurableObject {} }));
import { resolveKnowledgeAuthority, type KnowledgeAuthority } from "../knowledge-authority";

const ROOT = "../../../../sql-migrations/d1/";
let sql: DatabaseSync;
let env: any;
let service: SearchService;
let actor: KnowledgeAuthority;
let embed: ReturnType<typeof vi.fn>;
let vectorQuery: ReturnType<typeof vi.fn>;
let search: ReturnType<typeof vi.fn>;
const trustedHeaders = { "cf-worker": "spineworkspace-gateway", "x-iw-gateway-auth": "fixture-private-assertion",
  "x-tenant-id": "tenant-a", "x-user-id": "user-a", "x-workspace-id": "workspace-a" };
async function authority(headers: Record<string,string> = {}) {
  const result = await resolveKnowledgeAuthority(new Request("https://knowledge.internal/knowledge/search", {headers:{...trustedHeaders,...headers}}), env);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("Fixture authority rejected");
  return result.authority;
}
function file(id: string, user: string | null, workspace: string | null, tenant = "tenant-a") {
  sql.prepare("INSERT INTO files(id,tenant_id,name,metadata) VALUES(?,?,?,?)").run(id,tenant,id,JSON.stringify({user_id:user,workspace_id:workspace}));
  sql.prepare("INSERT INTO document_chunks(id,tenant_id,file_id,chunk_content,metadata) VALUES(?,?,?,?,?)").run(`chunk-${id}`,tenant,id,`needle canonical ${id}`,"{}");
}
function conversation(id: string, user: string, workspace: string | null, status = "active", expires = "2099-01-01", tenant = "tenant-a") {
  sql.prepare("INSERT INTO ai_conversations(id,tenant_id,user_id,workspace_id,summary,status,expires_at) VALUES(?,?,?,?,?,?,?)")
    .run(id,tenant,user,workspace,`needle canonical ${id}`,status,expires);
  sql.prepare("INSERT INTO document_chunks(id,tenant_id,chunk_content,metadata) VALUES(?,?,?,?)")
    .run(`chunk-${id}`,tenant,`needle canonical chunk ${id}`,JSON.stringify({source_type:"conversation",conversation_id:id}));
}
beforeEach(async () => {
  sql = new DatabaseSync(":memory:");
  for (const migration of ["0001_unified_schema.sql","028_knowledge_private_scopes.sql","026_org_memory_current.sql"])
    sql.exec(readFileSync(new NodeURL(ROOT+ migration,import.meta.url),"utf8"));
  sql.exec(`CREATE TABLE tenant_users(id TEXT PRIMARY KEY,principal_id TEXT,tenant_id TEXT,status TEXT,role TEXT);
    CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);
    INSERT INTO tenant_users VALUES('a','user-a','tenant-a','active','member'),('b','user-b','tenant-a','active','member'),('c','user-a','tenant-b','active','member');
    INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-b','tenant-a'),('workspace-c','tenant-b');`);
  const prepare = (query: string, params: any[] = []): any => ({ bind: (...values:any[]) => prepare(query,values),
    all: async () => ({results:sql.prepare(query).all(...params)}), first: async () => sql.prepare(query).get(...params) ?? null,
    run: async () => ({success:true,meta:{changes:Number(sql.prepare(query).run(...params).changes)}}) });
  vectorQuery = vi.fn(async () => ({matches:[]})); search = vi.fn(async () => ({results:[]})); embed = vi.fn(async () => ({embedding:[0.1,0.2]}));
  env = { DB:{prepare:vi.fn((query:string)=>prepare(query))}, GATEWAY_CONNECTOR_AUTH_SECRET:"fixture-private-assertion",
    VECTORIZE_INDEX:{query:vectorQuery,getByIds:vi.fn(async()=>[{values:[0.1,0.2]}])}, AI_SEARCH:{get:vi.fn(()=>({search}))} };
  service = new SearchService(env,{embed}); actor = await authority(); env.DB.prepare.mockClear();
  vi.stubGlobal("fetch",vi.fn(()=>{throw new Error("Unexpected external request");}));
  file("owned","user-a","workspace-a"); file("other-owner","user-b","workspace-a"); file("other-workspace","user-a","workspace-b");
  file("other-tenant","user-a","workspace-c","tenant-b"); file("unknown",null,null);
  conversation("conversation-owned","user-a","workspace-a"); conversation("conversation-other","user-b","workspace-a");
  conversation("conversation-workspace","user-a","workspace-b"); conversation("conversation-expired","user-a","workspace-a","active","2000-01-01");
  conversation("conversation-deleted","user-a","workspace-a","deleted"); conversation("conversation-unscoped","user-a",null);
});
afterEach(()=>{sql.close();vi.restoreAllMocks();vi.unstubAllGlobals();});

describe("Knowledge search source scope (actual D1 SQLite)",()=>{
  it("serves authorized HTTP search using server authority and denies a revoked member",async()=>{
    const run = vi.fn();
    const bindings = { ...env, AI: { run }, DATABASE_URL: "", ENVIRONMENT: "test", SUPERMEMORY_API_KEY: "fixture-unused" };
    const request = () => new Request("https://knowledge.internal/knowledge/search", { method: "POST",
      headers: { ...trustedHeaders, "content-type": "application/json" },
      body: JSON.stringify({ query: "needle", type: "keyword", top_k: 100,
        authority: { tenantId: "tenant-b", userId: "user-b", workspaceId: "workspace-b" } }) });
    const response = await worker.fetch(request(), bindings);
    expect(response.status, await response.clone().text()).toBe(200);
    const body: any = await response.json();
    expect(body.data.results.map((row: any) => row.chunkId).sort()).toEqual(["chunk-conversation-owned", "chunk-owned"]);
    expect(body.data.supermemory_documents).toEqual([]);
    expect(fetch).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
    sql.prepare("UPDATE tenant_users SET status='revoked' WHERE id='a'").run();
    expect((await worker.fetch(request(), bindings)).status).toBe(403);
  });
  it("rejects absent or tenant-mismatched authority before indexes or storage",async()=>{
    await expect(service.search("tenant-a","needle",{type:"keyword"})).rejects.toThrow("Verified Knowledge authority");
    await expect(service.searchSessions("tenant-a","needle")).rejects.toThrow("Verified Knowledge authority");
    await expect(service.findSimilar("tenant-a","chunk-owned")).rejects.toThrow("Verified Knowledge authority");
    await expect(service.search("tenant-b","needle",{},actor)).rejects.toThrow("Verified Knowledge authority");
    expect(env.DB.prepare).not.toHaveBeenCalled();expect(embed).not.toHaveBeenCalled();expect(search).not.toHaveBeenCalled();
  });
  it("does not resolve forged service headers as search authority",async()=>{
    const resolved = await resolveKnowledgeAuthority(new Request("https://knowledge.internal/knowledge/search",{headers:{...trustedHeaders,"x-iw-gateway-auth":"forged"}}),env);
    expect(resolved).toMatchObject({ok:false,status:401});expect(env.DB.prepare).not.toHaveBeenCalled();
  });
  it.each(["needle","x"])("keyword/recent search returns only owned live source chunks for %s",async query=>{
    const result=await service.search("tenant-a",query,{type:"keyword",topK:100},actor);
    expect(result.results.map(row=>row.chunkId).sort()).toEqual(["chunk-conversation-owned","chunk-owned"]);
  });
  it("uses the selected verified owner/workspace/tenant without cross-scope fallback",async()=>{
    const user=await authority({"x-user-id":"user-b"});
    expect((await service.search("tenant-a","needle",{type:"keyword"},user)).results.map(row=>row.chunkId).sort())
      .toEqual(["chunk-conversation-other","chunk-other-owner"]);
    const workspace=await authority({"x-workspace-id":"workspace-b"});
    expect((await service.search("tenant-a","needle",{type:"keyword"},workspace)).results.map(row=>row.chunkId).sort())
      .toEqual(["chunk-conversation-workspace","chunk-other-workspace"]);
    const tenant=await authority({"x-tenant-id":"tenant-b","x-workspace-id":"workspace-c"});
    expect((await service.search("tenant-b","needle",{type:"keyword"},tenant)).results.map(row=>row.chunkId)).toEqual(["chunk-other-tenant"]);
  });
  it.each(["vector","hybrid"] as const)("rehydrates %s hits instead of trusting index content or asserted ownership",async type=>{
    vectorQuery.mockResolvedValue({matches:[
      {id:"chunk-other-owner",score:1,metadata:{tenant_id:"tenant-a",user_id:"user-a",workspace_id:"workspace-a"},content:"leak"},
      {id:"chunk-other-workspace",score:1},{id:"chunk-other-tenant",score:1},{id:"chunk-unknown",score:1},
      {id:"chunk-owned",score:0.9,content:"untrusted replacement"}]});
    const result=await service.search("tenant-a","needle",{type,topK:100},actor);
    expect(result.results.find(row=>row.chunkId==="chunk-owned")?.content).toBe("needle canonical owned");
    expect(result.results.every(row=>["chunk-owned","chunk-conversation-owned"].includes(row.chunkId))).toBe(true);
    expect(vectorQuery.mock.calls[0][1]).toMatchObject({filter:{tenant_id:"tenant-a"}});
  });
  it("supports newer chunk columns while retaining canonical source authorization",async()=>{
    sql.exec("ALTER TABLE document_chunks ADD COLUMN content TEXT; ALTER TABLE document_chunks ADD COLUMN source_type TEXT; ALTER TABLE document_chunks ADD COLUMN session_id TEXT;");
    sql.prepare("UPDATE document_chunks SET content='needle modern owned',source_type='file' WHERE id='chunk-owned'").run();
    const result=await service.search("tenant-a","needle",{type:"keyword",sourceTypes:["file"]},actor);
    expect(result.results).toHaveLength(1);expect(result.results[0].content).toBe("needle modern owned");
  });
  it("rechecks source state before revealing a similar source or candidates",async()=>{
    vectorQuery.mockResolvedValue({matches:[{id:"chunk-owned",score:0.9},{id:"chunk-other-owner",score:1},{id:"chunk-conversation-owned",score:0.8}]});
    expect(await service.findSimilar("tenant-a","chunk-other-owner",5,actor)).toEqual([]);
    expect(env.VECTORIZE_INDEX.getByIds).not.toHaveBeenCalled();
    const allowed=await service.findSimilar("tenant-a","chunk-owned",5,actor);
    expect(allowed.map(row=>row.chunkId)).toEqual(["chunk-conversation-owned"]);
    sql.prepare("UPDATE ai_conversations SET status='deleted' WHERE id='conversation-owned'").run();
    expect(await service.findSimilar("tenant-a","chunk-conversation-owned",5,actor)).toEqual([]);
  });
  it("ignores raw AI Search content and rehydrates only currently owned live sessions",async()=>{
    search.mockResolvedValue({results:[{id:"session-conversation-other",score:1,content:"private foreign"},
      {id:"session-conversation-workspace",score:1},{id:"session-conversation-expired",score:1},
      {id:"session-conversation-unscoped",score:1},{id:"session-conversation-owned",score:0.9,content:"forged index text"}]});
    const rows=await service.searchSessions("tenant-a","semantic query",{},actor);
    expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({sessionId:"conversation-owned",summary:"needle canonical conversation-owned"});
    expect(search.mock.calls[0][1].filter).toEqual({tenant_id:"tenant-a",user_id:"user-a",workspace_id:"workspace-a"});
    sql.prepare("UPDATE ai_conversations SET status='deleted' WHERE id='conversation-owned'").run();
    expect(await service.searchSessions("tenant-a","semantic query",{},actor)).toEqual([]);
  });
  it("searches owned D1 session summaries when the external index is empty",async()=>{
    for(const [id,user,workspace] of [["session-owned","user-a","workspace-a"],["session-other","user-b","workspace-a"],["session-workspace","user-a","workspace-b"]])
      sql.prepare("INSERT INTO ai_sessions(id,tenant_id,user_id,metadata) VALUES(?,'tenant-a',?,?)")
        .run(id,user,JSON.stringify({workspace_id:workspace,summary:`needle ${id}`}));
    const rows=await service.searchSessions("tenant-a","needle",{},actor);
    expect(rows.map(row=>row.sessionId).sort()).toEqual(["conversation-owned","session-owned"]);
  });
  it("returns approved organization memory without treating private/source approval as publication",async()=>{
    for(const [id,tenant,state,scope,hash] of [["approved","tenant-a","approved","org",null],["staging","tenant-a","staging","org",null],
      ["private","tenant-a","approved","personal",null],["unknown","tenant-a","approved",null,null],
      ["foreign","tenant-b","approved","org",null],["drifted","tenant-a","approved","org","outdated-hash"]])
      sql.prepare("INSERT INTO org_memory(id,tenant_id,content,governance_state,access_scope,approved_content_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
        .run(id,tenant,`needle ${id}`,state,scope,hash,"2026-01-01","2026-01-01");
    const rows=await service.searchSessions("tenant-a","needle",{approvedOnly:true},actor);
    expect(rows.map(row=>row.sessionId)).toEqual(["approved"]);expect(rows[0].role).toBe("approved_memory");
    expect(search).not.toHaveBeenCalled();
    expect(await service.searchSessions("tenant-a","needle",{approvedOnly:true,entityType:"deal",entityId:"deal-a"},actor)).toEqual([]);
    expect(await service.searchSessions("tenant-a","needle",{approvedOnly:true,entityId:"unknown"},actor)).toEqual([]);
  });
});
