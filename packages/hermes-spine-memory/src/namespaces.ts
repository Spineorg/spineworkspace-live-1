/**
 * Hermes Spine Memory — Namespace Management
 *
 * Three continuity domains, three physically isolated namespaces
 * (ADR-2026-08-31-02):
 *
 * - `org:tenant:{tenantId}`  →  Business Context / Organizational Memory (shared)
 * - `personal:user:{userId}` →  Personal Contextual Memory (the human's private continuity)
 * - `ai:agent:{agentId}`     →  AI Continuity Memory (a Twin's or Spine Agent's own working memory)
 *
 * Database naming:
 * - Org:      `iw_mem_org_{tenantId}`
 * - Personal: `iw_mem_personal_{userId}`
 * - AI:       `iw_mem_ai_{agentId}`
 *
 * This guarantees physical isolation at the database level (Wall 1).
 *
 * Nothing crosses between these namespaces implicitly. Movement between
 * continuity domains happens only through governed promotion — see
 * `services/pipeline/src/memory-promoter.ts`, which already refuses to
 * auto-promote AI-sourced writes into organizational memory.
 */

import type { MemoryScope, MemorySubjectType, Namespace, ResolveNamespaceInput } from "./types.js";

const DB_PREFIX = "iw_mem";

const SCOPES: readonly MemoryScope[] = ["personal", "org", "ai"];

/** The subject segment each scope uses in its namespace path. */
const SUBJECT_TYPE: Record<MemoryScope, MemorySubjectType> = {
  personal: "user",
  org: "tenant",
  ai: "agent",
};

function isMemoryScope(value: string): value is MemoryScope {
  return (SCOPES as readonly string[]).includes(value);
}

/** Build a database name from scope and subject id */
export function buildDbName(scope: MemoryScope, subjectId: string): string {
  const sanitized = subjectId.replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
  return `${DB_PREFIX}_${scope}_${sanitized}`;
}

/** Build the canonical `{scope}:{subjectType}:{subjectId}` path. */
export function buildNamespacePath(scope: MemoryScope, subjectId: string): string {
  return `${scope}:${SUBJECT_TYPE[scope]}:${subjectId}`;
}

/**
 * Resolve a namespace from scope + the subject that scope addresses.
 *
 * Each scope reads a different field, because each addresses a different
 * participant: `personal` is the human, `org` is the tenant, `ai` is the Twin
 * or Spine Agent.
 */
export function resolveNamespace(input: ResolveNamespaceInput): Namespace {
  const { scope, userId, tenantId, agentId } = input;

  let subjectId: string;
  switch (scope) {
    case "personal":
      if (!userId) throw new Error("Personal scope requires userId");
      subjectId = userId;
      break;
    case "org":
      if (!tenantId) throw new Error("Org scope requires tenantId");
      subjectId = tenantId;
      break;
    case "ai":
      if (!agentId) throw new Error("AI scope requires agentId");
      subjectId = agentId;
      break;
    default: {
      const exhaustive: never = scope;
      throw new Error(`Unknown memory scope: ${String(exhaustive)}`);
    }
  }

  return {
    scope,
    subjectId,
    path: buildNamespacePath(scope, subjectId),
    dbName: buildDbName(scope, subjectId),
  };
}

/**
 * Parse a namespace path back into components.
 *
 * The grammar is uniform — `{scope}:{subjectType}:{subjectId}` — so this is the
 * exact inverse of `buildNamespacePath`. A subject id containing `:` is
 * preserved, since only the first two segments are structural.
 */
export function parseNamespacePath(path: string): Omit<Namespace, "dbName"> {
  const parts = path.split(":");
  if (parts.length < 3) {
    throw new Error(`Invalid namespace path: ${path} (expected {scope}:{subjectType}:{subjectId})`);
  }

  const [scope, subjectType, ...rest] = parts;
  if (!isMemoryScope(scope)) {
    throw new Error(`Invalid scope in namespace path: ${scope}`);
  }
  if (subjectType !== SUBJECT_TYPE[scope]) {
    throw new Error(
      `Namespace path ${path} uses subject type "${subjectType}", but scope "${scope}" addresses "${SUBJECT_TYPE[scope]}"`
    );
  }

  const subjectId = rest.join(":");
  if (!subjectId) {
    throw new Error(`Invalid namespace path: ${path} (empty subject id)`);
  }

  return { scope, subjectId, path };
}

/** Derive a namespace DB name directly from a path */
export function dbNameFromPath(path: string): string {
  const parsed = parseNamespacePath(path);
  return buildDbName(parsed.scope, parsed.subjectId);
}

/** List all SpineWorkspace memory databases on a CouchDB instance */
export async function listMemoryDatabases(config: {
  url: string;
  username: string;
  password: string;
}): Promise<string[]> {
  const creds =
    typeof btoa === "function"
      ? btoa(`${config.username}:${config.password}`)
      : Buffer.from(`${config.username}:${config.password}`).toString("base64");

  const res = await fetch(`${config.url.replace(/\/$/, "")}/_all_dbs`, {
    headers: { Authorization: `Basic ${creds}` },
  });

  if (!res.ok) {
    throw new Error(`Failed to list databases: ${res.status}`);
  }

  const all = (await res.json()) as string[];
  return all.filter((db) => db.startsWith(`${DB_PREFIX}_`));
}

/**
 * Routing logic for Twin memory context switching.
 *
 * Rules:
 * 1. An explicitly requested scope always wins.
 * 2. With no preference, Twin defaults to its own `ai` continuity when an
 *    agentId is known. Twin's working state is its own, not the user's.
 * 3. Without an agentId, fall back to `org` when a tenant exists.
 * 4. Otherwise fall back to `personal`.
 * 5. If switching scopes, capture the previous scope for context preservation.
 *
 * Rule 2 is the behavioural half of the three-scope split. Previously Twin
 * defaulted into `org` or `personal`, which meant its working memory landed in
 * the human's private namespace — the conflation ADR-2026-08-31-02 removes.
 */
export function routeTwinMemory(input: {
  requestedScope?: MemoryScope;
  userId: string;
  tenantId?: string;
  agentId?: string;
  currentScope?: MemoryScope;
}): {
  namespace: Namespace;
  switched: boolean;
  previousScope?: MemoryScope;
} {
  const { requestedScope, userId, tenantId, agentId, currentScope } = input;

  let targetScope: MemoryScope;
  if (requestedScope) {
    targetScope = requestedScope;
  } else if (agentId) {
    targetScope = "ai";
  } else if (tenantId) {
    targetScope = "org";
  } else {
    targetScope = "personal";
  }

  // Validate the target scope has the subject it addresses. Falling back to a
  // different scope here would silently write one participant's continuity into
  // another's namespace, so this refuses instead.
  if (targetScope === "org" && !tenantId) {
    throw new Error("Cannot route to org scope without tenantId");
  }
  if (targetScope === "ai" && !agentId) {
    throw new Error("Cannot route to ai scope without agentId");
  }

  const namespace = resolveNamespace({ scope: targetScope, userId, tenantId, agentId });
  const switched = currentScope !== undefined && currentScope !== targetScope;

  return {
    namespace,
    switched,
    previousScope: switched ? currentScope : undefined,
  };
}
