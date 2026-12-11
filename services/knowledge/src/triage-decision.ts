import type { Context } from "hono";
import { z } from "zod";
import { triageReviewRevision } from "./triage-view";

export interface TriageDecisionBindings {
  DB?: D1Database;
  TASKS_QUEUE?: Queue;
  GATEWAY_CONNECTOR_AUTH_SECRET?: string | { get(): Promise<string> };
}

const decisionSchema = z.object({
  action: z.enum(["approve", "discard", "defer"]),
  reason: z.string().max(2000).optional(),
  expected_revision: z.string().min(1).max(200),
}).strict();

// Operation roles may review their own source. This is not permission to
// publish organizational memory: AI-origin quarantine and promotion review
// remain separate, and the consolidation consumer remains unavailable.
const SOURCE_REVIEW_ROLES = [
  "owner", "admin", "administrator", "tenant-admin", "tenant_admin", "member",
  "editor", "operator", "manager", "contributor", "analyst", "approver",
];
const roleSql = SOURCE_REVIEW_ROLES.map(role => `'${role}'`).join(", ");
const membershipPredicate = `EXISTS (
  SELECT 1 FROM tenant_users WHERE tenant_id = ? AND COALESCE(NULLIF(principal_id, ''), id) = ?
    AND status = 'active' AND lower(trim(role)) IN (${roleSql})
)`;
const workspacePredicate = `EXISTS (SELECT 1 FROM workspaces WHERE tenant_id = ? AND id = ?)`;
const sourcePredicate = `EXISTS (
  SELECT 1 FROM ai_conversations WHERE id = ? AND tenant_id = ? AND user_id = ? AND workspace_id = ?
    AND status IN ('active', 'archived')
    AND (expires_at IS NULL OR julianday(expires_at) > julianday('now'))
)`;

type TriageRow = {
  id: string; platform: string; message_id: string;
  approval_status: string; content: string; metadata: string; updated_at: string | null;
};

async function gatewaySecret(raw: TriageDecisionBindings["GATEWAY_CONNECTOR_AUTH_SECRET"]): Promise<string> {
  try {
    const value = typeof raw === "string" ? raw : await raw?.get();
    return typeof value === "string" ? value : "";
  } catch { return ""; }
}

async function equalSecret(actual: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const hashes = await Promise.all([actual, expected].map(value =>
    crypto.subtle.digest("SHA-256", encoder.encode(value))));
  const [left, right] = hashes.map(hash => new Uint8Array(hash));
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

/** Both historical PATCH aliases use this one source-consent boundary. */
export async function decideTriage(c: Context<{ Bindings: TriageDecisionBindings }>): Promise<Response> {
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();
  const deny = (code: string, message: string, status: 400 | 401 | 403 | 404 | 409 | 503) =>
    c.json({ success: false, error: { code, message }, correlation_id: correlationId }, status);
  const secret = await gatewaySecret(c.env.GATEWAY_CONNECTOR_AUTH_SECRET);
  if (!secret) return deny("AUTHORITY_UNAVAILABLE", "Triage authority is unavailable", 503);
  if (c.req.header("cf-worker") !== "spineworkspace-gateway" ||
    !(await equalSecret(c.req.header("x-iw-gateway-auth") ?? "", secret))) {
    return deny("UNAUTHENTICATED", "A verified Gateway request is required", 401);
  }
  const tenantId = c.req.header("x-tenant-id")?.trim();
  const userId = c.req.header("x-user-id")?.trim();
  const workspaceId = c.req.header("x-workspace-id")?.trim();
  if (!tenantId || !userId || !workspaceId) {
    return deny("AUTHORITY_UNRESOLVED", "Tenant, principal and workspace must be resolved", 403);
  }
  if (!c.env.DB) return deny("STORE_UNAVAILABLE", "Triage store is unavailable", 503);
  const body = await c.req.json().catch(() => null);
  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) return deny("INVALID_DECISION", "A valid triage decision is required", 400);
  const { action, reason, expected_revision } = parsed.data;
  const id = c.req.param("id");
  const db = c.env.DB;

  try {
    // The private assertion authenticates the hop; current D1 state grants
    // source-review permission. Incoming role/access headers are never authority.
    const currentAuthority = await db.prepare(`SELECT 1 AS allowed WHERE ${membershipPredicate} AND ${workspacePredicate}`)
      .bind(tenantId, userId, tenantId, workspaceId).first();
    if (!currentAuthority) return deny("FORBIDDEN", "Current membership does not permit this review", 403);
    // Existing producers store tenant ownership in metadata, not a tenant_id
    // column. Preserve that contract and guard malformed JSON before extraction.
    const row = await db.prepare(`SELECT id, platform, message_id, approval_status, content, metadata, updated_at
      FROM triage_results WHERE id = ? AND CASE WHEN json_valid(metadata)
        THEN json_extract(metadata, '$.tenant_id') = ? ELSE 0 END`).bind(id, tenantId).first<TriageRow>();
    if (!row) return deny("NOT_FOUND", "Triage item not found", 404);
    let metadata: Record<string, unknown>;
    try {
      const value = JSON.parse(row.metadata);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid metadata");
      metadata = value;
    } catch {
      return deny("SOURCE_SCOPE_UNAVAILABLE", "Source ownership cannot be resolved", 409);
    }
    // Only this producer has a resolvable source owner today. Unknown sources
    // and missing provenance do not acquire tenant-wide approval authority.
    const conversationId = metadata.conversation_id;
    if (row.platform !== "ai_conversation" || typeof conversationId !== "string" ||
      !conversationId || conversationId !== row.message_id || typeof metadata.user_id !== "string") {
      return deny("SOURCE_SCOPE_UNAVAILABLE", "Source ownership cannot be resolved", 409);
    }
    if (metadata.user_id !== userId || (metadata.tenant_id !== undefined && metadata.tenant_id !== tenantId) ||
      (metadata.workspace_id !== workspaceId)) {
      return deny("FORBIDDEN", "This source is outside the current review scope", 403);
    }
    const source = await db.prepare(`SELECT 1 AS allowed WHERE ${sourcePredicate}`)
      .bind(conversationId, tenantId, userId, workspaceId).first();
    if (!source) return deny("SOURCE_UNAVAILABLE", "Source ownership or retention is no longer valid", 409);
    if (await triageReviewRevision(row) !== expected_revision) {
      return deny("REVIEW_CONFLICT", "The triage item changed; refresh before reviewing", 409);
    }
    const allowed = row.approval_status === "pending" || row.approval_status === "deferred" ||
      (row.approval_status === "approved" && action === "discard");
    if (!allowed || (row.approval_status === "deferred" && action === "defer")) {
      return deny("REVIEW_CONFLICT", "This decision no longer applies to the triage item", 409);
    }
    const status = action === "approve" ? "approved" : action === "discard" ? "discarded" : "deferred";
    const now = new Date().toISOString();
    const revision = crypto.randomUUID();
    const approvedBy = action === "approve" ? userId : null;
    const approvedAt = action === "approve" ? now : null;
    const nextMetadata = JSON.stringify({ ...metadata,
      approval_action: action, approval_reason: reason ?? null,
      approved_by: approvedBy, approved_at: approvedAt,
      approval_scope: "source_consent", decision_revision: revision,
      reviewed_by: userId, reviewed_at: now, review_workspace_id: workspaceId,
    });
    // One atomic conditional mutation also rechecks authority/source liveness.
    // A concurrent discard, edit, revocation or deletion cannot be overwritten.
    // Use D1's row-returning API with supported scalar binds, not the Neon shim.
    const changed = await db.prepare(`UPDATE triage_results
      SET approval_status = ?, approved_by = ?, approved_at = ?, metadata = ?, updated_at = ?
      WHERE id = ? AND CASE WHEN json_valid(metadata)
        THEN json_extract(metadata, '$.tenant_id') = ? ELSE 0 END AND approval_status = ?
        AND content IS ? AND metadata IS ? AND updated_at IS ?
        AND ${membershipPredicate} AND ${workspacePredicate} AND ${sourcePredicate}
      RETURNING id, approval_status, approved_by, approved_at`)
      .bind(status, approvedBy, approvedAt, nextMetadata, now, id, tenantId,
        row.approval_status, row.content, row.metadata, row.updated_at,
        tenantId, userId, tenantId, workspaceId, conversationId, tenantId, userId, workspaceId)
      .all();
    if (!changed.success || changed.results.length !== 1) {
      return deny("REVIEW_CONFLICT", "The item or its authority changed; refresh before reviewing", 409);
    }
    let submission: "not_requested" | "unavailable" | "submitted" | "submission_failed" = "not_requested";
    if (action === "approve") {
      submission = "unavailable";
      if (c.env.TASKS_QUEUE) {
        try {
          await c.env.TASKS_QUEUE.send({ type: "immediate_consolidation", tenant_id: tenantId,
            workspace_id: workspaceId, user_id: userId, triage_id: id, priority: "high",
            approval_scope: "source_consent", approval_revision: revision });
          submission = "submitted";
        } catch {
          submission = "submission_failed";
        }
      }
    }
    // Approval storage and queue submission are different outcomes. There is
    // no transactional outbox yet, and no consolidation success is claimed.
    return c.json({ success: true, data: { ...changed.results[0], action, decision_revision: revision, review_revision: await triageReviewRevision({...row,approval_status:status,metadata:nextMetadata,updated_at:now}),
      approval_scope: "source_consent", consolidation: { submission, durable: false, completed: false } },
      correlation_id: correlationId });
  } catch {
    return deny("TRIAGE_UNAVAILABLE", "The triage authority or store could not be verified", 503);
  }
}
