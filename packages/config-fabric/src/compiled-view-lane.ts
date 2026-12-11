import { createHash } from "node:crypto";

import { canonicalJsonString } from "./canonical-json.ts";
import { CONFIGURATION_VIEW_LANE_VERSION } from "./constants.ts";
import { FabricValidationError } from "./errors.ts";
import type { ConfigurationViewManifest } from "./load-configuration-views.ts";
import {
  ConfigurationViewResolutionError,
  resolveConfigurationView,
  type ConfigurationViewScope,
  type ResolvedConfigurationView,
} from "./resolve-configuration-view.ts";

/**
 * The tenant view lane after compilation: serializable, self-verifying, and enough to
 * resolve any session scope without touching the filesystem or recompiling the Platform.
 */
export type CompiledViewLane = {
  laneVersion: string;
  tenantViewSha: string;
  views: ConfigurationViewManifest[];
  /** Every scope declared in YAML, resolved at compile time. Proves each one is coherent. */
  scopes: Array<{ scope: ConfigurationViewScope; resolvedViewSha: string }>;
};

function sha256Hex(payload: unknown): string {
  return createHash("sha256").update(canonicalJsonString(payload)).digest("hex");
}

function sortedById(views: Array<{ manifest: ConfigurationViewManifest }>): ConfigurationViewManifest[] {
  return views
    .map((v) => v.manifest)
    .sort((a, b) => a.metadata.id.localeCompare(b.metadata.id));
}

/** Lane identity. Independent of file order: equivalent inputs hash identically. */
export function computeTenantViewSha(views: Array<{ manifest: ConfigurationViewManifest }>): string {
  return sha256Hex({
    laneVersion: CONFIGURATION_VIEW_LANE_VERSION,
    fabric: "tenant-views",
    views: sortedById(views).map((m) => ({
      id: m.metadata.id,
      version: m.metadata.version,
      extends: m.extends ?? [],
      spec: m.spec,
    })),
  });
}

function declaredScopes(manifests: ConfigurationViewManifest[]): ConfigurationViewScope[] {
  const scopes: ConfigurationViewScope[] = [{}];
  for (const m of manifests) {
    const { level, organizationId, userId } = m.spec.scope;
    if (level === "organization") scopes.push({ organizationId });
    if (level === "user") scopes.push({ organizationId, userId });
  }
  return scopes;
}

/**
 * Resolve every declared scope. A lock violation, a forbidden override or a broken
 * `extends` fails here, at compile time, never on a user's login.
 */
export function compileViewLane(views: Array<{ manifest: ConfigurationViewManifest }>): CompiledViewLane {
  const manifests = sortedById(views);
  const sources = manifests.map((manifest) => ({ manifest }));

  const scopes: CompiledViewLane["scopes"] = [];
  for (const scope of declaredScopes(manifests)) {
    try {
      scopes.push({ scope, resolvedViewSha: resolveConfigurationView({ views: sources, scope }).resolvedViewSha });
    } catch (error) {
      if (error instanceof ConfigurationViewResolutionError) {
        throw new FabricValidationError([
          {
            file: "(view lane)",
            kind: "ConfigurationView",
            path: `scope:${scope.organizationId ?? "base"}${scope.userId ? `/${scope.userId}` : ""}`,
            reason: error.message,
          },
        ]);
      }
      throw error;
    }
  }

  return {
    laneVersion: CONFIGURATION_VIEW_LANE_VERSION,
    tenantViewSha: computeTenantViewSha(sources),
    views: manifests,
    scopes,
  };
}

const verifiedLanes = new WeakSet<CompiledViewLane>();

/**
 * Session-time resolution. Runs after identity is verified, from the compiled lane only.
 * It merges a few small manifests; it does not load files, validate schemas or recompile.
 * A lane whose contents no longer match its recorded hash is rejected (fail closed).
 */
export function resolveSessionConfiguration(
  lane: CompiledViewLane,
  scope: ConfigurationViewScope
): ResolvedConfigurationView {
  if (!verifiedLanes.has(lane)) {
    if (computeTenantViewSha(lane.views.map((manifest) => ({ manifest }))) !== lane.tenantViewSha) {
      throw new ConfigurationViewResolutionError(
        "compiled view lane does not match its recorded tenantViewSha; refusing to resolve"
      );
    }
    verifiedLanes.add(lane);
  }
  return resolveConfigurationView({
    views: lane.views.map((manifest) => ({ manifest })),
    scope,
  });
}
