interface ObservationMessage {
  tenant_id: string;
  source: string;
  source_type?: string;
  payload: Record<string, unknown>;
  metadata: {
    trace_id?: string;
    actor_id?: unknown;
    workspace_id?: unknown;
    host?: unknown;
    provider?: unknown;
    extracted_at?: string;
    [key: string]: unknown;
  };
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Persist before ACK. Review is a separate decision from observation delivery. */
export async function stageHostObservation(
  db: D1Database | undefined,
  msg: ObservationMessage
): Promise<string> {
  if (!db) throw new Error("host_observation_store_unavailable");
  const actor = typeof msg.metadata.actor_id === "string" ? msg.metadata.actor_id.trim() : "";
  const workspace =
    typeof msg.metadata.workspace_id === "string" ? msg.metadata.workspace_id.trim() : "";
  const sourceId = String(msg.payload.source_id || msg.payload._source_id || "");
  if (!msg.tenant_id || !actor || !workspace || !sourceId)
    throw new Error("host_observation_provenance_required");
  const lineage = `host-source:${await digest([msg.tenant_id, workspace, msg.metadata.host || actor, msg.source, msg.payload._entity_type, sourceId])}`;
  // Exclude delivery time/trace: a network retry must retain the same candidate.
  const id = `host-observation:${await digest([lineage, actor, msg.payload])}`;
  const now = new Date().toISOString();
  const prior = await db
    .prepare(
      "SELECT id FROM org_memory WHERE tenant_id = ? AND lineage_ref = ? AND id != ? ORDER BY created_at DESC, id LIMIT 1"
    )
    .bind(msg.tenant_id, lineage, id)
    .first<{ id: string }>();
  const content = canonical({
    title: msg.payload.title,
    body: msg.payload.body,
    observation: msg.payload.observation ?? msg.payload,
  });
  const metadata = JSON.stringify({
    source: msg.source,
    source_type: "host_observation",
    workspace_id: workspace,
    host: msg.metadata.host,
    provider: msg.metadata.provider,
    source_id: sourceId,
    entity_type: msg.payload._entity_type,
    trace_id: msg.metadata.trace_id,
    observed_at: msg.metadata.extracted_at,
    evidence_refs: msg.payload.evidence_refs,
    target_entity_type: msg.payload.target_entity_type,
    target_entity_id: msg.payload.target_entity_id,
    reported_host: msg.payload.reported_host,
    supersedes_candidate_id: prior?.id || null,
  });
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO org_memory (id,tenant_id,topic,category,content,source_session_id,governance_state,confidence,embedding,metadata,created_at,updated_at,related_entity_ids,related_departments,access_scope,lineage_ref,tier,requested_by,requested_at,request_source,request_reason)
      VALUES (?,?,?,'host_observation',?,NULL,'staging',NULL,NULL,?,?,?,?,'[]','org',?,'standard',?,?,'host_observation','Flow C requires review') ON CONFLICT(id) DO NOTHING`
      )
      .bind(
        id,
        msg.tenant_id,
        String(msg.payload.title || "Host observation"),
        content,
        metadata,
        now,
        now,
        JSON.stringify(msg.payload.target_entity_id ? [msg.payload.target_entity_id] : []),
        lineage,
        actor,
        now
      ),
    db
      .prepare(
        `INSERT INTO memory_promotion_audit (id,tenant_id,entity_id,signals,score,category,promoted,governance_state,rationale,decided_by,created_at)
      VALUES (?,?,?,'[]',0,'host_observation',0,'staging','Flow C requires review','pipeline:flow-c-staging',?) ON CONFLICT(id) DO NOTHING`
      )
      .bind(`audit:${id}`, msg.tenant_id, lineage, now),
  ]);
  if (results.some((result) => !result.success)) throw new Error("host_observation_stage_failed");
  return id;
}
