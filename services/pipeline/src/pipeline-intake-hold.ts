import type { PipelineMessage } from "./normalizer/index";
import { pipelineObservationScope, readPipelineWorkflow } from "./pipeline-console";

type Scope = NonNullable<ReturnType<typeof pipelineObservationScope>>;
type HeldRow = { tenant_id: string; workspace_id: string; event_id: string; envelope: string; envelope_hash: string };
async function hash(value: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), n => n.toString(16).padStart(2, "0")).join("");
}
async function identity(message: PipelineMessage, scope: Scope) {
  const metadata = { ...message.metadata };
  delete metadata.intake_event_id;
  delete metadata.intake_event_hash;
  const envelope = JSON.stringify({ ...message, metadata });
  const envelopeHash = await hash(envelope);
  if (message.metadata.intake_event_hash && message.metadata.intake_event_hash !== envelopeHash) throw new Error("intake_envelope_hash_mismatch");
  const eventId = message.metadata.intake_event_id ?? await hash(JSON.stringify([scope.tenantId, scope.workspaceId, message.metadata.trace_id, envelopeHash]));
  if (!/^[a-f0-9]{64}$/.test(eventId)) throw new Error("invalid_intake_event_identity");
  return { envelope, envelopeHash, eventId };
}

/** A paused delivery is acknowledged only after its exact admitted envelope is durably read back. */
export async function holdPipelineIntake(db: D1Database, message: PipelineMessage): Promise<void> {
  const scope = pipelineObservationScope(message);
  if (!scope || message.stage !== "analyze") throw new Error("invalid_intake_scope");
  const item = await identity(message, scope);
  const result = await db.prepare(`INSERT INTO pipeline_paused_intake
    (tenant_id, workspace_id, event_id, envelope, envelope_hash, held_at, state)
    VALUES (?, ?, ?, ?, ?, ?, 'held') ON CONFLICT(tenant_id, workspace_id, event_id) DO NOTHING`)
    .bind(scope.tenantId, scope.workspaceId, item.eventId, item.envelope, item.envelopeHash, new Date().toISOString()).run();
  if (!result.success) throw new Error("intake_hold_unavailable");
  const saved = await db.prepare(`SELECT envelope_hash FROM pipeline_paused_intake WHERE tenant_id = ? AND workspace_id = ? AND event_id = ?`)
    .bind(scope.tenantId, scope.workspaceId, item.eventId).first<{ envelope_hash: string }>();
  if (saved?.envelope_hash !== item.envelopeHash) throw new Error("intake_hold_readback_mismatch");
  // An envelope may arrive after the workflow was paused again. Make it
  // drainable on the next resume instead of leaving it marked queued forever.
  const reset = await db.prepare(`UPDATE pipeline_paused_intake SET state = 'held', lease_id = NULL, lease_until = NULL
    WHERE tenant_id = ? AND workspace_id = ? AND event_id = ? AND envelope_hash = ?`)
    .bind(scope.tenantId, scope.workspaceId, item.eventId, item.envelopeHash).run();
  if (!reset.success || reset.meta.changes !== 1) throw new Error("intake_hold_reset_failed");
}

/** Receipt is evidence of delivery only. The original event id continues to canonical acceptance. */
export async function receiveHeldIntake(db: D1Database, message: PipelineMessage): Promise<PipelineMessage> {
  const resumed = Boolean(message.metadata.intake_event_id || message.metadata.intake_event_hash);
  if (resumed && (!message.metadata.intake_event_id || !message.metadata.intake_event_hash)) throw new Error("incomplete_intake_event_identity");
  const scope = pipelineObservationScope(message);
  if (!scope || message.stage !== "analyze") throw new Error("invalid_intake_scope");
  const item = await identity(message, scope);
  if (resumed) {
    const known = await db.prepare(`SELECT envelope_hash FROM pipeline_paused_intake WHERE tenant_id = ? AND workspace_id = ? AND event_id = ?
      UNION ALL SELECT envelope_hash FROM pipeline_intake_receipts WHERE tenant_id = ? AND workspace_id = ? AND event_id = ?`)
      .bind(scope.tenantId, scope.workspaceId, item.eventId, scope.tenantId, scope.workspaceId, item.eventId).all<{ envelope_hash: string }>();
    if (!known.success || !known.results.length || known.results.some(row => row.envelope_hash !== item.envelopeHash)) throw new Error("intake_delivery_mismatch");
  }
  const results = await db.batch([
    db.prepare(`INSERT INTO pipeline_intake_receipts (tenant_id, workspace_id, event_id, envelope_hash, received_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(tenant_id, workspace_id, event_id) DO NOTHING`)
      .bind(scope.tenantId, scope.workspaceId, item.eventId, item.envelopeHash, new Date().toISOString()),
    db.prepare(`DELETE FROM pipeline_paused_intake WHERE tenant_id = ? AND workspace_id = ? AND event_id = ? AND envelope_hash = ?`)
      .bind(scope.tenantId, scope.workspaceId, item.eventId, item.envelopeHash),
  ]);
  if (results.some(result => !result.success)) throw new Error("intake_delivery_receipt_failed");
  const receipt = await db.prepare(`SELECT envelope_hash FROM pipeline_intake_receipts WHERE tenant_id = ? AND workspace_id = ? AND event_id = ?`)
    .bind(scope.tenantId, scope.workspaceId, item.eventId).first<{ envelope_hash: string }>();
  if (receipt?.envelope_hash !== item.envelopeHash) throw new Error("intake_delivery_readback_mismatch");
  // Every scoped analyze event receives the same admission gate, even when it
  // was never paused. Preserve caller input and carry identity through stages.
  return { ...message, metadata: { ...message.metadata, intake_event_id: item.eventId, intake_event_hash: item.envelopeHash } };
}

export async function drainHeldPipelineIntake(db: D1Database, queue: Pick<Queue, "send">, only?: { tenantId: string; workspaceId: string }): Promise<void> {
  const now = new Date().toISOString();
  const query = db.prepare(`SELECT h.tenant_id, h.workspace_id, h.event_id, h.envelope, h.envelope_hash
    FROM pipeline_paused_intake h JOIN pipeline_workflow_controls c ON c.tenant_id = h.tenant_id AND c.workspace_id = h.workspace_id
    WHERE c.enabled = 1 AND h.state IN ('held', 'sending', 'queued') AND (h.lease_until IS NULL OR h.lease_until <= ?)
    ${only ? "AND h.tenant_id = ? AND h.workspace_id = ?" : ""} ORDER BY h.held_at, h.event_id LIMIT 25`);
  const rows = await (only ? query.bind(now, only.tenantId, only.workspaceId) : query.bind(now)).all<HeldRow>();
  if (!rows.success) throw new Error("intake_drain_unavailable");
  for (const row of rows.results) {
    const lease = crypto.randomUUID(), until = new Date(Date.now() + 60_000).toISOString();
    const claim = await db.prepare(`UPDATE pipeline_paused_intake SET state = 'sending', lease_id = ?, lease_until = ?, delivery_attempts = delivery_attempts + 1
      WHERE tenant_id = ? AND workspace_id = ? AND event_id = ? AND state IN ('held', 'sending', 'queued')
      AND (lease_until IS NULL OR lease_until <= ?) AND EXISTS (
        SELECT 1 FROM pipeline_workflow_controls c WHERE c.tenant_id = pipeline_paused_intake.tenant_id
        AND c.workspace_id = pipeline_paused_intake.workspace_id AND c.enabled = 1)`)
      .bind(lease, until, row.tenant_id, row.workspace_id, row.event_id, now).run();
    if (!claim.success) throw new Error("intake_drain_claim_failed");
    if (claim.meta.changes !== 1) continue;
    try {
      const body: PipelineMessage = JSON.parse(row.envelope);
      const scope = pipelineObservationScope(body);
      if (!scope || scope.tenantId !== row.tenant_id || scope.workspaceId !== row.workspace_id || body.stage !== "analyze" || await hash(row.envelope) !== row.envelope_hash)
        throw new Error("intake_envelope_invalid");
      if (!(await readPipelineWorkflow(db, scope.tenantId, scope.workspaceId)).enabled) continue;
      await queue.send({ ...body, metadata: { ...body.metadata, intake_event_id: row.event_id, intake_event_hash: row.envelope_hash } });
      await db.prepare(`UPDATE pipeline_paused_intake SET state = 'queued', lease_id = NULL, lease_until = ?, last_error_code = NULL
        WHERE tenant_id = ? AND workspace_id = ? AND event_id = ? AND lease_id = ?`)
        .bind(new Date(Date.now() + 300_000).toISOString(), row.tenant_id, row.workspace_id, row.event_id, lease).run();
    } catch {
      // A lost Queue acknowledgement may have delivered the envelope. Retain
      // its stable event identity for the canonical writer's atomic replay gate.
      await db.prepare(`UPDATE pipeline_paused_intake SET state = 'held', last_error_code = 'delivery_unconfirmed'
        WHERE tenant_id = ? AND workspace_id = ? AND event_id = ? AND lease_id = ?`)
        .bind(row.tenant_id, row.workspace_id, row.event_id, lease).run();
    }
  }
}
