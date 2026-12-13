/**
 * Webhook Ingress Service — the inbound data path.
 *
 * Every provider request goes through one path:
 *
 *   authorize → claim → parse → hand off → record outcome
 *
 * The kernel lives in `spineworkspace-webhooks` so connector sync, host push and
 * loader batches share the same idempotency, quarantine and provenance rules.
 * This worker owns only the provider-specific parts: how a tenant is resolved,
 * how a batch is split into events, and what side effects follow acceptance.
 *
 * Ingress does not write canonical truth. It hands a normalized record to the
 * pipeline queue; the canonical Spine writer owns the schema.
 */

import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import {
  authorizeRequest,
  executeReplay,
  planReplay,
  type IngressEnvelope,
  type IngressOutcome,
  type IngressSourceKind,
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

interface ProviderDeliveryOptions {
  provider: string;
  source_kind: IngressSourceKind;
  /** Resolve the tenant from the parsed body. Returning null quarantines the record. */
  resolveTenant: (parsed: unknown, c: Context<AppEnv>) => Promise<string | null>;
  /** Split a parsed body into per-event deliveries. */
  splitEvents: (parsed: unknown, c: Context<AppEnv>) => DeliveryEvent[];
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

  // The request envelope is used for authorization and for the quarantine path
  // when the body cannot be parsed. Tenant attribution comes from the registered
  // webhook URL, which is the only signal available before parsing.
  const requestEnvelope: IngressEnvelope = {
    source_kind: options.source_kind,
    provider: options.provider,
    delivery_id: null,
    tenant_id: c.req.query("tenantId") ?? c.req.query("tenant_id") ?? null,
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

  const tenantId = await options.resolveTenant(parsed, c);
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

  const outcomes: IngressOutcome[] = [];
  for (const event of events) {
    const outcome = await runtime.ingestEnvelope(
      {
        source_kind: options.source_kind,
        provider: options.provider,
        delivery_id: event.delivery_id,
        tenant_id: tenantId,
        event_type: event.event_type,
        raw_body: event.raw_body,
        headers,
        received_at: receivedAt,
        trace_id: traceId,
      },
      { ...requestContext, authorization }
    );
    outcomes.push(outcome);

    if (outcome.disposition === "accepted" && tenantId && options.onAccepted) {
      await options.onAccepted(event, tenantId, c);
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
  const envelope: IngressEnvelope = {
    source_kind: "host_push",
    provider: "folder-monitor",
    delivery_id: c.req.header("x-delivery-id") ?? null,
    tenant_id: c.req.header("x-tenant-id") ?? null,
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

async function resolveHubSpotTenant(
  parsed: unknown,
  c: Context<AppEnv>
): Promise<string | null> {
  const events = Array.isArray(parsed) ? parsed : [parsed];
  const first = events[0] as Record<string, unknown> | undefined;
  const portalId = first?.portalId;
  if (portalId) {
    const mapped = await c.env.CONNECTOR_STATUS.get(`hubspot:portal:${String(portalId)}:tenant`);
    if (mapped) return mapped;
  }
  const appId = c.req.query("appId");
  if (appId) {
    const mapped = await c.env.CONNECTOR_STATUS.get(`app:${appId}:tenant`);
    if (mapped) return mapped;
  }
  return c.req.query("tenantId") ?? c.req.query("tenant_id") ?? null;
}

app.post("/webhooks/hubspot", async (c) => {
  return handleProviderDelivery(c, {
    provider: "hubspot",
    source_kind: "webhook",
    resolveTenant: resolveHubSpotTenant,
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

async function resolveSalesforceTenant(
  parsed: unknown,
  c: Context<AppEnv>
): Promise<string | null> {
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

  if (orgId) {
    const mapped = await c.env.CONNECTOR_STATUS.get(`salesforce:org:${String(orgId)}:tenant`);
    if (mapped) return mapped;
  }
  return c.req.query("tenantId") ?? c.req.query("tenant_id") ?? null;
}

app.post("/webhooks/salesforce", async (c) => {
  return handleProviderDelivery(c, {
    provider: "salesforce",
    source_kind: "webhook",
    resolveTenant: resolveSalesforceTenant,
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

async function resolveSlackTenant(parsed: unknown, c: Context<AppEnv>): Promise<string | null> {
  const payload = (parsed ?? {}) as Record<string, unknown>;
  const team = (payload.team ?? {}) as Record<string, unknown>;
  const teamId = String(payload.team_id ?? team.id ?? payload.teamId ?? "");
  if (teamId) {
    const mapped = await c.env.CONNECTOR_STATUS.get(`slack:workspace:${teamId}:tenant`);
    if (mapped) return mapped;
  }
  return c.req.query("tenantId") ?? c.req.query("tenant_id") ?? null;
}

app.post("/webhooks/slack-workflow", async (c) => {
  const response = await handleProviderDelivery(c, {
    provider: "slack",
    source_kind: "webhook",
    resolveTenant: resolveSlackTenant,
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

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(payloadRaw) as Record<string, unknown>;
  } catch {
    const outcome = await runtime.ingestEnvelope(
      {
        source_kind: "webhook",
        provider: "slack",
        delivery_id: null,
        tenant_id: null,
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

  const tenantId = await resolveSlackTenant(payload, c);
  const container = (payload.container ?? {}) as Record<string, unknown>;
  const deliveryId = payload.trigger_id ?? container.message_ts;

  const outcome = await runtime.ingestEnvelope(
    {
      source_kind: "webhook",
      provider: "slack",
      delivery_id: deliveryId ? String(deliveryId) : null,
      tenant_id: tenantId,
      event_type: "interactivity",
      raw_body: JSON.stringify(payload),
      headers,
      received_at: new Date().toISOString(),
      trace_id: crypto.randomUUID(),
    },
    { ...requestContext, authorization }
  );

  if (outcome.disposition === "accepted" && tenantId) {
    await broadcastConnectorEvent(
      {
        tenantId,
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

async function resolveStripeTenant(parsed: unknown, c: Context<AppEnv>): Promise<string | null> {
  const event = (parsed ?? {}) as Record<string, unknown>;
  const data = (event.data ?? {}) as Record<string, unknown>;
  const object = (data.object ?? {}) as Record<string, unknown>;
  const customer = object.customer;
  if (typeof customer === "string") {
    const mapped = await c.env.CONNECTOR_STATUS.get(`stripe:${customer}:tenant`);
    if (mapped) return mapped;
  }
  return c.req.query("tenantId") ?? c.req.query("tenant_id") ?? null;
}

app.post("/webhooks/stripe", async (c) => {
  return handleProviderDelivery(c, {
    provider: "stripe",
    source_kind: "webhook",
    resolveTenant: resolveStripeTenant,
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

async function resolveGitHubTenant(parsed: unknown, c: Context<AppEnv>): Promise<string | null> {
  const payload = (parsed ?? {}) as Record<string, unknown>;
  const installation = (payload.installation ?? {}) as Record<string, unknown>;
  const installationId = installation.id ?? payload.installation_id;
  if (installationId) {
    const mapped = await c.env.CONNECTOR_STATUS.get(
      `github:installation:${String(installationId)}:tenant`
    );
    if (mapped) return mapped;
  }
  return c.req.query("tenantId") ?? c.req.query("tenant_id") ?? null;
}

app.post("/webhooks/github", async (c) => {
  return handleProviderDelivery(c, {
    provider: "github",
    source_kind: "webhook",
    resolveTenant: resolveGitHubTenant,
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

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    const outcome = await runtime.ingestEnvelope(
      {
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
      { ...requestContext, authorization }
    );
    return json(c, outcomeBody(outcome), outcome.http_status);
  }

  const eventType = String(payload.type ?? payload.event ?? "unknown");
  const connectionId = payload.connectionId ?? payload.connection_id;
  const provider = String(payload.provider ?? payload.providerConfigKey ?? "unknown");

  // A Nango connection id is `{tenantId}:{provider}`. A connection id is not a tenant.
  const tenantId =
    typeof connectionId === "string" && connectionId.includes(":")
      ? connectionId.slice(0, connectionId.indexOf(":")).trim()
      : "";

  const outcome = await runtime.ingestEnvelope(
    {
      source_kind: "webhook",
      provider: "nango",
      delivery_id: typeof connectionId === "string" ? `${connectionId}:${eventType}` : null,
      tenant_id: tenantId || null,
      event_type: eventType,
      raw_body: JSON.stringify(payload),
      headers,
      received_at: new Date().toISOString(),
      trace_id: crypto.randomUUID(),
    },
    { ...requestContext, authorization }
  );

  if (outcome.disposition === "accepted" && tenantId) {
    const statusMap: Record<string, string> = {
      "connection.created": "oauth_complete",
      "sync.success": "sync_complete",
      "sync.error": "sync_error",
      "connection.deleted": "not_connected",
    };
    await c.env.CONNECTOR_STATUS.put(
      `sync:${tenantId}:${provider}`,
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

function requireServiceSecret(c: Context<AppEnv>): Response | null {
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
  const presented = c.req.header("x-service-secret");
  if (presented !== expected) {
    return json(c, { status: "rejected", reason_code: "unauthorized_source" }, 401);
  }
  return null;
}

app.get("/admin/quarantine", async (c) => {
  const denied = requireServiceSecret(c);
  if (denied) return denied;
  const runtime = runtimeFor(c);
  if (!runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable" }, 503);
  }
  const entries = await runtime.deps.quarantine.list({
    tenant_id: c.req.query("tenantId") ?? undefined,
    provider: c.req.query("provider") ?? undefined,
    reason_code: c.req.query("reasonCode") ?? undefined,
    limit: Number(c.req.query("limit") ?? 50),
  });
  return c.json({ count: entries.length, entries });
});

app.post("/admin/quarantine/:id/resolve", async (c) => {
  const denied = requireServiceSecret(c);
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
  const denied = requireServiceSecret(c);
  if (denied) return denied;
  const runtime = runtimeFor(c);
  if (!runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable" }, 503);
  }
  const deliveries = await runtime.deps.ledger.list({
    tenant_id: c.req.query("tenantId") ?? undefined,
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
  const denied = requireServiceSecret(c);
  if (denied) return denied;
  const runtime = runtimeFor(c);
  if (!runtime.deps) {
    return json(c, { status: "unknown", reason_code: "store_unavailable" }, 503);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    tenant_id?: string;
    provider?: string;
    source_kind?: IngressSourceKind;
    checkpoint_id?: string;
  };

  if (!body.tenant_id || !body.provider) {
    return json(c, { status: "rejected", reason_detail: "tenant_id and provider are required" }, 400);
  }

  try {
    const plan = await planReplay(runtime.deps, {
      tenant_id: body.tenant_id,
      provider: body.provider,
      source_kind: body.source_kind ?? "webhook",
      checkpoint_id: body.checkpoint_id,
    });
    const result = await executeReplay(plan, runtime.deps);
    return c.json({
      status: result.failed > 0 ? "partial" : "replayed",
      checkpoint_id: result.checkpoint_id,
      replayed: result.replayed,
      identical: result.identical,
      diverged: result.diverged,
      failed: result.failed,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const empty = message.includes("replay_window_empty");
    return json(
      c,
      { status: empty ? "replay_window_empty" : "failed", reason_detail: message },
      empty ? 404 : 500
    );
  }
});

// =============================================================================
// Provider configuration surface
// =============================================================================

app.get("/config/:provider", async (c) => {
  const provider = c.req.param("provider");
  const tenantId = c.req.query("tenantId");
  if (!tenantId) {
    return json(c, { error: "Missing tenantId" }, 400);
  }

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

  const configs: Record<string, Record<string, unknown>> = {
    hubspot: {
      targetUrl: `${baseUrl}/webhooks/hubspot?tenantId=${tenantId}`,
      subscriptions: [
        "contact.creation",
        "contact.propertyChange",
        "deal.creation",
        "deal.propertyChange",
        "company.creation",
        "company.propertyChange",
      ],
    },
    stripe: {
      endpoint: `${baseUrl}/webhooks/stripe`,
      events: [
        "payment_intent.succeeded",
        "payment_intent.payment_failed",
        "invoice.paid",
        "invoice.payment_failed",
        "customer.subscription.updated",
      ],
    },
    github: {
      url: `${baseUrl}/webhooks/github?tenantId=${tenantId}`,
      events: ["push", "pull_request", "issues", "workflow_run"],
    },
  };

  const config = configs[provider];
  if (!config) {
    return json(c, { status: "not_configured", reason_detail: `No configuration template for ${provider}.` }, 404);
  }

  return c.json({ provider, tenantId, ...config });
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
