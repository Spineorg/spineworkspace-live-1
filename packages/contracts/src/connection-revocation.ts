/**
 * connection-revocation-evidence v1: what the Gateway has confirmed about removing one
 * platform-managed connection, stage by stage. Served on the Composio revoke answer
 * (`evidence`) and on the connection registry row (`SpineConnection.revocation`), from the
 * Gateway-owned `managed_connection_revocations` record, so it survives reloads.
 *
 * Three stages are kept apart because different systems confirm them:
 *  1. `spine`: Spine's execution authorization (the managed intent). It closes first, before
 *     any broker call, and never reopens automatically.
 *  2. `broker`: the Composio connected accounts (delete, then an independent readback).
 *  3. `provider`: the upstream credential. Composio's native revoke answer is
 *     Composio-reported (`broker_reported`), not independent verification; a revoke job only
 *     shows that revocation was requested. `verified` needs an independent provider readback.
 *
 * Counts and token type names only: no credentials, Composio account ids or revoke job ids.
 * Absent evidence means "not reported", never confirmation.
 */
export const CONNECTION_REVOCATION_EVIDENCE_CONTRACT = "connection-revocation-evidence";
export const CONNECTION_REVOCATION_EVIDENCE_VERSION = 1;

/** Spine execution authorization for the connection. */
export type SpineExecutionState = "enabled" | "revocation_pending" | "disabled";

/** The broker's connected accounts; `disconnected` requires a readback that found none left. */
export type BrokerAccountState = "connected" | "disconnected" | "unconfirmed";

/**
 * Upstream provider revocation. Only `verified` is independent confirmation.
 * - `requested`: no native revoke succeeded; Composio revoke jobs were started (`jobsRequested > 0`).
 * - `broker_reported`: Composio's native revoke reported every credentialed account REVOKED.
 * - `partial`: Composio reported some, not all, credentialed accounts REVOKED.
 * - `verified`: an independent provider readback confirmed revocation (`source: provider_readback`).
 * - `unsupported`: Composio reported that this toolkit has no programmatic revocation.
 * - `unconfirmed`: nothing above applies (failed, incomplete, not revokable, or no account).
 */
export type ProviderRevocationState =
  | "requested"
  | "broker_reported"
  | "verified"
  | "partial"
  | "unsupported"
  | "unconfirmed";

/** Where the provider stage's evidence comes from. */
export type ProviderEvidenceSource =
  | "composio_native_revoke"
  | "composio_revoke_job"
  | "provider_readback"
  | "none";

export interface ConnectionRevocationEvidence {
  readonly contract: typeof CONNECTION_REVOCATION_EVIDENCE_CONTRACT;
  readonly contractVersion: typeof CONNECTION_REVOCATION_EVIDENCE_VERSION;
  /** Registry identity, `managed_intent:<intentId>`. */
  readonly connectionId: string;
  readonly intentId: string;
  /** The intent version the revocation closed; evidence describes only this version. */
  readonly intentVersion: number;
  readonly revocationId: string;
  /** Correlation id of the revocation operation (not of a later read that returns this record). */
  readonly correlationId: string;
  readonly startedAt: string;
  /** Null while pending, or when a claim expired without an answer. */
  readonly completedAt: string | null;
  /** Attempts of this removal since the connection was last enabled, this one included. */
  readonly attempts: number;
  /**
   * Attempts whose work is unknown (timed out or answered invalidly). They may have deleted an
   * account without revoking it, so the whole removal cannot be `broker_reported` or `unsupported`.
   */
  readonly unaccountedAttempts: number;
  /**
   * Broker and provider counts cover the whole removal (accounts earlier attempts deleted plus
   * what this attempt saw); `broker.state`, `remaining` and the readback are this attempt's.
   */
  readonly spine: {
    readonly execution: SpineExecutionState;
    readonly changedAt: string;
  };
  readonly broker: {
    readonly name: "composio";
    readonly state: BrokerAccountState;
    readonly accountsFound: number;
    readonly accountsDeleted: number;
    /** Accounts the final readback still found; null when there was no readback. */
    readonly remaining: number | null;
    readonly verifiedBy: "readback" | "none";
    readonly verifiedAt: string | null;
  };
  readonly provider: {
    readonly state: ProviderRevocationState;
    readonly source: ProviderEvidenceSource;
    /** Accounts that could hold provider credentials. */
    readonly accountsWithCredentials: number;
    /** Accounts Composio reported REVOKED (this run, or already before it). */
    readonly reportedRevoked: number;
    readonly unsupported: number;
    readonly notRevokable: number;
    readonly failed: number;
    readonly incomplete: number;
    readonly jobsRequested: number;
    /** Token types Composio reported revoked, e.g. access_token, refresh_token. */
    readonly tokensRevoked: readonly string[];
    readonly reportedAt: string | null;
    /** Independent provider verification only. */
    readonly verifiedAt: string | null;
  };
  readonly verification: {
    /** `gateway_revoke`: on the revoke answer; `gateway_revocation_record`: read back from D1. */
    readonly source: "gateway_revoke" | "gateway_revocation_record";
    readonly at: string;
  };
}

/** Invariants a producer must hold and a consumer must check; returns the violated rule or null. */
export function revocationEvidenceViolation(evidence: ConnectionRevocationEvidence): string | null {
  const { spine, broker, provider } = evidence;
  if (!(evidence.attempts >= 1) || evidence.unaccountedAttempts > evidence.attempts) return "attempts_disagree";
  if ((provider.state === "broker_reported" || provider.state === "unsupported") && evidence.unaccountedAttempts > 0)
    return "whole_removal_not_accounted_for";
  const settled =
    provider.reportedRevoked + provider.unsupported + provider.notRevokable + provider.failed + provider.incomplete;
  if (settled !== provider.accountsWithCredentials) return "provider_counts_disagree";
  if (broker.accountsDeleted > broker.accountsFound) return "more_deleted_than_found";
  if (provider.accountsWithCredentials > broker.accountsFound) return "more_credentialed_than_found";
  if (provider.jobsRequested > broker.accountsDeleted) return "more_jobs_than_deletions";
  if (broker.state === "disconnected" && !(broker.verifiedBy === "readback" && broker.verifiedAt && broker.remaining === 0))
    return "disconnection_without_readback";
  if (broker.verifiedBy === "readback" && !broker.verifiedAt) return "readback_without_time";
  if (spine.execution === "revocation_pending" && evidence.completedAt !== null) return "pending_but_completed";
  if (evidence.completedAt !== null && spine.execution !== "disabled") return "completed_without_disabling";
  if (provider.tokensRevoked.length > 0 && provider.reportedRevoked === 0) return "tokens_without_report";
  switch (provider.state) {
    case "broker_reported":
      if (provider.source !== "composio_native_revoke") return "broker_reported_without_native_source";
      if (!(provider.accountsWithCredentials > 0 && provider.reportedRevoked === provider.accountsWithCredentials))
        return "broker_reported_without_every_account";
      break;
    case "partial":
      if (provider.source !== "composio_native_revoke") return "partial_without_native_source";
      if (!(provider.reportedRevoked > 0 && provider.reportedRevoked < provider.accountsWithCredentials))
        return "partial_without_some_reported";
      break;
    case "verified":
      if (provider.source !== "provider_readback" || !provider.verifiedAt) return "verified_without_provider_readback";
      break;
    case "requested":
      if (provider.source !== "composio_revoke_job" || provider.jobsRequested === 0 || provider.reportedRevoked > 0)
        return "requested_without_job";
      break;
    case "unsupported":
      if (!(provider.accountsWithCredentials > 0 && provider.unsupported === provider.accountsWithCredentials))
        return "unsupported_without_every_account";
      break;
    case "unconfirmed":
      break;
  }
  if (provider.state !== "verified" && provider.verifiedAt !== null) return "verification_time_without_verification";
  return null;
}
