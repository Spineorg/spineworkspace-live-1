import {
  personalIntakeAuthoritySql,
  personalIntakeIdentity,
  readPersonalHubSpotIntake,
  type PersonalHubSpotScope,
} from "@spineworkspace/capability";
import type { PipelineQueueMessage } from "@spineworkspace/types";

/** Provider reads may repeat after a crashed preparation. Once captured, the exact envelope never changes. */
export async function enqueuePersonalHubSpotActivation(
  db: D1Database,
  scope: PersonalHubSpotScope,
  id: string,
  grantId: string,
  readCompany: () => Promise<{ id: string; properties: Record<string, string | null> }>,
  enqueue: (message: PipelineQueueMessage) => Promise<void>,
  now = () => Date.now()
) {
  const row = await readPersonalHubSpotIntake(db, scope, id, true);
  if (!row || row.grant_id !== grantId) throw new Error("personal_activation_unavailable");
  if (row.state === "queued") return { activationId: id, status: "queued" };
  const claim = crypto.randomUUID(),
    at = new Date(now()).toISOString(),
    lease = new Date(now() + 60_000).toISOString();
  const claimed = await db
    .prepare(
      `UPDATE personal_hubspot_activations SET claim_id=?,lease_until=?,state='preparing',updated_at=? WHERE id=? AND tenant_id=? AND workspace_id=? AND actor_id=? AND (claim_id IS NULL OR lease_until<=?) AND state<>'queued' AND ${personalIntakeAuthoritySql("personal_hubspot_activations")}`
    )
    .bind(claim, lease, at, id, scope.tenantId, scope.workspaceId, scope.actorId, at)
    .run();
  if (claimed.success !== true) throw new Error("personal_activation_store_unavailable");
  if (claimed.meta.changes !== 1) return { activationId: id, status: "preparing" };
  try {
    let retained = row.envelope_json;
    if (!retained) {
      const record = await readCompany();
      if (record.id !== row.company_id) throw new Error("personal_company_mismatch");
      const message: PipelineQueueMessage = {
        message_version: 1,
        stage: "analyze",
        source: "hubspot",
        source_type: "connector_sync",
        tenant_id: scope.tenantId,
        payload: {
          _entity_type: "account",
          _tenant_id: scope.tenantId,
          _source_id: record.id,
          _hubspot_portal_id: row.portal_id,
          name: record.properties.name || "Unnamed company",
          data: {
            industry: record.properties.industry,
            website: record.properties.website || record.properties.domain,
            employee_count: Number(record.properties.numberofemployees) || undefined,
          },
        },
        metadata: {
          trace_id: row.trace_id,
          attempt: 0,
          received_at: row.created_at,
          extracted_at: at,
          workspace_id: scope.workspaceId,
          actor_id: scope.actorId,
          binding_id: grantId,
          personal_intake: {
            activationId: id,
            workId: row.work_id,
            grantId,
            intentId: row.intent_id,
            intentVersion: row.intent_version,
            portalId: row.portal_id,
            companyId: row.company_id,
          },
        },
      };
      retained = JSON.stringify(message);
      const identity = await personalIntakeIdentity(retained, scope, row.trace_id);
      const captured = await db
        .prepare(
          `UPDATE personal_hubspot_activations SET envelope_json=?,envelope_hash=?,intake_event_id=?,updated_at=? WHERE id=? AND claim_id=? AND state='preparing' AND lease_until>? AND envelope_json IS NULL AND ${personalIntakeAuthoritySql("personal_hubspot_activations")}`
        )
        .bind(
          retained,
          identity.hash,
          identity.id,
          new Date(now()).toISOString(),
          id,
          claim,
          new Date(now()).toISOString()
        )
        .run();
      if (captured.success !== true || captured.meta.changes !== 1)
        throw new Error("personal_activation_changed");
    }
    const current = await readPersonalHubSpotIntake(db, scope, id, true);
    if (
      !current ||
      current.claim_id !== claim ||
      !current.lease_until ||
      Date.parse(current.lease_until) <= now() ||
      current.envelope_json !== retained
    )
      throw new Error("personal_activation_changed");
    const identity = await personalIntakeIdentity(retained, scope, row.trace_id);
    if (identity.id !== current.intake_event_id || identity.hash !== current.envelope_hash)
      throw new Error("personal_activation_corrupt");
    await enqueue(JSON.parse(retained) as PipelineQueueMessage);
    const updated = await db
      .prepare(
        `UPDATE personal_hubspot_activations SET state='queued',claim_id=NULL,lease_until=NULL,last_error=NULL,updated_at=? WHERE id=? AND claim_id=? AND state='preparing' AND ${personalIntakeAuthoritySql("personal_hubspot_activations")}`
      )
      .bind(new Date(now()).toISOString(), id, claim)
      .run();
    if (updated.success !== true || updated.meta.changes !== 1)
      throw new Error("personal_activation_changed");
    return { activationId: id, status: "queued" };
  } catch {
    await db
      .prepare(
        "UPDATE personal_hubspot_activations SET state='delivery_unconfirmed',claim_id=NULL,lease_until=NULL,last_error='personal_intake_unconfirmed',updated_at=? WHERE id=? AND claim_id=? AND state='preparing'"
      )
      .bind(new Date(now()).toISOString(), id, claim)
      .run();
    throw new Error("personal_intake_unconfirmed");
  }
}
