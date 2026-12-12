/**
 * Durable revocation of a platform-managed connection intent (Composio plane).
 *
 * The authorization boundary is Spine's intent row, not the broker:
 *  1. begin   one D1 batch inserts the 'pending' revocation claim, disables the intent and moves
 *             its version. Every execution path requires `enabled = 1` at dispatch, so Spine is
 *             closed before Composio is called, and Connect, re-authorization, disable and a
 *             second revocation are refused while the claim holds.
 *  2. broker  the Connector revokes at the provider and deletes the Composio accounts.
 *  3. finish  one statement records the outcome and releases the claim together.
 * A failure, a timeout or an unconfirmed readback leaves the intent disabled: execution never
 * reopens automatically, and re-authorization stays blocked until a retry confirms removal.
 * Only counts and token type names are stored: no credentials, account ids or job ids.
 */
import {
  CONNECTION_REVOCATION_EVIDENCE_CONTRACT,
  CONNECTION_REVOCATION_EVIDENCE_VERSION,
  revocationEvidenceViolation,
  type ConnectionRevocationEvidence,
  type ProviderEvidenceSource,
  type ProviderRevocationState,
} from "@spineworkspace/contracts";
import { z } from "zod";

/** Longer than the Connector's 20-second budget: a claim never expires under a running broker call. */
export const REVOCATION_WINDOW_MS = 2 * 60_000;

export type RevocationState = "pending" | "incomplete" | "revoked";
export type RevocationFailure = "timeout" | "broker_unavailable" | "invalid_reply";

const count = z.number().int().min(0).max(10_000);
const instant = z
  .string()
  .max(40)
  .refine((value) => Number.isFinite(Date.parse(value)), "timestamp");

const outcomes = z
  .object({
    revoked: count,
    already_revoked: count,
    incomplete: count,
    unsupported: count,
    not_revokable: count,
    failed: count,
    not_applicable: count,
  })
  .strict();

/** The Connector's non-secret report of one revocation run. */
export const revocationReport = z
  .object({
    state: z.enum(["not_connected", "unconfirmed"]),
    broker: z
      .object({
        accountsFound: count,
        accountsDeleted: count,
        remaining: count.nullable(),
        verifiedAt: instant.nullable(),
      })
      .strict(),
    provider: z
      .object({
        accountsWithCredentials: count,
        outcomes,
        deletedByOutcome: outcomes,
        jobsRequested: count,
        tokensRevoked: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).max(10),
        reportedAt: instant.nullable(),
      })
      .strict(),
  })
  .strict()
  .superRefine((report, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const { broker, provider } = report;
    const credentialed =
      provider.outcomes.revoked +
      provider.outcomes.already_revoked +
      provider.outcomes.incomplete +
      provider.outcomes.unsupported +
      provider.outcomes.not_revokable +
      provider.outcomes.failed;
    if (broker.accountsDeleted > broker.accountsFound) fail("more accounts deleted than found");
    if (credentialed !== provider.accountsWithCredentials) fail("outcomes disagree with credentialed accounts");
    if (credentialed + provider.outcomes.not_applicable > broker.accountsFound) fail("more outcomes than accounts");
    if (provider.jobsRequested > broker.accountsDeleted) fail("more revoke jobs than deletions");
    const deleted = Object.entries(provider.deletedByOutcome) as [keyof typeof provider.outcomes, number][];
    if (deleted.some(([key, value]) => value > provider.outcomes[key])) fail("more deleted than counted");
    if (deleted.reduce((sum, [, value]) => sum + value, 0) !== broker.accountsDeleted) fail("deletions disagree");
    // Disconnected needs a readback that found nothing left; anything else is unconfirmed.
    if ((report.state === "not_connected") !== (broker.remaining === 0 && broker.verifiedAt !== null))
      fail("state disagrees with the readback");
    if ((provider.outcomes.revoked > 0) !== (provider.reportedAt !== null)) fail("report time without a report");
    if (provider.outcomes.revoked > 0 && provider.tokensRevoked.length === 0) fail("revoked without tokens");
    if (provider.outcomes.revoked === 0 && provider.tokensRevoked.length > 0) fail("tokens without a revoke");
  });
export type RevocationReport = z.infer<typeof revocationReport>;

export type Outcomes = RevocationReport["provider"]["outcomes"];
const NO_OUTCOMES: Outcomes = {
  revoked: 0,
  already_revoked: 0,
  incomplete: 0,
  unsupported: 0,
  not_revokable: 0,
  failed: 0,
  not_applicable: 0,
};
const addOutcomes = (a: Outcomes, b: Outcomes): Outcomes =>
  Object.fromEntries(
    Object.keys(NO_OUTCOMES).map((key) => [key, a[key as keyof Outcomes] + b[key as keyof Outcomes]])
  ) as Outcomes;

/**
 * Earlier attempts of the same removal (since the intent was last enabled). Accounts they deleted
 * are gone from Composio and a retry cannot see them again, so their outcomes are carried here;
 * an attempt whose work is unknown (timeout, invalid reply) is counted as unaccounted.
 */
export interface PriorAttempts {
  attempts: number;
  unaccounted: number;
  deletedByOutcome: Outcomes;
  jobsRequested: number;
  tokensRevoked: string[];
  reportedAt: string | null;
}
const NO_PRIOR: PriorAttempts = {
  attempts: 0,
  unaccounted: 0,
  deletedByOutcome: NO_OUTCOMES,
  jobsRequested: 0,
  tokensRevoked: [],
  reportedAt: null,
};
const sum = (outcomes: Outcomes) => Object.values(outcomes).reduce((total, value) => total + value, 0);
const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b);

/** What is stored for one revocation: the report, or why there is none, and what came before. */
export interface RevocationRecord {
  correlationId: string;
  report: RevocationReport | null;
  failure: RevocationFailure | null;
  prior?: PriorAttempts | null;
}

/** An attempt without a report whose Connector may still have done work. */
const unknownWork = (record: RevocationRecord, stillPending: boolean) =>
  record.report === null && (stillPending || record.failure !== "broker_unavailable");

/** Folds one finished (or abandoned) attempt into the removal's prior attempts. */
export function foldPrior(row: RevocationRow): PriorAttempts {
  const record = parseRecord(row);
  const prior = { ...NO_PRIOR, ...record.prior };
  const provider = record.report?.provider;
  return {
    attempts: prior.attempts + 1,
    unaccounted: prior.unaccounted + (unknownWork(record, row.state === "pending") ? 1 : 0),
    deletedByOutcome: provider ? addOutcomes(prior.deletedByOutcome, provider.deletedByOutcome) : prior.deletedByOutcome,
    jobsRequested: prior.jobsRequested + (provider?.jobsRequested ?? 0),
    tokensRevoked: [...new Set([...prior.tokensRevoked, ...(provider?.tokensRevoked ?? [])])].sort(),
    reportedAt: later(prior.reportedAt, provider?.reportedAt ?? null),
  };
}

/**
 * The whole removal's provider outcomes: accounts earlier attempts deleted plus everything this
 * attempt saw. No account is counted twice: an account is either deleted (and never seen again)
 * or still present (and counted by the next attempt).
 */
export function lifecycle(record: RevocationRecord, stillPending: boolean) {
  const prior = { ...NO_PRIOR, ...record.prior };
  const report = record.report;
  const outcomes = addOutcomes(prior.deletedByOutcome, report?.provider.outcomes ?? NO_OUTCOMES);
  const deletedBefore = sum(prior.deletedByOutcome);
  return {
    attempts: prior.attempts + 1,
    unaccountedAttempts: prior.unaccounted + (unknownWork(record, stillPending) ? 1 : 0),
    // Accounts deleted earlier never reappear; everything else is in this attempt's counts.
    accountsFound: deletedBefore + (report?.broker.accountsFound ?? 0),
    accountsDeleted: deletedBefore + (report?.broker.accountsDeleted ?? 0),
    jobsRequested: prior.jobsRequested + (report?.provider.jobsRequested ?? 0),
    tokensRevoked: [...new Set([...prior.tokensRevoked, ...(report?.provider.tokensRevoked ?? [])])].sort(),
    reportedAt: later(prior.reportedAt, report?.provider.reportedAt ?? null),
    outcomes,
    accountsWithCredentials:
      outcomes.revoked +
      outcomes.already_revoked +
      outcomes.incomplete +
      outcomes.unsupported +
      outcomes.not_revokable +
      outcomes.failed,
    reportedRevoked: outcomes.revoked + outcomes.already_revoked,
  };
}

export interface RevocationRow {
  id: string;
  intent_id: string;
  intent_version: number;
  state: RevocationState;
  report: string;
  started_at: string;
  expires_at: string;
  completed_at: string | null;
  updated_at: string;
}

export function parseRecord(row: Pick<RevocationRow, "report">): RevocationRecord {
  const value = JSON.parse(row.report) as RevocationRecord;
  const report = value.report === null ? null : revocationReport.parse(value.report);
  return {
    correlationId: String(value.correlationId),
    report,
    failure: value.failure ?? null,
    prior: value.prior ?? null,
  };
}

/** A pending claim whose window ran out never completed: it reads as incomplete. */
export function effectiveState(row: Pick<RevocationRow, "state" | "expires_at">, now = Date.now()): RevocationState {
  return row.state === "pending" && Date.parse(row.expires_at) <= now ? "incomplete" : row.state;
}

/**
 * SQL guard for writes that would enable or re-authorize an intent: no revocation is running,
 * and the intent's current version is not an unfinished revocation.
 */
export const NO_OPEN_REVOCATION = `NOT EXISTS (SELECT 1 FROM managed_connection_revocations r
  WHERE r.intent_id = managed_connection_intents.id
    AND (r.state = 'pending' OR (r.state = 'incomplete' AND r.intent_version = managed_connection_intents.version)))`;

/** The revocation that describes this intent version, if any. */
export async function currentRevocation(
  db: Pick<D1Database, "prepare">,
  intent: { id: string; version: number }
): Promise<RevocationRow | null> {
  return db
    .prepare(
      `SELECT * FROM managed_connection_revocations WHERE intent_id = ?
       AND (state = 'pending' OR intent_version = ?) ORDER BY started_at DESC, id DESC LIMIT 1`
    )
    .bind(intent.id, intent.version)
    .first<RevocationRow>();
}

export interface RevocationOwner {
  intentId: string;
  tenantId: string;
  workspaceId: string;
  actorId: string;
  environment: string;
  providerKey: string;
  version: number;
}

/**
 * Atomically claims the revocation, disables the intent and moves its version. Returns the
 * disabled intent and the claim, or why it was refused. `authority` is the SQL predicate that
 * the owner is still a current member (evaluated against managed_connection_intents).
 */
export async function beginRevocation<Intent>(
  db: Pick<D1Database, "prepare" | "batch">,
  owner: RevocationOwner,
  authority: string,
  correlationId: string,
  now = Date.now()
): Promise<
  | { intent: Intent; revocationId: string; expiresAt: string; prior: PriorAttempts | null }
  | { refused: "revocation_in_progress" | "connection_intent_changed" }
> {
  const at = new Date(now).toISOString(),
    expiresAt = new Date(now + REVOCATION_WINDOW_MS).toISOString(),
    revocationId = crypto.randomUUID();
  // The previous attempt of this removal, if any, is the record for the version being closed.
  const previous = await db
    .prepare("SELECT * FROM managed_connection_revocations WHERE intent_id = ? AND intent_version = ?")
    .bind(owner.intentId, owner.version)
    .first<RevocationRow>();
  const prior = previous ? foldPrior(previous) : null;
  // A stale claim keeps its own correlation id and prior attempts; only its outcome is unknown.
  const stale: RevocationRecord =
    previous?.state === "pending"
      ? { ...parseRecord(previous), report: null, failure: "timeout" }
      : { correlationId, report: null, failure: "timeout", prior: null };
  const pending: RevocationRecord = { correlationId, report: null, failure: null, prior };
  const results = await db.batch([
    // A claim whose window ran out never completed (its Worker stopped or timed out).
    db
      .prepare(
        `UPDATE managed_connection_revocations SET state = 'incomplete', report = ?, updated_at = ?
         WHERE intent_id = ? AND state = 'pending' AND expires_at <= ?`
      )
      .bind(JSON.stringify(stale), at, owner.intentId, at),
    db
      .prepare(
        `INSERT INTO managed_connection_revocations
         (id, intent_id, intent_version, tenant_id, workspace_id, owner_actor_id, state, report, started_at, expires_at, updated_at)
         SELECT ?, id, version + 1, tenant_id, workspace_id, owner_actor_id, 'pending', ?, ?, ?, ?
         FROM managed_connection_intents
         WHERE id = ? AND tenant_id = ? AND workspace_id = ? AND owner_actor_id = ? AND environment = ? AND provider_key = ?
           AND version = ? AND ${authority}
           AND NOT EXISTS (SELECT 1 FROM managed_connection_revocations r WHERE r.intent_id = managed_connection_intents.id AND r.state = 'pending')`
      )
      .bind(
        revocationId,
        JSON.stringify(pending),
        at,
        expiresAt,
        at,
        owner.intentId,
        owner.tenantId,
        owner.workspaceId,
        owner.actorId,
        owner.environment,
        owner.providerKey,
        owner.version
      ),
    // Closes execution in the same transaction that took the claim.
    db
      .prepare(
        `UPDATE managed_connection_intents SET enabled = 0, version = version + 1, updated_at = ?
         WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM managed_connection_revocations WHERE id = ? AND state = 'pending')
         RETURNING *`
      )
      .bind(at, owner.intentId, owner.version, revocationId),
  ]);
  const intent = (results[2]?.results as Intent[] | undefined)?.[0];
  if (intent) return { intent, revocationId, expiresAt, prior };
  const running = await db
    .prepare("SELECT 1 AS running FROM managed_connection_revocations WHERE intent_id = ? AND state = 'pending' AND expires_at > ?")
    .bind(owner.intentId, at)
    .first();
  return { refused: running ? "revocation_in_progress" : "connection_intent_changed" };
}

/** Records the outcome and releases the claim in one write. False when the claim was lost. */
export async function finishRevocation(
  db: Pick<D1Database, "prepare">,
  revocationId: string,
  state: Exclude<RevocationState, "pending">,
  record: RevocationRecord,
  now = Date.now()
): Promise<RevocationRow | null> {
  const at = new Date(now).toISOString();
  return db
    .prepare(
      `UPDATE managed_connection_revocations SET state = ?, report = ?, completed_at = ?, expires_at = ?, updated_at = ?
       WHERE id = ? AND state = 'pending' RETURNING *`
    )
    .bind(state, JSON.stringify(record), at, at, at, revocationId)
    .first<RevocationRow>();
}

/** The non-secret record the Gateway returns for one revocation. */
export function revocationView(row: RevocationRow, now = Date.now()) {
  const record = parseRecord(row);
  return {
    id: row.id,
    state: effectiveState(row, now),
    intentVersion: row.intent_version,
    correlationId: record.correlationId,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    report: record.report,
    failure: record.failure ?? (effectiveState(row, now) === "incomplete" && row.state === "pending" ? "timeout" : null),
    // The whole removal across retries: what earlier attempts deleted counts too.
    lifecycle: lifecycle(record, row.state === "pending"),
  };
}

/**
 * connection-revocation-evidence v1 for one stored revocation (see packages/contracts). The
 * provider stage keeps Composio's own report apart from independent verification: a native
 * REVOKED answer is `broker_reported`, a revoke job is `requested`, and `verified` is never
 * produced here because no independent provider readback exists yet. Returns null (and the
 * caller reports nothing) if the mapping would break the contract's invariants.
 */
export function revocationEvidence(
  row: RevocationRow,
  source: "gateway_revoke" | "gateway_revocation_record",
  now = Date.now()
): ConnectionRevocationEvidence | null {
  let record: RevocationRecord;
  try {
    record = parseRecord(row);
  } catch {
    // An unreadable stored record is not evidence; the registry still lists the connection.
    return null;
  }
  const state = effectiveState(row, now);
  const report = record.report;
  // Provider and broker counts cover the whole removal, so a retry never forgets an account an
  // earlier attempt deleted without a revocation report, nor an attempt whose work is unknown.
  const whole = lifecycle(record, row.state === "pending");
  const credentialed = whole.accountsWithCredentials;
  const reported = whole.reportedRevoked;
  const unsupported = whole.outcomes.unsupported;
  const accounted = whole.unaccountedAttempts === 0;
  let provider: ProviderRevocationState = "unconfirmed",
    providerSource: ProviderEvidenceSource = "none";
  if (accounted && credentialed > 0 && reported === credentialed) {
    provider = "broker_reported";
    providerSource = "composio_native_revoke";
  } else if (reported > 0 && reported < credentialed) {
    provider = "partial";
    providerSource = "composio_native_revoke";
  } else if (accounted && credentialed > 0 && unsupported === credentialed) {
    provider = "unsupported";
    providerSource = "composio_native_revoke";
  } else if (reported === 0 && whole.jobsRequested > 0) {
    provider = "requested";
    providerSource = "composio_revoke_job";
  }
  const disconnected = report?.state === "not_connected";
  const evidence: ConnectionRevocationEvidence = {
    contract: CONNECTION_REVOCATION_EVIDENCE_CONTRACT,
    contractVersion: CONNECTION_REVOCATION_EVIDENCE_VERSION,
    connectionId: `managed_intent:${row.intent_id}`,
    intentId: row.intent_id,
    intentVersion: row.intent_version,
    revocationId: row.id,
    correlationId: record.correlationId,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    attempts: whole.attempts,
    unaccountedAttempts: whole.unaccountedAttempts,
    spine: { execution: state === "pending" ? "revocation_pending" : "disabled", changedAt: row.started_at },
    broker: {
      name: "composio",
      state: disconnected ? "disconnected" : "unconfirmed",
      accountsFound: whole.accountsFound,
      accountsDeleted: whole.accountsDeleted,
      remaining: report ? report.broker.remaining : null,
      verifiedBy: report?.broker.verifiedAt ? "readback" : "none",
      verifiedAt: report?.broker.verifiedAt ?? null,
    },
    provider: {
      state: provider,
      source: providerSource,
      accountsWithCredentials: credentialed,
      reportedRevoked: reported,
      unsupported,
      notRevokable: whole.outcomes.not_revokable,
      failed: whole.outcomes.failed,
      incomplete: whole.outcomes.incomplete,
      jobsRequested: whole.jobsRequested,
      tokensRevoked: whole.tokensRevoked,
      reportedAt: whole.reportedAt,
      verifiedAt: null,
    },
    verification: { source, at: row.updated_at },
  };
  return revocationEvidenceViolation(evidence) === null ? evidence : null;
}
