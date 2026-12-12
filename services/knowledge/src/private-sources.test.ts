import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

vi.mock("cloudflare:workers",()=>({DurableObject:class{}}));
vi.mock("./intelligence-adapter",()=>({completeStructuredText:vi.fn(async()=>JSON.stringify([{memory_type:"fact",content:"Fixture account needs a review.",priority:"medium",category:"account",confidence:0.8,sentiment:"neutral",reasoning:"Explicit fixture request"}]))}));

describe("private source lifecycle and source consent (actual D1 SQL, fixture model)",()=>{
  let db:DatabaseSync;
  let env:any;
  beforeEach(()=>{
    db=new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    db.exec(readFileSync(new NodeURL("../../../sql-migrations/d1/0001_unified_schema.sql",import.meta.url),"utf8"));
    db.exec(readFileSync(new NodeURL("../../../sql-migrations/d1/028_knowledge_private_scopes.sql",import.meta.url),"utf8"));
    db.exec(readFileSync(new NodeURL("../../../sql-migrations/d1/026_org_memory_current.sql",import.meta.url),"utf8"));
    db.exec(`CREATE TABLE tenant_users(id TEXT PRIMARY KEY,principal_id TEXT,tenant_id TEXT,status TEXT,role TEXT);
      CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);
      INSERT INTO tenant_users VALUES('member-a','user-a','tenant-a','active','member'),('member-b','user-b','tenant-a','active','member'),('viewer','viewer','tenant-a','active','viewer');
      INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-b','tenant-a');`);
    const prepare=(sql:string,params:any[]=[]):any=>({bind:(...values:any[])=>prepare(sql,values),
      first:async()=>db.prepare(sql.replace(/\?\d+/g,"?")).get(...params)??null,
      all:async()=>({success:true,results:db.prepare(sql.replace(/\?\d+/g,"?")).all(...params)}),
      run:async()=>({success:true,meta:{changes:Number(db.prepare(sql.replace(/\?\d+/g,"?")).run(...params).changes)}})});
    env={DB:{prepare:(sql:string)=>prepare(sql),batch:async(statements:any[])=>{
      db.exec("BEGIN");try{const results=[];for(const statement of statements)results.push(await statement.all());db.exec("COMMIT");return results;}catch(error){db.exec("ROLLBACK");throw error;}
    }},GATEWAY_CONNECTOR_AUTH_SECRET:"fixture-private-assertion",TASKS_QUEUE:{send:vi.fn(async()=>{})},ENVIRONMENT:"test",DATABASE_URL:"",SLACK_BOT_TOKEN:"fixture-not-used",SLACK_TRIAGE_CHANNEL:"fixture-not-used"};
    vi.stubGlobal("fetch",vi.fn(()=>{throw new Error("External calls forbidden");}));
  });
  afterEach(()=>{db.close();vi.unstubAllGlobals();vi.restoreAllMocks();});
  const request=(path:string,method="GET",body?:unknown,headers:Record<string,string>={})=>worker.fetch(new Request(`https://knowledge.internal${path}`,{method,headers:{"content-type":"application/json","cf-worker":"spineworkspace-gateway","x-iw-gateway-auth":"fixture-private-assertion","x-tenant-id":"tenant-a","x-user-id":"user-a","x-workspace-id":"workspace-a",...headers},body:body===undefined?undefined:JSON.stringify(body)}),env);
  async function create(){const response=await request("/iq/conversations","POST",{title:"Private fixture"});expect(response.status,await response.clone().text()).toBe(201);return (await response.json() as any).data.id as string;}

  it("creates, reads, edits and deletes a source using stored owner/workspace",async()=>{
    const id=await create();
    expect(db.prepare("SELECT tenant_id,user_id,workspace_id FROM ai_conversations WHERE id=?").get(id)).toEqual({tenant_id:"tenant-a",user_id:"user-a",workspace_id:"workspace-a"});
    expect((await request(`/iq/conversations/${id}`)).status).toBe(200);
    expect((await request(`/iq/conversations/${id}`,"PATCH",{title:"Edited",metadata:{workspace_id:"forged"}})).status).toBe(200);
    expect(db.prepare("SELECT workspace_id FROM ai_conversations WHERE id=?").get(id)?.workspace_id).toBe("workspace-a");
    expect((await request(`/iq/conversations/${id}`,"DELETE")).status).toBe(200);
    expect((await request(`/iq/conversations/${id}`)).status).toBe(404);
  });

  it.each<Record<string,string>>([{"x-user-id":"user-b"},{"x-workspace-id":"workspace-b"}])("denies all source operations outside scope %j",async headers=>{
    const id=await create();
    for(const [suffix,method,body] of [["","GET",undefined],["","PATCH",{title:"Foreign"}],["","DELETE",undefined],["/messages","GET",undefined],["/messages","POST",{role:"user",content:"Foreign"}],["/archive","POST",{}],["/extract-memories","POST",{}]] as const){
      expect((await request(`/iq/conversations/${id}${suffix}`,method,body,headers)).status).toBe(404);
    }
    const listed=await (await request("/iq/conversations","GET",undefined,headers)).json() as any;
    expect(listed.data).toEqual([]);
    expect(db.prepare("SELECT title FROM ai_conversations WHERE id=?").get(id)?.title).toBe("Private fixture");
  });

  it("keeps legacy unknown workspace and expired sources unreadable",async()=>{
    const id=await create();
    db.prepare("UPDATE ai_conversations SET workspace_id=NULL WHERE id=?").run(id);
    expect((await request(`/iq/conversations/${id}`)).status).toBe(404);
    db.prepare("UPDATE ai_conversations SET workspace_id='workspace-a',expires_at='2000-01-01' WHERE id=?").run(id);
    expect((await request(`/iq/conversations/${id}/messages`)).status).toBe(404);
    expect((await request(`/iq/conversations/${id}/extract-memories`,"POST",{})).status).toBe(404);
  });

  it("stores messages and private memories without granting another source owner access",async()=>{
    const id=await create();
    expect((await request(`/iq/conversations/${id}/messages`,"POST",{role:"user",content:"Private content",tokens:4})).status).toBe(201);
    expect(db.prepare("SELECT message_count,token_count FROM ai_conversations WHERE id=?").get(id)).toEqual({message_count:1,token_count:4});
    const response=await request("/iq/memories","POST",{conversation_id:id,memory_type:"fact",content:"Private note"});
    expect(response.status,await response.clone().text()).toBe(201);
    const memoryId=(await response.json() as any).data.id;
    expect((await request(`/iq/memories/${memoryId}`)).status).toBe(200);
    expect((await request(`/iq/memories/${memoryId}`,"GET",undefined,{"x-user-id":"user-b"})).status).toBe(404);
    expect((await request("/iq/memories","POST",{conversation_id:id,memory_type:"fact",content:"Not owned"},{"x-user-id":"user-b"})).status).toBe(404);
    expect((await request(`/iq/memories/${memoryId}/confirm`,"POST",{})).status).toBe(200);
    expect((await request(`/iq/memories/${memoryId}`,"DELETE")).status).toBe(200);
  });

  it("deletes source-derived memories atomically with foreign keys enabled",async()=>{
    const id=await create();
    expect((await request(`/iq/conversations/${id}/messages`,"POST",{role:"user",content:"Record this private source"})).status).toBe(201);
    expect((await request(`/iq/conversations/${id}/messages`,"POST",{role:"assistant",content:"The private source needs review"})).status).toBe(201);
    expect((await request(`/iq/conversations/${id}/extract-memories`,"POST",{})).status).toBe(200);
    expect(db.prepare("SELECT COUNT(*) n FROM triage_results WHERE message_id=?").get(id)?.n).toBe(1);
    db.prepare("INSERT INTO triage_results(id,message_id,platform,content,metadata) VALUES('foreign-triage','foreign-source','ai_conversation','Other private source',?)")
      .run(JSON.stringify({tenant_id:"tenant-a",user_id:"user-b",workspace_id:"workspace-a"}));
    const memory=await (await request("/iq/memories","POST",{conversation_id:id,memory_type:"fact",content:"Source-derived private note"})).json() as any;
    expect(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys).toBe(1);
    expect((await request(`/iq/conversations/${id}`,"DELETE",undefined,{"x-user-id":"user-b"})).status).toBe(404);
    expect(db.prepare("SELECT COUNT(*) n FROM triage_results WHERE message_id=?").get(id)?.n).toBe(1);
    expect((await request(`/iq/memories/${memory.data.id}`)).status).toBe(200);
    expect((await request(`/iq/conversations/${id}`,"DELETE")).status).toBe(200);
    expect((await request(`/iq/memories/${memory.data.id}`)).status).toBe(404);
    expect(db.prepare("SELECT id FROM ai_memories WHERE id=?").get(memory.data.id)).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) n FROM triage_results WHERE message_id=?").get(id)?.n).toBe(0);
    expect(db.prepare("SELECT content FROM triage_results WHERE id='foreign-triage'").get()?.content).toBe("Other private source");
    expect((await (await request("/iq/memories")).json() as any).data).toEqual([]);
  });

  it("exposes only owned triage with a required viewed revision and never publishes or syndicates it",async()=>{
    const id=await create();
    for(const role of ["user","assistant"]){expect((await request(`/iq/conversations/${id}/messages`,"POST",{role,content:"Please record the account review."})).status).toBe(201);}
    const extraction=await request(`/iq/conversations/${id}/extract-memories`,"POST",{});
    expect(extraction.status,await extraction.clone().text()).toBe(200);
    const inbox=await (await request("/v1/knowledge/inbox")).json() as any;
    expect(inbox.data.items).toHaveLength(1);
    const item=inbox.data.items[0];
    expect(item.review_revision).toMatch(/^triage-v1:/);
    for(const headers of [{"x-user-id":"user-b"},{"x-workspace-id":"workspace-b"}] as Record<string,string>[]){
      expect((await (await request("/v1/triage/results","GET",undefined,headers)).json() as any).data.items).toEqual([]);
    }
    expect((await request(`/v1/triage/${item.id}`,"PATCH",{action:"approve"})).status).toBe(400);
    db.prepare("UPDATE triage_results SET content='Changed after viewing' WHERE id=?").run(item.id);
    expect((await request(`/v1/triage/${item.id}`,"PATCH",{action:"approve",expected_revision:item.review_revision})).status).toBe(409);
    const refreshed=(await (await request("/v1/knowledge/inbox")).json() as any).data.items[0];
    expect((await request(`/v1/triage/${item.id}`,"PATCH",{action:"approve",expected_revision:refreshed.review_revision})).status).toBe(200);
    expect((await (await request("/v1/triage/approved")).json() as any).data.items).toHaveLength(1);
    expect(env.TASKS_QUEUE.send).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    expect(db.prepare("SELECT COUNT(*) n FROM org_memory").get()?.n).toBe(0);
  });

  it("scopes legacy session reads and memory retrieval to current owner/workspace",async()=>{
    const insert=db.prepare("INSERT INTO ai_sessions(id,tenant_id,user_id,status,metadata) VALUES(?,?,?,'active',?)");
    for(const [id,user,workspace] of [["mine","user-a","workspace-a"],["other-owner","user-b","workspace-a"],["other-workspace","user-a","workspace-b"],["unknown","user-a",null],["expired","user-a","workspace-a"]]){
      insert.run(id,"tenant-a",user,JSON.stringify({workspace_id:workspace,...(id==="expired"?{expires_at:"2000-01-01"}:{})}));
      db.prepare("INSERT INTO ai_session_memories(id,tenant_id,session_id,memory_type,content,importance) VALUES(?,?,?,'fact',?,1)").run(id,"tenant-a",id,id);
    }
    const sessions=await (await request("/iq/sessions")).json() as any;
    expect(sessions.items.map((r:any)=>r.id)).toEqual(["mine"]);
    const response=await request("/iq/iq/memories/retrieve","POST",{});
    expect(response.status,await response.clone().text()).toBe(200);
    expect((await response.json() as any).data.memories.map((r:any)=>r.id)).toEqual(["mine"]);
    expect((await request("/iq/iq/sessions/search","POST",{query:"Private"}, {"x-user-id":"viewer"})).status).toBe(200);
  });

  it("exposes only published org memory and prevents topic editing from bypassing publication",async()=>{
    const insert=db.prepare("INSERT INTO org_memory(id,tenant_id,category,topic,content,governance_state,access_scope,metadata,created_at,updated_at) VALUES(?,'tenant-a','topic','Topic',?,?,?,?,'2026-01-01','2026-01-01')");
    for(const [id,state,scope] of [["published","approved","org"],["pending","staging","org"],["private","approved","personal"]])insert.run(id,id,state,scope,JSON.stringify({consolidation_type:"topic",user_id:"user-a",workspace_id:"workspace-a"}));
    for(const path of ["/v1/knowledge/memories","/v1/memories"]){
      const response=await request(path);expect(response.status,await response.clone().text()).toBe(200);
      const body=await response.json() as any;expect((body.data??body.memories).map((r:any)=>r.id)).toEqual(["published"]);
    }
    expect((await request("/v1/knowledge/topics/published","PUT",{name:"Changed"})).status).toBe(404);
    expect((await request("/v1/knowledge/topics/published","DELETE")).status).toBe(404);
    expect((await request("/v1/knowledge/topics/pending","PUT",{name:"Changed"},{"x-user-id":"user-b"})).status).toBe(404);
    expect((await request("/v1/knowledge/topics/pending","PUT",{name:"Changed"})).status).toBe(200);
    expect(db.prepare("SELECT governance_state FROM org_memory WHERE id='pending'").get()?.governance_state).toBe("staging");
    expect((await request("/v1/knowledge/topics/pending","DELETE")).status).toBe(200);
  });

  it("rejects mismatched tenant ingest and leaves unsupported ingestion without effects",async()=>{
    const tenant="11111111-1111-4111-8111-111111111111";
    const file="22222222-2222-4222-8222-222222222222";
    const cases:[string,any][]=[
      ["/knowledge/ingest",{tenant_id:tenant,content:"Private",source_type:"file",source_name:"Private",file_id:file}],
      ["/knowledge/embed/session",{tenant_id:tenant,session_id:file,summary:"Private"}],
      ["/v1/knowledge/ingest",{tenant_id:tenant,file_id:file,name:"Private",content:"Private"}],
    ];
    for(const [path,body]of cases){const response=await request(path,"POST",body);expect(response.status,await response.clone().text()).toBe(403);}
    db.prepare("UPDATE tenant_users SET tenant_id=?").run(tenant);db.prepare("UPDATE workspaces SET tenant_id=?").run(tenant);
    for(const [path,body]of cases){const response=await request(path,"POST",body,{"x-tenant-id":tenant});expect(response.status,await response.clone().text()).toBe(503);expect((await response.json() as any).error.code).toBe("SOURCE_SCOPE_UNAVAILABLE");}
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects forged service calls before exposing any route",async()=>{
    for(const path of ["/iq/conversations","/v1/triage/results","/v1/triage/approved","/v1/knowledge/memories"]){
      expect((await request(path,"GET",undefined,{"x-iw-gateway-auth":"forged"})).status).toBe(401);
    }
    expect((await request("/iq/conversations","POST",{title:"Denied"},{"x-user-id":"viewer"})).status).toBe(403);
  });
});
