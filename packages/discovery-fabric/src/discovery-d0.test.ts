import { describe, expect, it } from "vitest";

import { diffHostProfileCandidates } from "./candidate-diff.ts";
import { computeHostDiscoverySha } from "./host-discovery-sha.ts";
import { computeInstallationFingerprint } from "./installation-fingerprint.ts";
import { snapshotToHostProfileCandidate } from "./snapshot-to-candidate.ts";
import {
  DiscoveryValidationError,
  validateDiscoverySnapshot,
  validateHostManifest,
  validateHostProfileCandidate,
} from "./validate-discovery.ts";
import { fixtureCandidateV1, fixtureHostManifest, fixtureSnapshotV1 } from "./fixtures/d0-fixtures.ts";

describe("Discovery Fabric D0", () => {
  it("validates host manifest from registry fixture", () => {
    const manifest = validateHostManifest(fixtureHostManifest);
    expect(manifest.spec.adapterRef).toBe("discovery-adapters/generic-v1");
  });

  it("computes stable installation fingerprint", () => {
    const a = computeInstallationFingerprint({
      hostManifestRef: "host.cursor",
      installationId: "inst_01H",
      signals: { root: "/Users/dev/.cursor" },
    });
    const b = computeInstallationFingerprint({
      hostManifestRef: "host.cursor",
      installationId: "inst_01H",
      signals: { root: "/Users/dev/.cursor" },
    });
    expect(a.value).toBe(b.value);
    expect(a.value).toMatch(/^[a-f0-9]{64}$/);
  });

  it("accepts installation-scoped snapshot and promotes to PROPOSED candidate", () => {
    const snapshot = validateDiscoverySnapshot(fixtureSnapshotV1);
    const candidate = snapshotToHostProfileCandidate(snapshot);
    expect(candidate.metadata.lifecycleStatus).toBe("PROPOSED");
    expect(candidate.spec.discoveredCapabilities).toContain("repository.pr.create");
    const sha = computeHostDiscoverySha(candidate);
    expect(sha).toMatch(/^[a-f0-9]{64}$/);
    expect(computeHostDiscoverySha(candidate)).toBe(sha);
  });

  it("rejects user-scoped discovery ids", () => {
    const bad = {
      ...fixtureSnapshotV1,
      metadata: { ...fixtureSnapshotV1.metadata, id: "host.cursor:user-123" },
    };
    expect(() => validateDiscoverySnapshot(bad)).toThrow(DiscoveryValidationError);
  });

  it("keeps unclassified tools unroutable", () => {
    const snapshot = validateDiscoverySnapshot(fixtureSnapshotV1);
    const unclassified = snapshot.spec.mappings.find((m) => m.classification === "unclassified");
    expect(unclassified?.routable).toBe(false);
    expect(snapshot.spec.mappings.find((m) => m.implementationId === "unknown-local-cli")?.routable).toBe(
      false,
    );
  });

  it("flags expansion on candidate diff without implying activation", () => {
    const base = validateHostProfileCandidate(fixtureCandidateV1);
    const baseSha = computeHostDiscoverySha(base);

    const expanded = validateHostProfileCandidate({
      ...fixtureCandidateV1,
      spec: {
        ...fixtureCandidateV1.spec,
        discoveredCapabilities: [...fixtureCandidateV1.spec.discoveredCapabilities, "repository.read"],
        mappings: [
          ...fixtureCandidateV1.spec.mappings,
          {
            implementationId: "github.repo.read",
            implementationKind: "tool",
            semanticCapabilityId: "repository.read",
            classification: "mapped",
            routable: false,
          },
        ],
      },
    });
    const expandedSha = computeHostDiscoverySha(expanded);

    const diff = diffHostProfileCandidates(base, expanded, baseSha, expandedSha);
    expect(diff.hasExpansion).toBe(true);
    expect(diff.entries.some((e) => e.change === "widened" && e.id === "repository.read")).toBe(true);
  });
});
