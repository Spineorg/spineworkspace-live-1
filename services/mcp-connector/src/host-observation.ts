import { containsCredentialShape } from "@spineworkspace/types";
import type { ContinuityBridgeActor } from "./continuity-bridge";

export interface HostObservationInput {
  content_type: string;
  target_layer?: "personal" | "organisational" | "entity";
  title: string;
  body: string;
  host?: string;
  provider?: string;
  provider_object_type?: string;
  provider_object_id?: string;
  target_entity_type?: string;
  target_entity_id?: string;
  capability_id?: string;
  observed_at?: string;
  observation?: Record<string, unknown>;
  evidence_refs: string[];
}

// Inspect every JSON node. Bound depth fails closed instead of hiding keys below
// the shared inventory validator's shallow traversal limit.
function validateObservation(value: unknown, depth = 0): void {
  if (!value || typeof value !== "object") return;
  if (depth > 16) throw new Error("observation_too_deep");
  if (containsCredentialShape(value)) throw new Error("provider_credentials_not_accepted");
  for (const child of Object.values(value)) validateObservation(child, depth + 1);
}

/** An authenticated submission is a review candidate, never provider authority. */
export function hostObservationEnvelope(input: HostObservationInput, actor: ContinuityBridgeActor) {
  if (!actor.tenant_id || !actor.user_id || !actor.workspace_id)
    throw new Error("verified_workspace_required");
  if (!input.provider || !/^[a-z0-9][a-z0-9_-]{0,119}$/.test(input.provider))
    throw new Error("invalid_provider");
  if (!input.provider_object_id?.trim()) throw new Error("provider_object_id_required");
  if (input.provider === "gmail") {
    const observation = input.observation;
    if (!observation || Array.isArray(observation)) throw new Error("gmail_observation_required");
    if (observation.consent !== true) throw new Error("gmail_consent_required");
    if (typeof observation.thread_id !== "string" || !observation.thread_id.trim())
      throw new Error("gmail_thread_id_required");
    if (typeof observation.subject !== "string" || !observation.subject.trim())
      throw new Error("gmail_subject_required");
    if (!Array.isArray(observation.participants) || observation.participants.length === 0 ||
      observation.participants.some((person) => typeof person !== "string" || !person.trim()))
      throw new Error("gmail_participants_required");
    if (!input.observed_at?.trim()) throw new Error("gmail_observed_at_required");
    if (actor.host_adapter !== "grok") throw new Error("gmail_verified_grok_host_required");
  }
  if (actor.host_adapter && input.host && actor.host_adapter !== input.host)
    throw new Error("host_identity_mismatch");
  if (input.target_layer === "personal") throw new Error("personal_host_observation_not_supported");
  validateObservation(input.observation);
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > 64_000)
    throw new Error("observation_too_large");
  const now = new Date().toISOString();
  const sourceId = input.provider_object_id.trim();
  return {
    message_version: 1 as const,
    stage: "analyze" as const,
    source: `ai:mcp:${input.provider}`,
    source_type: "host_observation",
    tenant_id: actor.tenant_id,
    payload: {
      _entity_type: input.provider_object_type || input.target_entity_type || "observation",
      _source_id: sourceId,
      source_id: sourceId,
      _tenant_id: actor.tenant_id,
      _host: actor.host_adapter || null,
      // A public OAuth client can report a host label without asserting ownership.
      reported_host: input.host || null,
      _capability_id: input.capability_id,
      flow_type: "C",
      flow: "C",
      source_system: input.provider,
      content_type: input.content_type,
      title: input.title,
      name: input.title,
      body: input.body,
      target_entity_type: input.target_entity_type,
      target_entity_id: input.target_entity_id,
      evidence_refs: input.evidence_refs,
      observation: input.observation,
    },
    metadata: {
      trace_id: crypto.randomUUID(),
      attempt: 0,
      received_at: now,
      extracted_at: input.observed_at || now,
      phase: "host_observation",
      flow_type: "C",
      host: actor.host_adapter || null,
      provider: input.provider,
      source_plane: "host",
      actor_id: actor.user_id,
      workspace_id: actor.workspace_id,
    },
  };
}
