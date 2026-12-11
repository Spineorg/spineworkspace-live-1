/**
 * Infrastructure observations → Flow A (structured operational context).
 *
 * The deployed estate is ordinary business context: a Worker, a D1 database, an
 * MCP server, an integration and an agent are Assets; a binding or a service
 * dependency is an edge. This module is the only place that translates a
 * provider readback into normalized records, so the translation is testable
 * without a provider, a database or a deploy.
 *
 * Boundaries that matter:
 * - It maps metadata, never observations. Attributes are an explicit allowlist
 *   of non-secret scalars, and a secret-shaped string fails closed.
 * - Identity is deterministic from (tenant, kind, external id), so the same
 *   resource observed twice is the same Asset and a replay adds no version.
 * - A deployment is a property of the Asset plus a timeline event, not a new
 *   entity type invented for one provider.
 * - `verification` separates what a repository declares from what a provider
 *   reports from what actually executed. `executed` requires an execution
 *   reference: runtime health is never inferred from configuration.
 */

import { getCanonicalType, generateCanonicalId } from "../canonical/entity-type-map";
import type { NormalizedRecord } from "../canonical/canonical-writer";

export type InfrastructureResourceKind =
  | "service"
  | "worker"
  | "mcp_server"
  | "integration"
  | "agent"
  | "d1_database"
  | "kv_namespace"
  | "r2_bucket"
  | "queue"
  | "durable_object"
  | "workflow"
  | "vectorize_index"
  | "hyperdrive_config"
  | "ai_gateway"
  | "cloud_run_service"
  | "cloud_run_job"
  | "neon_database"
  | "code_repository"
  | "composio_connection"
  | "agent_registry_entry"
  | "mcp_pool"
  | "model_gateway"
  | "observability_source";

export type InfrastructureEnvironment = "local" | "dev" | "test" | "staging" | "prod";

/** declared = repository intent, observed = provider readback, executed = an
 * operation actually ran and was read back. */
export type VerificationLevel = "declared" | "observed" | "executed";

export interface InfrastructureResourceRef {
  kind: InfrastructureResourceKind;
  /** Stable provider identifier: a Worker name, a database id, a repository slug. */
  externalId: string;
  /** Human label shown in the graph. Defaults to the external id. */
  name?: string;
}

export interface InfrastructureDeployment {
  id: string;
  versionId?: string;
  deployedAt: string;
  /** Traffic share, 0–100. */
  percentage?: number;
}

export interface InfrastructureBinding extends InfrastructureResourceRef {
  /** How the subject reaches the target: a Worker binding, a service binding, a queue. */
  mechanism?: string;
}

export interface InfrastructureObservation {
  tenantId: string;
  provider: string;
  environment?: InfrastructureEnvironment;
  observedAt: string;
  /** Reference the readback can be re-fetched from, e.g. `cloudflare:deployment:<id>`. */
  evidenceRef: string;
  resource: InfrastructureResourceRef;
  /** Owning service or team, expressed as an Asset edge (`part_of`). */
  owner?: InfrastructureResourceRef;
  deployment?: InfrastructureDeployment;
  /** Runtime dependencies: `depends_on`. */
  dependencies?: InfrastructureResourceRef[];
  /** Attached resources: `uses`. */
  bindings?: InfrastructureBinding[];
  observedState?: Record<string, string | number | boolean | null>;
  desiredState?: Record<string, string | number | boolean | null>;
  verification?: VerificationLevel;
  /** Required when verification is `executed`. */
  executionRef?: string;
  /** Non-secret, scalar facts. Nested objects are rejected on purpose. */
  attributes?: Record<string, string | number | boolean | null>;
}

export type InfrastructureRelationType = "depends_on" | "uses" | "part_of";

export interface InfrastructureRelationship {
  fromCanonicalId: string;
  fromType: string;
  toCanonicalId: string;
  toType: string;
  relationType: InfrastructureRelationType;
  metadata: Record<string, unknown>;
}

export interface InfrastructureObservationResult {
  records: NormalizedRecord[];
  relationships: InfrastructureRelationship[];
  /** Deterministic intake identity per record, so replay is idempotent. */
  events: Record<string, { id: string; hash: string; workspaceId: string }>;
}

/** The narrow write surface this module needs, so the translation stays
 * testable and the caller keeps the canonical writer's own guarantees. */
export interface InfrastructureWriter {
  write(
    record: NormalizedRecord,
    options: { inputEvent: { id: string; hash: string; workspaceId: string } }
  ): Promise<{ success: boolean; version: number; input_event_replayed?: boolean; error?: string }>;
  upsertRelationship(
    fromCanonicalId: string,
    fromType: string,
    toCanonicalId: string,
    toType: string,
    relationType: string,
    tenantId: string,
    metadata?: Record<string, unknown>
  ): Promise<boolean>;
}

export interface InfrastructureWriteResult {
  versions: Record<string, number>;
  replayed: string[];
  edgesInserted: number;
}

const SECRET_SHAPED =
  /(secret|token|password|passwd|credential|private[_-]?key|api[_-]?key|authorization|cookie|signature)/i;
const ATTRIBUTE_KEY = /^[a-z][a-zA-Z0-9_.-]{0,63}$/;
const MAX_VALUE_LENGTH = 512;
const MAX_LIST = 100;

/**
 * Runtime nouns keep their own source type; provider resource classes share
 * `infra_resource`. Both resolve to the canonical `Asset` root, so no provider
 * gets a root type of its own.
 */
const KIND_TO_TYPE: Record<InfrastructureResourceKind, string> = {
  service: "service",
  worker: "worker",
  mcp_server: "mcp_server",
  integration: "integration",
  agent: "agent",
  d1_database: "infra_resource",
  kv_namespace: "infra_resource",
  r2_bucket: "infra_resource",
  queue: "infra_resource",
  durable_object: "infra_resource",
  workflow: "infra_resource",
  vectorize_index: "infra_resource",
  hyperdrive_config: "infra_resource",
  ai_gateway: "infra_resource",
  cloud_run_service: "infra_resource",
  cloud_run_job: "infra_resource",
  neon_database: "infra_resource",
  code_repository: "infra_resource",
  composio_connection: "infra_resource",
  agent_registry_entry: "infra_resource",
  mcp_pool: "infra_resource",
  model_gateway: "infra_resource",
  observability_source: "infra_resource",
};

const ENVIRONMENTS = new Set<InfrastructureEnvironment>([
  "local",
  "dev",
  "test",
  "staging",
  "prod",
]);
const VERIFICATIONS = new Set<VerificationLevel>(["declared", "observed", "executed"]);

export class InfrastructureObservationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InfrastructureObservationError";
  }
}

export function isInfrastructureKind(kind: unknown): kind is InfrastructureResourceKind {
  return typeof kind === "string" && Object.hasOwn(KIND_TO_TYPE, kind);
}

function assertReference(ref: InfrastructureResourceRef, field: string): void {
  if (!ref || typeof ref !== "object")
    throw new InfrastructureObservationError(`${field}_required`);
  if (!isInfrastructureKind(ref.kind))
    throw new InfrastructureObservationError(`${field}_kind_invalid`);
  if (typeof ref.externalId !== "string" || !ref.externalId.trim() || ref.externalId.length > 240) {
    throw new InfrastructureObservationError(`${field}_external_id_invalid`);
  }
  if (ref.name !== undefined && (typeof ref.name !== "string" || ref.name.length > 240)) {
    throw new InfrastructureObservationError(`${field}_name_invalid`);
  }
}

function canonicalType(kind: InfrastructureResourceKind): string {
  const type = getCanonicalType(KIND_TO_TYPE[kind]);
  if (!type) throw new InfrastructureObservationError(`infrastructure_kind_unmapped:${kind}`);
  return type;
}

/** Allowlisted metadata only. A secret-shaped string or a nested value is a
 * defect in the caller, not something to coerce or drop silently. A numeric
 * aggregate such as `secretBindingCount: 2` is a legitimate fact. */
export function assertNonSecretAttributes(
  attributes: Record<string, unknown> | undefined
): Record<string, string | number | boolean | null> {
  if (attributes === undefined) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!ATTRIBUTE_KEY.test(key))
      throw new InfrastructureObservationError(`attribute_key_invalid:${key}`);
    // A string is the only scalar that can carry a credential.
    if (SECRET_SHAPED.test(key) && typeof value === "string") {
      throw new InfrastructureObservationError(`attribute_secret_shaped:${key}`);
    }
    if (value === null || typeof value === "boolean") out[key] = value;
    else if (typeof value === "number") {
      if (!Number.isFinite(value))
        throw new InfrastructureObservationError(`attribute_value_invalid:${key}`);
      out[key] = value;
    } else if (typeof value === "string") {
      if (value.length > MAX_VALUE_LENGTH)
        throw new InfrastructureObservationError(`attribute_value_too_long:${key}`);
      out[key] = value;
    } else throw new InfrastructureObservationError(`attribute_value_not_scalar:${key}`);
  }
  return out;
}

/** Fields where the declared configuration and the observed readback disagree. */
export function computeDrift(
  desired: Record<string, unknown> | undefined,
  observed: Record<string, unknown> | undefined
): Array<{ field: string; desired: unknown; observed: unknown }> {
  if (!desired || !observed) return [];
  return Object.keys(desired)
    .filter(
      (key) =>
        Object.hasOwn(observed, key) &&
        JSON.stringify(desired[key]) !== JSON.stringify(observed[key])
    )
    .sort()
    .map((field) => ({ field, desired: desired[field], observed: observed[field] }));
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function digest(value: unknown): Promise<string> {
  const input = new TextEncoder().encode(JSON.stringify(value));
  return hex(await crypto.subtle.digest("SHA-256", input));
}

function recordFor(
  observation: InfrastructureObservation,
  ref: InfrastructureResourceRef,
  attributes: Record<string, string | number | boolean | null>,
  isSubject: boolean
): NormalizedRecord {
  const externalId = ref.externalId.trim();
  const verification = observation.verification ?? "observed";
  const data: Record<string, unknown> = {
    name: ref.name ?? externalId,
    status: "active",
    domain: "engineering",
    resource_kind: ref.kind,
    provider: observation.provider,
    external_id: externalId,
    observed_at: observation.observedAt,
    evidence_ref: observation.evidenceRef,
    verification,
    ...(observation.environment ? { environment: observation.environment } : {}),
    ...(verification === "executed" ? { execution_ref: observation.executionRef } : {}),
    ...(isSubject ? attributes : {}),
    ...(isSubject && observation.deployment ? { deployment: observation.deployment } : {}),
    ...(isSubject && observation.observedState
      ? { observed_state: observation.observedState }
      : {}),
    ...(isSubject && observation.desiredState ? { desired_state: observation.desiredState } : {}),
    ...(isSubject
      ? { drift: computeDrift(observation.desiredState, observation.observedState) }
      : {}),
    // A referenced-but-unread resource is a stub, not a claim of existence.
    ...(isSubject ? {} : { derived_from_edge: true }),
  };
  return {
    // Stable across replays; the writer treats it as the actor for the timeline.
    id: `infra:${observation.provider}:${ref.kind}:${externalId}`,
    tenant_id: observation.tenantId,
    type: KIND_TO_TYPE[ref.kind],
    source_tool: observation.provider,
    source_id: externalId,
    data,
    created_at: observation.observedAt,
    updated_at: observation.observedAt,
    version: 1,
  };
}

/**
 * Translate one observed readback into records, edges and deterministic intake
 * identities. The caller writes them through `persistInfrastructureObservation`;
 * nothing here touches storage.
 */
export async function observationToCanonical(
  observation: InfrastructureObservation,
  workspaceId: string
): Promise<InfrastructureObservationResult> {
  if (!observation.tenantId?.trim()) throw new InfrastructureObservationError("tenant_id_required");
  if (!workspaceId?.trim()) throw new InfrastructureObservationError("workspace_id_required");
  if (!observation.provider?.trim()) throw new InfrastructureObservationError("provider_required");
  if (!observation.evidenceRef?.trim())
    throw new InfrastructureObservationError("evidence_ref_required");
  if (!Number.isFinite(Date.parse(observation.observedAt))) {
    throw new InfrastructureObservationError("observed_at_invalid");
  }
  if (observation.environment !== undefined && !ENVIRONMENTS.has(observation.environment)) {
    throw new InfrastructureObservationError("environment_invalid");
  }
  const verification = observation.verification ?? "observed";
  if (!VERIFICATIONS.has(verification))
    throw new InfrastructureObservationError("verification_invalid");
  if (verification === "executed" && !observation.executionRef?.trim()) {
    // Configuration is not runtime health.
    throw new InfrastructureObservationError("verification_executed_requires_execution_ref");
  }
  assertReference(observation.resource, "resource");
  if (observation.owner) assertReference(observation.owner, "owner");
  const dependencies = observation.dependencies ?? [];
  const bindings = observation.bindings ?? [];
  if (dependencies.length > MAX_LIST)
    throw new InfrastructureObservationError("dependencies_too_many");
  if (bindings.length > MAX_LIST) throw new InfrastructureObservationError("bindings_too_many");
  dependencies.forEach((dependency, index) => assertReference(dependency, `dependency_${index}`));
  bindings.forEach((binding, index) => assertReference(binding, `binding_${index}`));

  const attributes = assertNonSecretAttributes(observation.attributes);
  const subject = recordFor(observation, observation.resource, attributes, true);
  const targets: Array<{
    ref: InfrastructureResourceRef;
    relation: InfrastructureRelationType;
    mechanism?: string;
  }> = [
    ...dependencies.map((ref) => ({ ref, relation: "depends_on" as const })),
    ...bindings.map((ref) => ({ ref, relation: "uses" as const, mechanism: ref.mechanism })),
    ...(observation.owner ? [{ ref: observation.owner, relation: "part_of" as const }] : []),
  ];
  // A target referenced twice (a service binding and a dependency) is one node.
  const uniqueTargets = new Map<string, (typeof targets)[number]>();
  for (const target of targets) {
    const key = `${target.ref.kind}:${target.ref.externalId.trim()}`;
    if (!uniqueTargets.has(key)) uniqueTargets.set(key, target);
  }
  const targetsWithRecords = [...uniqueTargets.values()].map((target) => ({
    target,
    record: recordFor(observation, target.ref, {}, false),
  }));
  const records = [subject, ...targetsWithRecords.map((entry) => entry.record)];

  const subjectId = generateCanonicalId(subject.type, subject.source_id!, observation.tenantId);
  const subjectType = canonicalType(observation.resource.kind);
  const seen = new Set<string>();
  const relationships: InfrastructureRelationship[] = [];
  for (const { target, record } of targetsWithRecords) {
    const toCanonicalId = generateCanonicalId(record.type, record.source_id!, observation.tenantId);
    const edgeKey = `${target.relation}:${toCanonicalId}`;
    if (toCanonicalId === subjectId || seen.has(edgeKey)) continue;
    seen.add(edgeKey);
    relationships.push({
      fromCanonicalId: subjectId,
      fromType: subjectType,
      toCanonicalId,
      toType: record.type,
      relationType: target.relation,
      metadata: {
        provider: observation.provider,
        evidence_ref: observation.evidenceRef,
        ...(target.mechanism ? { mechanism: target.mechanism } : {}),
        target_observed: false,
      },
    });
  }

  const events: InfrastructureObservationResult["events"] = {};
  for (const record of records) {
    events[record.id] = {
      // Observation + record identity: a replay keeps its id, a new observation
      // of the same resource gets a new one and therefore a new version.
      id: await digest([observation.evidenceRef, record.id]),
      hash: await digest([record.type, record.data]),
      workspaceId,
    };
  }
  return { records, relationships, events };
}

/**
 * The single write path for an infrastructure readback: records are admitted
 * with their deterministic intake identity, then edges are upserted. A failure
 * is returned, never swallowed — an unconfirmed write is not an observation.
 */
export async function persistInfrastructureObservation(
  writer: InfrastructureWriter,
  observation: InfrastructureObservation,
  workspaceId: string
): Promise<InfrastructureWriteResult> {
  const { records, relationships, events } = await observationToCanonical(observation, workspaceId);
  const versions: Record<string, number> = {};
  const replayed: string[] = [];
  for (const record of records) {
    const result = await writer.write(record, { inputEvent: events[record.id] });
    if (!result.success) {
      throw new InfrastructureObservationError(
        `canonical_write_failed:${record.id}:${result.error ?? "unknown"}`
      );
    }
    versions[record.id] = result.version;
    if (result.input_event_replayed) replayed.push(record.id);
  }
  let edgesInserted = 0;
  for (const edge of relationships) {
    const inserted = await writer.upsertRelationship(
      edge.fromCanonicalId,
      edge.fromType,
      edge.toCanonicalId,
      edge.toType,
      edge.relationType,
      observation.tenantId,
      edge.metadata
    );
    if (inserted) edgesInserted++;
  }
  return { versions, replayed, edgesInserted };
}
