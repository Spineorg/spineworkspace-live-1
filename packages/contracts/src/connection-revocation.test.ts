import { describe, expect, it } from "vitest";
import { revocationEvidenceViolation, type ConnectionRevocationEvidence } from "./connection-revocation";

type Overrides = {
  spine?: Partial<ConnectionRevocationEvidence["spine"]>;
  broker?: Partial<ConnectionRevocationEvidence["broker"]>;
  provider?: Partial<ConnectionRevocationEvidence["provider"]>;
  completedAt?: string | null;
  attempts?: number;
  unaccountedAttempts?: number;
};

/** What #840 can prove today: closed, disconnected by readback, Composio-reported provider revocation. */
function evidence(overrides: Overrides = {}): ConnectionRevocationEvidence {
  return {
    contract: "connection-revocation-evidence",
    contractVersion: 1,
    connectionId: "managed_intent:intent-1",
    intentId: "intent-1",
    intentVersion: 4,
    revocationId: "rev-1",
    correlationId: "corr-1",
    startedAt: "2026-11-23T06:00:00.000Z",
    completedAt: overrides.completedAt === undefined ? "2026-11-23T06:00:02.000Z" : overrides.completedAt,
    attempts: overrides.attempts ?? 1,
    unaccountedAttempts: overrides.unaccountedAttempts ?? 0,
    spine: { execution: "disabled", changedAt: "2026-11-23T06:00:00.000Z", ...overrides.spine },
    broker: {
      name: "composio",
      state: "disconnected",
      accountsFound: 2,
      accountsDeleted: 2,
      remaining: 0,
      verifiedBy: "readback",
      verifiedAt: "2026-11-23T06:00:02.000Z",
      ...overrides.broker,
    },
    provider: {
      state: "broker_reported",
      source: "composio_native_revoke",
      accountsWithCredentials: 2,
      reportedRevoked: 2,
      unsupported: 0,
      notRevokable: 0,
      failed: 0,
      incomplete: 0,
      jobsRequested: 2,
      tokensRevoked: ["access_token", "refresh_token"],
      reportedAt: "2026-11-23T06:00:01.000Z",
      verifiedAt: null,
      ...overrides.provider,
    },
    verification: { source: "gateway_revocation_record", at: "2026-11-23T06:00:02.000Z" },
  };
}

const none = { reportedRevoked: 0, tokensRevoked: [], reportedAt: null };

describe("connection-revocation-evidence v1 invariants", () => {
  it("accepts every stage the Gateway can record", () => {
    expect(revocationEvidenceViolation(evidence())).toBeNull();
    // Removing access from Spine: closed, nothing confirmed yet.
    expect(
      revocationEvidenceViolation(
        evidence({
          completedAt: null,
          spine: { execution: "revocation_pending" },
          broker: { state: "unconfirmed", accountsFound: 0, accountsDeleted: 0, remaining: null, verifiedBy: "none", verifiedAt: null },
          provider: { ...none, state: "unconfirmed", source: "none", accountsWithCredentials: 0, jobsRequested: 0 },
        })
      )
    ).toBeNull();
    expect(revocationEvidenceViolation(evidence({ provider: { state: "partial", reportedRevoked: 1, failed: 1 } }))).toBeNull();
    expect(
      revocationEvidenceViolation(evidence({ provider: { ...none, state: "requested", source: "composio_revoke_job", failed: 2 } }))
    ).toBeNull();
    expect(revocationEvidenceViolation(evidence({ provider: { ...none, state: "unsupported", unsupported: 2 } }))).toBeNull();
    expect(
      revocationEvidenceViolation(evidence({ provider: { ...none, state: "unconfirmed", source: "none", incomplete: 2, jobsRequested: 0 } }))
    ).toBeNull();
    expect(
      revocationEvidenceViolation(
        evidence({ provider: { state: "verified", source: "provider_readback", verifiedAt: "2026-11-23T07:00:00.000Z" } })
      )
    ).toBeNull();
  });

  it.each([
    [{ provider: { reportedRevoked: 1 } }, "provider_counts_disagree"],
    [{ broker: { accountsDeleted: 3 } }, "more_deleted_than_found"],
    [{ provider: { jobsRequested: 3 } }, "more_jobs_than_deletions"],
    [{ broker: { remaining: 1 } }, "disconnection_without_readback"],
    [{ broker: { verifiedBy: "none" as const, verifiedAt: null } }, "disconnection_without_readback"],
    [{ completedAt: "2026-11-23T06:00:02.000Z", spine: { execution: "revocation_pending" as const } }, "pending_but_completed"],
    [{ spine: { execution: "enabled" as const } }, "completed_without_disabling"],
    [{ provider: { ...none, state: "unconfirmed" as const, failed: 2, tokensRevoked: ["access_token"] } }, "tokens_without_report"],
    [{ provider: { source: "composio_revoke_job" as const } }, "broker_reported_without_native_source"],
    [{ provider: { state: "broker_reported" as const, reportedRevoked: 1, failed: 1 } }, "broker_reported_without_every_account"],
    [{ provider: { state: "partial" as const } }, "partial_without_some_reported"],
    // A Composio-reported revocation is not independent verification.
    [{ provider: { state: "verified" as const } }, "verified_without_provider_readback"],
    [{ provider: { ...none, state: "requested" as const, source: "composio_revoke_job" as const, failed: 2, jobsRequested: 0 } }, "requested_without_job"],
    [{ provider: { ...none, state: "unsupported" as const, unsupported: 1, failed: 1 } }, "unsupported_without_every_account"],
    [{ provider: { verifiedAt: "2026-11-23T07:00:00.000Z" } }, "verification_time_without_verification"],
    [{ attempts: 1, unaccountedAttempts: 2 }, "attempts_disagree"],
    // An attempt whose work is unknown may have deleted an account without revoking it.
    [{ attempts: 2, unaccountedAttempts: 1 }, "whole_removal_not_accounted_for"],
    [{ attempts: 2, unaccountedAttempts: 1, provider: { ...none, state: "unsupported" as const, unsupported: 2 } }, "whole_removal_not_accounted_for"],
  ] as const)("rejects evidence that claims more than it proves (%#: %s)", (overrides, rule) => {
    expect(revocationEvidenceViolation(evidence(overrides as Overrides))).toBe(rule);
  });
});
