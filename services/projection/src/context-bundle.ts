/**
 * Authoritative Context Bundle assembler for services/projection (ROADMAP Phase 3).
 *
 * Produces a single versioned Context Bundle envelope shared identically across
 * Customer Platform, Agentic Home, Spine Network MCP, and future Workbenches.
 */

import { DOMAIN_WORKBENCH_MAP, type WorkbenchDomain } from "@spineworkspace/workbenches";

export const CONTEXT_BUNDLE_CONTRACT_VERSION = "2026-11-28.context-bundle.v1" as const;

export interface ContextBundleRequest {
  tenantId: string;
  workspaceId: string;
  domain: string;
  actorId?: string;
  workId?: string | null;
  sourceVersion?: string;
  freshnessSlaSeconds?: number;
  entities?: Array<{
    id: string;
    entityType: string;
    label: string;
    version: number;
    updatedAt: string;
  }>;
  dependencies?: string[];
}

export interface ContextBundle {
  contractVersion: typeof CONTEXT_BUNDLE_CONTRACT_VERSION;
  bundleId: string;
  tenantId: string;
  workspaceId: string;
  domain: string;
  domainTitle: string;
  actorId: string | null;
  workId: string | null;
  sourceVersion: string;
  freshnessSlaSeconds: number;
  generatedAt: string;
  expiresAt: string;
  invalidationCheckpoint: string;
  dependencies: string[];
  surfaces: readonly ["platform", "agentic-home", "mcp", "workbench"];
  provenance: {
    owner: "services/projection";
    authoritative: true;
    entityCount: number;
  };
  entities: Array<{
    id: string;
    entityType: string;
    label: string;
    version: number;
    updatedAt: string;
  }>;
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildContextBundle(input: ContextBundleRequest, now = new Date()): ContextBundle {
  const domainSpec = DOMAIN_WORKBENCH_MAP[input.domain as WorkbenchDomain];
  const freshnessSlaSeconds =
    typeof input.freshnessSlaSeconds === "number" && input.freshnessSlaSeconds > 0
      ? Math.min(input.freshnessSlaSeconds, 86_400)
      : 300;
  const generatedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + freshnessSlaSeconds * 1000).toISOString();
  const sourceVersion = input.sourceVersion?.trim() || "spine-base-v1";
  const entities = Array.isArray(input.entities) ? input.entities : [];
  const dependencies = Array.isArray(input.dependencies) && input.dependencies.length > 0
    ? [...new Set(input.dependencies)].sort()
    : [`spine.entities:${input.tenantId}:${input.domain}`, `context.frame:${input.workspaceId}`];
  const fingerprint = fnv1a(
    [
      input.tenantId,
      input.workspaceId,
      input.domain,
      sourceVersion,
      dependencies.join(","),
      entities.map((e) => `${e.id}:${e.version}`).sort().join(","),
    ].join("|")
  );

  return {
    contractVersion: CONTEXT_BUNDLE_CONTRACT_VERSION,
    bundleId: `ctxb_${fingerprint}`,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    domain: input.domain,
    domainTitle: domainSpec?.title ?? `${input.domain} Context`,
    actorId: input.actorId ?? null,
    workId: input.workId ?? null,
    sourceVersion,
    freshnessSlaSeconds,
    generatedAt,
    expiresAt,
    invalidationCheckpoint: `cp:${sourceVersion}:${fingerprint}`,
    dependencies,
    surfaces: ["platform", "agentic-home", "mcp", "workbench"],
    provenance: {
      owner: "services/projection",
      authoritative: true,
      entityCount: entities.length,
    },
    entities,
  };
}
