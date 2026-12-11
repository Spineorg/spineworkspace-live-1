import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireKnowledgeAuthority, type KnowledgeAuthorityBindings, type KnowledgeAuthorityVariables } from "./knowledge-authority";

type Bindings = KnowledgeAuthorityBindings & { AI?: Ai; OPENROUTER_API_KEY?: string };
const app = new Hono<{Bindings: Bindings; Variables: KnowledgeAuthorityVariables}>();
app.use("*",requireKnowledgeAuthority);
app.onError((_error,c)=>c.json({success:false,error:{code:"PRIVATE_SOURCE_UNAVAILABLE",message:"Private source storage is unavailable"}},503));

const live = "status IN ('active','archived') AND (expires_at IS NULL OR julianday(expires_at)>julianday('now'))";
const ownedConversation = "tenant_id=? AND user_id=? AND workspace_id=?";
const ownedMemory = "m.tenant_id=? AND m.user_id=? AND m.workspace_id=?";
const liveMemory = `(m.expires_at IS NULL OR julianday(m.expires_at)>julianday('now'))
  AND (m.conversation_id IS NULL OR EXISTS (SELECT 1 FROM ai_conversations c
    WHERE c.id=m.conversation_id AND c.tenant_id=m.tenant_id AND c.user_id=m.user_id AND c.workspace_id=m.workspace_id
      AND c.status IN ('active','archived') AND (c.expires_at IS NULL OR julianday(c.expires_at)>julianday('now'))))`;
const createConversation = z.object({title:z.string().max(500).optional(),context_type:z.enum(["account","contact","deal","general"]).optional(),context_id:z.string().max(200).optional(),model:z.string().max(200).optional(),metadata:z.record(z.string(), z.unknown()).optional()});
const updateConversation = z.object({title:z.string().max(500).optional(),status:z.enum(["active","archived","deleted"]).optional(),metadata:z.record(z.string(), z.unknown()).optional()}).strict();
const messageSchema=z.object({role:z.enum(["user","assistant","system","tool"]),content:z.string().min(1).max(100000),tool_calls:z.unknown().optional(),tool_call_id:z.string().max(200).optional(),tokens:z.number().int().min(0).optional(),latency_ms:z.number().nonnegative().optional(),metadata:z.record(z.string(), z.unknown()).optional()});
const memorySchema=z.object({conversation_id:z.string().max(200).optional(),memory_type:z.enum(["decision","preference","insight","action","action_item","rule","fact"]),content:z.string().min(1).max(100000),context_type:z.string().max(100).optional(),context_id:z.string().max(200).optional(),importance:z.number().min(0).max(1).optional(),metadata:z.record(z.string(), z.unknown()).optional()});
const limitOf=(raw:string|undefined,fallback=50)=>Math.max(1,Math.min(Number.parseInt(raw??"",10)||fallback,100));

app.get("/conversations",async c=>{
  const a=c.get("knowledgeAuthority"); const status=c.req.query("status")??"active";
  if(!["active","archived"].includes(status))return c.json({error:"Invalid status"},400);
  const rows=await c.env.DB!.prepare(`SELECT * FROM ai_conversations WHERE ${ownedConversation} AND ${live} AND status=?
    ORDER BY updated_at DESC,id LIMIT ? OFFSET ?`).bind(a.tenantId,a.userId,a.workspaceId,status,limitOf(c.req.query("limit")),Math.max(0,Number.parseInt(c.req.query("offset")??"0",10)||0)).all();
  return c.json({success:true,data:rows.results});
});
app.post("/conversations",async c=>{
  const parsed=createConversation.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({error:"Invalid conversation"},400);
  const a=c.get("knowledgeAuthority");const p=parsed.data;const id=crypto.randomUUID();const now=new Date().toISOString();
  const expires=new Date(Date.now()+30*86400000).toISOString();
  await c.env.DB!.prepare(`INSERT INTO ai_conversations(id,tenant_id,user_id,workspace_id,title,context_type,context_id,provider,metadata,status,expires_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,'system',?,'active',?,?,?)`).bind(id,a.tenantId,a.userId,a.workspaceId,p.title??null,p.context_type??null,p.context_id??null,JSON.stringify({...p.metadata,...(p.model?{model:p.model}:{})}),expires,now,now).run();
  return c.json({success:true,data:{id,tenant_id:a.tenantId,user_id:a.userId,workspace_id:a.workspaceId,title:p.title,status:"active",message_count:0,created_at:now}},201);
});
app.get("/conversations/:id",async c=>{
  const a=c.get("knowledgeAuthority");
  const row=await c.env.DB!.prepare(`SELECT * FROM ai_conversations WHERE id=? AND ${ownedConversation} AND ${live}`).bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId).first();
  return row?c.json({success:true,data:row}):c.json({error:"Conversation not found"},404);
});
app.patch("/conversations/:id",async c=>{
  const parsed=updateConversation.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({error:"Invalid conversation update"},400);
  const a=c.get("knowledgeAuthority");const p=parsed.data;const clauses=["updated_at=?"];const params:unknown[]=[new Date().toISOString()];
  if(p.title!==undefined){clauses.push("title=?");params.push(p.title);}
  if(p.status!==undefined){clauses.push("status=?");params.push(p.status);}
  if(p.metadata!==undefined){clauses.push("metadata=?");params.push(JSON.stringify(p.metadata));}
  const rows=await c.env.DB!.prepare(`UPDATE ai_conversations SET ${clauses.join(",")} WHERE id=? AND ${ownedConversation} AND ${live} RETURNING id`)
    .bind(...params,c.req.param("id"),a.tenantId,a.userId,a.workspaceId).all();
  return rows.results.length?c.json({success:true}):c.json({error:"Conversation not found"},404);
});
app.delete("/conversations/:id",async c=>{
  const a=c.get("knowledgeAuthority");
  // D1 batches are transactional. Remove source-derived memories first so the
  // historical ON DELETE SET NULL foreign key cannot turn them into standalone data.
  const results=await c.env.DB!.batch([
    c.env.DB!.prepare(`DELETE FROM triage_results WHERE platform='ai_conversation' AND message_id=?
      AND CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.tenant_id') END=?
      AND CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.user_id') END=?
      AND CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.workspace_id') END=?
      AND EXISTS(SELECT 1 FROM ai_conversations WHERE id=? AND ${ownedConversation})`)
      .bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId,c.req.param("id"),a.tenantId,a.userId,a.workspaceId),
    c.env.DB!.prepare(`DELETE FROM ai_memories WHERE conversation_id=? AND EXISTS
      (SELECT 1 FROM ai_conversations WHERE id=? AND ${ownedConversation})`)
      .bind(c.req.param("id"),c.req.param("id"),a.tenantId,a.userId,a.workspaceId),
    c.env.DB!.prepare(`DELETE FROM ai_conversations WHERE id=? AND ${ownedConversation} RETURNING id`)
      .bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId),
  ]);
  return results[2].results.length?c.json({success:true}):c.json({error:"Conversation not found"},404);
});
app.get("/conversations/:id/messages",async c=>{
  const a=c.get("knowledgeAuthority");
  const source=await c.env.DB!.prepare(`SELECT id FROM ai_conversations WHERE id=? AND ${ownedConversation} AND ${live}`).bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId).first();
  if(!source)return c.json({error:"Conversation not found"},404);
  const rows=await c.env.DB!.prepare(`SELECT m.* FROM ai_messages m JOIN ai_conversations c ON c.id=m.conversation_id AND c.tenant_id=m.tenant_id
    WHERE c.id=? AND c.tenant_id=? AND c.user_id=? AND c.workspace_id=? AND c.status IN ('active','archived')
      AND (c.expires_at IS NULL OR julianday(c.expires_at)>julianday('now')) ORDER BY m.created_at,m.id LIMIT ?`)
    .bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId,limitOf(c.req.query("limit"),100)).all();
  return c.json({success:true,data:rows.results});
});
app.post("/conversations/:id/messages",async c=>{
  const parsed=messageSchema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({error:"Invalid message"},400);
  const a=c.get("knowledgeAuthority");const p=parsed.data;const id=crypto.randomUUID();const now=new Date().toISOString();
  const rows=await c.env.DB!.prepare(`INSERT INTO ai_messages(id,tenant_id,conversation_id,role,content,tool_calls,tool_call_id,tokens_used,latency_ms,metadata,created_at)
    SELECT ?,tenant_id,id,?,?,?,?,?,?,?,? FROM ai_conversations WHERE id=? AND ${ownedConversation} AND ${live} RETURNING id`)
    .bind(id,p.role,p.content,JSON.stringify(p.tool_calls??[]),p.tool_call_id??null,p.tokens??0,p.latency_ms??null,JSON.stringify(p.metadata??{}),now,c.req.param("id"),a.tenantId,a.userId,a.workspaceId).all();
  if(!rows.results.length)return c.json({error:"Conversation not found"},404);
  await c.env.DB!.prepare(`UPDATE ai_conversations SET message_count=message_count+1,token_count=token_count+?,updated_at=? WHERE id=? AND ${ownedConversation}`)
    .bind(p.tokens??0,now,c.req.param("id"),a.tenantId,a.userId,a.workspaceId).run();
  return c.json({success:true,data:{id,conversation_id:c.req.param("id"),role:p.role,content:p.content,created_at:now}},201);
});

async function extract(c: Context<{Bindings: Bindings; Variables: KnowledgeAuthorityVariables}>) {
  const a=c.get("knowledgeAuthority");
  const {triageConversation}=await import("./triage-bot");
  return triageConversation(c.req.param("id")!,a.tenantId,a.userId,{DB:c.env.DB!,DATABASE_URL:"",AI:c.env.AI,OPENROUTER_API_KEY:c.env.OPENROUTER_API_KEY},a.workspaceId);
}
app.post("/conversations/:id/archive",async c=>{
  const a=c.get("knowledgeAuthority");
  const rows=await c.env.DB!.prepare(`UPDATE ai_conversations SET status='archived',updated_at=? WHERE id=? AND ${ownedConversation} AND ${live} RETURNING id`)
    .bind(new Date().toISOString(),c.req.param("id"),a.tenantId,a.userId,a.workspaceId).all();
  if(!rows.results.length)return c.json({error:"Conversation not found"},404);
  const result=c.req.query("extract_memories")==="false"?null:await extract(c);
  return c.json({success:true,memories_extracted:result?.extracted??0,memory_ids:result?.triageIds??[]});
});
app.post("/conversations/:id/extract-memories",async c=>{
  const a=c.get("knowledgeAuthority");
  const source=await c.env.DB!.prepare(`SELECT id FROM ai_conversations WHERE id=? AND ${ownedConversation} AND ${live}`).bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId).first();
  if(!source)return c.json({error:"Conversation not found"},404);
  const result=await extract(c);
  return c.json({success:true,extracted:result.extracted,memory_ids:result.triageIds});
});

app.get("/memories",async c=>{
  const a=c.get("knowledgeAuthority");
  const rows=await c.env.DB!.prepare(`SELECT m.* FROM ai_memories m WHERE ${ownedMemory} AND ${liveMemory} ORDER BY m.importance DESC,m.created_at DESC,m.id LIMIT ? OFFSET ?`)
    .bind(a.tenantId,a.userId,a.workspaceId,limitOf(c.req.query("limit")),Math.max(0,Number.parseInt(c.req.query("offset")??"0",10)||0)).all();
  return c.json({success:true,data:rows.results});
});
app.post("/memories",async c=>{
  const parsed=memorySchema.safeParse(await c.req.json().catch(()=>null));
  if(!parsed.success)return c.json({error:"Invalid memory"},400);
  const a=c.get("knowledgeAuthority");const p=parsed.data;const id=crypto.randomUUID();const now=new Date().toISOString();
  const rows=await c.env.DB!.prepare(`INSERT INTO ai_memories(id,tenant_id,user_id,workspace_id,conversation_id,memory_type,content,context_type,context_id,importance,source,metadata,expires_at,created_at,updated_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,'user_confirmed',?,?,?,? WHERE ? IS NULL OR EXISTS (SELECT 1 FROM ai_conversations WHERE id=? AND ${ownedConversation} AND ${live}) RETURNING id`)
    .bind(id,a.tenantId,a.userId,a.workspaceId,p.conversation_id??null,p.memory_type==="action_item"?"action":p.memory_type,p.content,p.context_type??null,p.context_id??null,p.importance??0.5,JSON.stringify(p.metadata??{}),new Date(Date.now()+30*86400000).toISOString(),now,now,p.conversation_id??null,p.conversation_id??null,a.tenantId,a.userId,a.workspaceId).all();
  return rows.results.length?c.json({success:true,data:{id,tenant_id:a.tenantId,user_id:a.userId,workspace_id:a.workspaceId,memory_type:p.memory_type,content:p.content}},201):c.json({error:"Conversation not found"},404);
});
app.get("/memories/:id",async c=>{
  const a=c.get("knowledgeAuthority");
  const row=await c.env.DB!.prepare(`SELECT m.* FROM ai_memories m WHERE m.id=? AND ${ownedMemory} AND ${liveMemory}`).bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId).first();
  return row?c.json({success:true,data:row}):c.json({error:"Memory not found"},404);
});
app.delete("/memories/:id",async c=>{
  const a=c.get("knowledgeAuthority");
  const rows=await c.env.DB!.prepare(`DELETE FROM ai_memories WHERE id=? AND tenant_id=? AND user_id=? AND workspace_id=? RETURNING id`).bind(c.req.param("id"),a.tenantId,a.userId,a.workspaceId).all();
  return rows.results.length?c.json({success:true}):c.json({error:"Memory not found"},404);
});
app.post("/memories/:id/confirm",async c=>{
  const a=c.get("knowledgeAuthority");const now=new Date().toISOString();
  const rows=await c.env.DB!.prepare(`UPDATE ai_memories AS m SET is_confirmed=1,confirmed_by=?,confirmed_at=?,source='user_confirmed',updated_at=?
    WHERE m.id=? AND ${ownedMemory} AND ${liveMemory} RETURNING id`).bind(a.userId,now,now,c.req.param("id"),a.tenantId,a.userId,a.workspaceId).all();
  return rows.results.length?c.json({success:true,scope:"personal"}):c.json({error:"Memory not found"},404);
});

export default app;
