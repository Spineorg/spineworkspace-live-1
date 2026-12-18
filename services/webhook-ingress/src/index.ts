/**
 * Webhook Ingress Service — the inbound data path.
 *
 * Every provider request goes through one path:
 *
 *   authorize → claim → parse → hand off → record outcome
 *
 * The kernel lives in `spineworkspace-webhooks` so connector sync, host push and
 * loader batches share the same idempotency, quarantine and provenance rules.
 * This worker owns only the provider-specific parts: which provider account a
 * delivery names, how a batch is split into events, and what side effects
 * follow acceptance.
 *
 * Tenant attribution: a provider signs with one secret for every tenant, so a
 * valid signature does not say which tenant a delivery belongs to. A delivery
 * is credited only to the tenant that a CONNECTOR_STATUS mapping assigns to the
 * provider account named in the signed body. A tenant named in the URL or a
 * header is a claim: it is recorded and compared, never used for attribution.
 *
 * Ingress does not write canonical truth. It hands a normalized record to the
 * pipeline queue; the canonical Spine writer owns the schema.
 */

import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import {
  authorizeRequest,
  credentialMatches,
  executeReplay,
  planReplay,
  type IngressEnvelope,
  type IngressOutcome,
  type IngressSourceKind,
  type TenantAttribution,
} from "spineworkspace-webhooks";

import {
  createIngressRuntime,
  outcomeBody,
  type IngressEnv,
  type IngressRuntime,
} from "./ingress-runtime";
import {
  handleCanonicalSyncStatus,
  handleCanonicalSyncWebhook,
  handleSyncRunnerClaim,
  handleSyncRunnerComplete,
  processCanonicalSyncQueueMessage,
  type CanonicalSyncEnv,
  type CanonicalSyncJob,
  type RepoSyncQueue,
} from "./canonical-repo-sync";

interface Env extends IngressEnv, CanonicalSyncEnv {
  BFF: Fetcher;
  CONNECTOR: Fetcher;
  FOLDER_WATCHER?: Fetcher;
  CONNECTOR_STATUS: KVNamespace;
  WEBHOOK_LOG?: KVNamespace;
  SERVICE_SECRET?: string;
  /** Public base URL used to render provider configuration. Never a literal. */
  INGRESS_PUBLIC_BASE_URL?: string;
  HUBSPOT_WEBHOOK_SECRET?: string;
  SALESFORCE_WEBHOOK_SECRET?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_SYNC_WEBHOOK_SECRET?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  SYNC_RUNNER_URL?: string;
  SYNC_RUNNER_HMAC_SECRET?: string;
  REPO_SYNC_QUEUE?: RepoSyncQueue;
  SLACK_SIGNING_SECRET?: string;
  NANGO_WEBHOOK_SECRET?: string;
}

type AppEnv = { Bindings: Env };

const app = new Hono<AppEnv>();

app.use("*", cors());

// =============================================================================
// Shared helpers
// =============================================================================

function headersToObject(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function runtimeFor(c: Context<AppEnv>): IngressRuntime {
  return createIngressRuntime(c.env, (ref) => {
    const value = (c.env as unknown as Record<string, unknown>)[ref];
    return typeof value === "string" ? value : undefined;
  });
}

function json(c: Context<AppEnv>, body: unknown, status: number): Response {
  return c.json(body as Record<string, unknown>, status as 200);
}

/** Entity type aliases used only for the real-time broadcast payload. */
function resolveEntityTypeAlias(raw: string): string {
  const aliases: Record<string, string> = {
    contact: "person",
    lead: "person",
    user: "person",
    customer: "person",
    deal: "opportunity",
    ticket: "support_ticket",
    issue: "support_ticket",
    task: "activity",
    event: "activity",
    meeting: "activity",
    call: "activity",
    email: "activity",
    note: "activity",
    pull_request: "code_change",
    commit: "code_change",
    push: "code_change",
  };
  const lower = raw.toLowerCase().replace(/[-\s]/g, "_");
  return aliases[lower] || lower;
}

interface DeliveryEvent {
  event_type: string;
  delivery_id: string | null;
  payload: Record<string, unknown>;
  raw_body: string;
}

// =============================================================================
// Tenant attribution
// =============================================================================

/** A provider-account identifier read from a signed body, or null when absent. */
function accountId(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * A tenant named by the request URL. It is a claim, not attribution: anyone who
 * can get a provider to call a URL chooses its query string.
 */
function claimedTenantFromUrl(c: Context<AppEnv>): string | null {
  return c.req.query("tenantId") ?? c.req.query("tenant_id") ?? null;
}

interface Attribution {
  /** Set only when the attribution is verified. */
  tenant_id: string | null;
  tenant_attribution: TenantAttribution;
}

type MappingLookup = (key: string) => Promise<string | null>;

/** CONNECTOR_STATUS reads for one request, cached because a batch repeats accounts. */
function mappingLookup(c: Context<AppEnv>): MappingLookup {
  const cache = new Map<string, Promise<string | null>>();
  return (key) => {
    let pending = cache.get(key);
    if (!pending) {
      pending = c.env.CONNECTOR_STATUS.get(key);
      cache.set(key, pending);
    }
    return pending;
  };
}

/**
 * Attribute a delivery through verified provider-account mappings.
 *
 * Every mapping found must name the same tenant, and a tenant claimed by the
 * request must agree with it. Otherwise nothing is attributed and the kernel
 * quarantines the delivery: `tenant_unverified` when no mapping exists,
 * `tenant_conflict` when the evidence disagrees. A source with no mapping
 * mechanism passes no keys, so its deliveries are always unverified.
 */
async function attributeTenant(
  lookup: MappingLookup,
  mappingKeys: string[],
  claimedTenant: string | null
): Promise<Attribution> {
  const mapped: string[] = [];
  for (const key of mappingKeys) {
    const tenant = (await lookup(key))?.trim();
    if (tenant && !mapped.includes(tenant)) mapped.push(tenant);
  }
  const claimed = claimedTenant?.trim() || undefined;
  const evidence = {
    mapping_keys: mappingKeys,
    mapped_tenant_ids: mapped,
    ...(claimed ? { claimed_tenant_id: claimed } : {}),
  };

  if (mapped.length === 0) {
    return { tenant_id: null, tenant_attribution: { status: "unverified", ...evidence } };
  }
  if (mapped.length > 1 || (claimed !== undefined && claimed !== mapped[0])) {
    return { tenant_id: null, tenant_attribution: { status: "conflict", ...evidence } };
  }
  return { tenant_id: mapped[0], tenant_attribution: { status: "verified", ...evidence } };
}

interface ProviderDeliveryOptions {
  provider: string;
  source_kind: IngressSourceKind;
  /** Split a parsed body into per-event deliveries. */
  splitEvents: (parsed: unknown, c: Context<AppEnv>) => DeliveryEvent[];
  /**
   * CONNECTOR_STATUS keys that map the provider account named in one event's
   * signed body to a tenant. Read only from the body: the URL is not trusted.
   */
  accountMappingKeys: (event: DeliveryEvent, parsed: unknown) => string[];
  /** Provider-specific side effects, run only for accepted deliveries. */
  onAccepted?: (event: DeliveryEvent, tenantId: string, c: Context<AppEnv>) => Promise<void>;
}

/**
 * The single provider delivery path.
 *
 * Authorization happens once against the whole request body, because that is
 * what the provider signed. The body is then split into per-event envelopes that
 * carry the already-made decision.
 */
async function handleProviderDelivery(
  c: Context<AppEnv>,
  options: ProviderDeliveryOptions
): Promise<Response> {
  const runtime = runtimeFor(c);

  if (!runtime.available || !runtime.deps) {
    return json(
      c,
      {
        status: "unknown",
        reason_code: "store_unavailable",
        reason_detail: runtime.unavailable_reason,
      },
      503
    );
  }

  const rawBody = await c.req.text();
  const headers = headersToObject(c.req.raw.headers);
  const receivedAt = new Date().toISOString();
  const traceId = crypto.randomUUID();
  const remoteIp = c.req.header("cf-connecting-ip");
  const requestContext = { method: c.req.method, url: c.req.url, remote_ip: remoteIp };
  const lookup = mappingLookup(c);
  const claimedTenant = claimedTenantFromUrl(c);

  // The request envelope is used for authorization and for the quarantine path
  // when the body cannot be read. Nothing is attributed before the body names a
  // provider account; a tenant in the URL is recorded as a claim only.
  const unread = await attributeTenant(lookup, [], claimedTenant);
  const requestEnvelope: IngressEnvelope = {
    source_kind: options.source_kind,
    provider: options.provider,
    delivery_id: null,
    tenant_id: unread.tenant_id,
    tenant_attribution: unread.tenant_attribution,
    event_type: "request",
    raw_body: rawBody,
    headers,
    received_at: receivedAt,
    trace_id: traceId,
  };

  const authorization = await authorizeRequest(
    { envelope: requestEnvelope, method: c.req.method, url: c.req.url },
    runtime.deps
  );

  if (!authorization.authorized) {
    // Records the rejection for audit. The payload itself is never persisted.
    const outcome = await runtime.ingestEnvelope(requestEnvelope, requestContext);
    return json(c, outcomeBody(outcome), 401);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    const outcome = await runtime.ingestEnvelope(requestEnvelope, {
      ...requestContext,
      authorization,
    });
    return json(c, outcomeBody(outcome), outcome.http_status);
  }

  const events = options.splitEvents(parsed, c);

  // An empty batch carries no record to ingest. Quarantine it rather than
  // returning a success that implies something was written.
  if (events.length === 0) {
    const outcome = await runtime.ingestEnvelope(requestEnvelope, {
      ...requestContext,
      authorization,
    });
    return json(c, outcomeBody(outcome), outcome.http_status);
  }

  // Each event names its own provider account, so each is attributed on its
  // own. Every lookup finishes before anything is ingested: a mapping store
  // failure then leaves nothing half-ingested for the provider's retry.
  const attributions = await Promise.all(
    events.map((event) =>
      attributeTenant(lookup, options.accountMappingKeys(event, parsed), claimedTenant)
    )
  );

  const outcomes: IngressOutcome[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const attribution = attributions[index];
    const outcome = await runtime.ingestEnvelope(
      {
        source_kind: options.source_kind,
        provider: options.provider,
        delivery_id: event.delivery_id,
        tenant_id: attribution.tenant_id,
        tenant_attribution: attribution.tenant_attribution,
        event_type: event.event_type,
        raw_body: event.raw_body,
        headers,
        received_at: receivedAt,
        trace_id: traceId,
      },
      { ...requestContext, authorization }
    );
    outcomes.push(outcome);

    // Side effects use the tenant the kernel accepted, never the request's claim.
    if (outcome.disposition === "accepted" && outcome.tenant_id && options.onAccepted) {
      await options.onAccepted(event, outcome.tenant_id, c);
    }
  }

  const summary = runtime.summarize(outcomes);
  return json(c, outcomeBody(summary), summary.http_status);
}

// =============================================================================
// Health
// =============================================================================

app.get("/health", (c) => {
  const runtime = runtimeFor(c);
  return c.json({
    status: runtime.available ? "ok" : "degraded",
    service: "webhook-ingress",
    version: "2.0.0",
    timestamp: new Date().toISOString(),
    durable_store: runtime.available ? "bound" : "unbound",
    durable_store_detail: runtime.unavailable_reason,
  });
});

// =============================================================================
// Folder monitor (host push)
// =============================================================================

app.post("/webhooks/folder-monitor", async (c) => {
  const rawBody = await c.req.text();
  const runtime = runtimeFor(c);

  if (!runtime.available || !runtime.deps) {
    return json(
      c,
      { status: "unknown", reason_code: "store_unavailable", reason_detail: runtime.unavailable_reason },
      503
    );
  }

  const headers = headersToObject(c.req.raw.headers);
  // The shared service credential proves the caller is an internal host, not
  // which tenant it acts for, and no host-to-tenant mapping exists. The
  // x-tenant-id header is recorded as a claim and the delivery is quarantined
  // as unverified instead of being credited to the header's tenant.
  const attribution = await attributeTenant(mappingLookup(c), [], c.req.header("x-tenant-id") ?? null);
  const envelope: IngressEnvelope = {
    source_kind: "host_push",
    provider: "folder-monitor",
    delivery_id: c.req.header("x-delivery-id") ?? null,
    tenant_id: attribution.tenant_id,
    tenant_attribution: attribution.tenant_attribution,
    event_type: "folder_change",
    raw_body: rawBody,
    headers,
    received_at: new Date().toISOString(),
    trace_id: crypto.randomUUID(),
  };

  const outcome = await runtime.ingestEnvelope(envelope, {
    method: c.req.method,
    url: c.req.url,
    remote_ip: c.req.header("cf-connecting-ip"),
  });

  if (outcome.disposition === "accepted" && c.env.FOLDER_WATCHER) {
    await c.env.FOLDER_WATCHER.fetch(
      new Request("https://local/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: c.req.header("Authorization") ?? "" },
        body: rawBody,
      })
    ).catch((error) => {
      console.error("[folder-monitor] downstream forward failed", String(error));
    });
  }

  return json(c, outcomeBody(outcome), outcome.http_status);
});

// =============================================================================
// HubSpot
// =============================================================================

/**
 * Every HubSpot event names its portal and app. Both are read from the event
 * itself. An `appId` in the query string is ignored: HubSpot's v1 signature,
 * which is still accepted, covers only the body, not the URL.
 */
function hubSpotMappingKeys(event: DeliveryEvent): string[] {
  const portalId = accountId(event.payload.portalId);
  const appId = accountId(event.payload.appId);
  const keys: string[] = [];
  if (portalId) keys.push(`hubspot:portal:${portalId}:tenant`);
  if (appId) keys.push(`app:${appId}:tenant`);
  return keys;
}

app.post("/webhooks/hubspot", async (c) => {
  return handleProviderDelivery(c, {
    provider: "hubspot",
    source_kind: "webhook",
    accountMappingKeys: (event) => hubSpotMappingKeys(event),
    splitEvents: (parsed) => {
      const events = Array.isArray(parsed) ? parsed : [parsed];
      return events.map((event) => {
        const record = (event ?? {}) as Record<string, unknown>;
        return {
          event_type: String(record.eventType ?? "unknown"),
          delivery_id: record.eventId ? String(record.eventId) : null,
          payload: record,
          raw_body: JSON.stringify(record),
        };
      });
    },
    onAccepted: async (event, tenantId, c) => {
      await recordConnectorActivity(c, tenantId, "hubspot", event.event_type);
      await broadcastConnectorEvent(
        {
          tenantId,
          eventType: `hubspot.${event.event_type}`,
          entityType: resolveEntityTypeAlias(String(event.payload.objectType ?? "activity")),
          entityId: event.payload.objectId ? String(event.payload.objectId) : undefined,
          timestamp: new Date().toISOString(),
          payload: event.payload,
        },
        c.env
      );
    },
  });
});

// =============================================================================
// Salesforce
// =============================================================================

function salesforceMappingKeys(parsed: unknown): string[] {
  const event = (parsed ?? {}) as Record<string, unknown>;
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const changeHeader = (payload.ChangeEventHeader ?? payload.changeEventHeader ?? {}) as Record<
    string,
    unknown
  >;
  const nestedEvent = (event.event ?? {}) as Record<string, unknown>;
  const orgId =
    event.organization_id ||
    event.organizationId ||
    event.org_id ||
    event.orgId ||
    nestedEvent.organization_id ||
    nestedEvent.organizationId ||
    nestedEvent.org_id ||
    nestedEvent.orgId ||
    payload.organization_id ||
    payload.organizationId ||
    payload.org_id ||
    payload.orgId ||
    changeHeader.organizationId ||
    changeHeader.organization_id;

  const id = accountId(orgId);
  return id ? [`salesforce:org:${id}:tenant`] : [];
}

app.post("/webhooks/salesforce", async (c) => {
  return handleProviderDelivery(c, {
    provider: "salesforce",
    source_kind: "webhook",
    accountMappingKeys: (_event, parsed) => salesforceMappingKeys(parsed),
    splitEvents: (parsed) => {
      const event = (parsed ?? {}) as Record<string, unknown>;
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const sobject = (payload.sobject ?? {}) as Record<string, unknown>;
      const changeHeader = (payload.ChangeEventHeader ?? {}) as Record<string, unknown>;
      const deliveryId =
        (event.event as Record<string, unknown> | undefined)?.replayId ??
        changeHeader.commitNumber ??
        changeHeader.transactionKey ??
        sobject.Id;
      return [
        {
          event_type: String((event.event as Record<string, unknown> | undefined)?.type ?? "update"),
          delivery_id: deliveryId ? String(deliveryId) : null,
          payload: sobject,
          raw_body: JSON.stringify(sobject),
        },
      ];
    },
    onAccepted: async (event, tenantId, c) => {
      await recordConnectorActivity(c, tenantId, "salesforce", event.event_type);
      await broadcastConnectorEvent(
        {
          tenantId,
          eventType: `salesforce.${event.event_type}`,
          entityType: resolveEntityTypeAlias(String(event.payload.attributes ?? "activity")),
          entityId: event.payload.Id ? String(event.payload.Id) : undefined,
          timestamp: new Date().toISOString(),
          payload: event.payload,
        },
        c.env
      );
    },
  });
});

// =============================================================================
// Slack
// =============================================================================

function slackMappingKeys(parsed: unknown): string[] {
  const payload = (parsed ?? {}) as Record<string, unknown>;
  const team = (payload.team ?? {}) as Record<string, unknown>;
  const teamId = accountId(payload.team_id ?? team.id ?? payload.teamId);
  return teamId ? [`slack:workspace:${teamId}:tenant`] : [];
}

app.post("/webhooks/slack-workflow", async (c) => {
  const response = await handleProviderDelivery(c, {
    provider: "slack",
    source_kind: "webhook",
    accountMappingKeys: (_event, parsed) => slackMappingKeys(parsed),
    splitEvents: (parsed) => {
      const payload = (parsed ?? {}) as Record<string, unknown>;
      const step = (payload.workflow_step ?? {}) as Record<string, unknown>;
      const deliveryId =
        step.workflow_step_execute_id ?? payload.workflow_step_execute_id ?? payload.trigger_id;
      return [
        {
          event_type: "workflow_step",
          delivery_id: deliveryId ? String(deliveryId) : null,
          payload,
          raw_body: JSON.stringify(payload),
        },
      ];
    },
    onAccepted: async (event, tenantId, c) => {
      await broadcastConnectorEvent(
        {
          tenantId,
          eventType: "slack.workflow_step",
          entityType: "interaction_event",
          timestamp: new Date().toISOString(),
          payload: event.payload,
        },
        c.env
      );
    },
  });

  // Slack Workflow Builder expects its own output envelope.
  if (response.status === 202) {
    return c.json({ outputs: { status: { value: "queued" } } });
  }
  return response;
});

app.post("/webhooks/slack/interactivity", async (c) => {
  const rawBody = await c.req.text();
  const params = new URLSearchParams(rawBody);
  const payloadRaw = params.get("payload");
  if (!payloadRaw) {
    return json(c, { status: "quarantined", reason_code: "malformed_payload", reason_detail: "Missing payload field." }, 400);
  }

  const runtime = runtimeFor(c);
  if (!runtime.available || !runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable", reason_detail: runtime.unavailable_reason }, 503);
  }

  const headers = headersToObject(c.req.raw.headers);
  const requestContext = {
    method: c.req.method,
    url: c.req.url,
    remote_ip: c.req.header("cf-connecting-ip"),
  };

  // Slack signs the raw form body, so authorize against it before unwrapping.
  const authorization = await authorizeRequest(
    {
      envelope: {
        source_kind: "webhook",
        provider: "slack",
        delivery_id: null,
        tenant_id: null,
        event_type: "interactivity",
        raw_body: rawBody,
        headers,
        received_at: new Date().toISOString(),
        trace_id: crypto.randomUUID(),
      },
      method: c.req.method,
      url: c.req.url,
    },
    runtime.deps
  );

  if (!authorization.authorized) {
    return json(
      c,
      { status: "rejected", reason_code: authorization.reason_code, reason_detail: authorization.reason_detail },
      401
    );
  }

  const lookup = mappingLookup(c);
  const claimedTenant = claimedTenantFromUrl(c);

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(payloadRaw) as Record<string, unknown>;
  } catch {
    const unread = await attributeTenant(lookup, [], claimedTenant);
    const outcome = await runtime.ingestEnvelope(
      {
        source_kind: "webhook",
        provider: "slack",
        delivery_id: null,
        tenant_id: unread.tenant_id,
        tenant_attribution: unread.tenant_attribution,
        event_type: "interactivity",
        raw_body: payloadRaw,
        headers,
        received_at: new Date().toISOString(),
        trace_id: crypto.randomUUID(),
      },
      { ...requestContext, authorization }
    );
    return json(c, outcomeBody(outcome), outcome.http_status);
  }

  const attribution = await attributeTenant(lookup, slackMappingKeys(payload), claimedTenant);
  const container = (payload.container ?? {}) as Record<string, unknown>;
  const deliveryId = payload.trigger_id ?? container.message_ts;

  const outcome = await runtime.ingestEnvelope(
    {
      source_kind: "webhook",
      provider: "slack",
      delivery_id: deliveryId ? String(deliveryId) : null,
      tenant_id: attribution.tenant_id,
      tenant_attribution: attribution.tenant_attribution,
      event_type: "interactivity",
      raw_body: JSON.stringify(payload),
      headers,
      received_at: new Date().toISOString(),
      trace_id: crypto.randomUUID(),
    },
    { ...requestContext, authorization }
  );

  if (outcome.disposition === "accepted" && outcome.tenant_id) {
    await broadcastConnectorEvent(
      {
        tenantId: outcome.tenant_id,
        eventType: "slack.interactivity",
        entityType: "interaction_event",
        timestamp: new Date().toISOString(),
        payload,
      },
      c.env
    );
  }

  return json(c, { ...outcomeBody(outcome), response_type: "ephemeral", text: "Received" }, outcome.http_status);
});

// =============================================================================
// Stripe
// =============================================================================

function stripeMappingKeys(parsed: unknown): string[] {
  const event = (parsed ?? {}) as Record<string, unknown>;
  const data = (event.data ?? {}) as Record<string, unknown>;
  const object = (data.object ?? {}) as Record<string, unknown>;
  const customer = typeof object.customer === "string" ? accountId(object.customer) : null;
  return customer ? [`stripe:${customer}:tenant`] : [];
}

app.post("/webhooks/stripe", async (c) => {
  return handleProviderDelivery(c, {
    provider: "stripe",
    source_kind: "webhook",
    accountMappingKeys: (_event, parsed) => stripeMappingKeys(parsed),
    splitEvents: (parsed) => {
      const event = (parsed ?? {}) as Record<string, unknown>;
      const data = (event.data ?? {}) as Record<string, unknown>;
      const object = (data.object ?? {}) as Record<string, unknown>;
      return [
        {
          event_type: String(event.type ?? "unknown"),
          delivery_id: event.id ? String(event.id) : null,
          payload: object,
          raw_body: JSON.stringify(object),
        },
      ];
    },
    onAccepted: async (event, tenantId, c) => {
      await broadcastConnectorEvent(
        {
          tenantId,
          eventType: `stripe.${event.event_type}`,
          entityType: "payment",
          timestamp: new Date().toISOString(),
          payload: event.payload,
        },
        c.env
      );
    },
  });
});

// =============================================================================
// GitHub
// =============================================================================

function gitHubMappingKeys(parsed: unknown): string[] {
  const payload = (parsed ?? {}) as Record<string, unknown>;
  const installation = (payload.installation ?? {}) as Record<string, unknown>;
  const installationId = accountId(installation.id ?? payload.installation_id);
  return installationId ? [`github:installation:${installationId}:tenant`] : [];
}

app.post("/webhooks/github", async (c) => {
  return handleProviderDelivery(c, {
    provider: "github",
    source_kind: "webhook",
    accountMappingKeys: (_event, parsed) => gitHubMappingKeys(parsed),
    splitEvents: (parsed, ctx) => {
      const payload = (parsed ?? {}) as Record<string, unknown>;
      const eventType = ctx.req.header("X-GitHub-Event") ?? "push";
      return [
        {
          event_type: eventType,
          delivery_id: ctx.req.header("X-GitHub-Delivery") ?? null,
          payload,
          raw_body: JSON.stringify(payload),
        },
      ];
    },
    onAccepted: async (event, tenantId, c) => {
      await broadcastConnectorEvent(
        {
          tenantId,
          eventType: `github.${event.event_type}`,
          entityType: resolveEntityTypeAlias(
            event.payload.pull_request ? "pull_request" : event.payload.issue ? "issue" : "push"
          ),
          timestamp: new Date().toISOString(),
          payload: event.payload,
        },
        c.env
      );
    },
  });
});

// =============================================================================
// Nango (connection lifecycle)
// =============================================================================

app.post("/webhooks/nango", async (c) => {
  const rawBody = await c.req.text();
  const runtime = runtimeFor(c);

  if (!runtime.available || !runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable", reason_detail: runtime.unavailable_reason }, 503);
  }

  const headers = headersToObject(c.req.raw.headers);
  const requestContext = {
    method: c.req.method,
    url: c.req.url,
    remote_ip: c.req.header("cf-connecting-ip"),
  };

  const authorization = await authorizeRequest(
    {
      envelope: {
        source_kind: "webhook",
        provider: "nango",
        delivery_id: null,
        tenant_id: null,
        event_type: "connection",
        raw_body: rawBody,
        headers,
        received_at: new Date().toISOString(),
        trace_id: crypto.randomUUID(),
      },
      method: c.req.method,
      url: c.req.url,
    },
    runtime.deps
  );

  if (!authorization.authorized) {
    return json(
      c,
      { status: "rejected", reason_code: authorization.reason_code, reason_detail: authorization.reason_detail },
      401
    );
  }

  const lookup = mappingLookup(c);

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    const unread = await attributeTenant(lookup, [], null);
    const outcome = await runtime.ingestEnvelope(
      {
        source_kind: "webhook",
        provider: "nango",
        delivery_id: null,
        tenant_id: unread.tenant_id,
        tenant_attribution: unread.tenant_attribution,
        event_type: "connection",
        raw_body: rawBody,
        headers,
        received_at: new Date().toISOString(),
        trace_id: crypto.randomUUID(),
      },
      { ...requestContext, authorization }
    );
    return json(c, outcomeBody(outcome), outcome.http_status);
  }

  const eventType = String(payload.type ?? payload.event ?? "unknown");
  const connectionId = payload.connectionId ?? payload.connection_id;
  const provider = String(payload.provider ?? payload.providerConfigKey ?? "unknown");

  // A Nango connection id is written `{tenantId}:{provider}`, but the prefix is
  // chosen when the connection is created and proves nothing about ownership.
  // No verified connection-to-tenant mapping exists, so the prefix is recorded
  // as a claim and the delivery is quarantined as unverified. The status write
  // below runs only for a tenant the kernel accepted.
  const claimedTenant =
    typeof connectionId === "string" && connectionId.includes(":")
      ? connectionId.slice(0, connectionId.indexOf(":"))
      : null;
  const attribution = await attributeTenant(lookup, [], claimedTenant);

  const outcome = await runtime.ingestEnvelope(
    {
      source_kind: "webhook",
      provider: "nango",
      delivery_id: typeof connectionId === "string" ? `${connectionId}:${eventType}` : null,
      tenant_id: attribution.tenant_id,
      tenant_attribution: attribution.tenant_attribution,
      event_type: eventType,
      raw_body: JSON.stringify(payload),
      headers,
      received_at: new Date().toISOString(),
      trace_id: crypto.randomUUID(),
    },
    { ...requestContext, authorization }
  );

  if (outcome.disposition === "accepted" && outcome.tenant_id) {
    const statusMap: Record<string, string> = {
      "connection.created": "oauth_complete",
      "sync.success": "sync_complete",
      "sync.error": "sync_error",
      "connection.deleted": "not_connected",
    };
    await c.env.CONNECTOR_STATUS.put(
      `sync:${outcome.tenant_id}:${provider}`,
      JSON.stringify({
        provider,
        status: statusMap[eventType] ?? "syncing_delta",
        lastEvent: eventType,
        lastEventAt: new Date().toISOString(),
      }),
      { expirationTtl: 30 * 24 * 60 * 60 }
    );
  }

  return json(c, { ...outcomeBody(outcome), event: eventType, provider }, outcome.http_status);
});

// =============================================================================
// Connector activity (KV, non-authoritative)
// =============================================================================

async function recordConnectorActivity(
  c: Context<AppEnv>,
  tenantId: string,
  provider: string,
  eventType: string
): Promise<void> {
  try {
    const key = `connector:${tenantId}:${provider}`;
    const current = await c.env.CONNECTOR_STATUS.get(key);
    const status = current ? (JSON.parse(current) as Record<string, unknown>) : {};
    status.lastWebhookReceived = new Date().toISOString();
    status.webhookEvents = Number(status.webhookEvents ?? 0) + 1;
    status.lastEventType = eventType;
    if (eventType.includes("propertyChange") || eventType.includes("creation")) {
      status.needsIncrementalSync = true;
      status.pendingChanges = Number(status.pendingChanges ?? 0) + 1;
    }
    await c.env.CONNECTOR_STATUS.put(key, JSON.stringify(status), { expirationTtl: 7200 });
  } catch (error) {
    console.warn("[connector-activity] status write failed", String(error));
  }
}

async function broadcastConnectorEvent(
  event: {
    tenantId: string;
    eventType: string;
    entityType?: string;
    entityId?: string;
    timestamp: string;
    payload: unknown;
  },
  env: Env
): Promise<void> {
  try {
    const signal = {
      id: `webhook-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
      type: "connector.update",
      severity: "info" as const,
      title: `${event.eventType} from ${event.entityType ?? "unknown"}`,
      description: `Real-time update: ${event.eventType}`,
      entity_type: event.entityType,
      entity_id: event.entityId,
      data: {
        eventType: event.eventType,
        provider: event.eventType.split(".")[0],
        timestamp: event.timestamp,
        payload: event.payload,
      },
      created_at: event.timestamp,
    };

    const response = await env.BFF.fetch(
      new Request("https://local/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-tenant-id": event.tenantId },
        body: JSON.stringify(signal),
      })
    );

    if (!response.ok) {
      console.warn("[broadcast] failed", response.status);
    }
  } catch (error) {
    // A broadcast failure must not turn an accepted delivery into a failure.
    console.error("[broadcast] error", String(error));
  }
}

// =============================================================================
// Operator surface — quarantine, deliveries, replay
// =============================================================================

/** Longest replay reason accepted; it is copied onto every replayed handoff. */
const MAX_REPLAY_REASON_LENGTH = 500;

/**
 * The operator credential. The comparison is constant-time over digests, so
 * neither the secret nor its length can be learned from response timing.
 */
async function requireServiceSecret(c: Context<AppEnv>): Promise<Response | null> {
  const expected = c.env.SERVICE_SECRET;
  if (!expected) {
    return json(
      c,
      {
        status: "not_configured",
        reason_code: "store_unavailable",
        reason_detail: "SERVICE_SECRET is not configured; the operator surface is closed.",
      },
      503
    );
  }
  if (!(await credentialMatches(c.req.header("x-service-secret"), expected))) {
    return json(c, { status: "rejected", reason_code: "unauthorized_source" }, 401);
  }
  return null;
}

type ListingScope = { tenant_id: string } | { unattributed: true };

/**
 * The tenant scope of an operator listing: one tenant, or explicitly the records
 * no tenant was attributed to. A listing never spans every tenant at once.
 */
function listingScope(c: Context<AppEnv>, records: string): ListingScope | Response {
  const tenantId = c.req.query("tenantId")?.trim() || undefined;
  const unattributed = c.req.query("unattributed") === "true";
  if (tenantId && unattributed) {
    return json(c, { status: "rejected", reason_detail: "Pass tenantId or unattributed=true, not both." }, 400);
  }
  if (tenantId) return { tenant_id: tenantId };
  if (unattributed) return { unattributed: true };
  return json(
    c,
    {
      status: "rejected",
      reason_detail: `tenantId is required. Pass unattributed=true instead to list ${records} that no verified mapping attributed to a tenant.`,
    },
    400
  );
}

app.get("/admin/quarantine", async (c) => {
  const denied = await requireServiceSecret(c);
  if (denied) return denied;
  const scope = listingScope(c, "quarantined deliveries");
  if (scope instanceof Response) return scope;

  const runtime = runtimeFor(c);
  if (!runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable" }, 503);
  }
  const entries = await runtime.deps.quarantine.list({
    ...scope,
    provider: c.req.query("provider") ?? undefined,
    reason_code: c.req.query("reasonCode") ?? undefined,
    limit: Number(c.req.query("limit") ?? 50),
  });
  return c.json({ count: entries.length, entries });
});

app.post("/admin/quarantine/:id/resolve", async (c) => {
  const denied = await requireServiceSecret(c);
  if (denied) return denied;
  const runtime = runtimeFor(c);
  if (!runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable" }, 503);
  }
  const body = (await c.req.json().catch(() => ({}))) as { resolution?: string };
  const resolution = body.resolution;
  if (resolution !== "discarded" && resolution !== "reprocessed" && resolution !== "manual_fix") {
    return json(c, { status: "rejected", reason_detail: "resolution must be discarded, reprocessed or manual_fix" }, 400);
  }
  await runtime.deps.quarantine.resolve(c.req.param("id"), resolution, new Date().toISOString());
  return c.json({ status: "resolved", id: c.req.param("id"), resolution });
});

app.get("/admin/deliveries", async (c) => {
  const denied = await requireServiceSecret(c);
  if (denied) return denied;
  const scope = listingScope(c, "deliveries");
  if (scope instanceof Response) return scope;

  const runtime = runtimeFor(c);
  if (!runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable" }, 503);
  }
  const deliveries = await runtime.deps.ledger.list({
    ...scope,
    provider: c.req.query("provider") ?? undefined,
    limit: Number(c.req.query("limit") ?? 50),
  });
  return c.json({
    count: deliveries.length,
    deliveries: deliveries.map((delivery) => ({
      delivery_key: delivery.delivery_key,
      provider: delivery.provider,
      source_kind: delivery.source_kind,
      status: delivery.status,
      outcome: delivery.outcome,
      outcome_detail: delivery.outcome_detail,
      received_at: delivery.received_at,
      handoff_digest: delivery.handoff_digest,
    })),
  });
});

app.post("/admin/replay", async (c) => {
  const denied = await requireServiceSecret(c);
  if (denied) return denied;

  const body = (await c.req.json().catch(() => ({}))) as {
    tenant_id?: unknown;
    provider?: unknown;
    source_kind?: IngressSourceKind;
    checkpoint_id?: string;
    reason?: unknown;
  };

  const tenantId = typeof body.tenant_id === "string" ? body.tenant_id.trim() : "";
  const provider = typeof body.provider === "string" ? body.provider.trim() : "";
  if (!tenantId || !provider) {
    return json(c, { status: "rejected", reason_detail: "tenant_id and provider are required" }, 400);
  }

  // A replay re-sends evidence downstream, so it must say why. The reason is
  // stamped on every replayed handoff and logged with the result.
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reason) {
    return json(c, { status: "rejected", reason_detail: "reason is required: say why this replay is being run" }, 400);
  }
  if (reason.length > MAX_REPLAY_REASON_LENGTH) {
    return json(
      c,
      { status: "rejected", reason_detail: `reason must be at most ${MAX_REPLAY_REASON_LENGTH} characters` },
      400
    );
  }

  const runtime = runtimeFor(c);
  if (!runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable" }, 503);
  }

  const scope = {
    tenant_id: tenantId,
    provider,
    source_kind: body.source_kind ?? ("webhook" as IngressSourceKind),
    checkpoint_id: body.checkpoint_id,
  };

  try {
    const plan = await planReplay(runtime.deps, scope);
    const result = await executeReplay(plan, runtime.deps, { reason });
    const status = result.failed > 0 ? "partial" : "replayed";
    console.info("[ingress] operator replay", {
      ...scope,
      checkpoint_id: result.checkpoint_id,
      reason: result.reason,
      status,
      replayed: result.replayed,
      identical: result.identical,
      diverged: result.diverged,
      failed: result.failed,
    });
    return c.json({
      status,
      checkpoint_id: result.checkpoint_id,
      reason: result.reason,
      replayed: result.replayed,
      identical: result.identical,
      diverged: result.diverged,
      failed: result.failed,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const empty = message.includes("replay_window_empty");
    const mismatch = message.includes("replay_checkpoint_mismatch");
    console.warn("[ingress] operator replay not run", { ...scope, reason, error: message });
    return json(
      c,
      {
        status: empty ? "replay_window_empty" : mismatch ? "rejected" : "failed",
        reason_detail: message,
      },
      empty ? 404 : mismatch ? 409 : 500
    );
  }
});

// =============================================================================
// Provider configuration surface
// =============================================================================

/**
 * Provider registration templates. Webhook URLs carry no tenant: a delivery is
 * attributed only through the mappings in `mapping_keys`, so a tenant parameter
 * in a registered URL would be ignored.
 */
interface ProviderConfigTemplate {
  registration: (baseUrl: string) => Record<string, unknown>;
  mapping_keys: string[];
}

const PROVIDER_CONFIG_TEMPLATES: Record<string, ProviderConfigTemplate> = {
  hubspot: {
    registration: (baseUrl) => ({
      targetUrl: `${baseUrl}/webhooks/hubspot`,
      subscriptions: [
        "contact.creation",
        "contact.propertyChange",
        "deal.creation",
        "deal.propertyChange",
        "company.creation",
        "company.propertyChange",
      ],
    }),
    mapping_keys: ["hubspot:portal:{portalId}:tenant", "app:{appId}:tenant"],
  },
  stripe: {
    registration: (baseUrl) => ({
      endpoint: `${baseUrl}/webhooks/stripe`,
      events: [
        "payment_intent.succeeded",
        "payment_intent.payment_failed",
        "invoice.paid",
        "invoice.payment_failed",
        "customer.subscription.updated",
      ],
    }),
    mapping_keys: ["stripe:{customerId}:tenant"],
  },
  github: {
    registration: (baseUrl) => ({
      url: `${baseUrl}/webhooks/github`,
      events: ["push", "pull_request", "issues", "workflow_run"],
    }),
    mapping_keys: ["github:installation:{installationId}:tenant"],
  },
};

app.get("/config/:provider", async (c) => {
  // Provider configuration is an operator surface, behind the operator credential.
  const denied = await requireServiceSecret(c);
  if (denied) return denied;

  const provider = c.req.param("provider");
  const baseUrl = c.env.INGRESS_PUBLIC_BASE_URL;
  if (!baseUrl) {
    return json(
      c,
      {
        status: "not_configured",
        reason_detail: "INGRESS_PUBLIC_BASE_URL is not configured; provider URLs cannot be rendered.",
      },
      503
    );
  }

  const template = Object.hasOwn(PROVIDER_CONFIG_TEMPLATES, provider)
    ? PROVIDER_CONFIG_TEMPLATES[provider]
    : undefined;
  if (!template) {
    return json(c, { status: "not_configured", reason_detail: `No configuration template for ${provider}.` }, 404);
  }

  return c.json({
    provider,
    ...template.registration(baseUrl),
    attribution: {
      mode: "verified_account_mapping",
      mapping_keys: template.mapping_keys,
      instructions:
        "Register the URL exactly as shown. Tenant parameters in a webhook URL are ignored. " +
        "A delivery is credited to a tenant only when one of the CONNECTOR_STATUS keys in " +
        "mapping_keys, filled in from the provider account named in the signed delivery, holds " +
        "that tenant's id. A delivery from an unmapped account is quarantined as tenant_unverified; " +
        "one whose mappings disagree, or disagree with a tenant named in the request, is " +
        "quarantined as tenant_conflict.",
    },
  });
});

app.post("/webhooks/github/canonical-sync", (c) => handleCanonicalSyncWebhook(c));
app.get("/internal/sync/status", (c) => handleCanonicalSyncStatus(c));
app.post("/internal/sync/runner/claim", (c) => handleSyncRunnerClaim(c));
app.post("/internal/sync/runner/complete", (c) => handleSyncRunnerComplete(c));

export { app };

export default {
  fetch: app.fetch.bind(app),
  request: app.request.bind(app),
  async queue(batch: MessageBatch<CanonicalSyncJob>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      try {
        await processCanonicalSyncQueueMessage(msg.body, env);
        msg.ack();
      } catch {
        msg.retry();
      }
    }
  },
};
