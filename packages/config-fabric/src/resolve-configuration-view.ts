import { createHash } from "node:crypto";

import { canonicalJsonString } from "./canonical-json.ts";
import { CONFIGURATION_VIEW_LANE_VERSION } from "./constants.ts";
import type {
  ConfigurationViewLevel,
  ConfigurationViewManifest,
} from "./load-configuration-views.ts";
import {
  VIEW_LOCKS_KEY,
  levelPermissionViolations,
  pathsCollide,
  writtenPaths,
} from "./view-policy.ts";

/** Loader-free input: a runtime holding only compiled manifests can resolve a scope. */
export type ConfigurationViewSource = { manifest: ConfigurationViewManifest };

export type ConfigurationViewScope = {
  organizationId?: string;
  userId?: string;
};

export type ResolvedConfigurationView = {
  scope: ConfigurationViewScope;
  /** Merged view body (spec minus scope and locks) — what this scope will see. */
  view: Record<string, unknown>;
  /** Paths no later layer may write, and the view that locked each. */
  locks: Array<{ path: string; lockedBy: string }>;
  layers: string[];
  contributingViews: Array<{ id: string; version?: string; level: ConfigurationViewLevel }>;
  /** Hash of this resolved scope view. Distinct from the lane hash `tenantViewSha`. */
  resolvedViewSha: string;
};

export class ConfigurationViewResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationViewResolutionError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Objects merge recursively; arrays and scalars replace (contract § Tenant view lane). */
function deepMerge(
  base: Record<string, unknown>,
  overlay: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const prior = out[key];
    out[key] = isPlainObject(value) && isPlainObject(prior) ? deepMerge(prior, value) : value;
  }
  return out;
}

function expandExtendsChain(
  view: ConfigurationViewSource,
  byId: Map<string, ConfigurationViewSource>,
  visiting: Set<string>
): ConfigurationViewSource[] {
  const id = view.manifest.metadata.id;
  if (visiting.has(id)) {
    throw new ConfigurationViewResolutionError(`cyclic extends at view: ${id}`);
  }
  visiting.add(id);

  const chain: ConfigurationViewSource[] = [];
  for (const ext of view.manifest.extends ?? []) {
    const parent = byId.get(ext);
    if (!parent) {
      throw new ConfigurationViewResolutionError(`extends reference not found: ${ext} (from ${id})`);
    }
    chain.push(...expandExtendsChain(parent, byId, visiting));
  }
  chain.push(view);

  visiting.delete(id);
  return chain;
}

function sha256Hex(payload: unknown): string {
  return createHash("sha256").update(canonicalJsonString(payload)).digest("hex");
}

function selectSingle(
  candidates: ConfigurationViewSource[],
  describe: string
): ConfigurationViewSource | undefined {
  if (candidates.length > 1) {
    const ids = candidates.map((c) => c.manifest.metadata.id).join(", ");
    throw new ConfigurationViewResolutionError(
      `ambiguous ${describe}: ${ids}. Exactly one view may match a scope.`
    );
  }
  return candidates[0];
}

/**
 * Resolve the tenant view lane for one scope: base → organization → user.
 * Later layers win. An empty view set resolves to an empty view with a stable hash.
 */
export function resolveConfigurationView(input: {
  views: ConfigurationViewSource[];
  scope: ConfigurationViewScope;
}): ResolvedConfigurationView {
  const { views, scope } = input;
  const byId = new Map(views.map((v) => [v.manifest.metadata.id, v]));

  const baseViews = views
    .filter((v) => v.manifest.spec.scope.level === "base")
    .sort((a, b) => a.manifest.metadata.id.localeCompare(b.manifest.metadata.id));

  const orgView = scope.organizationId
    ? selectSingle(
        views.filter(
          (v) =>
            v.manifest.spec.scope.level === "organization" &&
            v.manifest.spec.scope.organizationId === scope.organizationId
        ),
        `organization view for ${scope.organizationId}`
      )
    : undefined;

  const userView =
    scope.organizationId && scope.userId
      ? selectSingle(
          views.filter(
            (v) =>
              v.manifest.spec.scope.level === "user" &&
              v.manifest.spec.scope.organizationId === scope.organizationId &&
              v.manifest.spec.scope.userId === scope.userId
          ),
          `user view for ${scope.organizationId}/${scope.userId}`
        )
      : undefined;

  const ordered: ConfigurationViewSource[] = [];
  const applied = new Set<string>();
  const apply = (view: ConfigurationViewSource): void => {
    for (const item of expandExtendsChain(view, byId, new Set())) {
      const id = item.manifest.metadata.id;
      if (applied.has(id)) continue;
      applied.add(id);
      ordered.push(item);
    }
  };

  baseViews.forEach(apply);
  if (orgView) apply(orgView);
  if (userView) apply(userView);

  let merged: Record<string, unknown> = {};
  const locked = new Map<string, string>();
  for (const view of ordered) {
    const id = view.manifest.metadata.id;
    const level = view.manifest.spec.scope.level;
    const { scope: _scope, [VIEW_LOCKS_KEY]: declaredLocks, ...body } = view.manifest.spec;

    for (const path of levelPermissionViolations(level, body)) {
      throw new ConfigurationViewResolutionError(
        `view ${id} (${level}) writes ${path}, which a ${level} view is not permitted to write`
      );
    }
    for (const path of writtenPaths(body)) {
      for (const [lockedPath, lockedBy] of locked) {
        if (pathsCollide(path, lockedPath)) {
          throw new ConfigurationViewResolutionError(
            `view ${id} (${level}) writes ${path}, which overlaps ${lockedPath} locked by ${lockedBy}`
          );
        }
      }
    }

    merged = deepMerge(merged, body);
    if (Array.isArray(declaredLocks)) {
      for (const path of declaredLocks as string[]) {
        if (!locked.has(path)) locked.set(path, id);
      }
    }
  }
  const locks = [...locked.entries()]
    .map(([path, lockedBy]) => ({ path, lockedBy }))
    .sort((a, b) => a.path.localeCompare(b.path));

  const contributingViews = ordered.map((v) => ({
    id: v.manifest.metadata.id,
    version: v.manifest.metadata.version,
    level: v.manifest.spec.scope.level,
  }));

  const resolvedViewSha = sha256Hex({
    laneVersion: CONFIGURATION_VIEW_LANE_VERSION,
    fabric: "tenant-views",
    scope,
    view: merged,
    locks,
    contributingViews,
  });

  return {
    scope,
    view: merged,
    locks,
    layers: ordered.map((v) => `config/fabric/views:${v.manifest.metadata.id}`),
    contributingViews,
    resolvedViewSha,
  };
}
