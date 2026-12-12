import type { Context } from "hono";
import type { KnowledgeAuthorityBindings, KnowledgeAuthorityVariables } from "./knowledge-authority";

export interface TriageViewRow {
  id: string; platform: string; message_id: string; approval_status: string;
  content: string; metadata: string; updated_at: string | null;
  [key: string]: unknown;
}

/** The viewed revision changes when the decision, displayed text or provenance changes. */
export async function triageReviewRevision(row: TriageViewRow): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify([
    row.id,row.platform,row.message_id,row.approval_status,row.content,row.metadata,row.updated_at,
  ]));
  const hash = await crypto.subtle.digest("SHA-256",encoded);
  return `triage-v1:${Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("")}`;
}

export const privateTriageSource = `r.platform='ai_conversation' AND r.message_id=c.id
  AND c.tenant_id=? AND c.user_id=? AND c.workspace_id=?
  AND c.status IN ('active','archived') AND (c.expires_at IS NULL OR julianday(c.expires_at)>julianday('now'))
  AND CASE WHEN json_valid(r.metadata) THEN
    json_extract(r.metadata,'$.tenant_id')=c.tenant_id
    AND json_extract(r.metadata,'$.user_id')=c.user_id
    AND json_extract(r.metadata,'$.workspace_id')=c.workspace_id
    AND json_extract(r.metadata,'$.conversation_id')=c.id
    ELSE 0 END`;

export async function listPrivateTriage(c: Context<{Bindings:KnowledgeAuthorityBindings;Variables:KnowledgeAuthorityVariables}>): Promise<Response> {
  const a=c.get("knowledgeAuthority");
  const limit=Math.max(1,Math.min(Number.parseInt(c.req.query("limit")??"50",10)||50,100));
  const offset=Math.max(0,Number.parseInt(c.req.query("offset")??"0",10)||0);
  const approved=c.req.path.endsWith("/approved");
  const inbox=c.req.path.endsWith("/inbox");
  const state=approved?"AND r.approval_status='approved' AND json_extract(r.metadata,'$.approval_scope')='source_consent'":inbox?"AND r.approval_status IN ('pending','deferred')":"";
  try {
    const rows=await c.env.DB!.prepare(`SELECT r.* FROM triage_results r JOIN ai_conversations c ON c.id=r.message_id
      WHERE ${privateTriageSource} ${state} ORDER BY r.created_at DESC,r.id LIMIT ? OFFSET ?`)
      .bind(a.tenantId,a.userId,a.workspaceId,limit,offset).all<TriageViewRow>();
    const items=await Promise.all(rows.results.map(async row=>({...row,metadata:JSON.parse(row.metadata),review_revision:await triageReviewRevision(row),review_scope:"source_consent"})));
    return c.json({success:true,data:{items,limit,offset},correlation_id:c.req.header("x-correlation-id")??crypto.randomUUID()});
  } catch {
    return c.json({success:false,error:{code:"SOURCE_SCOPE_UNAVAILABLE",message:"Private source scope could not be verified"}},503);
  }
}
