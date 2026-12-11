import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { verifyBootstrapCapabilityParity } from "./capability-parity.ts";
import type { FabricManifest } from "./manifest-envelope.ts";

const repoRoot = join(import.meta.dirname, "../../..");

describe("verifyBootstrapCapabilityParity", () => {
  it("matches crm.account.read in legacy semantic_capabilities", () => {
    const manifests: FabricManifest[] = [
      {
        apiVersion: "spineworkspace.io/v1",
        kind: "Capability",
        metadata: { id: "crm.account.read", version: "1.0.0", owner: "platform" },
        spec: { policyRef: "governance/crm-read" },
      },
    ];
    const report = verifyBootstrapCapabilityParity(manifests, repoRoot);
    expect(report.result).toBe("PASS");
    expect(report.rows[0]?.inLegacyRegistry).toBe(true);
  });
});
