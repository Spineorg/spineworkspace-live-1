import { describe, expect, it } from "vitest";
import { domainsFromCapabilityIds } from "@spineworkspace/context-contracts";
import {
  CONTEXT_DOMAIN_IDS,
  composeDomainProjections,
  composeProjectionSnapshot,
  domainDisplayState,
  validateProjectionSnapshotResponse,
} from "./domain-projection-composer";

const NOW = new Date("2026-11-05T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

// A capability id the existing coverage contract maps to a domain, found
// from the contract itself rather than hard-coded here.
const SAMPLE_CAPABILITIES = ["salesforce.read", "zendesk.read", "slack.read", "hubspot.read"];
const MAPPED = domainsFromCapabilityIds(SAMPLE_CAPABILITIES);
const [coveredDomain] = [...MAPPED.keys()];

describe("composeDomainProjections", () => {
  it("emits one entry per context domain", () => {
    const result = composeDomainProjections({
      capabilityIds: SAMPLE_CAPABILITIES,
      evidenceResolved: true,
      now: NOW,
    });
    expect(result.map((d) => d.domain)).toEqual([...CONTEXT_DOMAIN_IDS]);
  });

  it("reports a domain with no evidence as unmet with confidence 0 and no score", () => {
    const result = composeDomainProjections({ capabilityIds: [], evidenceResolved: true, now: NOW });
    for (const domain of result) {
      expect(domain.coverage).toBe("unmet");
      expect(domain.confidence).toBe(0);
      expect(domain.score).toBeNull();
      expect(domain.contextHash).toBeNull();
    }
  });

  it("reports every domain unknown, never unmet, when the evidence source did not answer", () => {
    const result = composeDomainProjections({
      capabilityIds: [],
      evidenceResolved: false,
      now: NOW,
    });
    expect(result.every((d) => d.coverage === "unknown")).toBe(true);
    expect(result.every((d) => d.confidence === 0 && d.score === null)).toBe(true);
  });

  it("leaves a covered domain unknown-fresh when the owner reported no timestamp", () => {
    expect(coveredDomain).toBeDefined();
    const result = composeDomainProjections({
      capabilityIds: SAMPLE_CAPABILITIES,
      evidenceResolved: true,
      now: NOW,
    });
    const domain = result.find((d) => d.domain === coveredDomain)!;
    expect(domain.coverage).toBe("covered");
    expect(domain.contextHash).toBeTruthy();
    expect(domain.freshness.state).toBe("unknown");
    expect(domain.reasons).toEqual(["no_owner_timestamp"]);
    expect(domainDisplayState(domain, NOW)).toBe("unknown");
  });

  it("makes a covered domain current only from the owner's timestamp and window", () => {
    const result = composeDomainProjections({
      capabilityIds: SAMPLE_CAPABILITIES,
      evidenceResolved: true,
      reports: [
        {
          domain: coveredDomain,
          ownerReportedAt: new Date(NOW.getTime() - HOUR).toISOString(),
          freshnessWindowMs: 24 * HOUR,
          confidence: 0.7,
        },
      ],
      now: NOW,
    });
    const domain = result.find((d) => d.domain === coveredDomain)!;
    expect(domain.freshness.state).toBe("current");
    expect(domain.confidence).toBe(0.7);
    expect(domain.expiresAt).toBe(new Date(NOW.getTime() + 23 * HOUR).toISOString());
    expect(domainDisplayState(domain, NOW)).toBe("current");
  });

  it("returns a covered domain with an old owner timestamp as stale", () => {
    const result = composeDomainProjections({
      capabilityIds: SAMPLE_CAPABILITIES,
      evidenceResolved: true,
      reports: [
        {
          domain: coveredDomain,
          ownerReportedAt: new Date(NOW.getTime() - 72 * HOUR).toISOString(),
          freshnessWindowMs: 24 * HOUR,
          confidence: 0.9,
        },
      ],
      now: NOW,
    });
    const domain = result.find((d) => d.domain === coveredDomain)!;
    expect(domain.coverage).toBe("covered");
    expect(domain.freshness.state).toBe("stale");
    expect(domainDisplayState(domain, NOW)).toBe("stale");
  });

  it("changes a domain's hash when the owner reports again", () => {
    const hashAt = (reportedAt: string) =>
      composeDomainProjections({
        capabilityIds: SAMPLE_CAPABILITIES,
        evidenceResolved: true,
        reports: [{ domain: coveredDomain, ownerReportedAt: reportedAt, freshnessWindowMs: 24 * HOUR }],
        now: NOW,
      }).find((d) => d.domain === coveredDomain)!.contextHash;

    expect(hashAt("2026-11-05T10:00:00.000Z")).not.toBe(hashAt("2026-11-05T11:00:00.000Z"));
  });
});

describe("composeProjectionSnapshot", () => {
  it("builds a snapshot that passes its own validation", () => {
    const snapshot = composeProjectionSnapshot({
      snapshotId: "snap-1",
      projectionVersion: "p1",
      stateVersion: "s1",
      tenantId: "tenant-1",
      workspaceId: "ws-1",
      traceId: "trace-1",
      capabilityIds: SAMPLE_CAPABILITIES,
      evidenceResolved: true,
      now: NOW,
    });
    expect(snapshot.domains).toHaveLength(CONTEXT_DOMAIN_IDS.length);
    expect(validateProjectionSnapshotResponse(snapshot)).toEqual([]);
  });
});
