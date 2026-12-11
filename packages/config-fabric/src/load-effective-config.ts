import { createHash } from "node:crypto";

import { canonicalJsonString } from "./canonical-json.ts";
import { COMPILER_VERSION } from "./constants.ts";

export type PersistedEffectiveConfig = {
  effective: Record<string, unknown>;
  deploymentVars: Record<string, string>;
  layers: string[];
  bootstrap?: Record<string, unknown>;
  lenses?: Record<string, LensIndexEntry>;
  /** Safe compiler-produced declaration identities; never manifest specs or secrets. */
  sourceDefinitions?: Array<{ kind: string; id: string; version?: string }>;
};

export type LensIndexEntry = {
  label: string;
  projectionId: string;
  hostTemplate: string;
  descopeFlowRef?: string;
};

export type EffectiveConfigProvenance = {
  envConfigSha: string;
  hostDiscoverySha: string;
  effectiveConfigSha: string;
  compilerVersion: string;
  environment: string;
};

export type ParsedEffectiveConfigBundle = {
  config: PersistedEffectiveConfig;
  provenance: EffectiveConfigProvenance;
};

export type ShaVerifyResult =
  | { ok: true }
  | { ok: false; field: "envConfigSha" | "effectiveConfigSha"; expected: string; actual: string };

function sha256Hex(payload: unknown): string {
  return createHash("sha256").update(canonicalJsonString(payload)).digest("hex");
}

export function parseEffectiveConfigJson(json: string): ParsedEffectiveConfigBundle {
  const doc = JSON.parse(json) as {
    effective?: Record<string, unknown>;
    deploymentVars?: Record<string, string>;
    layers?: string[];
    bootstrap?: Record<string, unknown>;
    lenses?: Record<string, LensIndexEntry>;
    provenance?: EffectiveConfigProvenance & { sourceDefinitions?: unknown };
  };

  if (!doc.effective || typeof doc.effective !== "object") {
    throw new Error("effective-config: missing effective object");
  }
  if (!doc.provenance?.envConfigSha || !doc.provenance.effectiveConfigSha) {
    throw new Error("effective-config: missing provenance shas");
  }

  const sourceDefinitions: NonNullable<PersistedEffectiveConfig["sourceDefinitions"]> = [];
  if (doc.provenance.sourceDefinitions !== undefined) {
    const definitions = doc.provenance.sourceDefinitions;
    if (!Array.isArray(definitions) || definitions.length > 1000)
      throw new Error("effective-config: invalid source definitions");
    const safe = (value: unknown): value is string =>
      typeof value === "string" &&
      value.length > 0 &&
      value.length <= 240 &&
      Array.from(value).every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127);
    const seen = new Set<string>();
    for (const value of definitions) {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("effective-config: invalid source definition");
      const entry = value as Record<string, unknown>;
      if (
        !safe(entry.kind) ||
        !safe(entry.id) ||
        (entry.version !== undefined && !safe(entry.version))
      )
        throw new Error("effective-config: invalid source definition");
      const key = `${entry.kind}:${entry.id}`;
      if (seen.has(key)) throw new Error("effective-config: duplicate source definition");
      seen.add(key);
      sourceDefinitions.push({
        kind: entry.kind,
        id: entry.id,
        ...(entry.version !== undefined ? { version: entry.version as string } : {}),
      });
    }
  }

  return {
    config: {
      effective: doc.effective,
      deploymentVars: doc.deploymentVars ?? {},
      layers: doc.layers ?? [],
      bootstrap: doc.bootstrap,
      lenses: doc.lenses,
      sourceDefinitions,
    },
    provenance: {
      envConfigSha: doc.provenance.envConfigSha,
      hostDiscoverySha: doc.provenance.hostDiscoverySha ?? "",
      effectiveConfigSha: doc.provenance.effectiveConfigSha,
      compilerVersion: doc.provenance.compilerVersion ?? COMPILER_VERSION,
      environment: doc.provenance.environment ?? "unknown",
    },
  };
}

/** Recompute envConfigSha from embedded config (must match compile-effective-config inputs). */
export function verifyEnvConfigSha(
  bundle: ParsedEffectiveConfigBundle,
  manifestIds: Array<{ kind: string; id: string; version?: string }> = []
): ShaVerifyResult {
  const recomputed = sha256Hex({
    compilerVersion: bundle.provenance.compilerVersion,
    fabric: "bootstrap",
    environment: bundle.provenance.environment,
    effective: bundle.config.effective,
    deploymentVars: bundle.config.deploymentVars,
    manifestIds,
  });
  if (recomputed !== bundle.provenance.envConfigSha) {
    return {
      ok: false,
      field: "envConfigSha",
      expected: bundle.provenance.envConfigSha,
      actual: recomputed,
    };
  }
  return { ok: true };
}

export function verifyPinnedSha(
  provenance: EffectiveConfigProvenance,
  pin: { envConfigSha?: string; effectiveConfigSha?: string }
): ShaVerifyResult {
  if (pin.envConfigSha && pin.envConfigSha !== provenance.envConfigSha) {
    return {
      ok: false,
      field: "envConfigSha",
      expected: pin.envConfigSha,
      actual: provenance.envConfigSha,
    };
  }
  if (pin.effectiveConfigSha && pin.effectiveConfigSha !== provenance.effectiveConfigSha) {
    return {
      ok: false,
      field: "effectiveConfigSha",
      expected: pin.effectiveConfigSha,
      actual: provenance.effectiveConfigSha,
    };
  }
  return { ok: true };
}
