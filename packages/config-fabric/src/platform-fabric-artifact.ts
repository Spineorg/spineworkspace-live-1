/**
 * Platform Fabric artifact — the read-only projection of a compiled
 * EffectiveConfig that the Platform console renders.
 *
 * The compiler is the only producer. The console is a consumer: it never
 * recompiles, never re-derives a SHA, and never invents a value. Everything
 * here is copied verbatim from `compileEffectiveConfig()` output so the
 * console shows exactly what the runtime boots from.
 *
 * Deployment variable *values* are deliberately excluded. Only names are
 * published, because the values include lane secrets and provider endpoints
 * that the console has no business rendering.
 */

import type { CapabilityParityReport } from "./capability-parity.ts";
import type { EffectiveConfigBundle } from "./compile-effective-config.ts";
import type { EquivalenceReport } from "./equivalence.ts";

export type FabricManifestSummary = {
  kind: string;
  id: string;
  version?: string;
  owner?: string;
  extends?: string[];
};

export type FabricLensSummary = {
  label: string;
  projectionId: string;
  hostTemplate: string;
  descopeFlowRef?: string;
};

export type FabricLaneArtifact = {
  environment: string;
  provenance: {
    codeSha?: string;
    envConfigSha: string;
    hostDiscoverySha: string;
    effectiveConfigSha: string;
    compilerVersion: string;
    environment: string;
    layers: string[];
    sourceDefinitions: FabricManifestSummary[];
  };
  layers: string[];
  manifests: FabricManifestSummary[];
  lenses: Record<string, FabricLensSummary>;
  /** Names only — values are never published to the console. */
  deploymentVarNames: string[];
  effectiveSections: string[];
  bootstrap: Record<string, unknown>;
  /**
   * Equivalence is proven against the runtime authority of the lane being
   * compiled, so it is only evaluated for that lane. Other lanes carry
   * NOT_EVALUATED rather than a misleading FAIL.
   */
  equivalence: {
    result: "PASS" | "FAIL" | "NOT_EVALUATED";
    note?: string;
    comparisons: Array<{
      key: string;
      compiled: string;
      runtimeAuthority: string;
      authoritySource: string;
      equal: boolean;
    }>;
  };
  capabilityParity: {
    result: "PASS" | "FAIL";
    registryPath: string;
    rows: Array<{
      capabilityId: string;
      inBootstrapFabric: boolean;
      inLegacyRegistry: boolean;
      policyRef?: string;
      equal: boolean;
      note?: string;
    }>;
  };
};

export type PlatformFabricArtifact = {
  generatedBy: string;
  lanes: Record<string, FabricLaneArtifact>;
};

function summarizeManifest(manifest: EffectiveConfigBundle["manifests"][number]): FabricManifestSummary {
  return {
    kind: manifest.kind,
    id: manifest.metadata.id,
    version: manifest.metadata.version,
    owner: manifest.metadata.owner,
    extends: manifest.extends,
  };
}

function summarizeEquivalence(
  report: EquivalenceReport | null
): FabricLaneArtifact["equivalence"] {
  if (!report) {
    return {
      result: "NOT_EVALUATED",
      note: "Equivalence is proven against the runtime authority of the lane being compiled. Run `SPINE_ENV=<lane> pnpm fabric:compile` to evaluate this lane.",
      comparisons: [],
    };
  }
  return {
    result: report.result,
    comparisons: report.comparisons.map((comparison) => ({
      key: comparison.key,
      compiled: comparison.compiled,
      runtimeAuthority: comparison.runtimeAuthority,
      authoritySource: comparison.authoritySource,
      equal: comparison.equal,
    })),
  };
}

function summarizeCapabilityParity(
  report: CapabilityParityReport
): FabricLaneArtifact["capabilityParity"] {
  return {
    result: report.result,
    registryPath: report.registryPath,
    rows: report.rows.map((row) => ({
      capabilityId: row.capabilityId,
      inBootstrapFabric: row.inBootstrapFabric,
      inLegacyRegistry: row.inLegacyRegistry,
      policyRef: row.policyRef,
      equal: row.equal,
      note: row.note,
    })),
  };
}

export function buildFabricLaneArtifact(input: {
  bundle: EffectiveConfigBundle;
  equivalence: EquivalenceReport | null;
  capabilityParity: CapabilityParityReport;
}): FabricLaneArtifact {
  const { bundle, equivalence, capabilityParity } = input;

  return {
    environment: bundle.provenance.environment,
    provenance: {
      codeSha: bundle.provenance.codeSha,
      envConfigSha: bundle.provenance.envConfigSha,
      hostDiscoverySha: bundle.provenance.hostDiscoverySha,
      effectiveConfigSha: bundle.provenance.effectiveConfigSha,
      compilerVersion: bundle.provenance.compilerVersion,
      environment: bundle.provenance.environment,
      layers: bundle.provenance.layers,
      sourceDefinitions: bundle.provenance.sourceDefinitions.map((definition) => ({
        kind: definition.kind,
        id: definition.id,
        version: definition.version,
      })),
    },
    layers: bundle.layers,
    manifests: bundle.manifests.map(summarizeManifest),
    lenses: bundle.lenses,
    deploymentVarNames: Object.keys(bundle.deploymentVars).sort(),
    effectiveSections: Object.keys(bundle.effective).sort(),
    bootstrap: bundle.bootstrap as Record<string, unknown>,
    equivalence: summarizeEquivalence(equivalence),
    capabilityParity: summarizeCapabilityParity(capabilityParity),
  };
}
