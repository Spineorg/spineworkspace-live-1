import { createHash } from "node:crypto";
import { execSync } from "node:child_process";

import { expandResourceTypeInstances } from "@spineworkspace/config/expand-config-fabric";
import {
  findPlatformConfigRoot,
  resolvePlatformConfiguration,
  toDeploymentEnvVars,
  type ResolvedPlatformConfiguration,
} from "@spineworkspace/config/platform-config";

import { canonicalJsonString } from "./canonical-json.ts";
import {
  COMPILER_VERSION,
  CONFIGURATION_VIEW_LANE_VERSION,
  DEPLOYMENT_BY_SPINE_ENV,
} from "./constants.ts";
import { compileViewLane, type CompiledViewLane } from "./compiled-view-lane.ts";
import { loadConfigurationViewFiles, type LoadedConfigurationView } from "./load-configuration-views.ts";
import { loadDiscoveryManifestFiles } from "./load-discovery-manifests.ts";
import { lensIndexFromManifests, loadLensManifestFiles } from "./load-lens-manifests.ts";
import { loadManifestFiles } from "./load-manifests.ts";
import type { LensIndexEntry } from "./load-effective-config.ts";
import { validateManifests } from "./validate-manifests.ts";

export type CompileEffectiveConfigInput = {
  spineEnv?: string;
  configRoot?: string;
  codeSha?: string;
};

export type EffectiveConfigBundle = {
  effective: ResolvedPlatformConfiguration["effective"];
  deploymentVars: Record<string, string>;
  layers: string[];
  bootstrap: ResolvedPlatformConfiguration["bootstrap"];
  manifests: ReturnType<typeof validateManifests>;
  discoveryManifestCount: number;
  lenses: Record<string, LensIndexEntry>;
  /** Tenant view lane — base / organization / user composition (ADR-2026-11-05-01). */
  views: LoadedConfigurationView[];
  /** Compiled, self-verifying lane. Sessions resolve from this; they never recompile. */
  viewLane: CompiledViewLane;
  provenance: {
    codeSha?: string;
    envConfigSha: string;
    hostDiscoverySha: string;
    /** Hash of the whole tenant view lane. Additive; does not affect effectiveConfigSha. */
    tenantViewSha: string;
    viewLaneVersion: string;
    /** Combined identity for EffectiveConfig (bootstrap + discovery slices). */
    effectiveConfigSha: string;
    /** @deprecated use effectiveConfigSha */
    configSha: string;
    compilerVersion: string;
    environment: string;
    layers: string[];
    sourceDefinitions: Array<{ kind: string; id: string; version?: string }>;
  };
};

function sha256Hex(payload: unknown): string {
  return createHash("sha256").update(canonicalJsonString(payload)).digest("hex");
}

function gitSha(): string | undefined {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

export function compileEffectiveConfig(input: CompileEffectiveConfigInput = {}): EffectiveConfigBundle {
  const spineEnv = input.spineEnv ?? process.env.SPINE_ENV ?? "test";
  const configRoot = input.configRoot ?? findPlatformConfigRoot();
  const deployment = DEPLOYMENT_BY_SPINE_ENV[spineEnv];

  const loaded = loadManifestFiles(configRoot);
  const manifests = validateManifests(loaded);

  const resolved = resolvePlatformConfiguration({
    configRoot,
    spineEnv,
    deployment,
  });

  const effective = expandResourceTypeInstances(resolved.effective);

  const deploymentVars = toDeploymentEnvVars(resolved);

  const lensLoaded = loadLensManifestFiles(configRoot);
  const lenses = lensIndexFromManifests(lensLoaded);

  const discoveryLoaded = loadDiscoveryManifestFiles(configRoot);
  // Full discovery validation lands with HostProfile schema; empty tree is valid.
  const discoveryPayload = discoveryLoaded.map((d) => ({
    relativePath: d.relativePath,
    raw: d.raw,
  }));

  const envConfigSha = sha256Hex({
    compilerVersion: COMPILER_VERSION,
    fabric: "bootstrap",
    environment: spineEnv,
    deployment,
    effective,
    deploymentVars,
    manifestIds: manifests.map((m) => ({
      kind: m.kind,
      id: m.metadata.id,
      version: m.metadata.version,
    })),
  });

  const hostDiscoverySha = sha256Hex({
    compilerVersion: COMPILER_VERSION,
    fabric: "discovery",
    manifests: discoveryPayload,
  });

  const views = loadConfigurationViewFiles(configRoot);
  const viewLane = compileViewLane(views);
  const tenantViewSha = viewLane.tenantViewSha;

  const effectiveConfigSha = sha256Hex({
    compilerVersion: COMPILER_VERSION,
    envConfigSha,
    hostDiscoverySha,
  });

  const provenanceLayers = [
    ...resolved.layers,
    ...manifests.map((m) => `config/fabric/manifests:${m.kind}/${m.metadata.id}`),
    ...views.map((v) => `config/fabric/views:${v.manifest.metadata.id}`),
  ];

  return {
    effective,
    deploymentVars,
    layers: resolved.layers,
    bootstrap: resolved.bootstrap,
    manifests,
    discoveryManifestCount: discoveryLoaded.length,
    lenses,
    views,
    viewLane,
    provenance: {
      codeSha: input.codeSha ?? gitSha(),
      envConfigSha,
      hostDiscoverySha,
      tenantViewSha,
      viewLaneVersion: CONFIGURATION_VIEW_LANE_VERSION,
      effectiveConfigSha,
      configSha: effectiveConfigSha,
      compilerVersion: COMPILER_VERSION,
      environment: spineEnv,
      layers: provenanceLayers,
      sourceDefinitions: manifests.map((m) => ({
        kind: m.kind,
        id: m.metadata.id,
        version: m.metadata.version,
      })),
    },
  };
}
