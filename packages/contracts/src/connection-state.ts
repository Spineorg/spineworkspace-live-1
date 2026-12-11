/**
 * Connection State Resolver (connection-state-resolver v1).
 *
 * Derives one of ten presentation lifecycle states and eight independent readiness checks from
 * two inputs: the persisted registry facts (`SpineConnection`, five states) and observed runtime
 * evidence. It never changes or replaces the persisted states.
 *
 * This is a presentation and diagnostic contract. It is not an authorization authority: runtime
 * enforcement keeps using authoritative grants and current policy. Nothing here grants, revokes or
 * widens access, and no caller may use `lifecycle` or a readiness state to decide whether to run.
 *
 * Rules:
 * - Configuration describes intent, authorization establishes permission, evidence establishes
 *   readiness. None stands in for another.
 * - `connected` needs a successful authorized live provider operation (a probe or a real read or
 *   action). A token, binding, installation or authorization callback alone never proves it.
 * - Missing evidence is reported as missing (`unverified`, `unknown`). It is never filled in.
 * - The newest observation wins. On a timestamp tie the more conservative observation wins.
 */
import type { SpineConnection } from "./connection-registry";

/**
 * The registry facts the resolver reads. A full `SpineConnection` satisfies it, and so does a
 * redacted projection (for example the Console row) that keeps these six fields.
 */
export type ConnectionStateSubject = Pick<
  SpineConnection,
  "id" | "source" | "status" | "verification" | "lastVerifiedAt" | "updatedAt"
>;

export const CONNECTION_STATE_RESOLVER_CONTRACT = "connection-state-resolver";
export const CONNECTION_STATE_RESOLVER_VERSION = 1;

/** Ten derived lifecycle states (presentation only). */
export type ConnectionLifecycle =
  | "not_connected"
  | "awaiting_authorization"
  | "verifying"
  | "unverified"
  | "connected"
  | "syncing"
  | "active"
  | "degraded"
  | "reauthorization_required"
  | "disconnected";

export const CONNECTION_LIFECYCLE_STATES: readonly ConnectionLifecycle[] = [
  "not_connected",
  "awaiting_authorization",
  "verifying",
  "unverified",
  "connected",
  "syncing",
  "active",
  "degraded",
  "reauthorization_required",
  "disconnected",
];

export type ReadinessDimension =
  | "connection"
  | "discovery"
  | "authorization"
  | "execution"
  | "ingestion"
  | "persistence"
  | "continuity"
  | "verification";

export const READINESS_DIMENSIONS: readonly ReadinessDimension[] = [
  "connection",
  "discovery",
  "authorization",
  "execution",
  "ingestion",
  "persistence",
  "continuity",
  "verification",
];

export type ReadinessState =
  | "unknown"
  | "not_applicable"
  | "pending"
  | "running"
  | "verified"
  | "partial"
  | "blocked"
  | "failed"
  | "stale"
  | "revoked";

/** The account and resources a check applies to. References only, never credentials. */
export interface ReadinessScope {
  readonly accountRef?: string;
  readonly resources?: readonly string[];
}

export interface ReadinessCheck {
  readonly dimension: ReadinessDimension;
  readonly state: ReadinessState;
  readonly reasonCode: string;
  readonly evidenceRefs: readonly string[];
  readonly source?: string;
  readonly observedAt?: string;
  readonly verifiedAt?: string;
  readonly expiresAt?: string;
  readonly scope?: ReadinessScope;
  readonly blockingDependencies?: readonly string[];
  readonly recoveryAction?: string;
}

/** One observed runtime operation, as reported by its owner. */
export interface ObservedOperation {
  readonly outcome: "running" | "succeeded" | "failed";
  readonly observedAt: string;
  readonly evidenceRef: string;
  /** Owning service or record that reported the operation. */
  readonly source: string;
  readonly reasonCode?: string;
}

/** Owner-reported observation for one readiness dimension other than `connection`. */
export interface DimensionObservation {
  readonly state: Exclude<ReadinessState, "stale">;
  readonly reasonCode: string;
  readonly evidenceRefs: readonly string[];
  readonly source: string;
  readonly observedAt: string;
  readonly verifiedAt?: string;
  readonly expiresAt?: string;
  readonly scope?: ReadinessScope;
  readonly blockingDependencies?: readonly string[];
  readonly recoveryAction?: string;
}

/**
 * Observed runtime evidence. Every field is optional because most of it is not produced yet
 * (no dedicated probe, no durable sync state, no consent-expiry metadata). Absent means unknown.
 */
export interface ConnectionEvidence {
  /** An authorization intent whose consent flow has started and not completed. */
  readonly pendingAuthorization?: {
    readonly intentRef: string;
    readonly createdAt: string;
    readonly expiresAt?: string;
  };
  /** A dedicated connectivity probe. */
  readonly probe?: ObservedOperation;
  /** The latest authorized live provider operation (read or action). Success proves connectivity. */
  readonly providerOperation?: ObservedOperation;
  /** A synchronization operation. */
  readonly sync?: ObservedOperation;
  /** Explicit evidence that authorization expired or became invalid. */
  readonly authorizationInvalid?: {
    readonly reasonCode: string;
    readonly observedAt: string;
    readonly evidenceRef: string;
    readonly source: string;
  };
  /** An explicit authorization expiry time reported by the authorization owner. */
  readonly authorizationExpiresAt?: string;
  /** Result of the selected activation profile's required checks. */
  readonly activation?: {
    readonly profile: string;
    readonly requiredSatisfied: boolean;
    readonly evidenceRef: string;
    readonly observedAt: string;
  };
  readonly dimensions?: Partial<Record<Exclude<ReadinessDimension, "connection">, DimensionObservation>>;
}

export interface ConnectionStateInput {
  /** The persisted registry record, or null when no connection exists. */
  readonly connection: ConnectionStateSubject | null;
  readonly evidence?: ConnectionEvidence;
  /** Evaluation time (ISO 8601). Passed in so the result is deterministic. */
  readonly now: string;
  /** How long a successful observation counts as current. Default 24 hours. */
  readonly freshForMs?: number;
}

export interface ConnectionStateResolution {
  readonly contract: typeof CONNECTION_STATE_RESOLVER_CONTRACT;
  readonly contractVersion: typeof CONNECTION_STATE_RESOLVER_VERSION;
  /** Always false: this result must never be used as a grant or policy decision. */
  readonly authoritative: false;
  readonly lifecycle: ConnectionLifecycle;
  readonly reasonCode: string;
  readonly evidenceRefs: readonly string[];
  readonly readiness: readonly ReadinessCheck[];
}

const DEFAULT_FRESH_FOR_MS = 24 * 60 * 60 * 1000;

function time(value: string | undefined | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Conservative rank used to break timestamp ties: higher wins. */
const OUTCOME_RANK: Record<"succeeded" | "failed", number> = { succeeded: 0, failed: 1 };

interface Observation {
  readonly outcome: "succeeded" | "failed";
  readonly at: number;
  readonly iso: string;
  readonly evidenceRef: string;
  readonly source: string;
  readonly reasonCode: string;
}

/** Completed connectivity observations: probe, provider operation and the registry's own readback. */
function connectivityObservations(connection: ConnectionStateSubject, evidence: ConnectionEvidence): Observation[] {
  const list: Observation[] = [];
  for (const [operation, kind] of [[evidence.probe, "probe"], [evidence.providerOperation, "provider_operation"]] as const) {
    if (!operation || operation.outcome === "running") continue;
    const at = time(operation.observedAt);
    if (at === null) continue;
    list.push({
      outcome: operation.outcome,
      at,
      iso: operation.observedAt,
      evidenceRef: operation.evidenceRef,
      source: operation.source,
      reasonCode: operation.reasonCode ?? `${kind}_${operation.outcome}`,
    });
  }
  // The registry owner's readback (a completed run or check) is evidence; `runtime` and `none` are not.
  const verifiedAt = time(connection.lastVerifiedAt);
  if (connection.verification === "readback" && verifiedAt !== null && connection.lastVerifiedAt) {
    list.push({
      outcome: "succeeded",
      at: verifiedAt,
      iso: connection.lastVerifiedAt,
      evidenceRef: `registry:${connection.id}@${connection.lastVerifiedAt}`,
      source: `registry:${connection.source}`,
      reasonCode: "registry_readback",
    });
  }
  // A persisted `degraded` status is a known failure as of the record's last update.
  const updatedAt = time(connection.updatedAt);
  if (connection.status === "degraded" && updatedAt !== null) {
    list.push({
      outcome: "failed",
      at: updatedAt,
      iso: connection.updatedAt,
      evidenceRef: `registry:${connection.id}@${connection.updatedAt}`,
      source: `registry:${connection.source}`,
      reasonCode: "registry_degraded",
    });
  }
  return list;
}

function newest(observations: Observation[]): Observation | null {
  let best: Observation | null = null;
  for (const item of observations) {
    if (!best || item.at > best.at || (item.at === best.at && OUTCOME_RANK[item.outcome] > OUTCOME_RANK[best.outcome])) {
      best = item;
    }
  }
  return best;
}

interface LifecycleDecision {
  readonly lifecycle: ConnectionLifecycle;
  readonly reasonCode: string;
  readonly evidenceRefs: readonly string[];
  readonly connectionCheck: Omit<ReadinessCheck, "dimension">;
}

function decideLifecycle(input: ConnectionStateInput, now: number, freshForMs: number): LifecycleDecision {
  const evidence = input.evidence ?? {};
  const connection = input.connection;
  const pending = evidence.pendingAuthorization;
  const pendingExpired = pending ? (time(pending.expiresAt) ?? Number.POSITIVE_INFINITY) <= now : false;

  if (!connection) {
    if (pending && !pendingExpired) {
      return {
        lifecycle: "awaiting_authorization", reasonCode: "authorization_intent_pending", evidenceRefs: [pending.intentRef],
        connectionCheck: { state: "pending", reasonCode: "authorization_intent_pending", evidenceRefs: [pending.intentRef], observedAt: pending.createdAt, expiresAt: pending.expiresAt, recoveryAction: "complete_authorization" },
      };
    }
    const reasonCode = pending ? "authorization_intent_expired" : "no_connection";
    const refs = pending ? [pending.intentRef] : [];
    return {
      lifecycle: "not_connected", reasonCode, evidenceRefs: refs,
      connectionCheck: { state: "not_applicable", reasonCode, evidenceRefs: refs, recoveryAction: "connect" },
    };
  }

  const record = `registry:${connection.id}`;

  if (connection.status === "revoked" || connection.status === "disabled") {
    const reasonCode = `registry_${connection.status}`;
    return {
      lifecycle: "disconnected", reasonCode, evidenceRefs: [record],
      connectionCheck: {
        state: connection.status === "revoked" ? "revoked" : "blocked", reasonCode, evidenceRefs: [record],
        source: `registry:${connection.source}`, observedAt: connection.updatedAt, recoveryAction: "reconnect",
      },
    };
  }

  const invalid = evidence.authorizationInvalid;
  const expiresAt = time(evidence.authorizationExpiresAt);
  if (invalid || (expiresAt !== null && expiresAt <= now)) {
    const reasonCode = invalid ? invalid.reasonCode : "authorization_expired";
    const refs = invalid ? [invalid.evidenceRef] : [record];
    return {
      lifecycle: "reauthorization_required", reasonCode, evidenceRefs: refs,
      connectionCheck: {
        state: "blocked", reasonCode, evidenceRefs: refs, source: invalid?.source, observedAt: invalid?.observedAt,
        expiresAt: evidence.authorizationExpiresAt, blockingDependencies: ["authorization"], recoveryAction: "reauthorize",
      },
    };
  }

  if (connection.status === "pending" && pending && !pendingExpired) {
    return {
      lifecycle: "awaiting_authorization", reasonCode: "authorization_intent_pending", evidenceRefs: [pending.intentRef, record],
      connectionCheck: { state: "pending", reasonCode: "authorization_intent_pending", evidenceRefs: [pending.intentRef], observedAt: pending.createdAt, expiresAt: pending.expiresAt, recoveryAction: "complete_authorization" },
    };
  }

  if (evidence.probe?.outcome === "running") {
    return {
      lifecycle: "verifying", reasonCode: "probe_running", evidenceRefs: [evidence.probe.evidenceRef],
      connectionCheck: { state: "running", reasonCode: "probe_running", evidenceRefs: [evidence.probe.evidenceRef], source: evidence.probe.source, observedAt: evidence.probe.observedAt },
    };
  }

  const latest = newest(connectivityObservations(connection, evidence));

  if (latest?.outcome === "failed") {
    return {
      lifecycle: "degraded", reasonCode: latest.reasonCode, evidenceRefs: [latest.evidenceRef],
      connectionCheck: { state: "failed", reasonCode: latest.reasonCode, evidenceRefs: [latest.evidenceRef], source: latest.source, observedAt: latest.iso, recoveryAction: "investigate_failure" },
    };
  }

  if (!latest) {
    const reasonCode = connection.verification === "runtime" ? "verified_only_at_use" : "no_runtime_evidence";
    return {
      lifecycle: "unverified", reasonCode, evidenceRefs: [record],
      connectionCheck: { state: "unknown", reasonCode, evidenceRefs: [record], source: `registry:${connection.source}`, recoveryAction: "verify_connection" },
    };
  }

  if (now - latest.at > freshForMs) {
    return {
      lifecycle: "unverified", reasonCode: "evidence_stale", evidenceRefs: [latest.evidenceRef],
      connectionCheck: { state: "stale", reasonCode: "evidence_stale", evidenceRefs: [latest.evidenceRef], source: latest.source, observedAt: latest.iso, verifiedAt: latest.iso, recoveryAction: "verify_connection" },
    };
  }

  const verifiedCheck = { state: "verified" as const, reasonCode: latest.reasonCode, evidenceRefs: [latest.evidenceRef], source: latest.source, observedAt: latest.iso, verifiedAt: latest.iso };

  if (evidence.sync?.outcome === "running") {
    return { lifecycle: "syncing", reasonCode: "sync_running", evidenceRefs: [latest.evidenceRef, evidence.sync.evidenceRef], connectionCheck: verifiedCheck };
  }

  if (evidence.activation?.requiredSatisfied) {
    return {
      lifecycle: "active", reasonCode: "activation_profile_satisfied",
      evidenceRefs: [latest.evidenceRef, evidence.activation.evidenceRef], connectionCheck: verifiedCheck,
    };
  }

  return { lifecycle: "connected", reasonCode: latest.reasonCode, evidenceRefs: [latest.evidenceRef], connectionCheck: verifiedCheck };
}

function dimensionCheck(
  dimension: Exclude<ReadinessDimension, "connection">,
  decision: LifecycleDecision,
  evidence: ConnectionEvidence,
  now: number,
  freshForMs: number,
): ReadinessCheck {
  if (decision.lifecycle === "disconnected") {
    return { dimension, state: "revoked", reasonCode: "connection_disconnected", evidenceRefs: decision.evidenceRefs };
  }
  const observed = evidence.dimensions?.[dimension];
  if (dimension === "authorization" && decision.lifecycle === "reauthorization_required") {
    return { dimension, state: "blocked", reasonCode: decision.reasonCode, evidenceRefs: decision.evidenceRefs, recoveryAction: "reauthorize" };
  }
  if (!observed) {
    if (dimension === "ingestion" && evidence.sync?.outcome === "running") {
      return { dimension, state: "running", reasonCode: "sync_running", evidenceRefs: [evidence.sync.evidenceRef], source: evidence.sync.source, observedAt: evidence.sync.observedAt };
    }
    return { dimension, state: "unknown", reasonCode: "not_reported", evidenceRefs: [] };
  }
  const expired = (time(observed.expiresAt) ?? Number.POSITIVE_INFINITY) <= now;
  const verifiedAt = time(observed.verifiedAt);
  const stale = observed.state === "verified" && (expired || (verifiedAt !== null && now - verifiedAt > freshForMs));
  return {
    dimension,
    state: stale ? "stale" : observed.state,
    reasonCode: stale ? (expired ? "evidence_expired" : "evidence_stale") : observed.reasonCode,
    evidenceRefs: observed.evidenceRefs,
    source: observed.source,
    observedAt: observed.observedAt,
    verifiedAt: observed.verifiedAt,
    expiresAt: observed.expiresAt,
    scope: observed.scope,
    blockingDependencies: observed.blockingDependencies,
    recoveryAction: observed.recoveryAction,
  };
}

/** Deterministic: the same input always yields the same result. */
export function resolveConnectionState(input: ConnectionStateInput): ConnectionStateResolution {
  const now = time(input.now);
  if (now === null) throw new Error("resolveConnectionState: `now` must be an ISO 8601 timestamp");
  const freshForMs = input.freshForMs ?? DEFAULT_FRESH_FOR_MS;
  const evidence = input.evidence ?? {};
  const decision = decideLifecycle(input, now, freshForMs);
  const readiness: ReadinessCheck[] = [
    { dimension: "connection", ...decision.connectionCheck },
    ...READINESS_DIMENSIONS.filter((d): d is Exclude<ReadinessDimension, "connection"> => d !== "connection").map((d) =>
      dimensionCheck(d, decision, evidence, now, freshForMs),
    ),
  ];
  return {
    contract: CONNECTION_STATE_RESOLVER_CONTRACT,
    contractVersion: CONNECTION_STATE_RESOLVER_VERSION,
    authoritative: false,
    lifecycle: decision.lifecycle,
    reasonCode: decision.reasonCode,
    evidenceRefs: decision.evidenceRefs,
    readiness,
  };
}
