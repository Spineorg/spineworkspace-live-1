import assert from "node:assert/strict";
import test from "node:test";

import {
  assessContextCoverage,
  bucketResource,
  classifyConnectionStatus,
  classifyResource,
  containsNoCredentials,
  messageFor,
  toAvailability,
  type ContextDomain,
  type WorkScopedDiscoveryResult,
} from "./ecosystem-availability.ts";

function emptyResult(): WorkScopedDiscoveryResult {
  return {
    workspaceId: "tenant-1",
    entityRefs: [],
    discoveredAt: "2026-09-15T00:00:00Z",
    freshness: {},
    available: [],
    needsPermission: [],
    temporarilyUnavailable: [],
    missing: [],
  };
}

// ── Two-level classification ────────────────────────────────────────────────

test("healthy + active + in permit envelope → available", () => {
  const r = classifyResource({
    provider: "salesforce",
    registryStatus: "active",
    inPermitEnvelope: true,
  });
  assert.equal(r.status, "available");
  assert.equal(r.health, "healthy");
  assert.equal(r.authorization, "active");
});

test("healthy + expired → needs_reconnection, not 'connected'", () => {
  const r = classifyResource({
    provider: "salesforce",
    registryStatus: "expired",
    inPermitEnvelope: true,
  });
  assert.equal(r.status, "needs_reconnection");
  assert.equal(messageFor(r), "Salesforce needs to be reconnected before it can be used.");
});

test("healthy + revoked → needs_reconnection", () => {
  const r = classifyResource({
    provider: "slack",
    registryStatus: "revoked",
    inPermitEnvelope: true,
  });
  assert.equal(r.status, "needs_reconnection");
});

test("degraded → temporarily_unavailable with honesty about completeness", () => {
  const r = classifyResource({
    provider: "slack",
    registryStatus: "degraded",
    inPermitEnvelope: true,
  });
  assert.equal(r.status, "temporarily_unavailable");
  assert.match(messageFor(r), /may be incomplete/);
});

test("failed → temporarily_unavailable", () => {
  const r = classifyResource({
    provider: "github",
    registryStatus: "error",
    inPermitEnvelope: true,
  });
  assert.equal(r.status, "temporarily_unavailable");
});

test("connected but outside permit envelope → needs_permission, not available", () => {
  const r = classifyResource({
    provider: "salesforce",
    registryStatus: "active",
    inPermitEnvelope: false,
  });
  assert.equal(r.status, "needs_permission");
  assert.equal(
    messageFor(r),
    "Salesforce is connected, but you need permission to use this information here."
  );
});

test("limited authorization → needs_permission", () => {
  const r = classifyResource({
    provider: "jira",
    registryStatus: "limited",
    inPermitEnvelope: true,
  });
  assert.equal(r.status, "needs_permission");
});

test("unreadable permit envelope → unresolved, never silently eligible", () => {
  const r = classifyResource({
    provider: "salesforce",
    registryStatus: "active",
    inPermitEnvelope: null,
  });
  assert.equal(r.status, "unresolved");
});

test("unrecognized registry status → unresolved", () => {
  const r = classifyResource({
    provider: "mystery",
    registryStatus: "something-new",
    inPermitEnvelope: true,
  });
  assert.equal(r.status, "unresolved");
});

// ── Status precedence ───────────────────────────────────────────────────────

test("revoked outranks degraded — reconnection message, not 'incomplete data'", () => {
  assert.equal(toAvailability("degraded", "revoked", "eligible"), "needs_reconnection");
});

test("unresolved evidence outranks everything — never guess", () => {
  assert.equal(toAvailability("unknown", "active", "eligible"), "unresolved");
  assert.equal(toAvailability("healthy", "unknown", "eligible"), "unresolved");
});

// ── Bucketing ───────────────────────────────────────────────────────────────

test("resources bucket into the work-scoped result shape", () => {
  const result = emptyResult();
  bucketResource(
    result,
    classifyResource({ provider: "salesforce", registryStatus: "active", inPermitEnvelope: true })
  );
  bucketResource(
    result,
    classifyResource({ provider: "slack", registryStatus: "degraded", inPermitEnvelope: true })
  );
  bucketResource(
    result,
    classifyResource({ provider: "hubspot", registryStatus: "active", inPermitEnvelope: false })
  );
  bucketResource(
    result,
    classifyResource({ provider: "jira", registryStatus: "expired", inPermitEnvelope: true })
  );

  assert.equal(result.available.length, 1);
  assert.equal(result.temporarilyUnavailable.length, 1);
  assert.equal(result.needsPermission.length, 2); // not_permitted + expired
  assert.equal(result.missing.length, 0);
  assert.equal(result.unresolved, undefined);
});

// ── Fail-closed ─────────────────────────────────────────────────────────────

test("unresolved providers are named, never rendered as 'nothing connected'", () => {
  const result = emptyResult();
  bucketResource(
    result,
    classifyResource({ provider: "salesforce", registryStatus: "bogus", inPermitEnvelope: true })
  );
  assert.deepEqual(result.unresolved, {
    reason: "policy_unresolved",
    affectedProviders: ["salesforce"],
  });
  assert.equal(result.available.length, 0);
});

// ── No credential exposure ──────────────────────────────────────────────────

test("discovery payload contains no credentials or provider handles", () => {
  const result = emptyResult();
  bucketResource(
    result,
    classifyResource({ provider: "salesforce", registryStatus: "active", inPermitEnvelope: true })
  );
  result.missing.push({ provider: "linear", name: "Linear", status: "not_available" });
  assert.equal(containsNoCredentials(result), true);
});

test("connectionRef is opaque — provider-scoped, not a reusable handle", () => {
  const r = classifyResource({
    provider: "salesforce",
    registryStatus: "active",
    inPermitEnvelope: true,
  });
  assert.equal(r.connectionRef, "conn:salesforce");
  assert.equal(r.sourceAuthority, "external");
});

// ── Catalog is the missing lane only ────────────────────────────────────────

test("catalog items not in connected evidence → not_available with 'connect' language", () => {
  const msg = messageFor({ provider: "linear", status: "not_available" });
  assert.equal(msg, "Connecting Linear would help complete the picture.");
  assert.doesNotMatch(msg, /install/i);
});

// ── Context coverage — discovery subordinate to Business Context/KPIs ───────

test("renewal work: available sources meet the domains they can supply", () => {
  const needed: ContextDomain[] = ["commercial", "relationship", "support", "finance", "product"];
  const resources = [
    classifyResource({ provider: "salesforce", registryStatus: "active", inPermitEnvelope: true }),
    classifyResource({ provider: "slack", registryStatus: "active", inPermitEnvelope: true }),
    classifyResource({ provider: "zendesk", registryStatus: "active", inPermitEnvelope: true }),
    classifyResource({ provider: "stripe", registryStatus: "active", inPermitEnvelope: true }),
  ];
  const cov = assessContextCoverage(needed, resources);
  assert.deepEqual(cov.metBy.commercial, ["salesforce"]);
  assert.deepEqual(cov.metBy.support, ["zendesk"]);
  assert.deepEqual(cov.metBy.finance, ["stripe"]);
  assert.deepEqual(cov.unmet, ["product"]);
  assert.match(cov.notes[0], /Product usage is not currently available/);
  assert.match(cov.notes[0], /may be incomplete/);
});

test("gated source → restricted coverage, never silently absent", () => {
  const resources = [
    classifyResource({ provider: "amplitude", registryStatus: "expired", inPermitEnvelope: true }),
  ];
  const cov = assessContextCoverage(["product"], resources);
  assert.equal(cov.metBy.product, undefined);
  assert.deepEqual(cov.partiallyMetBy.product, ["amplitude"]);
  assert.deepEqual(cov.unmet, ["product"]);
  const domain = cov.domains.find((d) => d.domain === "product");
  assert.equal(domain?.coverage, "restricted");
  assert.match(domain?.implication || "", /needs permission or reconnection/);
});

test("unlisted provider contributes no asserted domain — no guessing", () => {
  const resources = [
    classifyResource({
      provider: "acme-internal-tool",
      registryStatus: "active",
      inPermitEnvelope: true,
    }),
  ];
  const cov = assessContextCoverage(["finance"], resources);
  assert.equal(cov.metBy.finance, undefined);
  assert.deepEqual(cov.unmet, ["finance"]);
});

// ── Coverage vs. quality separation ─────────────────────────────────────────

test("met coverage with fresh source → quality current", () => {
  const resources = [
    classifyResource({
      provider: "salesforce",
      registryStatus: "active",
      inPermitEnvelope: true,
      lastSeenAt: new Date().toISOString(),
    }),
  ];
  const cov = assessContextCoverage(["commercial"], resources, { now: new Date() });
  const domain = cov.domains.find((d) => d.domain === "commercial");
  assert.equal(domain?.coverage, "met");
  assert.equal(domain?.quality, "current");
});

test("met coverage with stale source → quality stale, honest implication", () => {
  const old = new Date(Date.now() - 11 * 24 * 60 * 60 * 1000).toISOString();
  const resources = [
    classifyResource({
      provider: "amplitude",
      registryStatus: "active",
      inPermitEnvelope: true,
      lastSeenAt: old,
    }),
  ];
  const cov = assessContextCoverage(["product"], resources, { staleAfterDays: 7 });
  const domain = cov.domains.find((d) => d.domain === "product");
  assert.equal(domain?.coverage, "met");
  assert.equal(domain?.quality, "stale");
  assert.equal(domain?.sourceFreshness, old);
  assert.match(domain?.implication || "", /may be out of date/);
});

test("met coverage with no freshness timestamp → quality unknown, not assumed current", () => {
  const resources = [
    classifyResource({ provider: "salesforce", registryStatus: "active", inPermitEnvelope: true }),
  ];
  const cov = assessContextCoverage(["commercial"], resources);
  const domain = cov.domains.find((d) => d.domain === "commercial");
  assert.equal(domain?.coverage, "met");
  assert.equal(domain?.quality, "unknown");
});

test("degraded source → partially_met, not met", () => {
  const resources = [
    classifyResource({ provider: "zendesk", registryStatus: "degraded", inPermitEnvelope: true }),
  ];
  const cov = assessContextCoverage(["support"], resources);
  const domain = cov.domains.find((d) => d.domain === "support");
  assert.equal(domain?.coverage, "partially_met");
  assert.deepEqual(cov.partiallyMetBy.support, ["zendesk"]);
});
