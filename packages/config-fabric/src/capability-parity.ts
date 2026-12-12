import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { FabricManifest } from "./manifest-envelope.ts";

export type CapabilityParityRow = {
  capabilityId: string;
  inBootstrapFabric: boolean;
  inLegacyRegistry: boolean;
  policyRef?: string;
  registryPolicyRefs?: string[];
  equal: boolean;
  note?: string;
};

export type CapabilityParityReport = {
  registryPath: string;
  result: "PASS" | "FAIL";
  rows: CapabilityParityRow[];
};

/**
 * F3 shadow proof: bootstrap semantic capabilities must exist in legacy registry (id match).
 * Does not compare provider bindings — those live in Discovery Fabric.
 */
export function verifyBootstrapCapabilityParity(
  bootstrapCapabilities: FabricManifest[],
  repoRoot: string
): CapabilityParityReport {
  const registryPath = join(repoRoot, "config/capabilities/capability-registry.json");
  if (!existsSync(registryPath)) {
    return {
      registryPath,
      result: "FAIL",
      rows: [
        {
          capabilityId: "(registry)",
          inBootstrapFabric: false,
          inLegacyRegistry: false,
          equal: false,
          note: "capability-registry.json missing",
        },
      ],
    };
  }

  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as {
    semantic_capabilities?: Array<{ id: string; policy_refs?: string[] }>;
  };
  const byId = new Map((registry.semantic_capabilities ?? []).map((c) => [c.id, c]));

  const rows: CapabilityParityRow[] = [];
  for (const manifest of bootstrapCapabilities) {
    if (manifest.kind !== "Capability") continue;
    const capabilityId = manifest.metadata.id;
    const reg = byId.get(capabilityId);
    const policyRef = (manifest.spec as { policyRef?: string }).policyRef;
    const inRegistry = Boolean(reg);
    rows.push({
      capabilityId,
      inBootstrapFabric: true,
      inLegacyRegistry: inRegistry,
      policyRef,
      registryPolicyRefs: reg?.policy_refs,
      equal: inRegistry,
      note: inRegistry ? undefined : "bootstrap capability id not found in capability-registry.json",
    });
  }

  const result = rows.every((r) => r.equal) ? "PASS" : "FAIL";
  return { registryPath, result, rows };
}
