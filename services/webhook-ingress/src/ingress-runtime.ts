/**
 * Ingress runtime — binds the shared ingress kernel to this worker's bindings.
 *
 * Everything provider-specific lives in configuration, not in a handler:
 *   - which sources exist and how each proves itself  → INGRESS_SOURCE_REGISTRY
 *   - where the secret lives                          → the descriptor's secret_ref
 *   - where delivery state is durable                 → the INGRESS_DB binding
 *
 * If the durable store is missing the runtime refuses to accept deliveries. It
 * does not fall back to "no dedupe" — that would silently turn every retry into
 * a second record.
 */

import {
  DEFAULT_MAX_ATTEMPTS,
  createD1CheckpointStore,
  createD1DeliveryLedger,
  createD1Quarantine,
  ingest,
  summarizeOutcomes,
  type BindingDecision,
  type BindingQuery,
  type IngressDeps,
  type IngressEnvelope,
  type IngressFlow,
  type IngressOutcome,
  type D1Like,
  type IngressSourceDescriptor,
  type IngressSourceKind,
  type PipelineHandoff,
  type SourceAuthorizationDecision,
} from "spineworkspace-webhooks";

const INGRESS_FLOWS: readonly IngressFlow[] = ["A", "B", "C", "D"];

/**
 * The Flow D owner's decision port: is this tenant and provider armed?
 *
 * Ingress asks and never decides. The managed-connection / One Access owner
 * answers. Bind it as a service binding that exposes this one method.
 */
export interface BindingAuthority {
  resolveBinding(query: BindingQuery): Promise<BindingDecision>;
}

export interface IngressEnv {
  /** Durable delivery ledger, quarantine and checkpoints. */
  INGRESS_DB?: D1Like;
  /** JSON array of source descriptors. Overrides the built-in registry. */
  INGRESS_SOURCE_REGISTRY?: string;
  /** Flow D gate. Absent means nothing is armed, so A/B/C deliveries are quarantined. */
  BINDING_AUTHORITY?: BindingAuthority;
  /** Failed attempts before dead-letter. Falls back to the kernel policy default. */
  INGRESS_MAX_ATTEMPTS?: string;
  PIPELINE_QUEUE: { send(message: PipelineHandoff): Promise<void> };
  ENVIRONMENT?: string;
}

/** Reads a configured binding by name. Returns undefined when it is not set. */
export type SecretLookup = (ref: string) => string | undefined;

/**
 * Default registry.
 *
 * The `secret_ref` values are the existing configuration binding names — audit
 * anchors, not new literals. A source whose binding is absent is rejected, which
 * is the point: an unset secret must not mean "open door".
 */
const DEFAULT_SOURCE_REGISTRY: IngressSourceDescriptor[] = [
  {
    provider: "hubspot",
    source_kind: "webhook",
    enabled: true,
    flow: "A",
    auth: [
      {
        mode: "hmac_sha256",
        secret_ref: "HUBSPOT_WEBHOOK_SECRET",
        header: "x-hubspot-signature-v3",
        encoding: "base64",
        signed_payload: "method.url.body.timestamp",
        timestamp_header: "x-hubspot-request-timestamp",
        tolerance_seconds: 300,
      },
      {
        mode: "hmac_sha256",
        secret_ref: "HUBSPOT_WEBHOOK_SECRET",
        header: "x-hubspot-signature",
        encoding: "hex",
        signed_payload: "body",
      },
    ],
  },
  {
    provider: "stripe",
    source_kind: "webhook",
    enabled: true,
    flow: "A",
    auth: {
      mode: "stripe_signature",
      secret_ref: "STRIPE_WEBHOOK_SECRET",
      header: "stripe-signature",
      tolerance_seconds: 300,
    },
  },
  {
    provider: "github",
    source_kind: "webhook",
    enabled: true,
    flow: "A",
    auth: {
      mode: "hmac_sha256",
      secret_ref: "GITHUB_WEBHOOK_SECRET",
      header: "x-hub-signature-256",
      encoding: "hex",
      signed_payload: "body",
      signature_prefix: "sha256=",
    },
  },
  {
    provider: "slack",
    source_kind: "webhook",
    enabled: true,
    flow: "B",
    auth: {
      mode: "slack_signature",
      secret_ref: "SLACK_SIGNING_SECRET",
      header: "x-slack-signature",
      timestamp_header: "x-slack-request-timestamp",
      tolerance_seconds: 300,
    },
  },
  {
    provider: "salesforce",
    source_kind: "webhook",
    enabled: true,
    flow: "A",
    auth: {
      mode: "hmac_sha256",
      secret_ref: "SALESFORCE_WEBHOOK_SECRET",
      header: "x-salesforce-signature",
      encoding: "hex",
      signed_payload: "body",
    },
  },
  {
    provider: "nango",
    source_kind: "webhook",
    enabled: true,
    flow: "D",
    auth: {
      mode: "hmac_sha256",
      secret_ref: "NANGO_WEBHOOK_SECRET",
      header: "x-nango-signature",
      encoding: "hex",
      signed_payload: "body",
    },
  },
  {
    provider: "folder-monitor",
    source_kind: "host_push",
    enabled: true,
    flow: "B",
    auth: {
      mode: "shared_secret",
      secret_ref: "SERVICE_SECRET",
      header: "authorization",
    },
  },
];

function parseRegistry(raw: string | undefined): IngressSourceDescriptor[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const descriptors: IngressSourceDescriptor[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const candidate = entry as Partial<IngressSourceDescriptor>;
      if (typeof candidate.provider !== "string" || !candidate.auth) continue;
      // A source with no valid flow is left unregistered, not guessed into Flow A.
      if (!candidate.flow || !INGRESS_FLOWS.includes(candidate.flow)) continue;
      descriptors.push({
        provider: candidate.provider,
        source_kind: (candidate.source_kind ?? "webhook") as IngressSourceKind,
        enabled: candidate.enabled !== false,
        flow: candidate.flow,
        event_class: candidate.event_class,
        auth: candidate.auth,
      });
    }
    return descriptors;
  } catch {
    return null;
  }
}

function parseMaxAttempts(raw: string | undefined): number {
  const value = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_MAX_ATTEMPTS;
}

export interface IngressRuntime {
  /** False when the durable store is unavailable — callers must not accept. */
  available: boolean;
  unavailable_reason?: string;
  deps: IngressDeps | null;
  ingestEnvelope(
    envelope: IngressEnvelope,
    request: {
      method: string;
      url: string;
      remote_ip?: string;
      authorization?: SourceAuthorizationDecision;
    }
  ): Promise<IngressOutcome>;
  summarize(outcomes: IngressOutcome[]): IngressOutcome;
}

export function createIngressRuntime(
  env: IngressEnv,
  lookupSecret: SecretLookup
): IngressRuntime {
  const registry = parseRegistry(env.INGRESS_SOURCE_REGISTRY) ?? DEFAULT_SOURCE_REGISTRY;
  const byKey = new Map<string, IngressSourceDescriptor>();
  for (const descriptor of registry) {
    byKey.set(`${descriptor.source_kind}:${descriptor.provider}`, descriptor);
  }

  const db = env.INGRESS_DB;
  const available = Boolean(db);

  const deps: IngressDeps | null = db
    ? {
        ledger: createD1DeliveryLedger(db),
        quarantine: createD1Quarantine(db),
        checkpoints: createD1CheckpointStore(db),
        resolveSource: (provider, sourceKind) =>
          byKey.get(`${sourceKind}:${provider}`) ?? byKey.get(`webhook:${provider}`),
        resolveSecret: async (ref) => {
          const value = lookupSecret(ref);
          return value && value.length > 0 ? value : undefined;
        },
        resolveBinding: async (query) => {
          if (!env.BINDING_AUTHORITY) {
            return {
              armed: false,
              reason: "No connector binding authority is configured for this deployment.",
            };
          }
          return env.BINDING_AUTHORITY.resolveBinding(query);
        },
        enqueue: async (handoff) => {
          await env.PIPELINE_QUEUE.send(handoff);
        },
        maxAttempts: parseMaxAttempts(env.INGRESS_MAX_ATTEMPTS),
        environment: env.ENVIRONMENT ?? "unknown",
      }
    : null;

  return {
    available,
    unavailable_reason: available
      ? undefined
      : "INGRESS_DB is not bound; delivery state cannot be made durable.",
    deps,
    async ingestEnvelope(envelope, request) {
      if (!deps) {
        return {
          disposition: "unknown",
          delivery_key: "",
          trace_id: envelope.trace_id,
          provider: envelope.provider,
          source_kind: envelope.source_kind,
          tenant_id: envelope.tenant_id ?? undefined,
          accepted: 0,
          duplicates: 0,
          quarantined: 0,
          rejected: 0,
          handoff_confirmed: false,
          reason_code: "store_unavailable",
          reason_detail: "INGRESS_DB is not bound; refusing to accept without durable dedupe.",
          http_status: 503,
        };
      }
      return ingest({ envelope, ...request }, deps);
    },
    summarize: summarizeOutcomes,
  };
}

/** Wire shape for an ingress outcome. Never reports success for an unconfirmed handoff. */
export function outcomeBody(outcome: IngressOutcome): Record<string, unknown> {
  return {
    status: outcome.disposition,
    delivery_key: outcome.delivery_key || undefined,
    trace_id: outcome.trace_id,
    provider: outcome.provider,
    source_kind: outcome.source_kind,
    tenant_id: outcome.tenant_id,
    accepted: outcome.accepted,
    duplicates: outcome.duplicates,
    quarantined: outcome.quarantined,
    rejected: outcome.rejected,
    handoff_confirmed: outcome.handoff_confirmed,
    reason_code: outcome.reason_code,
    reason_detail: outcome.reason_detail,
    replay: outcome.replay,
  };
}
