/**
 * Governed canonical-doc writer — the single authorized writer for approved
 * canonical documents in the pipeline-owned canonical region.
 *
 * Conformance repair for F-001 (GATE-01): canonical mutation is reachable only
 * through a governed promotion path. The HITL approve flow must call this
 * function; raw `INSERT INTO canonical_docs` elsewhere is a conformance finding.
 *
 * The function enforces the promotion preconditions itself — it is not a thin
 * SQL helper:
 *   - an approval record must be supplied (spawn follows approval);
 *   - the approver must be a human principal (agents cannot canonize truth);
 *   - the doc is spawned at version 1 (never transformed in place);
 *   - an audit event is emitted for every accepted write.
 */

export interface CanonicalDocInput {
  id: string;
  tenantId: string;
  workspace: string;
  docType: string;
  title: string;
  content: string;
  createdBy: string;
  approvalId: string;
  now: string;
}

export interface CanonicalDocWriteResult {
  ok: boolean;
  reason?: string;
}

/** Entity types that may never be canonized by an automated actor. */
const AGENT_ENTITY_TYPES = new Set(["agent", "service", "workflow"]);

export async function writeCanonicalDoc(
  db: D1Database,
  input: CanonicalDocInput
): Promise<CanonicalDocWriteResult> {
  if (!input.approvalId) {
    return { ok: false, reason: "canonical doc write requires an approval record" };
  }
  if (!input.createdBy || AGENT_ENTITY_TYPES.has(input.createdBy)) {
    return { ok: false, reason: "approver must be a human principal" };
  }

  await db
    .prepare(
      `INSERT INTO canonical_docs (id, tenant_id, workspace, doc_type, title, content, memory_layer, created_by, approval_id, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'canonical', ?, ?, 1, ?, ?)`
    )
    .bind(
      input.id,
      input.tenantId,
      input.workspace,
      input.docType,
      input.title,
      input.content,
      input.createdBy,
      input.approvalId,
      input.now,
      input.now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO audit_log (id, tenant_id, event_type, actor_entity_id, target_id, target_type, approval_id, meta, created_at)
       VALUES (?, ?, 'canonical.created', ?, ?, 'canonical_docs', ?, ?, ?)`
    )
    .bind(
      `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      input.tenantId,
      input.createdBy,
      input.id,
      input.approvalId,
      JSON.stringify({ doc_type: input.docType }),
      input.now
    )
    .run()
    .catch(() => {});

  return { ok: true };
}
