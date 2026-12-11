import { describe, expect, it } from "vitest";
import {
  assessDomainReadiness,
  assessSnapshotReadiness,
  neverHydratedDomain,
  readDomainCoverage,
} from "./coverage-readiness";
import {
  buildProjectionSnapshotResponse,
  evaluateDomainProjection,
  type DomainEvidenceInput,
  type DomainProjection,
} from "./domain-projection";

const NOW = new Date("2026-11-05T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

function evidence(domain: string, overrides: Partial<DomainEvidenceInput> = {}): DomainEvidenceInput {
  return {
    domain,
    covered: true,
    ownerReportedAt: at(-HOUR).toISOString(),
    freshnessWindowMs: 24 * HOUR,
    contextHash: `ctx-${domain}`,
    confidence: 0.8,
    ...overrides,
  };
}

const project = (domain: string, overrides: Partial<DomainEvidenceInput> = {}) =>
  evaluateDomainProjection(evidence(domain, overrides), NOW);

describe("readDomainCoverage", () => {
  it("exposes the owner-reported fields of a current domain and counts it toward ready", () => {
    const view = readDomainCoverage(project("customer"), NOW);
    expect(view).toMatchObject({
      domain: "customer",
      coverageState: "covered",
      displayState: "current",
      stale: false,
      countsTowardReady: true,
      freshnessAt: at(-HOUR).toISOString(),
      contextHash: "ctx-customer",
      expiresAt: at(23 * HOUR).toISOString(),
      confidence: 0.8,
      violations: [],
      reasons: [],
    });
  });

  it("computes stale at read time from expiresAt, not from the label it was built with", () => {
    const built = project("customer");
    expect(built.freshness.state).toBe("current");
    const view = readDomainCoverage(built, at(24 * HOUR));
    expect(view.stale).toBe(true);
    expect(view.displayState).toBe("stale");
    expect(view.countsTowardReady).toBe(false);
    expect(view.reasons).toContain("expired");
  });

  it("treats exactly expiresAt as still current and one millisecond later as stale", () => {
    const built = project("customer");
    const expiresMs = Date.parse(built.expiresAt as string);
    expect(readDomainCoverage(built, new Date(expiresMs)).countsTowardReady).toBe(true);
    expect(readDomainCoverage(built, new Date(expiresMs + 1)).stale).toBe(true);
  });

  it("computes stale from freshnessAt plus the window when no explicit expiry lies in the past", () => {
    const built = project("customer", { expiresAt: at(100 * HOUR).toISOString() });
    // Explicit expiry is far away, but 25h have passed since the owner reported against a 24h window.
    const view = readDomainCoverage(built, at(24 * HOUR));
    expect(view.stale).toBe(true);
    expect(view.countsTowardReady).toBe(false);
  });

  it("keeps the owner's confidence on a stale covered domain instead of resetting it", () => {
    const view = readDomainCoverage(project("customer"), at(48 * HOUR));
    expect(view.coverageState).toBe("covered");
    expect(view.confidence).toBe(0.8);
  });

  it("reports a never-hydrated domain as unmet with confidence 0 and no hash, expiry or timestamp", () => {
    const view = readDomainCoverage(neverHydratedDomain("support", NOW), NOW);
    expect(view).toMatchObject({
      coverageState: "unmet",
      displayState: "unmet",
      stale: false,
      countsTowardReady: false,
      freshnessAt: null,
      contextHash: null,
      expiresAt: null,
      confidence: 0,
      reasons: ["domain_unmet"],
    });
  });

  it("does not echo invented values on an unmet domain a producer mis-emitted", () => {
    const bad: DomainProjection = {
      ...neverHydratedDomain("support", NOW),
      contextHash: "made-up",
      expiresAt: at(HOUR).toISOString(),
      confidence: 0.9,
    };
    const view = readDomainCoverage(bad, NOW);
    expect(view.contextHash).toBeNull();
    expect(view.expiresAt).toBeNull();
    expect(view.confidence).toBe(0);
    expect(view.violations.length).toBeGreaterThan(0);
    expect(view.countsTowardReady).toBe(false);
    expect(view.reasons).toContain("contract_violation");
  });

  it("does not count a covered domain with a contract violation toward ready", () => {
    const bad: DomainProjection = { ...project("customer"), contextHash: null };
    const view = readDomainCoverage(bad, NOW);
    expect(view.countsTowardReady).toBe(false);
    expect(view.displayState).toBe("unknown");
  });

  it("reports coverage unknown, not current, when the owner could not say", () => {
    const view = readDomainCoverage(evaluateDomainProjection({ domain: "commercial", covered: null }, NOW), NOW);
    expect(view).toMatchObject({ coverageState: "unknown", displayState: "unknown", confidence: 0 });
    expect(view.countsTowardReady).toBe(false);
  });

  it("does not count an invalidated domain even before its window ends", () => {
    const view = readDomainCoverage(project("customer", { invalidatedAt: at(-1000).toISOString() }), NOW);
    expect(view.stale).toBe(true);
    expect(view.reasons).toContain("superseded_by_invalidation");
    expect(view.countsTowardReady).toBe(false);
  });
});

describe("assessDomainReadiness", () => {
  it("is ready only when every required domain is current", () => {
    const readiness = assessDomainReadiness([project("customer"), project("commercial")], { now: NOW });
    expect(readiness).toMatchObject({ ready: true, required: 2, current: 2, blocking: [], violations: [] });
  });

  it("excludes a covered-but-expired domain from ready and names it as blocking", () => {
    const readiness = assessDomainReadiness(
      [project("customer"), project("commercial", { ownerReportedAt: at(-30 * HOUR).toISOString() })],
      { now: NOW }
    );
    expect(readiness.ready).toBe(false);
    expect(readiness).toMatchObject({ current: 1, stale: 1, unmet: 0, blocking: ["commercial"] });
  });

  it("re-judges at the read instant, so a snapshot that was ready earlier is not ready later", () => {
    const domains = [project("customer"), project("commercial")];
    expect(assessDomainReadiness(domains, { now: NOW }).ready).toBe(true);
    expect(assessDomainReadiness(domains, { now: at(25 * HOUR) }).ready).toBe(false);
  });

  it("synthesizes an unmet domain for a required domain that was never hydrated", () => {
    const readiness = assessDomainReadiness([project("customer")], {
      requiredDomains: ["customer", "support"],
      now: NOW,
    });
    expect(readiness.ready).toBe(false);
    expect(readiness).toMatchObject({ current: 1, unmet: 1, blocking: ["support"] });
    const support = readiness.domains.find((view) => view.domain === "support");
    expect(support).toMatchObject({ coverageState: "unmet", confidence: 0, contextHash: null, expiresAt: null });
  });

  it("does not let a non-required domain block ready, and lists it after the required ones", () => {
    const readiness = assessDomainReadiness([project("customer"), neverHydratedDomain("extra", NOW)], {
      requiredDomains: ["customer"],
      now: NOW,
    });
    expect(readiness.ready).toBe(true);
    expect(readiness.domains.map((view) => view.domain)).toEqual(["customer", "extra"]);
  });

  it("is never ready with nothing required", () => {
    expect(assessDomainReadiness([], { now: NOW }).ready).toBe(false);
    expect(assessDomainReadiness([project("customer")], { requiredDomains: [], now: NOW }).ready).toBe(false);
  });

  it("fails closed on a duplicated domain id", () => {
    const readiness = assessDomainReadiness([project("customer"), project("customer")], { now: NOW });
    expect(readiness.ready).toBe(false);
    expect(readiness.violations).toContain("duplicate domain customer");
    expect(readiness.blocking).toEqual(["customer"]);
  });
});

describe("assessSnapshotReadiness", () => {
  const snapshotOf = (domains: DomainProjection[]) =>
    buildProjectionSnapshotResponse({
      snapshotId: "snap-1",
      projectionVersion: "p1",
      stateVersion: "s1",
      tenantId: "tenant-a",
      workspaceId: "ws-a",
      traceId: "trace-1",
      domains,
      now: NOW,
    });

  it("is ready for a fresh snapshot of current domains", () => {
    const snapshot = snapshotOf([project("customer"), project("commercial")]);
    expect(assessSnapshotReadiness(snapshot, { now: at(HOUR) }).ready).toBe(true);
  });

  it("is not ready once the snapshot has expired, and says why", () => {
    const snapshot = snapshotOf([project("customer")]);
    const readiness = assessSnapshotReadiness(snapshot, { now: at(24 * HOUR + 1) });
    expect(readiness.ready).toBe(false);
    expect(readiness.violations).toContain("snapshot expired");
  });

  it("is not ready for an unsupported contract version", () => {
    const snapshot = {
      ...snapshotOf([project("customer")]),
      contractVersion: "projection-snapshot.v0",
    } as unknown as ReturnType<typeof snapshotOf>;
    const readiness = assessSnapshotReadiness(snapshot, { now: NOW });
    expect(readiness.ready).toBe(false);
    expect(readiness.violations.some((violation) => violation.startsWith("unsupported contractVersion"))).toBe(true);
  });

  it("is not ready when the snapshot expiry cannot be parsed", () => {
    const snapshot = { ...snapshotOf([project("customer")]), expiresAt: "garbage" };
    expect(assessSnapshotReadiness(snapshot, { now: NOW }).ready).toBe(false);
  });
});
