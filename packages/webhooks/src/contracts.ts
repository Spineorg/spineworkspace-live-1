/**
 * Ingress contracts — the shared vocabulary for every inbound data path.
 *
 * One envelope shape covers host events, provider webhooks, connector sync and
 * loader batches so that idempotency, quarantine, checkpoints and provenance
 * behave identically no matter which door the data came through.
 *
 * Boundary rule: ingress produces a *handoff* for the canonical writer. It never
 * writes canonical truth itself — the Spine writer owns that schema.
 */

/** Which door the record came through. */
export type IngressSourceKind = "webhook" | "connector_sync" | "host_push" | "loader";

/**
 * The four flows that classify all traffic (ADR-2026-09-04-14).
 *   A structured records · B documents and communications ·
 *   C AI output and governed memory · D identity, tenancy, consent, connector binding.
 *
 * Flow D arms first: no A/B/C delivery is handed off for a tenant and provider
 * whose binding is not armed. The loader routes by flow; it never assigns meaning.
 */
export type IngressFlow = "A" | "B" | "C" | "D";

/**
 * What the delivery is, as declared by the source configuration.
 *
 * `outcome_event` is a provider or tool reporting that something happened after
 * a governed action. It is evidence that an effect was *claimed*, never a
 * verified outcome: closure needs re-ingestion, verification, reconciliation and
 * a governed canonical commit, none of which ingress performs.
 */
export type IngressEventClass = "evidence" | "outcome_event";

/**
 * How far a delivery has travelled toward truth. Ingress can only ever emit the
 * first two states; `verified` and `committed` belong to downstream owners.
 */
export type IngressClosureState = "evidence_captured" | "outcome_event_unverified";

/**
 * What actually happened to a delivery.
 *
 * `unknown` is a first-class outcome: the record was accepted locally but the
 * downstream handoff could not be confirmed. It is never reported as success.
 */
export type IngressDisposition =
  | "accepted"
  | "duplicate"
  | "quarantined"
  | "rejected"
  | "partial"
  | "unknown";

/** Machine-readable reason attached to a non-accepted outcome. */
export type IngressReasonCode =
  | "unauthorized_source"
  | "source_not_registered"
  | "source_disabled"
  | "signature_missing"
  | "signature_invalid"
  | "secret_unavailable"
  | "tenant_unresolved"
  | "malformed_payload"
  | "payload_not_object"
  | "handoff_unconfirmed"
  | "store_unavailable"
  | "replay_window_empty"
  | "duplicate_delivery"
  | "source_flow_unresolved"
  | "binding_not_armed"
  | "binding_unverifiable"
  | "work_link_missing"
  | "retry_exhausted"
  | "raw_capture_mismatch";

/** Provenance stamped onto a delivery that was re-driven from a checkpoint. */
export interface IngressReplayProvenance {
  checkpoint_id: string;
  replayed_at: string;
  original_trace_id?: string;
}

/** The normalized inbound unit. Everything downstream keys off this. */
export interface IngressEnvelope {
  source_kind: IngressSourceKind;
  provider: string;
  /** Provider-assigned delivery identity, when the provider supplies one. */
  delivery_id?: string | null;
  tenant_id?: string | null;
  event_type: string;
  raw_body: string;
  headers: Record<string, string>;
  received_at: string;
  trace_id: string;
  /**
   * Execution lineage. `correlation_id` groups one logical journey and defaults
   * to the trace id; `causation_id` names the event that caused this one and
   * defaults to the provider delivery id. `work_id` links the delivery to the
   * Work item it belongs to — required for an outcome event, absent for plain
   * provider evidence.
   */
  correlation_id?: string;
  causation_id?: string;
  work_id?: string | null;
  event_class?: IngressEventClass;
  /**
   * Stamped by ingress at claim time from the source descriptor and runtime
   * environment, so a replay rebuilds the handoff from what was captured rather
   * than from whatever the configuration says later.
   */
  flow?: IngressFlow;
  environment?: string;
  replay?: IngressReplayProvenance;
}

export interface IngressRequest {
  envelope: IngressEnvelope;
  method: string;
  url: string;
  remote_ip?: string;
  /**
   * Set when the caller already authorized the HTTP request.
   *
   * A provider signs the whole request body, so a batched delivery must be
   * authorized once and then split into per-event envelopes. Passing the
   * decision here keeps a single ingest path without re-verifying a signature
   * that no longer covers the per-event body.
   */
  authorization?: SourceAuthorizationDecision;
}

/** The result of one ingest attempt. Callers map `http_status` onto the wire. */
export interface IngressOutcome {
  disposition: IngressDisposition;
  delivery_key: string;
  trace_id: string;
  provider: string;
  source_kind: IngressSourceKind;
  tenant_id?: string;
  accepted: number;
  duplicates: number;
  quarantined: number;
  rejected: number;
  /** True only when the queue producer confirmed the handoff. */
  handoff_confirmed: boolean;
  reason_code?: IngressReasonCode;
  reason_detail?: string;
  http_status: number;
  replay?: IngressReplayProvenance;
}

// ─── Source authorization ───────────────────────────────────────────────────

/**
 * Signature *schemes*, not provider names. A provider is configured to use one
 * of these; the scheme itself is generic.
 */
export type IngressAuthMode =
  | "hmac_sha256"
  | "stripe_signature"
  | "slack_signature"
  | "shared_secret"
  | "none";

/** Which bytes the HMAC covers. Providers differ; the descriptor declares it. */
export type HmacSignedPayload =
  | "body"
  | "timestamp.body"
  | "method.url.body.timestamp";

export interface HmacAuthDescriptor {
  mode: "hmac_sha256";
  /** Name of the configuration binding holding the secret. Never the secret. */
  secret_ref: string;
  header: string;
  encoding: "hex" | "base64";
  signed_payload: HmacSignedPayload;
  /** Header carrying the timestamp for timestamp-bound signatures. */
  timestamp_header?: string;
  /** Prefix to strip before comparing, e.g. "sha256=" or "v0=". */
  signature_prefix?: string;
  /** Max clock skew in seconds for timestamp-bound signatures. */
  tolerance_seconds?: number;
}

/** `t=<unix>,v1=<hex>` compound header over `${t}.${body}`. */
export interface StripeSignatureAuthDescriptor {
  mode: "stripe_signature";
  secret_ref: string;
  header: string;
  tolerance_seconds?: number;
}

/** `v0=<hex>` over `v0:${timestamp}:${body}`. */
export interface SlackSignatureAuthDescriptor {
  mode: "slack_signature";
  secret_ref: string;
  header: string;
  timestamp_header: string;
  tolerance_seconds?: number;
}

export interface SharedSecretAuthDescriptor {
  mode: "shared_secret";
  secret_ref: string;
  header: string;
}

export interface NoAuthDescriptor {
  mode: "none";
  /**
   * Explicit opt-in for a trusted internal source. Honoured only outside
   * production — production always requires a verifiable credential.
   */
  allow_unauthenticated?: boolean;
}

export type IngressAuthDescriptor =
  | HmacAuthDescriptor
  | StripeSignatureAuthDescriptor
  | SlackSignatureAuthDescriptor
  | SharedSecretAuthDescriptor
  | NoAuthDescriptor;

/**
 * How one source proves it is allowed to inject records.
 * Resolved from validated configuration, never from a literal in a handler.
 *
 * `auth` is a list because a provider may accept more than one scheme during a
 * migration window (for example a legacy body-only HMAC alongside the current
 * timestamp-bound one). Any one scheme passing authorizes the delivery.
 */
export interface IngressSourceDescriptor {
  provider: string;
  source_kind: IngressSourceKind;
  enabled: boolean;
  /**
   * Which of the four flows this source belongs to. Required: a source with no
   * declared flow is refused rather than silently defaulted to structured data.
   */
  flow: IngressFlow;
  /** Defaults to plain evidence. Set `outcome_event` for execution-result feeds. */
  event_class?: IngressEventClass;
  auth: IngressAuthDescriptor | IngressAuthDescriptor[];
}

export interface SourceAuthorizationDecision {
  authorized: boolean;
  reason_code?: IngressReasonCode;
  reason_detail?: string;
  descriptor?: IngressSourceDescriptor;
}

// ─── Durable records ────────────────────────────────────────────────────────

export type DeliveryStatus =
  | "claimed"
  | "enqueued"
  | "quarantined"
  | "rejected"
  | "failed"
  /** Retries exhausted. Raw capture is retained and replayable by an operator. */
  | "dead_lettered";

/**
 * One row per delivery identity. The primary key is the delivery key, so a
 * second delivery of the same event cannot create a second record.
 */
export interface DeliveryRecord {
  delivery_key: string;
  tenant_id?: string;
  provider: string;
  source_kind: IngressSourceKind;
  delivery_id?: string;
  payload_digest: string;
  trace_id: string;
  received_at: string;
  status: DeliveryStatus;
  attempt: number;
  outcome?: IngressDisposition;
  outcome_detail?: string;
  /** Digest of the handoff produced for this delivery — replay must match it. */
  handoff_digest?: string;
  /** The envelope, retained so a checkpoint replay can re-drive it verbatim. */
  envelope?: IngressEnvelope;
  updated_at: string;
}

export interface DeliveryClaim {
  /** True when this call created the row — i.e. the delivery is new. */
  claimed: boolean;
  existing?: DeliveryRecord;
}

/** Provenance attached to anything we refuse to process but must not drop. */
export interface IngressProvenance {
  source_kind: IngressSourceKind;
  provider: string;
  delivery_id?: string;
  payload_digest?: string;
  trace_id: string;
  received_at: string;
  remote_ip?: string;
  user_agent?: string;
  content_type?: string;
  flow?: IngressFlow;
  environment?: string;
  correlation_id?: string;
  causation_id?: string;
  work_id?: string | null;
  replay?: IngressReplayProvenance;
}

export interface IngressQuarantineEntry {
  id: string;
  delivery_key?: string;
  tenant_id?: string;
  provider: string;
  source_kind: IngressSourceKind;
  reason_code: IngressReasonCode;
  reason_detail?: string;
  /** Retained verbatim so the payload is never silently lost. */
  raw_body?: string;
  headers: Record<string, string>;
  provenance: IngressProvenance;
  created_at: string;
  reviewed_at?: string;
  resolution?: "discarded" | "reprocessed" | "manual_fix";
}

export type IngressCheckpointStatus = "in_progress" | "completed" | "partial" | "failed";

export interface IngressCheckpoint {
  id: string;
  tenant_id: string;
  provider: string;
  source_kind: IngressSourceKind;
  cursor?: string;
  high_watermark?: string;
  records_ingested: number;
  records_quarantined: number;
  status: IngressCheckpointStatus;
  job_id?: string;
  started_at?: string;
  completed_at?: string;
  created_at: string;
  updated_at: string;
}

// ─── Canonical handoff ──────────────────────────────────────────────────────

/**
 * Structurally compatible with `PipelineQueueMessage` from
 * `@spineworkspace/types/pipeline-contracts`. Declared here so the ingress
 * kernel stays free of a build-time dependency on the pipeline package.
 *
 * Determinism matters: the same envelope must always produce the same handoff,
 * which is what makes a checkpoint replay reproduce the same normalized result.
 */
export interface PipelineHandoff {
  message_version: 1;
  stage: "analyze";
  source: string;
  source_type:
    | "webhook"
    | "connector_sync"
    | "host_push"
    | "loader_creamy"
    | "loader_delta"
    | "loader_full";
  tenant_id: string;
  payload: Record<string, unknown>;
  metadata: {
    trace_id: string;
    correlation_id: string;
    causation_id: string;
    /** Null for provider evidence; set for any delivery tied to a Work item. */
    work_id: string | null;
    attempt: number;
    received_at: string;
    delivery_key: string;
    payload_digest: string;
    flow: IngressFlow;
    environment: string;
    event_class: IngressEventClass;
    /**
     * Where the delivery sits on the road to truth. Ingress emits only
     * `evidence_captured` or `outcome_event_unverified`; it cannot emit a
     * verified or committed state because it does not verify or commit.
     */
    closure_state: IngressClosureState;
    /**
     * What the consumer may do with this. Always staging: the handoff is evidence
     * for normalize → triage → govern → promote, never a canonical write.
     * An outcome event re-enters as a versioned memory candidate.
     */
    intent: "staging_evidence" | "versioned_memory_candidate";
    replay?: IngressReplayProvenance;
  };
}
