import type { CatalogModelMatcher } from "./match";
import type {
  CatalogHostAgent,
  CatalogHostModel,
  CatalogMatchResult,
  CatalogModelFacts,
  CatalogProvenance,
  HostModelStatus,
} from "./types";

/**
 * One model observation for a host. Structurally matches the server-attached
 * observation shape produced by services/gateway `readHostModelInventory`.
 */
export interface HostModelObservationInput {
  model_id: string;
  observed_at: string;
  status?: string;
  is_active_model?: boolean;
  enumeration_complete?: boolean;
  report_id?: string;
  attestation_level?: "self_reported" | "server_verified" | "curated";
}

/** Structurally matches `HostReportObject` from `@spineworkspace/types` (loosely typed on purpose). */
export interface HostObjectInput {
  object_type?: unknown;
  object_key?: unknown;
  name?: unknown;
  status?: unknown;
  metadata?: unknown;
}

export interface HostCatalogHostInput {
  hostId: string;
  hostFamily?: string;
  models?: HostModelObservationInput[];
  /** Fabric objects (agents, model profiles). Requires `observedAt` so provenance is never invented. */
  objects?: HostObjectInput[];
  /** When the host report carrying `objects` was received (ISO-8601). */
  observedAt?: string;
  reportId?: string;
}

export interface HostCatalogInput {
  hosts: HostCatalogHostInput[];
}

export interface HostCatalogSkip {
  hostId: string;
  ref: string;
  reason: string;
}

export interface HostCatalogResult {
  hostModels: CatalogHostModel[];
  hostAgents: CatalogHostAgent[];
  skipped: HostCatalogSkip[];
}

const REVOKED_STATUSES = new Set(["revoked", "removed", "disconnected", "disabled"]);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function toolNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names = value
    .map((t) => (typeof t === "string" ? t.trim() : isRecord(t) ? str(t.name) : undefined))
    .filter((n): n is string => Boolean(n));
  return [...new Set(names)];
}

export interface HostCatalogDeps {
  match: CatalogModelMatcher;
  factsFor: (match: CatalogMatchResult) => CatalogModelFacts | undefined;
}

export function buildHostCatalog(input: HostCatalogInput | undefined, deps: HostCatalogDeps): HostCatalogResult {
  const hostModels = new Map<string, CatalogHostModel>();
  const hostAgents = new Map<string, CatalogHostAgent>();
  const skipped: HostCatalogSkip[] = [];

  const addModel = (
    host: HostCatalogHostInput,
    reportedModelId: string,
    fields: {
      observedAt: string;
      status?: string;
      isActive?: boolean;
      enumerationComplete?: boolean;
      reportId?: string;
      attestation?: CatalogProvenance["attestationLevel"];
    }
  ) => {
    const match = deps.match(reportedModelId, host.hostFamily);
    const provenance: CatalogProvenance = {
      source: "host_report",
      observedAt: fields.observedAt,
      hostId: host.hostId,
      reportId: fields.reportId,
      // Reporter authentication does not verify model execution authority.
      attestationLevel: fields.attestation ?? "self_reported",
    };
    const status: HostModelStatus = REVOKED_STATUSES.has(fields.status ?? "") ? "revoked" : "reported";
    const entry: CatalogHostModel = {
      kind: "host_model",
      availability: "catalogue_only",
      hostId: host.hostId,
      hostFamily: host.hostFamily,
      reportedModelId,
      status,
      isActiveModel: fields.isActive === true,
      enumerationComplete: fields.enumerationComplete === true,
      match,
      facts: deps.factsFor(match),
      provenance,
    };
    const key = `${host.hostId}\u0000${reportedModelId}`;
    const existing = hostModels.get(key);
    if (!existing || Date.parse(existing.provenance.observedAt) <= Date.parse(fields.observedAt)) {
      hostModels.set(key, entry);
    }
  };

  for (const host of input?.hosts ?? []) {
    if (!str(host?.hostId)) continue;

    for (const obs of host.models ?? []) {
      const modelId = str(obs?.model_id);
      if (!modelId) continue;
      if (!Number.isFinite(Date.parse(obs.observed_at))) {
        skipped.push({ hostId: host.hostId, ref: modelId, reason: "model observation has no valid observed_at" });
        continue;
      }
      addModel(host, modelId, {
        observedAt: obs.observed_at,
        status: obs.status,
        isActive: obs.is_active_model,
        enumerationComplete: obs.enumeration_complete,
        reportId: obs.report_id,
        attestation: obs.attestation_level,
      });
    }

    for (const object of host.objects ?? []) {
      const type = str(object?.object_type);
      const key = str(object?.object_key);
      if (type !== "agent" && type !== "model_profile") continue;
      if (!key) {
        skipped.push({ hostId: host.hostId, ref: String(type), reason: "object has no object_key" });
        continue;
      }
      if (!host.observedAt || !Number.isFinite(Date.parse(host.observedAt))) {
        skipped.push({ hostId: host.hostId, ref: key, reason: "host objects require observedAt for provenance" });
        continue;
      }
      const metadata = isRecord(object.metadata) ? object.metadata : {};

      if (type === "model_profile") {
        const modelId = str(metadata.model_id);
        if (!modelId) {
          skipped.push({ hostId: host.hostId, ref: key, reason: "model_profile has no metadata.model_id" });
          continue;
        }
        addModel(host, modelId, {
          observedAt: host.observedAt,
          status: str(object.status),
          isActive: metadata.is_active_model === true,
          enumerationComplete: metadata.enumeration_complete === true,
          reportId: host.reportId,
        });
        continue;
      }

      const declaredModelId = str(metadata.model);
      const declaredModelMatch = declaredModelId ? deps.match(declaredModelId, host.hostFamily) : undefined;
      hostAgents.set(`${host.hostId}\u0000${key}`, {
        kind: "host_agent",
        availability: "catalogue_only",
        hostId: host.hostId,
        hostFamily: host.hostFamily,
        objectKey: key,
        displayName: str(object.name) ?? key,
        status: str(object.status) ?? "unknown",
        description: str(metadata.description),
        declaredModelId,
        declaredModelMatch,
        declaredToolNames: toolNames(metadata.tools),
        provenance: {
          source: "host_report",
          observedAt: host.observedAt,
          hostId: host.hostId,
          reportId: host.reportId,
          attestationLevel: "self_reported",
        },
      });
    }
  }

  return { hostModels: [...hostModels.values()], hostAgents: [...hostAgents.values()], skipped };
}
