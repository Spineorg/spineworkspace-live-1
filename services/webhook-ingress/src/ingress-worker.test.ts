/**
 * End-to-end ingress tests against the real Hono worker.
 *
 * The D1 shim (test-support/fake-d1.ts) executes the exact statements the
 * adapters issue, so these tests cover the SQL as well as the orchestration.
 * It is a test fixture, not a production store.
 */

import { describe, expect, it } from "vitest";

import app from "./index";
import { FakeD1 } from "./test-support/fake-d1";

// ─── Environment ────────────────────────────────────────────────────────────

const SECRET = "hubspot-test-secret";

async function signBody(body: string, secret = SECRET): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface Harness {
  env: Record<string, unknown>;
  db: FakeD1;
  sent: Array<Record<string, unknown>>;
}

function harness(overrides: Record<string, unknown> = {}): Harness {
  const db = new FakeD1();
  const sent: Array<Record<string, unknown>> = [];
  const kv = new Map<string, string>();

  const env: Record<string, unknown> = {
    INGRESS_DB: db,
    BINDING_AUTHORITY: { resolveBinding: async () => ({ armed: true }) },
    PIPELINE_QUEUE: {
      send: async (message: Record<string, unknown>) => {
        sent.push(message);
      },
    },
    CONNECTOR_STATUS: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => {
        kv.set(key, value);
      },
    },
    BFF: { fetch: async () => new Response("{}", { status: 200 }) },
    CONNECTOR: { fetch: async () => new Response("{}", { status: 200 }) },
    ENVIRONMENT: "test",
    HUBSPOT_WEBHOOK_SECRET: SECRET,
    SERVICE_SECRET: "operator-secret",
    ...overrides,
  };

  return { env, db, sent };
}

async function postHubSpot(
  h: Harness,
  body: string,
  options: { signature?: string | null; query?: string } = {}
) {
  const signature = options.signature === undefined ? await signBody(body) : options.signature;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature) headers["x-hubspot-signature"] = signature;

  return app.request(
    `/webhooks/hubspot${options.query ?? "?tenantId=tenant-alpha"}`,
    { method: "POST", body, headers },
    h.env
  );
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe("webhook-ingress — accepted delivery", () => {
  it("hands a signed delivery to the pipeline queue", async () => {
    const h = harness();
    const body = JSON.stringify([{ eventId: "evt-1", eventType: "contact.creation", objectId: 42 }]);

    const response = await postHubSpot(h, body);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(202);
    expect(payload.status).toBe("accepted");
    expect(payload.handoff_confirmed).toBe(true);
    expect(h.sent).toHaveLength(1);

    const handoff = h.sent[0] as {
      source: string;
      source_type: string;
      tenant_id: string;
      payload: Record<string, unknown>;
      metadata: Record<string, unknown>;
    };
    expect(handoff.source).toBe("hubspot");
    expect(handoff.source_type).toBe("webhook");
    expect(handoff.tenant_id).toBe("tenant-alpha");
    expect(handoff.payload._webhook_event_type).toBe("contact.creation");
    expect(handoff.metadata.delivery_key).toBe("webhook:hubspot:tenant:tenant-alpha:id:evt-1");
  });
});

describe("webhook-ingress — Flow D binding gate", () => {
  const body = JSON.stringify([{ eventId: "evt-bind", eventType: "contact.creation", objectId: 7 }]);

  it("quarantines instead of handing off when no binding authority is configured", async () => {
    const h = harness({ BINDING_AUTHORITY: undefined });

    const response = await postHubSpot(h, body);

    expect(response.status).toBe(422);
    expect(h.sent).toHaveLength(0);
  });

  it("quarantines when the authority reports the tenant is not armed", async () => {
    const h = harness({
      BINDING_AUTHORITY: {
        resolveBinding: async () => ({ armed: false, reason: "consent not granted" }),
      },
    });

    const response = await postHubSpot(h, body);

    expect(response.status).toBe(422);
    expect(h.sent).toHaveLength(0);
  });

  it("never treats an unverifiable binding as armed", async () => {
    const h = harness({
      BINDING_AUTHORITY: {
        resolveBinding: async () => {
          throw new Error("authority unreachable");
        },
      },
    });

    const response = await postHubSpot(h, body);

    expect(response.status).not.toBe(202);
    expect(h.sent).toHaveLength(0);
  });

  it("passes the tenant, provider, flow and environment to the authority", async () => {
    const queries: Array<Record<string, unknown>> = [];
    const h = harness({
      BINDING_AUTHORITY: {
        resolveBinding: async (query: Record<string, unknown>) => {
          queries.push(query);
          return { armed: true };
        },
      },
    });

    const response = await postHubSpot(h, body);

    expect(response.status).toBe(202);
    expect(queries).toEqual([
      { tenant_id: "tenant-alpha", provider: "hubspot", flow: "A", environment: "test" },
    ]);
  });
});

describe("webhook-ingress — duplicate delivery", () => {
  it("does not create a second record for a redelivered event", async () => {
    const h = harness();
    const body = JSON.stringify([{ eventId: "evt-2", eventType: "contact.creation", objectId: 7 }]);

    const first = await postHubSpot(h, body);
    const second = await postHubSpot(h, body);

    expect(first.status).toBe(202);
    expect(second.status).toBe(200);

    const secondPayload = (await second.json()) as Record<string, unknown>;
    expect(secondPayload.status).toBe("duplicate");
    expect(secondPayload.reason_code).toBe("duplicate_delivery");
    expect(h.sent).toHaveLength(1);

    const deliveries = h.db.tables.get("ingress_deliveries") ?? [];
    expect(deliveries).toHaveLength(1);
  });
});

describe("webhook-ingress — malformed payload", () => {
  it("quarantines an unparseable body with provenance", async () => {
    const h = harness();
    const body = "{ not json at all";

    const response = await postHubSpot(h, body);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(400);
    expect(payload.status).toBe("quarantined");
    expect(payload.reason_code).toBe("malformed_payload");
    expect(h.sent).toHaveLength(0);

    const quarantine = h.db.tables.get("ingress_quarantine") ?? [];
    expect(quarantine).toHaveLength(1);
    expect(quarantine[0].raw_body).toBe(body);
    expect(quarantine[0].provider).toBe("hubspot");
    expect(quarantine[0].reason_code).toBe("malformed_payload");

    const provenance = JSON.parse(String(quarantine[0].provenance)) as Record<string, unknown>;
    expect(provenance.provider).toBe("hubspot");
    expect(provenance.trace_id).toBeTruthy();
    expect(provenance.payload_digest).toBeTruthy();
  });
});

describe("webhook-ingress — empty batch", () => {
  it("quarantines an empty event array instead of reporting success", async () => {
    const h = harness();
    const response = await postHubSpot(h, "[]");
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(400);
    expect(payload.status).toBe("quarantined");
    expect(payload.reason_code).toBe("payload_not_object");
    expect(h.sent).toHaveLength(0);
  });
});

describe("webhook-ingress — unauthorized source", () => {
  it("rejects a delivery when the credential is not configured", async () => {
    const h = harness({ HUBSPOT_WEBHOOK_SECRET: undefined });
    const body = JSON.stringify([{ eventId: "evt-3", eventType: "contact.creation" }]);

    const response = await postHubSpot(h, body);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(401);
    expect(payload.status).toBe("rejected");
    expect(payload.reason_code).toBe("secret_unavailable");
    expect(h.sent).toHaveLength(0);

    const quarantine = h.db.tables.get("ingress_quarantine") ?? [];
    expect(quarantine).toHaveLength(0);
  });

  it("rejects a forged signature", async () => {
    const h = harness();
    const body = JSON.stringify([{ eventId: "evt-4", eventType: "contact.creation" }]);

    const response = await postHubSpot(h, body, { signature: "0".repeat(64) });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(401);
    expect(payload.reason_code).toBe("signature_invalid");
    expect(h.sent).toHaveLength(0);
  });

  it("rejects a delivery with no signature header", async () => {
    const h = harness();
    const body = JSON.stringify([{ eventId: "evt-5", eventType: "contact.creation" }]);

    const response = await postHubSpot(h, body, { signature: null });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(401);
    expect(payload.reason_code).toBe("signature_missing");
    expect(h.sent).toHaveLength(0);
  });

  it("refuses to accept when the durable store is not bound", async () => {
    const h = harness({ INGRESS_DB: undefined });
    const body = JSON.stringify([{ eventId: "evt-6", eventType: "contact.creation" }]);

    const response = await postHubSpot(h, body);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(503);
    expect(payload.reason_code).toBe("store_unavailable");
    expect(h.sent).toHaveLength(0);
  });
});

describe("webhook-ingress — operator surface", () => {
  it("closes the operator surface without a service secret", async () => {
    const h = harness();
    const response = await app.request("/admin/quarantine", { method: "GET" }, h.env);
    expect(response.status).toBe(401);
  });

  it("closes the operator surface when SERVICE_SECRET is unset", async () => {
    const h = harness({ SERVICE_SECRET: undefined });
    const response = await app.request(
      "/admin/quarantine",
      { method: "GET", headers: { "x-service-secret": "anything" } },
      h.env
    );
    expect(response.status).toBe(503);
  });

  it("lists quarantined payloads for an operator", async () => {
    const h = harness();
    await postHubSpot(h, "{ broken");

    const response = await app.request(
      "/admin/quarantine?tenantId=tenant-alpha",
      { method: "GET", headers: { "x-service-secret": "operator-secret" } },
      h.env
    );
    const payload = (await response.json()) as { count: number; entries: unknown[] };

    expect(response.status).toBe(200);
    expect(payload.count).toBe(1);
  });
});

describe("webhook-ingress — checkpoint replay", () => {
  it("reproduces the same handoff from a checkpoint", async () => {
    const h = harness();
    const body = JSON.stringify([{ eventId: "evt-7", eventType: "contact.creation", objectId: 99 }]);

    const accepted = await postHubSpot(h, body);
    expect(accepted.status).toBe(202);
    expect(h.sent).toHaveLength(1);

    const original = h.sent[0] as { payload: unknown; metadata: Record<string, unknown> };

    const checkpoints = h.db.table("ingress_checkpoints");
    checkpoints.push({
      id: "checkpoint-1",
      tenant_id: "tenant-alpha",
      provider: "hubspot",
      source_kind: "webhook",
      cursor: null,
      high_watermark: "2020-01-01T00:00:00.000Z",
      records_ingested: 1,
      records_quarantined: 0,
      status: "completed",
      job_id: null,
      started_at: "2020-01-01T00:00:00.000Z",
      completed_at: "2020-01-01T00:00:00.000Z",
      created_at: "2020-01-01T00:00:00.000Z",
      updated_at: "2020-01-01T00:00:00.000Z",
    });

    const response = await app.request(
      "/admin/replay",
      {
        method: "POST",
        headers: { "x-service-secret": "operator-secret", "content-type": "application/json" },
        body: JSON.stringify({
          tenant_id: "tenant-alpha",
          provider: "hubspot",
          source_kind: "webhook",
        }),
      },
      h.env
    );
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(payload.status).toBe("replayed");
    expect(payload.replayed).toBe(1);
    expect(payload.identical).toBe(1);
    expect(payload.diverged).toBe(0);

    expect(h.sent).toHaveLength(2);
    const replayed = h.sent[1] as { payload: unknown; metadata: Record<string, unknown> };
    expect(replayed.payload).toEqual(original.payload);
    expect(replayed.metadata.delivery_key).toBe(original.metadata.delivery_key);
    expect((replayed.metadata.replay as Record<string, unknown>).checkpoint_id).toBe("checkpoint-1");
  });

  it("reports an empty replay window instead of pretending to replay", async () => {
    const h = harness();
    const response = await app.request(
      "/admin/replay",
      {
        method: "POST",
        headers: { "x-service-secret": "operator-secret", "content-type": "application/json" },
        body: JSON.stringify({ tenant_id: "tenant-alpha", provider: "hubspot" }),
      },
      h.env
    );
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(404);
    expect(payload.status).toBe("replay_window_empty");
  });
});

describe("webhook-ingress — health", () => {
  it("reports the durable store state honestly", async () => {
    const bound = harness();
    const boundResponse = await app.request("/health", { method: "GET" }, bound.env);
    const boundPayload = (await boundResponse.json()) as Record<string, unknown>;
    expect(boundPayload.status).toBe("ok");
    expect(boundPayload.durable_store).toBe("bound");

    const unbound = harness({ INGRESS_DB: undefined });
    const unboundResponse = await app.request("/health", { method: "GET" }, unbound.env);
    const unboundPayload = (await unboundResponse.json()) as Record<string, unknown>;
    expect(unboundPayload.status).toBe("degraded");
    expect(unboundPayload.durable_store).toBe("unbound");
  });
});
