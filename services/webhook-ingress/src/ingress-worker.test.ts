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
const GITHUB_SECRET = "github-test-secret";
const NANGO_SECRET = "nango-test-secret";
const OPERATOR_SECRET = "operator-secret";

/** HubSpot portal 101 belongs to tenant-alpha and portal 202 to tenant-beta. */
const ALPHA_PORTAL = 101;
const BETA_PORTAL = 202;
const UNMAPPED_PORTAL = 999;

const DEFAULT_MAPPINGS: Record<string, string> = {
  [`hubspot:portal:${ALPHA_PORTAL}:tenant`]: "tenant-alpha",
  [`hubspot:portal:${BETA_PORTAL}:tenant`]: "tenant-beta",
};

/** Hex HMAC-SHA256 of the body, as GitHub and Nango sign deliveries. */
async function signBody(body: string, secret: string): Promise<string> {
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
  /** CONNECTOR_STATUS contents, seeded with the provider-account mappings. */
  kv: Map<string, string>;
  /** Tenant header of every real-time broadcast sent to the BFF. */
  broadcasts: string[];
  /** Requests forwarded to the folder watcher. */
  forwarded: Request[];
}

function harness(
  overrides: Record<string, unknown> = {},
  mappings: Record<string, string> = DEFAULT_MAPPINGS
): Harness {
  const db = new FakeD1();
  const sent: Array<Record<string, unknown>> = [];
  const kv = new Map<string, string>(Object.entries(mappings));
  const broadcasts: string[] = [];
  const forwarded: Request[] = [];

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
    BFF: {
      fetch: async (request: Request) => {
        broadcasts.push(request.headers.get("x-tenant-id") ?? "");
        return new Response("{}", { status: 200 });
      },
    },
    CONNECTOR: { fetch: async () => new Response("{}", { status: 200 }) },
    FOLDER_WATCHER: {
      fetch: async (request: Request) => {
        forwarded.push(request);
        return new Response("{}", { status: 200 });
      },
    },
    ENVIRONMENT: "test",
    HUBSPOT_WEBHOOK_SECRET: SECRET,
    GITHUB_WEBHOOK_SECRET: GITHUB_SECRET,
    NANGO_WEBHOOK_SECRET: NANGO_SECRET,
    SERVICE_SECRET: OPERATOR_SECRET,
    INGRESS_PUBLIC_BASE_URL: "https://ingress.test",
    ...overrides,
  };

  return { env, db, sent, kv, broadcasts, forwarded };
}

function hubSpotEvent(
  eventId: string,
  portalId: number = ALPHA_PORTAL,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return { eventId, eventType: "contact.creation", objectId: 42, portalId, ...extra };
}

async function sha256Hex(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacBase64(secret: string, source: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(source)));
  let binary = "";
  for (const byte of mac) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const HUBSPOT_URL = "https://ingress.test/webhooks/hubspot";

type HubSpotVersion = "v1" | "v2" | "v3";

/** Signature headers HubSpot would send for a POST, built from the documented source strings. */
async function hubSpotSignature(
  version: HubSpotVersion,
  signed: { url: string; body: string; timestamp?: number; secret?: string }
): Promise<Record<string, string>> {
  const secret = signed.secret ?? SECRET;
  if (version === "v3") {
    const timestamp = String(signed.timestamp ?? Date.now());
    return {
      "x-hubspot-signature-v3": await hmacBase64(secret, `POST${signed.url}${signed.body}${timestamp}`),
      "x-hubspot-request-timestamp": timestamp,
    };
  }
  const source = version === "v1" ? `${secret}${signed.body}` : `${secret}POST${signed.url}${signed.body}`;
  return { "x-hubspot-signature": await sha256Hex(source), "x-hubspot-signature-version": version };
}

async function postHubSpot(
  h: Harness,
  body: string,
  options: {
    query?: string;
    /** Signature version to send; v3 by default. */
    version?: HubSpotVersion;
    /** Replaces the computed signature value; null sends no signature headers. */
    signature?: string | null;
    timestamp?: number;
    /** What the signature covers, when it should differ from the request sent. */
    signedUrl?: string;
    signedBody?: string;
  } = {}
) {
  const url = `${HUBSPOT_URL}${options.query ?? ""}`;
  const version = options.version ?? "v3";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.signature !== null) {
    Object.assign(
      headers,
      await hubSpotSignature(version, {
        url: options.signedUrl ?? url,
        body: options.signedBody ?? body,
        timestamp: options.timestamp,
      })
    );
    if (options.signature !== undefined) {
      headers[version === "v3" ? "x-hubspot-signature-v3" : "x-hubspot-signature"] = options.signature;
    }
  }

  return app.request(url, { method: "POST", body, headers }, h.env);
}

async function postGitHub(h: Harness, payload: Record<string, unknown>, query = "") {
  const body = JSON.stringify(payload);
  return app.request(
    `/webhooks/github${query}`,
    {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": `sha256=${await signBody(body, GITHUB_SECRET)}`,
        "x-github-event": "push",
        "x-github-delivery": String(payload.delivery ?? "gh-delivery"),
      },
    },
    h.env
  );
}

async function replay(h: Harness, body: Record<string, unknown>) {
  return app.request(
    "/admin/replay",
    {
      method: "POST",
      headers: { "x-service-secret": OPERATOR_SECRET, "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    h.env
  );
}

function table(h: Harness, name: string): Array<Record<string, unknown>> {
  return h.db.tables.get(name) ?? [];
}

function provenanceOf(row: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(String(row.provenance)) as Record<string, unknown>;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe("webhook-ingress — accepted delivery", () => {
  it("hands a signed delivery to the pipeline queue under the mapped tenant", async () => {
    const h = harness();
    const body = JSON.stringify([hubSpotEvent("evt-1")]);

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
    expect(h.broadcasts).toEqual(["tenant-alpha"]);
  });

  it("accepts a URL tenant that agrees with the mapping", async () => {
    const h = harness();
    const body = JSON.stringify([hubSpotEvent("evt-agree")]);

    const response = await postHubSpot(h, body, { query: "?tenantId=tenant-alpha" });

    expect(response.status).toBe(202);
    expect((h.sent[0] as { tenant_id: string }).tenant_id).toBe("tenant-alpha");
  });
});

describe("webhook-ingress — tenant attribution", () => {
  it("quarantines a signed delivery from an unmapped account as tenant_unverified, whatever the URL says", async () => {
    const h = harness();
    const body = JSON.stringify([hubSpotEvent("evt-unmapped", UNMAPPED_PORTAL)]);

    const response = await postHubSpot(h, body, { query: "?tenantId=tenant-alpha" });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(422);
    expect(payload.status).toBe("quarantined");
    expect(payload.reason_code).toBe("tenant_unverified");
    expect(payload.tenant_id).toBeUndefined();
    expect(h.sent).toHaveLength(0);
    expect(h.broadcasts).toHaveLength(0);

    const [entry] = table(h, "ingress_quarantine");
    expect(entry.reason_code).toBe("tenant_unverified");
    expect(entry.tenant_id).toBeNull();
    const attribution = provenanceOf(entry).tenant_attribution as Record<string, unknown>;
    expect(attribution.status).toBe("unverified");
    expect(attribution.claimed_tenant_id).toBe("tenant-alpha");
    expect(attribution.mapping_keys).toEqual([`hubspot:portal:${UNMAPPED_PORTAL}:tenant`]);

    const [delivery] = table(h, "ingress_deliveries");
    expect(delivery.delivery_key).toBe("webhook:hubspot:unattributed:id:evt-unmapped");
    expect(delivery.tenant_id).toBeNull();
  });

  it("quarantines a mapped account whose mapping disagrees with the URL tenant as tenant_conflict", async () => {
    const h = harness();
    const body = JSON.stringify([hubSpotEvent("evt-conflict", ALPHA_PORTAL)]);

    const response = await postHubSpot(h, body, { query: "?tenantId=tenant-beta" });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(422);
    expect(payload.status).toBe("quarantined");
    expect(payload.reason_code).toBe("tenant_conflict");
    expect(h.sent).toHaveLength(0);
    expect(h.broadcasts).toHaveLength(0);

    const [entry] = table(h, "ingress_quarantine");
    expect(entry.tenant_id).toBeNull();
    const attribution = provenanceOf(entry).tenant_attribution as Record<string, unknown>;
    expect(attribution.mapped_tenant_ids).toEqual(["tenant-alpha"]);
    expect(attribution.claimed_tenant_id).toBe("tenant-beta");
  });

  it("quarantines an account whose portal and app mappings disagree as tenant_conflict", async () => {
    const h = harness({}, { ...DEFAULT_MAPPINGS, "app:555:tenant": "tenant-beta" });
    const body = JSON.stringify([hubSpotEvent("evt-split", ALPHA_PORTAL, { appId: 555 })]);

    const response = await postHubSpot(h, body);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(422);
    expect(payload.reason_code).toBe("tenant_conflict");
    expect(h.sent).toHaveLength(0);
  });

  it("ignores an appId in the query string", async () => {
    const h = harness({}, { "app:555:tenant": "tenant-alpha" });
    const body = JSON.stringify([hubSpotEvent("evt-query-app", UNMAPPED_PORTAL)]);

    const response = await postHubSpot(h, body, { query: "?appId=555" });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(422);
    expect(payload.reason_code).toBe("tenant_unverified");
    expect(h.sent).toHaveLength(0);
  });

  it("attributes each event in a batch to its own account", async () => {
    const h = harness();
    const body = JSON.stringify([
      hubSpotEvent("evt-batch-a", ALPHA_PORTAL),
      hubSpotEvent("evt-batch-b", BETA_PORTAL),
    ]);

    const response = await postHubSpot(h, body);

    expect(response.status).toBe(202);
    expect(h.sent.map((handoff) => handoff.tenant_id)).toEqual(["tenant-alpha", "tenant-beta"]);
    expect(h.broadcasts).toEqual(["tenant-alpha", "tenant-beta"]);
  });

  it("accepts the same provider delivery id for two mapped tenants as two records", async () => {
    const h = harness();

    const alpha = await postHubSpot(h, JSON.stringify([hubSpotEvent("evt-shared", ALPHA_PORTAL)]));
    const beta = await postHubSpot(h, JSON.stringify([hubSpotEvent("evt-shared", BETA_PORTAL)]));

    expect(alpha.status).toBe(202);
    expect(beta.status).toBe(202);
    expect(((await beta.json()) as Record<string, unknown>).status).toBe("accepted");
    expect(h.sent.map((handoff) => handoff.tenant_id)).toEqual(["tenant-alpha", "tenant-beta"]);
    expect(table(h, "ingress_deliveries").map((row) => row.delivery_key)).toEqual([
      "webhook:hubspot:tenant:tenant-alpha:id:evt-shared",
      "webhook:hubspot:tenant:tenant-beta:id:evt-shared",
    ]);
  });

  it("credits a GitHub delivery through its installation mapping only", async () => {
    const h = harness({}, { "github:installation:77:tenant": "tenant-alpha" });

    const mapped = await postGitHub(h, { installation: { id: 77 }, delivery: "gh-1" });
    const unmapped = await postGitHub(
      h,
      { installation: { id: 88 }, delivery: "gh-2" },
      "?tenantId=tenant-alpha"
    );
    const unmappedPayload = (await unmapped.json()) as Record<string, unknown>;

    expect(mapped.status).toBe(202);
    expect(unmapped.status).toBe(422);
    expect(unmappedPayload.reason_code).toBe("tenant_unverified");
    expect(h.sent.map((handoff) => handoff.tenant_id)).toEqual(["tenant-alpha"]);
  });
});

describe("webhook-ingress — sources with no account mapping", () => {
  it("quarantines a folder-monitor push that names its tenant only in a header", async () => {
    const h = harness();

    const response = await app.request(
      "/webhooks/folder-monitor",
      {
        method: "POST",
        body: JSON.stringify({ path: "/inbox/report.pdf", change: "created" }),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${OPERATOR_SECRET}`,
          "x-tenant-id": "tenant-alpha",
          "x-delivery-id": "fm-1",
        },
      },
      h.env
    );
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(422);
    expect(payload.reason_code).toBe("tenant_unverified");
    expect(h.sent).toHaveLength(0);
    expect(h.forwarded).toHaveLength(0);
    const [entry] = table(h, "ingress_quarantine");
    expect(entry.tenant_id).toBeNull();
    const attribution = provenanceOf(entry).tenant_attribution as Record<string, unknown>;
    expect(attribution.claimed_tenant_id).toBe("tenant-alpha");
  });

  it("quarantines a Nango delivery attributed only by its connection id prefix", async () => {
    const h = harness();
    const body = JSON.stringify({
      type: "connection.created",
      connectionId: "tenant-alpha:hubspot",
      provider: "hubspot",
    });

    const response = await app.request(
      "/webhooks/nango",
      {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "x-nango-signature": await signBody(body, NANGO_SECRET),
        },
      },
      h.env
    );
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(422);
    expect(payload.reason_code).toBe("tenant_unverified");
    expect(h.sent).toHaveLength(0);
    expect(h.kv.has("sync:tenant-alpha:hubspot")).toBe(false);
  });
});

describe("webhook-ingress — Flow D binding gate", () => {
  const body = JSON.stringify([hubSpotEvent("evt-bind")]);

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
    const body = JSON.stringify([hubSpotEvent("evt-2")]);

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
  it("quarantines an unparseable body with provenance, unattributed whatever the URL says", async () => {
    const h = harness();
    const body = "{ not json at all";

    const response = await postHubSpot(h, body, { query: "?tenantId=tenant-alpha" });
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
    expect(quarantine[0].tenant_id).toBeNull();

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

describe("webhook-ingress — HubSpot signature versions", () => {
  const body = JSON.stringify([hubSpotEvent("evt-signed")]);

  it("accepts v1, v2 and v3 signatures as HubSpot sends them", async () => {
    for (const version of ["v1", "v2", "v3"] as const) {
      const h = harness();

      const response = await postHubSpot(h, body, { version });

      expect(response.status).toBe(202);
      expect(h.sent).toHaveLength(1);
    }
  });

  it("verifies v3 over the URI with the query-string escapes decoded", async () => {
    const h = harness();
    const query = "?tenantId=tenant-alpha&source=crm%3Acontacts%2Clists";

    const decoded = await postHubSpot(h, body, {
      query,
      signedUrl: `${HUBSPOT_URL}?tenantId=tenant-alpha&source=crm:contacts,lists`,
    });
    const undecoded = await postHubSpot(harness(), body, { query });

    expect(decoded.status).toBe(202);
    expect(undecoded.status).toBe(401);
  });

  it("rejects a tampered body under every version", async () => {
    const tampered = JSON.stringify([hubSpotEvent("evt-signed", BETA_PORTAL)]);

    for (const version of ["v1", "v2", "v3"] as const) {
      const h = harness();

      const response = await postHubSpot(h, tampered, { version, signedBody: body });
      const payload = (await response.json()) as Record<string, unknown>;

      expect(response.status).toBe(401);
      expect(payload.reason_code).toBe("signature_invalid");
      expect(h.sent).toHaveLength(0);
    }
  });

  it("rejects a correctly signed v3 request whose timestamp is more than five minutes old", async () => {
    const h = harness();

    const response = await postHubSpot(h, body, { timestamp: Date.now() - 6 * 60 * 1000 });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(401);
    expect(payload.reason_code).toBe("signature_invalid");
    expect(String(payload.reason_detail)).toMatch(/outside the accepted window/);
    expect(h.sent).toHaveLength(0);
  });

  it("does not let a valid v1 signature stand in for a failing v3 signature", async () => {
    const h = harness();
    const headers = {
      "content-type": "application/json",
      ...(await hubSpotSignature("v1", { url: HUBSPOT_URL, body })),
      ...(await hubSpotSignature("v3", { url: HUBSPOT_URL, body, secret: "not-the-secret" })),
    };

    const response = await app.request(HUBSPOT_URL, { method: "POST", body, headers }, h.env);

    expect(response.status).toBe(401);
    expect(h.sent).toHaveLength(0);
  });

  it("rejects an older signature that does not declare its version", async () => {
    const h = harness();
    const { "x-hubspot-signature": signature } = await hubSpotSignature("v1", {
      url: HUBSPOT_URL,
      body,
    });

    const response = await app.request(
      HUBSPOT_URL,
      {
        method: "POST",
        body,
        headers: { "content-type": "application/json", "x-hubspot-signature": signature },
      },
      h.env
    );
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(401);
    expect(payload.reason_code).toBe("signature_missing");
  });
});

describe("webhook-ingress — operator surface", () => {
  it("closes the operator surface without a service secret", async () => {
    const h = harness();
    const response = await app.request("/admin/quarantine", { method: "GET" }, h.env);
    expect(response.status).toBe(401);
  });

  it("rejects a wrong operator secret of a different length", async () => {
    const h = harness();

    for (const presented of ["x", `${OPERATOR_SECRET}-but-longer`, OPERATOR_SECRET.slice(0, -1)]) {
      const response = await app.request(
        "/admin/quarantine?tenantId=tenant-alpha",
        { method: "GET", headers: { "x-service-secret": presented } },
        h.env
      );
      expect(response.status).toBe(401);
    }
  });

  it("requires an explicit tenant scope to list quarantined payloads", async () => {
    const h = harness();

    const unscoped = await app.request(
      "/admin/quarantine",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );
    const both = await app.request(
      "/admin/quarantine?tenantId=tenant-alpha&unattributed=true",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );

    expect(unscoped.status).toBe(400);
    expect(both.status).toBe(400);
  });

  it("lists unattributed quarantine entries only when asked for them explicitly", async () => {
    const h = harness();
    await postHubSpot(h, JSON.stringify([hubSpotEvent("evt-orphan", UNMAPPED_PORTAL)]), {
      query: "?tenantId=tenant-alpha",
    });

    const claimed = await app.request(
      "/admin/quarantine?tenantId=tenant-alpha",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );
    const unattributed = await app.request(
      "/admin/quarantine?unattributed=true",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );
    const claimedPayload = (await claimed.json()) as { count: number };
    const unattributedPayload = (await unattributed.json()) as {
      count: number;
      entries: Array<{ reason_code: string; tenant_id?: string }>;
    };

    expect(claimedPayload.count).toBe(0);
    expect(unattributedPayload.count).toBe(1);
    expect(unattributedPayload.entries[0].reason_code).toBe("tenant_unverified");
    expect(unattributedPayload.entries[0].tenant_id).toBeUndefined();
  });

  it("rejects a wrong operator secret of a different length on the delivery listing", async () => {
    const h = harness();

    for (const presented of ["x", `${OPERATOR_SECRET}-but-longer`]) {
      const response = await app.request(
        "/admin/deliveries?tenantId=tenant-alpha",
        { method: "GET", headers: { "x-service-secret": presented } },
        h.env
      );
      expect(response.status).toBe(401);
    }
  });

  it("requires an explicit tenant scope to list deliveries", async () => {
    const h = harness();

    const unscoped = await app.request(
      "/admin/deliveries",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );
    const blank = await app.request(
      "/admin/deliveries?tenantId=%20",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );
    const both = await app.request(
      "/admin/deliveries?tenantId=tenant-alpha&unattributed=true",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );

    expect(unscoped.status).toBe(400);
    expect(blank.status).toBe(400);
    expect(both.status).toBe(400);
  });

  it("lists one tenant's deliveries, and unattributed deliveries only when asked", async () => {
    const h = harness();
    await postHubSpot(h, JSON.stringify([hubSpotEvent("evt-a", ALPHA_PORTAL)]));
    await postHubSpot(h, JSON.stringify([hubSpotEvent("evt-b", BETA_PORTAL)]));
    await postHubSpot(h, JSON.stringify([hubSpotEvent("evt-u", UNMAPPED_PORTAL)]));

    const list = async (query: string) => {
      const response = await app.request(
        `/admin/deliveries?${query}`,
        { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
        h.env
      );
      expect(response.status).toBe(200);
      const payload = (await response.json()) as { deliveries: Array<{ delivery_key: string }> };
      return payload.deliveries.map((delivery) => delivery.delivery_key);
    };

    expect(await list("tenantId=tenant-alpha")).toEqual([
      "webhook:hubspot:tenant:tenant-alpha:id:evt-a",
    ]);
    expect(await list("tenantId=tenant-beta")).toEqual([
      "webhook:hubspot:tenant:tenant-beta:id:evt-b",
    ]);
    expect(await list("unattributed=true")).toEqual(["webhook:hubspot:unattributed:id:evt-u"]);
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
    // A mapped delivery whose binding is not armed is quarantined under its tenant.
    const h = harness({
      BINDING_AUTHORITY: { resolveBinding: async () => ({ armed: false, reason: "not armed" }) },
    });
    await postHubSpot(h, JSON.stringify([hubSpotEvent("evt-listed")]));

    const response = await app.request(
      "/admin/quarantine?tenantId=tenant-alpha",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );
    const payload = (await response.json()) as { count: number; entries: unknown[] };

    expect(response.status).toBe(200);
    expect(payload.count).toBe(1);
  });
});

describe("webhook-ingress — provider configuration", () => {
  it("refuses provider configuration without the operator credential", async () => {
    const h = harness();

    const missing = await app.request("/config/hubspot", { method: "GET" }, h.env);
    const wrong = await app.request(
      "/config/hubspot",
      { method: "GET", headers: { "x-service-secret": "not-the-operator-secret" } },
      h.env
    );

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
  });

  it("renders webhook URLs without a tenant and names the mappings that attribute deliveries", async () => {
    const h = harness();

    const response = await app.request(
      "/config/hubspot?tenantId=tenant-alpha",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(payload.targetUrl).toBe("https://ingress.test/webhooks/hubspot");
    expect(JSON.stringify(payload)).not.toContain("tenant-alpha");
    const attribution = payload.attribution as Record<string, unknown>;
    expect(attribution.mapping_keys).toEqual([
      "hubspot:portal:{portalId}:tenant",
      "app:{appId}:tenant",
    ]);
  });

  it("does not treat object prototype names as providers", async () => {
    const h = harness();

    const response = await app.request(
      "/config/constructor",
      { method: "GET", headers: { "x-service-secret": OPERATOR_SECRET } },
      h.env
    );

    expect(response.status).toBe(404);
  });
});

describe("webhook-ingress — checkpoint replay", () => {
  it("reproduces the same handoff from a checkpoint", async () => {
    const h = harness();
    const body = JSON.stringify([hubSpotEvent("evt-7", ALPHA_PORTAL, { objectId: 99 })]);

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

    const response = await replay(h, {
      tenant_id: "tenant-alpha",
      provider: "hubspot",
      source_kind: "webhook",
      reason: "normalizer fix deployed; re-drive the affected window",
    });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(payload.status).toBe("replayed");
    expect(payload.reason).toBe("normalizer fix deployed; re-drive the affected window");
    expect(payload.replayed).toBe(1);
    expect(payload.identical).toBe(1);
    expect(payload.diverged).toBe(0);

    expect(h.sent).toHaveLength(2);
    const replayed = h.sent[1] as { payload: unknown; metadata: Record<string, unknown> };
    expect(replayed.payload).toEqual(original.payload);
    expect(replayed.metadata.delivery_key).toBe(original.metadata.delivery_key);
    const provenance = replayed.metadata.replay as Record<string, unknown>;
    expect(provenance.checkpoint_id).toBe("checkpoint-1");
    expect(provenance.reason).toBe("normalizer fix deployed; re-drive the affected window");
  });

  it("refuses a replay without a reason", async () => {
    const h = harness();

    const missing = await replay(h, { tenant_id: "tenant-alpha", provider: "hubspot" });
    const blank = await replay(h, { tenant_id: "tenant-alpha", provider: "hubspot", reason: "   " });
    const tooLong = await replay(h, {
      tenant_id: "tenant-alpha",
      provider: "hubspot",
      reason: "x".repeat(501),
    });

    expect(missing.status).toBe(400);
    expect(blank.status).toBe(400);
    expect(tooLong.status).toBe(400);
    expect(h.sent).toHaveLength(0);
  });

  it("refuses a replay without a tenant", async () => {
    const h = harness();

    const response = await replay(h, { provider: "hubspot", reason: "operator check" });

    expect(response.status).toBe(400);
  });

  it("refuses a checkpoint that belongs to another tenant", async () => {
    const h = harness();
    h.db.table("ingress_checkpoints").push({
      id: "checkpoint-beta",
      tenant_id: "tenant-beta",
      provider: "hubspot",
      source_kind: "webhook",
      cursor: null,
      high_watermark: "2020-01-01T00:00:00.000Z",
      records_ingested: 0,
      records_quarantined: 0,
      status: "completed",
      job_id: null,
      started_at: "2020-01-01T00:00:00.000Z",
      completed_at: "2020-01-01T00:00:00.000Z",
      created_at: "2020-01-01T00:00:00.000Z",
      updated_at: "2020-01-01T00:00:00.000Z",
    });

    const response = await replay(h, {
      tenant_id: "tenant-alpha",
      provider: "hubspot",
      checkpoint_id: "checkpoint-beta",
      reason: "operator check",
    });

    expect(response.status).toBe(409);
    expect(h.sent).toHaveLength(0);
  });

  it("reports an empty replay window instead of pretending to replay", async () => {
    const h = harness();
    const response = await replay(h, {
      tenant_id: "tenant-alpha",
      provider: "hubspot",
      reason: "operator check",
    });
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
