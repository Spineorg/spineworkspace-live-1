import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { getArchitectureDecisions, validateRegisterEvidence } from "./services/architecture-decisions";
import { getRequirements, validateRequirements } from "./services/requirements";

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

describe("architecture evidence and requirement traceability", () => {
  it("validates every active and historical evidence path against repository files", () => {
    const register = getArchitectureDecisions();
    for (const decision of register.decisions) {
      expect(decision.evidenceValidation?.length).toBe(decision.evidence.length);
      expect(decision.evidenceValidation?.every(item => item.exists)).toBe(true);
    }
    expect(validateRegisterEvidence().valid).toBe(true);
  });

  it("closes requirement and decision links in both directions", () => {
    const decisions = getArchitectureDecisions().decisions;
    const requirements = getRequirements().requirements;
    const linkedDecisionIds = new Set(requirements.flatMap(requirement => requirement.linkedDecisions));
    for (const requirement of requirements) {
      for (const decisionId of requirement.linkedDecisions) {
        expect(decisions.some(decision => decision.id === decisionId)).toBe(true);
      }
    }
    for (const decision of decisions.filter(item => item.status === "accepted")) {
      expect(decision.requirementIds?.length).toBeGreaterThan(0);
      expect(linkedDecisionIds.has(decision.id)).toBe(true);
    }
  });

  it("keeps requirement implementation and acceptance evidence valid", () => {
    expect(validateRequirements().valid).toBe(true);
    for (const requirement of getRequirements().requirements) {
      expect(requirement.evidenceValidation?.every(item => item.exists)).toBe(true);
      expect(requirement.acceptanceTests.length).toBeGreaterThan(0);
      if (requirement.id === "REQ-015") expect(requirement.acceptanceTests).toContain("apps/platform/api/architecture-decisions.test.ts");
      if (requirement.id === "REQ-016") expect(requirement.acceptanceTests).toContain("apps/platform/api/admin-surface.test.ts");
    }
  });

  it("keeps superseded decisions pointed at accepted successors", () => {
    const decisions = getArchitectureDecisions().decisions;
    for (const decision of decisions.filter(item => item.status === "superseded")) {
      expect(decision.supersededBy).toBeTruthy();
      expect(decisions.some(candidate => candidate.id === decision.supersededBy && candidate.status === "accepted")).toBe(true);
    }
  });

  it("requires pending evidence for declared or in-progress implementation", () => {
    for (const decision of getArchitectureDecisions().decisions) {
      if (["declared", "in_progress"].includes(decision.implementationStatus ?? "")) {
        expect(decision.pendingEvidence?.length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the Decision Center UI and tRPC bindings coherent", () => {
    const page = readFileSync(new URL("../src/flow/ArchitectureDecisionsPage.tsx", import.meta.url), "utf8");
    const router = readFileSync(new URL("./platform-router.ts", import.meta.url), "utf8");
    expect(page).toContain("trpc.platform.architecture.decisions.useQuery");
    expect(page).toContain("trpc.platform.architecture.requirements.useQuery");
    expect(page).toContain("trpc.platform.architecture.validate.useQuery");
    expect(router).toContain("decisions: publicQuery.query(() => getArchitectureDecisions())");
    expect(router).toContain("requirements: publicQuery.query(() => getRequirements())");
    expect(router).toContain("validate: publicQuery.query(() => ({ decisions: validateRegisterEvidence(), requirements: validateRequirements() }))");
  });
});
