import { describe, expect, it } from "vitest";

import {
  CANONICAL_WRITE_SCOPE,
  conflictIdFor,
  conflictsFromMappingResolutions,
  deriveProjectionInvalidationKeys,
  detectSourceConflicts,
  evaluateProjectionFreshness,
  evaluateTruthWriteAuthority,
  type FieldContribution,
  type ProjectionInvalidationEvent,
} from "./invalidation";

const TENANT = "tenant-a";

function event(overrides: Partial<ProjectionInvalidationEvent> = {}): ProjectionInvalidationEvent {
  return {
    eventId: "inv_1",
    tenantId: TENANT,
    cause: "canonical-write",
    occurredAt: "2026-11-05T10:00:00.000Z",
    traceId: "trace-1",
    ...overrides,
  };
}

function contribution(overrides: Partial<FieldContribution> = {}): FieldContribution {
  return {
    field: "name",
    sourceConnector: "salesforce",
    sourceRecordId: "001",
    value: "Acme",
    observedAt: "2026-11-05T09:00:00.000Z",
    confidence: 0.9,
    ...overrides,
  };
}

describe("deriveProjectionInvalidationKeys", () => {
  it("derives entity, type and workspace keys for an entity-scoped change", () => {
    const keys = deriveProjectionInvalidationKeys(
      event({ canonicalId: "acct_1", entityType: "Account", workspaceId: "ws_1" })
    );
    expect(keys).toEqual([
      "projection:tenant-a:entity:acct_1",
      "projection:tenant-a:type:Account",
      "projection:tenant-a:workspace:ws_1",
    ]);
  });

  it("widens to the tenant key for rule changes", () => {
    const keys = deriveProjectionInvalidationKeys(event({ cause: "mapping" }));
    expect(keys).toContain("projection:tenant-a:tenant");
  });

  it("never returns an empty key set", () => {
    expect(deriveProjectionInvalidationKeys(event())).toEqual(["projection:tenant-a:tenant"]);
  });
});

describe("evaluateProjectionFreshness", () => {
  const now = new Date("2026-11-05T12:00:00.000Z");

  it("reports unknown when the projection was never composed", () => {
    const freshness = evaluateProjectionFreshness({
      composedAt: null,
      freshUntil: null,
      invalidations: [],
      now,
    });
    expect(freshness.state).toBe("unknown");
    expect(freshness.reason).toBe("never_composed");
    expect(freshness.asOf).toBeNull();
  });

  it("reports stale with an as-of stamp when superseded by an invalidation", () => {
    const freshness = evaluateProjectionFreshness({
      composedAt: "2026-11-05T10:00:00.000Z",
      freshUntil: null,
      invalidations: [event({ occurredAt: "2026-11-05T11:00:00.000Z", cause: "canonical-write" })],
      now,
    });
    expect(freshness.state).toBe("stale");
    expect(freshness.reason).toBe("superseded_by_invalidation");
    expect(freshness.asOf).toBe("2026-11-05T10:00:00.000Z");
    expect(freshness.invalidatedAt).toBe("2026-11-05T11:00:00.000Z");
    expect(freshness.invalidatedBy).toBe("canonical-write");
  });

  it("treats an invalidation at the exact composition instant as superseding", () => {
    const freshness = evaluateProjectionFreshness({
      composedAt: "2026-11-05T10:00:00.000Z",
      freshUntil: null,
      invalidations: [event({ occurredAt: "2026-11-05T10:00:00.000Z" })],
      now,
    });
    expect(freshness.state).toBe("stale");
  });

  it("ignores invalidations older than the composition", () => {
    const freshness = evaluateProjectionFreshness({
      composedAt: "2026-11-05T10:00:00.000Z",
      freshUntil: null,
      invalidations: [event({ occurredAt: "2026-11-05T09:00:00.000Z" })],
      now,
    });
    expect(freshness.state).toBe("fresh");
    expect(freshness.reason).toBe("current");
  });

  it("reports stale with an as-of stamp when the ttl expired", () => {
    const freshness = evaluateProjectionFreshness({
      composedAt: "2026-11-05T10:00:00.000Z",
      freshUntil: "2026-11-05T11:00:00.000Z",
      invalidations: [],
      now,
    });
    expect(freshness.state).toBe("stale");
    expect(freshness.reason).toBe("ttl_expired");
    expect(freshness.asOf).toBe("2026-11-05T10:00:00.000Z");
  });
});

describe("detectSourceConflicts", () => {
  it("surfaces a disagreement between two sources instead of picking a winner", () => {
    const conflicts = detectSourceConflicts({
      tenantId: TENANT,
      canonicalId: "acct_1",
      entityType: "Account",
      contributions: [
        contribution({ sourceConnector: "salesforce", value: "Acme" }),
        contribution({ sourceConnector: "hubspot", sourceRecordId: "9", value: "Acme Inc" }),
      ],
      detectedAt: "2026-11-05T10:00:00.000Z",
      traceId: "trace-1",
    });

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].field).toBe("name");
    expect(conflicts[0].state).toBe("open");
    expect(conflicts[0].values.map((value) => value.sourceConnector)).toEqual([
      "hubspot",
      "salesforce",
    ]);
    expect(conflicts[0].conflictId).toBe(conflictIdFor(TENANT, "acct_1", "name"));
  });

  it("does not treat agreement as a conflict", () => {
    const conflicts = detectSourceConflicts({
      tenantId: TENANT,
      canonicalId: "acct_1",
      entityType: "Account",
      contributions: [
        contribution({ sourceConnector: "salesforce", value: "Acme" }),
        contribution({ sourceConnector: "hubspot", sourceRecordId: "9", value: "Acme" }),
      ],
      detectedAt: "2026-11-05T10:00:00.000Z",
      traceId: "trace-1",
    });
    expect(conflicts).toEqual([]);
  });

  it("does not treat one source correcting itself as a conflict", () => {
    const conflicts = detectSourceConflicts({
      tenantId: TENANT,
      canonicalId: "acct_1",
      entityType: "Account",
      contributions: [
        contribution({ sourceConnector: "salesforce", value: "Acme" }),
        contribution({ sourceConnector: "salesforce", value: "Acme Corp" }),
      ],
      detectedAt: "2026-11-05T10:00:00.000Z",
      traceId: "trace-1",
    });
    expect(conflicts).toEqual([]);
  });

  it("keeps one stable conflict id across re-detection", () => {
    const first = detectSourceConflicts({
      tenantId: TENANT,
      canonicalId: "acct_1",
      entityType: "Account",
      contributions: [
        contribution({ sourceConnector: "salesforce", value: "Acme" }),
        contribution({ sourceConnector: "hubspot", sourceRecordId: "9", value: "Acme Inc" }),
      ],
      detectedAt: "2026-11-05T10:00:00.000Z",
      traceId: "trace-1",
    });
    const second = detectSourceConflicts({
      tenantId: TENANT,
      canonicalId: "acct_1",
      entityType: "Account",
      contributions: [
        contribution({ sourceConnector: "salesforce", value: "Acme" }),
        contribution({ sourceConnector: "hubspot", sourceRecordId: "9", value: "Acme Incorporated" }),
      ],
      detectedAt: "2026-11-06T10:00:00.000Z",
      traceId: "trace-2",
    });
    expect(first[0].conflictId).toBe(second[0].conflictId);
  });
});

describe("conflictsFromMappingResolutions", () => {
  it("carries only the mapping plane's source_conflict verdicts", () => {
    const conflicts = conflictsFromMappingResolutions({
      tenantId: TENANT,
      canonicalId: "acct_1",
      entityType: "Account",
      resolutions: [
        {
          canonicalField: "name",
          state: "source_conflict",
          stateReason: "consensus not reached (1/2)",
          contributions: [
            contribution({ sourceConnector: "salesforce", value: "Acme" }),
            contribution({ sourceConnector: "hubspot", sourceRecordId: "9", value: "Acme Inc" }),
          ],
        },
        {
          canonicalField: "industry",
          state: "resolved",
          stateReason: "last_wins",
          contributions: [],
        },
      ],
      detectedAt: "2026-11-05T10:00:00.000Z",
      traceId: "trace-1",
    });

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].field).toBe("name");
    expect(conflicts[0].reason).toBe("consensus not reached (1/2)");
  });
});

describe("evaluateTruthWriteAuthority", () => {
  const now = new Date("2026-11-05T12:00:00.000Z");

  it.each(["browser", "model", "agent", "host-mcp", "unknown"] as const)(
    "denies %s actors canonical write authority",
    (kind) => {
      const decision = evaluateTruthWriteAuthority(
        {
          kind,
          id: `${kind}-1`,
          grant: { id: "g1", scope: CANONICAL_WRITE_SCOPE },
        },
        now
      );
      expect(decision.allowed).toBe(false);
      expect(decision.code).toBe("ACTOR_NOT_PERMITTED");
    }
  );

  it("denies a service with no grant", () => {
    const decision = evaluateTruthWriteAuthority({ kind: "service", id: "pipeline" }, now);
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("GRANT_REQUIRED");
  });

  it("denies a grant with the wrong scope", () => {
    const decision = evaluateTruthWriteAuthority(
      { kind: "service", id: "pipeline", grant: { id: "g1", scope: "spine:read" } },
      now
    );
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("GRANT_SCOPE_MISMATCH");
  });

  it("denies an expired grant", () => {
    const decision = evaluateTruthWriteAuthority(
      {
        kind: "service",
        id: "pipeline",
        grant: { id: "g1", scope: CANONICAL_WRITE_SCOPE, expiresAt: "2026-11-05T11:00:00.000Z" },
      },
      now
    );
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("GRANT_EXPIRED");
  });

  it("allows a service holding an unexpired canonical write grant", () => {
    const decision = evaluateTruthWriteAuthority(
      {
        kind: "service",
        id: "pipeline",
        grant: { id: "g1", scope: CANONICAL_WRITE_SCOPE, expiresAt: "2026-11-05T13:00:00.000Z" },
      },
      now
    );
    expect(decision.allowed).toBe(true);
    expect(decision.code).toBeNull();
  });
});
