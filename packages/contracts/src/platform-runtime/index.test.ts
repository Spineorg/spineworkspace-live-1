import { describe, expect, it } from "vitest";
import {
  AGENT_RUNTIME_STATUS_VERSION,
  computeRuntimeSyncRevision,
  parseAgentRuntimeStatus,
  PLATFORM_RUNTIME_CONTRACT_VERSION,
  resolveMarketplaceLifecycleState,
  SPINE_MARKETPLACE_REPO_URL,
} from "./index";

describe("platform-runtime shared contract", () => {
  it("exports frozen contract version and spine-marketplace companion URL", () => {
    expect(PLATFORM_RUNTIME_CONTRACT_VERSION).toBe("2026-11-28.platform-runtime.v1");
    expect(SPINE_MARKETPLACE_REPO_URL).toBe("https://github.com/NirmalPrinceJ/spine-marketplace");
  });

  it("ensures catalog visibility never implies installation, binding, authorization, or execution", () => {
    expect(
      resolveMarketplaceLifecycleState({
        inCatalog: true,
        installed: false,
        bindingStatus: null,
        policyDecision: "allow",
        runtimeHealthy: true,
        capabilityExecutable: true,
      })
    ).toEqual({
      available: true,
      installed: false,
      bound: false,
      enabled: false,
      healthy: false,
      authorized: false,
      executable: false,
    });
  });

  it("computes deterministic sync revisions sensitive to backend and marketplace updates", () => {
    const base = {
      contractVersion: PLATFORM_RUNTIME_CONTRACT_VERSION,
      gatewayCommit: "41ce4cf8",
      gatewayConnected: true,
      gatewayReadyServices: 7,
      marketplaceVersion: "spine-marketplace-export.v1",
      marketplaceChecksum: "sha256:v1",
      marketplaceCounts: { external: 224, internal: 157, domainSkills: 42 },
      bindingFingerprints: ["bnd-1:active"],
      proposalFingerprints: ["prop-1:pending"],
      taskCount: 1,
      docCount: 1,
      outboxPending: 0,
      eventDeliveries: 2,
    };
    const r1 = computeRuntimeSyncRevision(base);
    const r2 = computeRuntimeSyncRevision({ ...base });
    const r3 = computeRuntimeSyncRevision({ ...base, gatewayCommit: "9999aaaa" });
    expect(r1).toMatch(/^sync:v1:[0-9a-f]{8}$/);
    expect(r1).toBe(r2);
    expect(r1).not.toBe(r3);
  });
});

describe("agent runtime status contract", () => {
  it("accepts the relayed runtime health map and keeps raw check states", () => {
    const evidence = parseAgentRuntimeStatus({
      version: AGENT_RUNTIME_STATUS_VERSION,
      service: "iw-agent-runtime",
      environment: "production",
      state: "degraded",
      observedAt: "2026-12-08T10:00:00.000Z",
      note: "Legacy Cloudflare Twin fallback.",
      checks: [
        { name: "INTELLIGENCE", state: "connected" },
        { name: "PIPELINE", state: "degraded" },
        { name: "D1", state: "available" },
      ],
    });
    expect(evidence?.state).toBe("degraded");
    expect(evidence?.checks.map((check) => check.state)).toEqual(["connected", "degraded", "available"]);
  });

  it("refuses malformed evidence instead of synthesizing health", () => {
    const base = {
      version: AGENT_RUNTIME_STATUS_VERSION,
      service: "iw-agent-runtime",
      environment: "production",
      state: "ok",
      observedAt: "2026-12-08T10:00:00.000Z",
      checks: [{ name: "D1", state: "available" }],
    };
    expect(parseAgentRuntimeStatus({ ...base, state: "healthy" })).toBeNull();
    expect(parseAgentRuntimeStatus({ ...base, observedAt: "not-a-time" })).toBeNull();
    expect(parseAgentRuntimeStatus({ ...base, checks: [{ name: "", state: "available" }] })).toBeNull();
    expect(parseAgentRuntimeStatus({ ...base, version: "agent-runtime-status.v0" })).toBeNull();
    expect(parseAgentRuntimeStatus(null)).toBeNull();
  });
});
