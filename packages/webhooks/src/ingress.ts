/**
 * The ingress orchestrator — the Loader acquisition boundary.
 *
 * One function, one order of operations, for every inbound path:
 *
 *   authorize → stamp → claim → parse → gate → hand off → record outcome
 *
 * This is capture, not meaning. Ingress authenticates the source, keeps the raw
 * capture immutable, binds tenant and environment, assigns the delivery key and
 * lineage ids, and counts retries toward a dead letter. It does not classify
 * what the data means, decide what is true, or write canonical state: the
 * handoff is evidence for normalize → triage → govern → promote.
 *
 * Each step is deliberately fail-closed. A source that cannot prove itself is
 * rejected before anything is persisted. A payload that cannot be read, or a
 * source with no armed binding, is quarantined with provenance rather than
 * dropped. A handoff that cannot be confirmed is reported as `unknown`, never as
 * success — and after enough failed attempts it is dead-lettered, retained and
 * replayable by an operator.
 */

import type {
  DeliveryRecord,
  IngressEnvelope,
  IngressFlow,
  IngressOutcome,
  IngressProvenance,
  IngressQuarantineEntry,
  IngressReasonCode,
  IngressRequest,
  IngressSourceDescriptor,
  IngressSourceKind,
  PipelineHandoff,
  SourceAuthorizationDecision,
} from "./contracts";
import { deriveDeliveryKey, digestPayload, sha256Hex } from "./delivery-key";
import type { DeliveryLedger } from "./idempotency-ledger";
import type { QuarantineSink } from "./quarantine";
import type { CheckpointStore } from "./checkpoint";
import { authorizeSource } from "./source-authorization";

/** Result of asking the Flow D owner whether a source is armed for a tenant. */
export interface BindingDecision {
  armed: boolean;
  /** Why it is not armed — retained on the quarantine entry. */
  reason?: string;
}

export interface BindingQuery {
  tenant_id: string;
  provider: string;
  flow: IngressFlow;
  environment: string;
}

export interface IngressDeps {
  ledger: DeliveryLedger;
  quarantine: QuarantineSink;
  checkpoints: CheckpointStore;
  /** Resolve the configured descriptor for a source. Absent means "not registered". */
  resolveSource: (
    provider: string,
    sourceKind: IngressSourceKind
  ) => IngressSourceDescriptor | undefined;
  /** Resolve a secret by configuration reference. Never a literal. */
  resolveSecret: (ref: string) => Promise<string | undefined>;
  /**
   * Flow D gate. Identity, tenancy, consent and connector binding arm first, so
   * no A/B/C delivery is handed off for a tenant and provider that is not armed.
   * Ingress asks; the binding owner decides. A throw means "could not verify" and
   * is treated as a retryable failure, never as armed.
   */
  resolveBinding: (query: BindingQuery) => Promise<BindingDecision>;
  /** Hand the evidence to the staging queue. Throws on failure. */
  enqueue: (handoff: PipelineHandoff) => Promise<void>;
  /** Failed attempts allowed before a delivery is dead-lettered. From configuration. */
  maxAttempts: number;
  environment: string;
  now?: () => string;
  newId?: () => string;
}

/** Policy fallback used only by callers with no configured value. */
export const DEFAULT_MAX_ATTEMPTS = 5;

const SOURCE_TYPE_BY_KIND: Record<IngressSourceKind, PipelineHandoff["source_type"]> = {
  webhook: "webhook",
  connector_sync: "connector_sync",
  host_push: "host_push",
  loader: "loader_delta",
};

/**
 * Build the staging handoff.
 *
 * Deterministic by construction: it reads only the stamped envelope and the
 * parsed body, so re-driving the same envelope reproduces the same message byte
 * for byte. That is the property a checkpoint replay relies on. Nothing here
 * reads a clock, a random source or live configuration; retry counts live in the
 * ledger, so `attempt` is always 0.
 */
export function buildHandoff(
  envelope: IngressEnvelope,
  parsed: Record<string, unknown>,
  deliveryKey: string,
  payloadDigest: string
): PipelineHandoff {
  if (!envelope.flow || !envelope.environment) {
    throw new Error(
      "Envelope was captured without a flow or environment stamp; it cannot be re-driven."
    );
  }
  const eventClass = envelope.event_class ?? "evidence";
  const isOutcome = eventClass === "outcome_event";

  return {
    message_version: 1,
    stage: "analyze",
    source: envelope.provider,
    source_type: SOURCE_TYPE_BY_KIND[envelope.source_kind],
    tenant_id: String(envelope.tenant_id ?? ""),
    payload: {
      ...parsed,
      _webhook_event_type: envelope.event_type,
    },
    metadata: {
      trace_id: envelope.trace_id,
      correlation_id: envelope.correlation_id ?? envelope.trace_id,
      causation_id: envelope.causation_id ?? envelope.delivery_id ?? deliveryKey,
      work_id: envelope.work_id ?? null,
      attempt: 0,
      received_at: envelope.received_at,
      delivery_key: deliveryKey,
      payload_digest: payloadDigest,
      flow: envelope.flow,
      environment: envelope.environment,
      event_class: eventClass,
      closure_state: isOutcome ? "outcome_event_unverified" : "evidence_captured",
      intent: isOutcome ? "versioned_memory_candidate" : "staging_evidence",
      ...(envelope.replay ? { replay: envelope.replay } : {}),
    },
  };
}

export async function digestHandoff(handoff: PipelineHandoff): Promise<string> {
  return sha256Hex(JSON.stringify(handoff));
}

function baseOutcome(
  envelope: IngressEnvelope,
  deliveryKey: string
): Omit<IngressOutcome, "disposition" | "http_status"> {
  return {
    delivery_key: deliveryKey,
    trace_id: envelope.trace_id,
    provider: envelope.provider,
    source_kind: envelope.source_kind,
    tenant_id: envelope.tenant_id ?? undefined,
    accepted: 0,
    duplicates: 0,
    quarantined: 0,
    rejected: 0,
    handoff_confirmed: false,
    ...(envelope.replay ? { replay: envelope.replay } : {}),
  };
}

/**
 * Authorize an HTTP request once, before it is split into per-event envelopes.
 * A provider signs the whole body, so this is the only place the signature can
 * be checked for a batched delivery.
 */
export async function authorizeRequest(
  request: { envelope: IngressEnvelope; method: string; url: string },
  deps: IngressDeps
): Promise<SourceAuthorizationDecision> {
  return authorizeSource({
    descriptor: deps.resolveSource(request.envelope.provider, request.envelope.source_kind),
    raw_body: request.envelope.raw_body,
    headers: request.envelope.headers,
    method: request.method,
    url: request.url,
    environment: deps.environment,
    resolveSecret: deps.resolveSecret,
  });
}

/**
 * The tenant a delivery may be credited to.
 *
 * Without an attribution verdict the caller vouches for `tenant_id` itself (a
 * connector sync or loader job already running inside one tenant's scope). With
 * a verdict, only a tenant verified by a provider-account mapping counts. An
 * unverified or conflicting claim is dropped here, before it can reach the
 * delivery key, the ledger, a quarantine entry or a handoff.
 */
function attributedTenant(envelope: IngressEnvelope): string | null {
  const tenant = envelope.tenant_id?.trim() || null;
  const attribution = envelope.tenant_attribution;
  if (!attribution) return tenant;
  if (attribution.status !== "verified" || tenant === null) return null;
  const [mapped, ...others] = attribution.mapped_tenant_ids;
  return others.length === 0 && mapped === tenant ? tenant : null;
}

export async function ingest(
  request: IngressRequest,
  deps: IngressDeps
): Promise<IngressOutcome> {
  // Attribution comes first: the delivery key and everything persisted under it
  // carry only a verified tenant.
  const captured: IngressEnvelope = {
    ...request.envelope,
    tenant_id: attributedTenant(request.envelope),
  };
  const now = deps.now ?? (() => new Date().toISOString());
  const newId = deps.newId ?? (() => crypto.randomUUID());

  const payloadDigest = await digestPayload(captured.raw_body);
  const deliveryKey = deriveDeliveryKey({
    source_kind: captured.source_kind,
    provider: captured.provider,
    tenant_id: captured.tenant_id,
    delivery_id: captured.delivery_id,
    payload_digest: payloadDigest,
  });

  // 1. Authorize. Nothing is persisted for an unauthorized source except the
  //    audit row — the payload itself is never stored.
  const decision = request.authorization ?? (await authorizeRequest(request, deps));

  if (!decision.authorized) {
    const rejectedBase = baseOutcome(captured, deliveryKey);
    try {
      await deps.ledger.claim({
        delivery_key: deliveryKey,
        tenant_id: captured.tenant_id ?? undefined,
        provider: captured.provider,
        source_kind: captured.source_kind,
        delivery_id: captured.delivery_id ?? undefined,
        payload_digest: payloadDigest,
        trace_id: captured.trace_id,
        received_at: captured.received_at,
        status: "rejected",
        attempt: 0,
        outcome: "rejected",
        outcome_detail: decision.reason_code,
        updated_at: now(),
      });
    } catch (error) {
      console.error("[ingress] rejection audit write failed", {
        delivery_key: deliveryKey,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return {
      ...rejectedBase,
      disposition: "rejected",
      rejected: 1,
      reason_code: decision.reason_code,
      reason_detail: decision.reason_detail,
      http_status: 401,
    };
  }

  // 2. Stamp. Flow, environment and lineage ids are fixed at capture time from
  //    the source configuration, so a replay rebuilds from what was captured.
  const descriptor =
    decision.descriptor ?? deps.resolveSource(captured.provider, captured.source_kind);
  const envelope: IngressEnvelope = {
    ...captured,
    flow: captured.flow ?? descriptor?.flow,
    environment: captured.environment ?? deps.environment,
    event_class: captured.event_class ?? descriptor?.event_class ?? "evidence",
    correlation_id: captured.correlation_id ?? captured.trace_id,
    causation_id: captured.causation_id ?? captured.delivery_id ?? deliveryKey,
    work_id: captured.work_id ?? null,
  };
  const base = baseOutcome(envelope, deliveryKey);

  // A capture made in one environment is never re-driven into another. This is
  // what stops production data being replayed into a development queue.
  if (envelope.environment !== deps.environment) {
    return {
      ...base,
      disposition: "rejected",
      rejected: 1,
      reason_code: "unauthorized_source",
      reason_detail: `Capture belongs to environment "${envelope.environment}", not "${deps.environment}".`,
      http_status: 409,
    };
  }

  const provenance: IngressProvenance = {
    source_kind: envelope.source_kind,
    provider: envelope.provider,
    delivery_id: envelope.delivery_id ?? undefined,
    payload_digest: payloadDigest,
    trace_id: envelope.trace_id,
    received_at: envelope.received_at,
    remote_ip: request.remote_ip,
    user_agent: envelope.headers["user-agent"],
    content_type: envelope.headers["content-type"],
    flow: envelope.flow,
    environment: envelope.environment,
    correlation_id: envelope.correlation_id,
    causation_id: envelope.causation_id,
    work_id: envelope.work_id,
    ...(envelope.tenant_attribution ? { tenant_attribution: envelope.tenant_attribution } : {}),
    ...(envelope.replay ? { replay: envelope.replay } : {}),
  };

  const quarantine = async (
    reasonCode: IngressQuarantineEntry["reason_code"],
    reasonDetail: string
  ): Promise<void> => {
    try {
      await deps.quarantine.record({
        id: newId(),
        delivery_key: deliveryKey,
        tenant_id: envelope.tenant_id ?? undefined,
        provider: envelope.provider,
        source_kind: envelope.source_kind,
        reason_code: reasonCode,
        reason_detail: reasonDetail,
        raw_body: envelope.raw_body,
        headers: envelope.headers,
        provenance,
        created_at: now(),
      });
    } catch (error) {
      console.error("[ingress] quarantine write failed", {
        delivery_key: deliveryKey,
        reason_code: reasonCode,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const quarantined = async (
    reasonCode: IngressReasonCode,
    detail: string,
    httpStatus: number
  ): Promise<IngressOutcome> => {
    await quarantine(reasonCode, detail);
    await deps.ledger.complete(deliveryKey, {
      status: "quarantined",
      outcome: "quarantined",
      outcome_detail: detail,
      updated_at: now(),
    });
    return {
      ...base,
      disposition: "quarantined",
      quarantined: 1,
      reason_code: reasonCode,
      reason_detail: detail,
      http_status: httpStatus,
    };
  };

  // 3. Claim. A single atomic insert decides who owns this delivery. A delivery
  //    that failed earlier may be re-claimed — by exactly one caller — and keeps
  //    its attempt count so retries can run out.
  const record: DeliveryRecord = {
    delivery_key: deliveryKey,
    tenant_id: envelope.tenant_id ?? undefined,
    provider: envelope.provider,
    source_kind: envelope.source_kind,
    delivery_id: envelope.delivery_id ?? undefined,
    payload_digest: payloadDigest,
    trace_id: envelope.trace_id,
    received_at: envelope.received_at,
    status: "claimed",
    attempt: 0,
    envelope,
    updated_at: now(),
  };

  let priorAttempts = 0;
  const claim = await deps.ledger.claim(record);
  if (!claim.claimed) {
    const existing = claim.existing;
    const reclaimed =
      existing?.status === "failed" && (await deps.ledger.reclaim(deliveryKey, now()));

    if (!reclaimed) {
      const deadLettered = existing?.status === "dead_lettered";
      const wasQuarantined = deadLettered || existing?.outcome === "quarantined";
      return {
        ...base,
        disposition: wasQuarantined ? "quarantined" : "duplicate",
        duplicates: wasQuarantined ? 0 : 1,
        quarantined: wasQuarantined ? 1 : 0,
        handoff_confirmed: existing?.status === "enqueued",
        reason_code: deadLettered
          ? "retry_exhausted"
          : wasQuarantined
            ? "malformed_payload"
            : "duplicate_delivery",
        reason_detail: wasQuarantined
          ? existing?.outcome_detail
          : "This delivery was already ingested; no second record was created.",
        http_status: 200,
      };
    }
    priorAttempts = existing?.attempt ?? 0;
  }

  /**
   * A failure we could not classify as bad data: the queue or the binding owner
   * was unreachable. The delivery stays claimable until attempts run out, then it
   * is dead-lettered — retained verbatim, replayable by an operator, and no
   * longer retried by the provider.
   */
  const failAttempt = async (
    reasonCode: IngressReasonCode,
    detail: string
  ): Promise<IngressOutcome> => {
    const attempt = priorAttempts + 1;
    if (attempt >= deps.maxAttempts) {
      await quarantine("retry_exhausted", `${reasonCode}: ${detail}`);
      await deps.ledger.complete(deliveryKey, {
        status: "dead_lettered",
        outcome: "quarantined",
        outcome_detail: `${reasonCode}: ${detail}`,
        attempt,
        updated_at: now(),
      });
      console.error("[ingress] dead-lettered", {
        delivery_key: deliveryKey,
        provider: envelope.provider,
        attempts: attempt,
      });
      return {
        ...base,
        disposition: "quarantined",
        quarantined: 1,
        reason_code: "retry_exhausted",
        reason_detail: `${reasonCode}: ${detail}`,
        http_status: 202,
      };
    }
    await deps.ledger.complete(deliveryKey, {
      status: "failed",
      outcome: "unknown",
      outcome_detail: `${reasonCode}: ${detail}`,
      attempt,
      updated_at: now(),
    });
    return {
      ...base,
      disposition: "unknown",
      reason_code: reasonCode,
      reason_detail: detail,
      http_status: 503,
    };
  };

  // 4. Parse. A body we cannot read is retained, not discarded.
  let parsed: unknown;
  try {
    parsed = JSON.parse(envelope.raw_body);
  } catch (error) {
    return quarantined(
      "malformed_payload",
      error instanceof Error ? error.message : "unparseable body",
      400
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return quarantined("payload_not_object", "Payload must be a JSON object.", 400);
  }

  // 5. Scope. An unattributable record cannot be written to anyone's Spine, and a
  //    source with no declared flow is not silently treated as structured data.
  //    A tenant named only by the request URL or a header is not attribution: a
  //    provider signs with one secret for every tenant, so the claim is unproven.
  const attribution = envelope.tenant_attribution;
  if (attribution?.status === "conflict") {
    return quarantined(
      "tenant_conflict",
      "The tenant named by the request disagrees with the tenant mapped to the provider account, or the account's mappings disagree. Nothing was attributed.",
      422
    );
  }
  if (attribution && !envelope.tenant_id) {
    return quarantined(
      "tenant_unverified",
      "No verified provider-account mapping attributes this delivery to a tenant. A tenant named by the request URL or headers is not accepted as proof.",
      422
    );
  }
  if (!envelope.tenant_id) {
    return quarantined("tenant_unresolved", "No tenant could be resolved for this delivery.", 422);
  }
  if (!envelope.flow) {
    return quarantined(
      "source_flow_unresolved",
      "The source descriptor declares no flow (A, B, C or D).",
      422
    );
  }

  // 6. Work link. An outcome event reports an effect of governed work; without
  //    the Work id it cannot re-enter as a memory candidate, so it is kept aside.
  if ((envelope.event_class ?? "evidence") === "outcome_event" && !envelope.work_id) {
    return quarantined(
      "work_link_missing",
      "An outcome event must carry the work_id it reports on.",
      422
    );
  }

  // 7. Flow D gate. Binding arms before data. Flow D deliveries are the binding
  //    facts themselves, so they are not gated on a binding that does not exist yet.
  if (envelope.flow !== "D") {
    let binding;
    try {
      binding = await deps.resolveBinding({
        tenant_id: envelope.tenant_id,
        provider: envelope.provider,
        flow: envelope.flow,
        environment: envelope.environment ?? deps.environment,
      });
    } catch (error) {
      return failAttempt(
        "binding_unverifiable",
        error instanceof Error ? error.message : "binding lookup failed"
      );
    }
    if (!binding.armed) {
      return quarantined(
        "binding_not_armed",
        binding.reason ?? "No armed connector binding for this tenant and provider.",
        422
      );
    }
  }

  // 8. Hand off. If the queue does not confirm, the caller is told the truth and
  //    the attempt is counted.
  const handoff = buildHandoff(
    envelope,
    parsed as Record<string, unknown>,
    deliveryKey,
    payloadDigest
  );
  const handoffDigest = await digestHandoff(handoff);

  try {
    await deps.enqueue(handoff);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "enqueue failed";
    console.error("[ingress] handoff unconfirmed", {
      delivery_key: deliveryKey,
      provider: envelope.provider,
      error: detail,
    });
    return failAttempt("handoff_unconfirmed", detail);
  }

  await deps.ledger.complete(deliveryKey, {
    status: "enqueued",
    outcome: "accepted",
    handoff_digest: handoffDigest,
    attempt: priorAttempts,
    updated_at: now(),
  });

  return {
    ...base,
    disposition: "accepted",
    accepted: 1,
    handoff_confirmed: true,
    http_status: 202,
  };
}

/**
 * Fold per-event outcomes into one response for a batched provider delivery.
 * A batch where some events were quarantined is `partial`, not `accepted`.
 */
export function summarizeOutcomes(outcomes: IngressOutcome[]): IngressOutcome {
  if (outcomes.length === 0) {
    throw new Error("summarizeOutcomes requires at least one outcome");
  }
  if (outcomes.length === 1) return outcomes[0];

  const first = outcomes[0];
  const accepted = outcomes.filter((o) => o.disposition === "accepted").length;
  const duplicates = outcomes.filter((o) => o.disposition === "duplicate").length;
  const quarantined = outcomes.filter((o) => o.disposition === "quarantined").length;
  const rejected = outcomes.filter((o) => o.disposition === "rejected").length;
  const unknown = outcomes.filter((o) => o.disposition === "unknown").length;

  let disposition: IngressOutcome["disposition"];
  if (rejected === outcomes.length) disposition = "rejected";
  else if (unknown > 0) disposition = "unknown";
  else if (accepted === outcomes.length) disposition = "accepted";
  else if (duplicates === outcomes.length) disposition = "duplicate";
  else if (accepted === 0 && quarantined === outcomes.length) disposition = "quarantined";
  else disposition = "partial";

  const httpStatus =
    disposition === "rejected"
      ? 401
      : disposition === "unknown"
        ? 503
        : disposition === "quarantined"
          ? 400
          : 202;

  return {
    ...first,
    disposition,
    accepted,
    duplicates,
    quarantined,
    rejected,
    handoff_confirmed: outcomes.every((o) => o.handoff_confirmed),
    reason_code: outcomes.find((o) => o.reason_code)?.reason_code,
    reason_detail: outcomes.find((o) => o.reason_detail)?.reason_detail,
    http_status: httpStatus,
  };
}
