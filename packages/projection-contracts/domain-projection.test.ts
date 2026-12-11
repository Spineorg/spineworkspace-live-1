import { describe, expect, it } from "vitest";
import {
  PROJECTION_SNAPSHOT_CONTRACT_VERSION,
  buildProjectionSnapshotResponse,
  digestContext,
  domainDisplayState,
  evaluateDomainProjection,
  validateDomainProjection,
  validateProjectionSnapshotResponse,
  type DomainEvidenceInput,
} from "./domain-projection";

const NOW = new Date("2026-11-05T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function covered(overrides: Partial<DomainEvidenceInput> = {}): DomainEvidenceInput {
  return {
    domain: "customer",
    covered: true,
    ownerReportedAt: new Date(NOW.getTime() - HOUR).toISOString(),
    freshnessWindowMs: 24 * HOUR,
    contextHash: "ctx-customer-1",
    confidence: 0.8,
    score: 72,
    ...overrides,
  };
}

describe("evaluateDomainProjection", () => {
  it("reports a covered, in-window domain as current with its hash, expiry and confidence", () => {
    const result = evaluateDomainProjection(covered(), NOW);

    expect(result.coverage).toBe("covered");
    expect(result.freshness.state).toBe("current");
    expect(result.freshness.ownerReportedAt).toBe(new Date(NOW.getTime() - HOUR).toISOString());
    expect(result.contextHash).toBe("ctx-customer-1");
    expect(result.expiresAt).toBe(new Date(NOW.getTime() + 23 * HOUR).toISOString());
    expect(result.confidence).toBe(0.8);
    expect(result.score).toBe(72);
    expect(result.reasons).toEqual([]);
    expect(validateDomainProjection(result)).toEqual([]);
    expect(domainDisplayState(result, NOW)).toBe("current");
  });

  it("returns a covered but out-of-window domain as stale, never current", () => {
    const result = evaluateDomainProjection(
      covered({ ownerReportedAt: new Date(NOW.getTime() - 48 * HOUR).toISOString() }),
      NOW
    );

    expect(result.coverage).toBe("covered");
    expect(result.freshness.state).toBe("stale");
    expect(result.reasons).toContain("expired");
    expect(domainDisplayState(result, NOW)).toBe("stale");
    expect(validateDomainProjection(result)).toEqual([]);
  });

  it("honours an explicit expiresAt over the window", () => {
    const result = evaluateDomainProjection(
      covered({ expiresAt: new Date(NOW.getTime() - 1000).toISOString() }),
      NOW
    );
    expect(result.freshness.state).toBe("stale");
  });

  it("marks a domain stale when an invalidation lands at or after the owner timestamp", () => {
    const ownerReportedAt = new Date(NOW.getTime() - HOUR).toISOString();
    const result = evaluateDomainProjection(
      covered({ ownerReportedAt, invalidatedAt: ownerReportedAt }),
      NOW
    );
    expect(result.freshness.state).toBe("stale");
    expect(result.reasons).toContain("superseded_by_invalidation");
  });

  it("ignores an invalidation older than the owner timestamp", () => {
    const result = evaluateDomainProjection(
      covered({ invalidatedAt: new Date(NOW.getTime() - 5 * HOUR).toISOString() }),
      NOW
    );
    expect(result.freshness.state).toBe("current");
  });

  it("returns an unmet domain with confidence 0, no score, no hash and no owner time", () => {
    const result = evaluateDomainProjection(
      covered({ covered: false, confidence: 0.9, score: 88, contextHash: "should-be-dropped" }),
      NOW
    );

    expect(result.coverage).toBe("unmet");
    expect(result.confidence).toBe(0);
    expect(result.score).toBeNull();
    expect(result.contextHash).toBeNull();
    expect(result.expiresAt).toBeNull();
    expect(result.freshness.ownerReportedAt).toBeNull();
    expect(result.freshness.state).toBe("unknown");
    expect(result.reasons).toEqual(["domain_unmet"]);
    expect(validateDomainProjection(result)).toEqual([]);
    expect(domainDisplayState(result, NOW)).toBe("unmet");
  });

  it("returns an undetermined domain as unknown with confidence 0 and no score", () => {
    for (const value of [null, undefined]) {
      const result = evaluateDomainProjection(covered({ covered: value }), NOW);
      expect(result.coverage).toBe("unknown");
      expect(result.confidence).toBe(0);
      expect(result.score).toBeNull();
      expect(result.reasons).toEqual(["coverage_unknown"]);
      expect(domainDisplayState(result, NOW)).toBe("unknown");
    }
  });

  it("does not report covered without a context hash", () => {
    const result = evaluateDomainProjection(covered({ contextHash: null }), NOW);
    expect(result.coverage).toBe("unknown");
    expect(result.confidence).toBe(0);
    expect(result.score).toBeNull();
    expect(result.reasons).toEqual(["context_hash_missing"]);
  });

  it("leaves a covered domain with no owner timestamp unknown, not current", () => {
    const result = evaluateDomainProjection(covered({ ownerReportedAt: null }), NOW);
    expect(result.coverage).toBe("covered");
    expect(result.freshness.state).toBe("unknown");
    expect(result.reasons).toEqual(["no_owner_timestamp"]);
    expect(domainDisplayState(result, NOW)).toBe("unknown");
    expect(validateDomainProjection(result)).toEqual([]);
  });

  it("leaves an unparseable or future owner timestamp unknown", () => {
    const bad = evaluateDomainProjection(covered({ ownerReportedAt: "not-a-date" }), NOW);
    expect(bad.freshness.state).toBe("unknown");
    expect(bad.reasons).toEqual(["owner_timestamp_unparseable"]);

    const future = evaluateDomainProjection(
      covered({ ownerReportedAt: new Date(NOW.getTime() + HOUR).toISOString() }),
      NOW
    );
    expect(future.freshness.state).toBe("unknown");
    expect(future.reasons).toEqual(["owner_timestamp_in_future"]);
  });

  it("leaves a covered domain unknown when no expiry or window can be derived", () => {
    const result = evaluateDomainProjection(covered({ freshnessWindowMs: null }), NOW);
    expect(result.freshness.state).toBe("unknown");
    expect(result.reasons).toEqual(["no_freshness_window"]);
    expect(result.expiresAt).toBeNull();
  });

  it("clamps confidence into 0..1 and treats non-finite values as 0", () => {
    expect(evaluateDomainProjection(covered({ confidence: 4 }), NOW).confidence).toBe(1);
    expect(evaluateDomainProjection(covered({ confidence: -1 }), NOW).confidence).toBe(0);
    expect(evaluateDomainProjection(covered({ confidence: Number.NaN }), NOW).confidence).toBe(0);
    expect(evaluateDomainProjection(covered({ confidence: undefined }), NOW).confidence).toBe(0);
  });
});

describe("domainDisplayState", () => {
  it("re-earns current on every read: a snapshot that was current can be stale later", () => {
    const result = evaluateDomainProjection(covered(), NOW);
    expect(domainDisplayState(result, NOW)).toBe("current");
    expect(domainDisplayState(result, new Date(NOW.getTime() + 30 * HOUR))).toBe("stale");
  });
});

describe("validateDomainProjection", () => {
  it("rejects a hand-built unmet domain that carries a score or confidence", () => {
    const unmet = evaluateDomainProjection(covered({ covered: false }), NOW);
    const forged = { ...unmet, confidence: 0.4, score: 55 };
    const violations = validateDomainProjection(forged);
    expect(violations).toContain("unmet domain must have confidence 0");
    expect(violations).toContain("unmet domain must have no score");
  });

  it("rejects a covered domain claiming current without an owner timestamp or expiry", () => {
    const result = evaluateDomainProjection(covered(), NOW);
    const forged = {
      ...result,
      expiresAt: null,
      freshness: { ...result.freshness, ownerReportedAt: null },
    };
    const violations = validateDomainProjection(forged);
    expect(violations).toContain("current freshness requires an owner-reported timestamp");
    expect(violations).toContain("current freshness requires expiresAt");
  });

  it("rejects a covered domain with no context hash", () => {
    const result = evaluateDomainProjection(covered(), NOW);
    expect(validateDomainProjection({ ...result, contextHash: null })).toContain(
      "covered domain requires a contextHash"
    );
  });
});

describe("buildProjectionSnapshotResponse", () => {
  const base = {
    snapshotId: "snap-1",
    projectionVersion: "p1",
    stateVersion: "s1",
    tenantId: "tenant-1",
    workspaceId: "ws-1",
    traceId: "trace-1",
    now: NOW,
  };

  it("carries every domain and takes the earliest domain expiry", () => {
    const customer = evaluateDomainProjection(covered(), NOW);
    const commercial = evaluateDomainProjection(
      covered({ domain: "commercial", freshnessWindowMs: 2 * HOUR, contextHash: "ctx-commercial-1" }),
      NOW
    );
    const support = evaluateDomainProjection(covered({ domain: "support", covered: false }), NOW);

    const snapshot = buildProjectionSnapshotResponse({
      ...base,
      domains: [customer, support, commercial],
    });

    expect(snapshot.contractVersion).toBe(PROJECTION_SNAPSHOT_CONTRACT_VERSION);
    expect(snapshot.domains.map((d) => d.domain)).toEqual(["commercial", "customer", "support"]);
    expect(snapshot.expiresAt).toBe(commercial.expiresAt);
    expect(validateProjectionSnapshotResponse(snapshot)).toEqual([]);
  });

  it("falls back to a ttl when no domain carries an expiry", () => {
    const support = evaluateDomainProjection(covered({ domain: "support", covered: false }), NOW);
    const snapshot = buildProjectionSnapshotResponse({ ...base, domains: [support], fallbackTtlMs: HOUR });
    expect(snapshot.expiresAt).toBe(new Date(NOW.getTime() + HOUR).toISOString());
  });

  it("changes the snapshot hash when a domain hash changes, and not otherwise", () => {
    const a = evaluateDomainProjection(covered(), NOW);
    const b = evaluateDomainProjection(covered({ contextHash: "ctx-customer-2" }), NOW);
    const first = buildProjectionSnapshotResponse({ ...base, domains: [a] });
    const same = buildProjectionSnapshotResponse({ ...base, domains: [a] });
    const changed = buildProjectionSnapshotResponse({ ...base, domains: [b] });

    expect(first.contextHash).toBe(same.contextHash);
    expect(first.contextHash).not.toBe(changed.contextHash);
  });

  it("reports duplicate domains and per-domain violations", () => {
    const customer = evaluateDomainProjection(covered(), NOW);
    const forged = { ...customer, contextHash: null };
    const snapshot = buildProjectionSnapshotResponse({ ...base, domains: [customer, forged] });
    const violations = validateProjectionSnapshotResponse(snapshot);
    expect(violations).toContain("duplicate domain customer");
    expect(violations.some((v) => v.startsWith("customer:") && v.includes("contextHash"))).toBe(true);
  });
});

describe("digestContext", () => {
  it("is deterministic, fixed-width and input sensitive", () => {
    expect(digestContext("a")).toBe(digestContext("a"));
    expect(digestContext("a")).toHaveLength(16);
    expect(digestContext("a")).not.toBe(digestContext("b"));
  });
});
