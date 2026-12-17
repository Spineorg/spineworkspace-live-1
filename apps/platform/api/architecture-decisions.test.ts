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

  it("records the decisions recovered from the Kimi conversation with founder authority preserved", () => {
    const register = getArchitectureDecisions();
    const byId = new Map(register.decisions.map(decision => [decision.id, decision]));
    const recordedFrom = "docs/canonical/adr/ADR-2026-12-14-01-decisions-recovered-from-kimi-conversation.md";
    const founderDirected = ["headless-first-platform", "category-contract-mapping", "runtime-profile-bindings", "platform-design-system", "razorpay-first-billing", "agents-propose-humans-approve"];
    const agentRecommended = ["module-definition-of-done", "docker-runtime-not-agent-sandbox"];
    for (const id of [...founderDirected, ...agentRecommended]) {
      const decision = byId.get(id);
      expect(decision, id).toBeDefined();
      expect(decision?.evidence).toContain(recordedFrom);
      expect(["declared", "in_progress", "verified", "blocked"]).toContain(decision?.implementationStatus);
      if (decision?.implementationStatus === "in_progress") expect(decision.pendingEvidence?.length).toBeGreaterThan(0);
    }
    // Only the founder makes a recommendation binding, so an agent-originated
    // decision stays proposed and cannot claim verified implementation.
    for (const id of founderDirected) expect(byId.get(id)?.status).toBe("accepted");
    for (const id of agentRecommended) {
      expect(byId.get(id)?.status).toBe("proposed");
      expect(byId.get(id)?.implementationStatus).not.toBe("verified");
    }
  });
});
