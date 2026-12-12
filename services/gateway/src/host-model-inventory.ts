interface ModelObservation {
  model_id: string;
  observed_at: string;
  status: string;
  is_active_model: boolean;
  enumeration_complete: boolean;
  report_id: string;
  report_attestation: string;
  attestation_level: "self_reported";
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const parse = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

/** Read only server-attached per-host observations joined to completed report receipts. */
export async function readHostModelInventory(
  db: D1Database,
  tenantId: string
): Promise<{
  models: Record<string, ModelObservation[]>;
  state: "available" | "unavailable";
}> {
  try {
    const [objects, reports] = await Promise.all([
      db
        .prepare(
          "SELECT bindings FROM tenant_fabric_objects WHERE tenant_id = ? AND object_type = 'model_profile'"
        )
        .bind(tenantId)
        .all<{ bindings: string }>(),
      db
        .prepare(
          "SELECT host, report_id, reported_at, attestation, evidence_json FROM host_estate_reports WHERE tenant_id = ?"
        )
        .bind(tenantId)
        .all<{
          host: string;
          report_id: string;
          reported_at: string;
          attestation: string;
          evidence_json: string;
        }>(),
    ]);
    const receipts = new Map(
      (reports.results || [])
        .filter((r) => record(parse(r.evidence_json)).stage === "projected")
        .map((r) => [`${r.host}:${r.report_id}`, r])
    );
    const models: Record<string, ModelObservation[]> = {};
    for (const object of objects.results || []) {
      const bindings = parse(object.bindings);
      if (!Array.isArray(bindings)) continue;
      for (const raw of bindings) {
        const binding = record(raw),
          observation = record(binding.model_observation);
        const receipt = receipts.get(`${binding.host}:${observation.report_id}`);
        if (
          !receipt ||
          observation.reported_at !== receipt.reported_at ||
          typeof observation.model_id !== "string" ||
          !observation.model_id.trim() ||
          !Number.isFinite(Date.parse(receipt.reported_at))
        )
          continue;
        (models[receipt.host] ||= []).push({
          model_id: observation.model_id,
          observed_at: receipt.reported_at,
          status: typeof observation.status === "string" ? observation.status : "unknown",
          is_active_model: observation.is_active_model === true,
          enumeration_complete: observation.enumeration_complete === true,
          report_id: receipt.report_id,
          report_attestation: receipt.attestation,
          // Reporter authentication does not verify model execution authority.
          attestation_level: "self_reported",
        });
      }
    }
    return { models, state: "available" };
  } catch {
    return { models: {}, state: "unavailable" };
  }
}
