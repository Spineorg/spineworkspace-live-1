import { describe, expect, it } from "vitest";
import { getArchitectureDecisions } from "./services/architecture-decisions";

describe("architecture decision register", () => {
  it("preserves the accepted architecture as queryable source data", () => {
    const register = getArchitectureDecisions();
    expect(register.version).toBe("spine-architecture-decisions.v1");
    expect(register.evidence).toBe("repository_declared");
    expect(register.decisions.length).toBeGreaterThanOrEqual(12);
    const ids = register.decisions.map(decision => decision.id);
    for (const required of [
      "unified-operations-app",
      "marketing-platform-workspace-journey",
      "base-spine-schema-first",
      "host-first-capability-reuse",
      "cross-host-capability-federation",
      "four-hard-walls",
      "governed-execution-chain",
      "multimodal-spine-fabric",
      "memory-layer-separation",
      "hybrid-runtime-allocation",
      "evidence-before-production-claims",
    ]) {
      expect(ids).toContain(required);
    }
    expect(new Set(ids).size).toBe(ids.length);
    for (const decision of register.decisions) {
      expect(["accepted", "superseded", "proposed"]).toContain(decision.status);
      if (decision.status === "superseded") expect(decision.supersededBy).toBeTruthy();
      expect(decision.evidence.length).toBeGreaterThan(0);
      expect(decision.invariants.length).toBeGreaterThan(0);
    }
    for (const id of ["cloudflare-first-runtime", "github-release-authority", "data-plane-split"]) {
      const decision = register.decisions.find(item => item.id === id);
      expect(decision?.status).toBe("accepted");
      expect(["declared", "in_progress", "verified", "blocked"]).toContain(decision?.implementationStatus);
      if (decision?.implementationStatus === "in_progress") expect(decision.pendingEvidence?.length).toBeGreaterThan(0);
    }
    for (const id of ["unified-operations-app", "three-application-topology"]) {
      const decision = register.decisions.find(item => item.id === id);
      expect(decision?.status).toBe("superseded");
      expect(decision?.supersededBy).toBe("marketing-platform-workspace-journey");
    }
    const appJourney = register.decisions.find(item => item.id === "marketing-platform-workspace-journey");
    expect(appJourney?.status).toBe("accepted");
    expect(appJourney?.implementationStatus).toBe("in_progress");
    expect(appJourney?.pendingEvidence?.length).toBeGreaterThan(0);
  });
});
