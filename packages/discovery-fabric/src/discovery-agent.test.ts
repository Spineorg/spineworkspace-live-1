import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { describe, expect, it } from "vitest";

import { createDefaultAdapterRegistry } from "./adapter-registry.ts";
import { runDiscoveryAgent } from "./discovery-agent.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");

describe("runDiscoveryAgent (D1)", () => {
  it("runs generic adapter for host.cursor installation without host-specific engine branches", async () => {
    const installationRoot = join(import.meta.dirname, "fixtures", "d1-installation");
    const proposalsDir = mkdtempSync(join(tmpdir(), "discovery-proposals-"));

    try {
      const result = await runDiscoveryAgent({
        configRoot: repoRoot,
        hostManifestId: "host.cursor",
        installationId: "inst_d1_test",
        installationSignals: { installationRoot },
        adapterRegistry: createDefaultAdapterRegistry(),
        proposalsDir,
        discoverySessionId: "ds_d1_test",
      });

      expect(result.candidate.metadata.lifecycleStatus).toBe("PROPOSED");
      expect(result.hostDiscoverySha).toMatch(/^[a-f0-9]{64}$/);
      expect(result.snapshot.spec.mcp.some((m) => m.id === "mcp.github")).toBe(true);
      expect(result.candidate.spec.discoveredCapabilities).toContain("repository.read");
      expect(result.proposal?.record.status).toBe("PROPOSED");
      expect(existsSync(result.proposal!.candidatePath)).toBe(true);

      const onDisk = JSON.parse(readFileSync(result.proposal!.candidatePath, "utf8")) as {
        hostDiscoverySha: string;
      };
      expect(onDisk.hostDiscoverySha).toBe(result.hostDiscoverySha);
    } finally {
      rmSync(proposalsDir, { recursive: true, force: true });
    }
  });
});
