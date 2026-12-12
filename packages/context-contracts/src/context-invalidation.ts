/**
 * 08.10 Context Invalidation Bus.
 *
 * Derived ActiveContextBundle / Entity 360 snapshots may be cached. Source
 * tables, Work rows, and canonical Spine records are never this cache.
 * Isolation (tenant, then workspace) runs before any key is considered a match.
 */

import { parseConfigSha } from "./active-context";

export const CONTEXT_INVALIDATION_CAUSES = [
  "source",
  "permission",
  "work",
  "approval",
  "config",
] as const;

export type ContextInvalidationCause = (typeof CONTEXT_INVALIDATION_CAUSES)[number];

export interface ContextInvalidationEvent {
  tenantId: string;
  cause: ContextInvalidationCause;
  workspaceId?: string;
  workId?: string;
  entityId?: string;
  principalId?: string;
  configSha?: string | null;
  occurredAt?: string;
}

/** Queryable shape of a derived snapshot — never a source row. */
export interface ContextCacheTarget {
  tenantId: string;
  workspaceId?: string | null;
  principalId?: string | null;
  entityId?: string | null;
  workId?: string | null;
  configSha?: string | null;
}

export interface ContextInvalidationResult {
  tenantId: string;
  cause: ContextInvalidationCause;
  keys: string[];
  deletedSnapshotIds: string[];
  deletedEntity360Anchors: string[];
  /** False when the event was rejected before matching (missing tenant / malformed). */
  isolated: boolean;
}

const CAUSE_SET = new Set<string>(CONTEXT_INVALIDATION_CAUSES);

function optionalId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function parseContextInvalidationEvent(
  input: unknown
): ContextInvalidationEvent | { error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { error: "INVALID_INVALIDATION_EVENT" };
  }
  const record = input as Record<string, unknown>;
  const tenantId = optionalId(record.tenantId);
  const cause = typeof record.cause === "string" ? record.cause.trim() : "";
  if (!tenantId) return { error: "TENANT_REQUIRED" };
  if (!CAUSE_SET.has(cause)) return { error: "INVALID_INVALIDATION_CAUSE" };

  const workspaceId = optionalId(record.workspaceId);
  const workId = optionalId(record.workId);
  const entityId = optionalId(record.entityId);
  const principalId = optionalId(record.principalId);
  const occurredAt = optionalId(record.occurredAt);
  const configSha = parseConfigSha(record.configSha);

  if (cause === "source" && !entityId) return { error: "ENTITY_REQUIRED" };
  if (cause === "permission" && !principalId) return { error: "PRINCIPAL_REQUIRED" };
  if (cause === "work" && !workId) return { error: "WORK_REQUIRED" };
  if (cause === "approval" && !workId && !entityId) return { error: "WORK_OR_ENTITY_REQUIRED" };

  return {
    tenantId,
    cause: cause as ContextInvalidationCause,
    ...(workspaceId ? { workspaceId } : {}),
    ...(workId ? { workId } : {}),
    ...(entityId ? { entityId } : {}),
    ...(principalId ? { principalId } : {}),
    ...(configSha ? { configSha } : record.configSha === null ? { configSha: null } : {}),
    ...(occurredAt ? { occurredAt } : {}),
  };
}

export function deriveContextCacheKeys(event: ContextInvalidationEvent): string[] {
  const keys = new Set<string>();
  keys.add(`context:${event.tenantId}`);
  keys.add(`context:${event.tenantId}:cause:${event.cause}`);
  if (event.workspaceId) keys.add(`context:${event.tenantId}:workspace:${event.workspaceId}`);
  if (event.workId) keys.add(`context:${event.tenantId}:work:${event.workId}`);
  if (event.entityId) keys.add(`context:${event.tenantId}:entity:${event.entityId}`);
  if (event.principalId) keys.add(`context:${event.tenantId}:principal:${event.principalId}`);
  if (event.cause === "config") {
    keys.add(`context:${event.tenantId}:config:${event.configSha ?? "unsigned"}`);
  }
  return [...keys].sort();
}

function sameId(left: string | null | undefined, right: string | undefined): boolean {
  return Boolean(right) && left === right;
}

/**
 * Tenant, then workspace, then cause. A missing workspace on the event is
 * tenant-wide. A missing workspace on the target does not match a scoped event.
 */
export function matchesContextCacheTarget(
  event: ContextInvalidationEvent,
  target: ContextCacheTarget
): boolean {
  if (target.tenantId !== event.tenantId) return false;
  if (event.workspaceId && target.workspaceId !== event.workspaceId) return false;

  switch (event.cause) {
    case "source":
      return sameId(target.entityId, event.entityId);
    case "permission":
      return sameId(target.principalId, event.principalId);
    case "work":
      return sameId(target.workId, event.workId);
    case "approval":
      return sameId(target.workId, event.workId) || sameId(target.entityId, event.entityId);
    case "config":
      return true;
    default:
      return false;
  }
}
