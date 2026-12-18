import { describe, expect, it, vi } from "vitest";

import type {
  IngressEnvelope,
  IngressSourceDescriptor,
  PipelineHandoff,
  TenantAttribution,
} from "./contracts";
import { createMemoryCheckpointStore } from "./checkpoint";
import { createMemoryDeliveryLedger } from "./idempotency-ledger";
import { createMemoryQuarantine } from "./quarantine";
import { ingest, summarizeOutcomes, type IngressDeps } from "./ingress";
import { executeReplay, planReplay } from "./replay";
import { deriveDeliveryKey, digestPayload } from "./delivery-key";
import { credentialMatches, timingSafeEqual } from "./source-authorization";

const TENANT = "tenant-alpha";
const SECRET = "test-secret-value";

function hmacDescriptor(provider = "hubspot"): IngressSourceDescriptor {
  return {
    provider,
    source_kind: "webhook",
    enabled: true,
    flow: "A",
    auth: {
      mode: "hmac_sha256",
      secret_ref: "HUBSPOT_WEBHOOK_SECRET",
      header: "x-hubspot-signature",
      encoding: "hex",
      signed_payload: "body",
    },
  };
}

async function sign(body: string, secret = SECRET): Promise<string> {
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
  deps: IngressDeps;
  enqueued: PipelineHandoff[];
  secrets: Map<string, string>;
  failEnqueue: { value: boolean };
}

function harness(overrides: Partial<IngressDeps> = {}): Harness {
  const enqueued: PipelineHandoff[] = [];
  const secrets = new Map<string, string>([["HUBSPOT_WEBHOOK_SECRET", SECRET]]);
  const failEnqueue = { value: false };

  const deps: IngressDeps = {
    ledger: createMemoryDeliveryLedger(),
    quarantine: createMemoryQuarantine(),
    checkpoints: createMemoryCheckpointStore(),
    resolveSource: (provider) => (provider === "hubspot" ? hmacDescriptor() : undefined),
    resolveSecret: async (ref) => secrets.get(ref),
    enqueue: async (handoff) => {
      if (failEnqueue.value) throw new Error("queue unavailable");
      enqueued.push(handoff);
    },
    resolveBinding: async () => ({ armed: true }),
    maxAttempts: 5,
    environment: "test",
    now: () => "2026-11-05T00:00:00.000Z",
    newId: () => "00000000-0000-5000-8000-000000000000",
    ...overrides,
  };

  return { deps, enqueued, secrets, failEnqueue };
}

async function envelope(
  body: string,
  overrides: Partial<IngressEnvelope> = {}
): Promise<IngressEnvelope> {
  return {
    source_kind: "webhook",
    provider: "hubspot",
    delivery_id: "delivery-1",
    tenant_id: TENANT,
    event_type: "contact.creation",
    raw_body: body,
    headers: {
      "x-hubspot-signature": await sign(body),
      "content-type": "application/json",
      "user-agent": "HubSpot-Webhook/1.0",
    },
    received_at: "2026-11-05T00:00:00.000Z",
    trace_id: "trace-1",
    ...overrides,
  };
}

describe("ingress — duplicate delivery", () => {
  it("does not create a second record for a redelivered event", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 42, eventType: "contact.creation" });

    const first = await ingest(
      { envelope: await envelope(body), method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );
    const second = await ingest(
      { envelope: await envelope(body), method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(first.disposition).toBe("accepted");
    expect(first.handoff_confirmed).toBe(true);
    expect(second.disposition).toBe("duplicate");
    expect(second.duplicates).toBe(1);
    expect(second.handoff_confirmed).toBe(true);
    expect(h.enqueued).toHaveLength(1);
  });

  it("collapses concurrent deliveries of the same event to a single record", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 7 });
    const env = await envelope(body);

    const results = await Promise.all([
      ingest({ envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" }, h.deps),
      ingest({ envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" }, h.deps),
    ]);

    const accepted = results.filter((r) => r.disposition === "accepted");
    const duplicates = results.filter((r) => r.disposition === "duplicate");
    expect(accepted).toHaveLength(1);
    expect(duplicates).toHaveLength(1);
    expect(h.enqueued).toHaveLength(1);
  });

  it("keys on the body digest when the provider supplies no delivery id", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 9 });
    const env = await envelope(body, { delivery_id: null });

    const first = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );
    const second = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(first.disposition).toBe("accepted");
    expect(second.disposition).toBe("duplicate");
    expect(h.enqueued).toHaveLength(1);
  });
});

describe("ingress — malformed payload", () => {
  it("quarantines an unparseable body with provenance instead of dropping it", async () => {
    const h = harness();
    const body = "{ this is not json";
    const env = await envelope(body);

    const outcome = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot", remote_ip: "203.0.113.9" },
      h.deps
    );

    expect(outcome.disposition).toBe("quarantined");
    expect(outcome.reason_code).toBe("malformed_payload");
    expect(outcome.http_status).toBe(400);
    expect(h.enqueued).toHaveLength(0);

    const quarantined = await h.deps.quarantine.list({ tenant_id: TENANT });
    expect(quarantined).toHaveLength(1);
    expect(quarantined[0].raw_body).toBe(body);
    expect(quarantined[0].provenance.provider).toBe("hubspot");
    expect(quarantined[0].provenance.trace_id).toBe("trace-1");
    expect(quarantined[0].provenance.remote_ip).toBe("203.0.113.9");
    expect(quarantined[0].provenance.payload_digest).toBe(await digestPayload(body));
  });

  it("quarantines a non-object payload", async () => {
    const h = harness();
    const body = "[1,2,3]";
    const outcome = await ingest(
      { envelope: await envelope(body), method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(outcome.disposition).toBe("quarantined");
    expect(outcome.reason_code).toBe("payload_not_object");
    expect(h.enqueued).toHaveLength(0);
  });

  it("quarantines a record that cannot be attributed to a tenant", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 1 });
    const outcome = await ingest(
      {
        envelope: await envelope(body, { tenant_id: null }),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );

    expect(outcome.disposition).toBe("quarantined");
    expect(outcome.reason_code).toBe("tenant_unresolved");
    expect(h.enqueued).toHaveLength(0);
  });
});

describe("ingress — unauthorized source", () => {
  it("rejects a source whose credential is not configured, and persists no payload", async () => {
    const h = harness();
    h.secrets.delete("HUBSPOT_WEBHOOK_SECRET");
    const body = JSON.stringify({ objectId: 5 });

    const outcome = await ingest(
      { envelope: await envelope(body), method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(outcome.disposition).toBe("rejected");
    expect(outcome.reason_code).toBe("secret_unavailable");
    expect(outcome.http_status).toBe(401);
    expect(h.enqueued).toHaveLength(0);

    const quarantined = await h.deps.quarantine.list({});
    expect(quarantined).toHaveLength(0);

    const ledger = await h.deps.ledger.list({ tenant_id: TENANT });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].status).toBe("rejected");
    expect(ledger[0].envelope).toBeUndefined();
  });

  it("rejects an unregistered provider", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 5 });
    const outcome = await ingest(
      {
        envelope: await envelope(body, { provider: "unknown-vendor" }),
        method: "POST",
        url: "https://ingress.test/webhooks/unknown-vendor",
      },
      h.deps
    );

    expect(outcome.disposition).toBe("rejected");
    expect(outcome.reason_code).toBe("source_not_registered");
    expect(h.enqueued).toHaveLength(0);
  });

  it("rejects a bad signature", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 5 });
    const env = await envelope(body);
    env.headers["x-hubspot-signature"] = "deadbeef";

    const outcome = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(outcome.disposition).toBe("rejected");
    expect(outcome.reason_code).toBe("signature_invalid");
    expect(h.enqueued).toHaveLength(0);
  });

  it("rejects a missing signature header", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 5 });
    const env = await envelope(body);
    delete env.headers["x-hubspot-signature"];

    const outcome = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(outcome.disposition).toBe("rejected");
    expect(outcome.reason_code).toBe("signature_missing");
  });

  it("never accepts an unauthenticated source in production", async () => {
    const h = harness({
      environment: "production",
      resolveSource: () => ({
        provider: "internal",
        source_kind: "host_push",
        enabled: true,
        flow: "A",
        auth: { mode: "none", allow_unauthenticated: true },
      }),
    });
    const body = JSON.stringify({ objectId: 5 });
    const outcome = await ingest(
      {
        envelope: await envelope(body, { provider: "internal", source_kind: "host_push" }),
        method: "POST",
        url: "https://ingress.test/webhooks/internal",
      },
      h.deps
    );

    expect(outcome.disposition).toBe("rejected");
    expect(outcome.reason_code).toBe("unauthorized_source");
    expect(h.enqueued).toHaveLength(0);
  });
});

describe("ingress — unconfirmed handoff", () => {
  it("reports unknown and releases the claim so a retry can succeed", async () => {
    const h = harness();
    h.failEnqueue.value = true;
    const body = JSON.stringify({ objectId: 11 });
    const env = await envelope(body);

    const failed = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(failed.disposition).toBe("unknown");
    expect(failed.reason_code).toBe("handoff_unconfirmed");
    expect(failed.handoff_confirmed).toBe(false);
    expect(failed.http_status).toBe(503);

    h.failEnqueue.value = false;
    const retried = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(retried.disposition).toBe("accepted");
    expect(h.enqueued).toHaveLength(1);
  });
});

describe("ingress — checkpoint replay", () => {
  it("reproduces the same normalized handoff from a checkpoint", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 100, eventType: "contact.creation" });
    const env = await envelope(body);

    const accepted = await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );
    expect(accepted.disposition).toBe("accepted");

    const checkpoint = await h.deps.checkpoints.open({
      id: "checkpoint-1",
      tenant_id: TENANT,
      provider: "hubspot",
      source_kind: "webhook",
      started_at: "2026-11-04T00:00:00.000Z",
    });
    await h.deps.checkpoints.advance(checkpoint.id, {
      high_watermark: "2026-11-04T00:00:00.000Z",
      records_ingested: 1,
      status: "completed",
      completed_at: "2026-11-05T00:00:00.000Z",
      updated_at: "2026-11-05T00:00:00.000Z",
    });

    const plan = await planReplay(h.deps, {
      tenant_id: TENANT,
      provider: "hubspot",
      source_kind: "webhook",
    });

    expect(plan.deliveries).toHaveLength(1);
    expect(plan.deliveries[0].identical_to_original).toBe(true);

    const original = h.enqueued[0];
    const result = await executeReplay(plan, h.deps, { reason: "  downstream normalizer fix  " });

    expect(result.replayed).toBe(1);
    expect(result.identical).toBe(1);
    expect(result.diverged).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.reason).toBe("downstream normalizer fix");

    const replayed = h.enqueued[1];
    expect(replayed.payload).toEqual(original.payload);
    expect(replayed.tenant_id).toBe(original.tenant_id);
    expect(replayed.source).toBe(original.source);
    expect(replayed.metadata.delivery_key).toBe(original.metadata.delivery_key);
    expect(replayed.metadata.replay?.checkpoint_id).toBe("checkpoint-1");
    expect(replayed.metadata.replay?.reason).toBe("downstream normalizer fix");
  });

  it("refuses to replay without a stated reason", async () => {
    const h = harness();
    await ingest(
      {
        envelope: await envelope(JSON.stringify({ objectId: 101 })),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );
    await h.deps.checkpoints.open({
      id: "checkpoint-2",
      tenant_id: TENANT,
      provider: "hubspot",
      source_kind: "webhook",
      started_at: "2026-11-04T00:00:00.000Z",
    });
    const plan = await planReplay(h.deps, {
      tenant_id: TENANT,
      provider: "hubspot",
      source_kind: "webhook",
    });

    await expect(executeReplay(plan, h.deps, { reason: "   " })).rejects.toThrow(
      /replay_reason_required/
    );
    expect(h.enqueued).toHaveLength(1);
  });

  it("refuses a checkpoint that belongs to another tenant", async () => {
    const h = harness();
    await h.deps.checkpoints.open({
      id: "checkpoint-beta",
      tenant_id: "tenant-beta",
      provider: "hubspot",
      source_kind: "webhook",
      started_at: "2026-11-04T00:00:00.000Z",
    });

    await expect(
      planReplay(h.deps, {
        tenant_id: TENANT,
        provider: "hubspot",
        source_kind: "webhook",
        checkpoint_id: "checkpoint-beta",
      })
    ).rejects.toThrow(/replay_checkpoint_mismatch/);
  });

  it("reports an empty replay window rather than silently doing nothing", async () => {
    const h = harness();
    await expect(
      planReplay(h.deps, { tenant_id: TENANT, provider: "hubspot", source_kind: "webhook" })
    ).rejects.toThrow(/replay_window_empty/);
  });
});

describe("operator credential comparison", () => {
  it("matches only the configured credential, whatever the presented length", async () => {
    expect(await credentialMatches("operator-secret", "operator-secret")).toBe(true);
    expect(await credentialMatches("operator-secreT", "operator-secret")).toBe(false);
    expect(await credentialMatches("x", "operator-secret")).toBe(false);
    expect(await credentialMatches("operator-secret-and-more", "operator-secret")).toBe(false);
    expect(await credentialMatches(undefined, "operator-secret")).toBe(false);
    expect(await credentialMatches("", "")).toBe(false);
  });

  it("compares equal-length values without short-circuiting on content", () => {
    expect(timingSafeEqual("abcdef", "abcdef")).toBe(true);
    expect(timingSafeEqual("abcdef", "abcdeg")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});

describe("delivery listing", () => {
  it("lists deliveries no tenant was attributed to only when asked explicitly", async () => {
    const h = harness();
    await ingest(
      {
        envelope: await envelope(JSON.stringify({ objectId: 1 }), {
          tenant_id: null,
          tenant_attribution: {
            status: "unverified",
            mapping_keys: [],
            mapped_tenant_ids: [],
            claimed_tenant_id: TENANT,
          },
        }),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );
    await ingest(
      {
        envelope: await envelope(JSON.stringify({ objectId: 2 }), { delivery_id: "delivery-2" }),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );

    const unattributed = await h.deps.ledger.list({ unattributed: true });
    const alpha = await h.deps.ledger.list({ tenant_id: TENANT });

    expect(unattributed.map((row) => row.delivery_key)).toEqual([
      "webhook:hubspot:unattributed:id:delivery-1",
    ]);
    expect(alpha.map((row) => row.delivery_key)).toEqual([
      "webhook:hubspot:tenant:tenant-alpha:id:delivery-2",
    ]);
  });
});

describe("quarantine listing", () => {
  it("lists entries no tenant was attributed to only when asked explicitly", async () => {
    let sequence = 0;
    const h = harness({ newId: () => `quarantine-${(sequence += 1)}` });
    await ingest(
      {
        envelope: await envelope("{ broken", {
          tenant_id: null,
          tenant_attribution: {
            status: "unverified",
            mapping_keys: [],
            mapped_tenant_ids: [],
            claimed_tenant_id: TENANT,
          },
        }),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );
    await ingest(
      {
        envelope: await envelope("{ broken too", { delivery_id: "delivery-2" }),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );

    const unattributed = await h.deps.quarantine.list({ unattributed: true });
    const alpha = await h.deps.quarantine.list({ tenant_id: TENANT });

    expect(unattributed).toHaveLength(1);
    expect(unattributed[0].raw_body).toBe("{ broken");
    expect(alpha).toHaveLength(1);
    expect(alpha[0].raw_body).toBe("{ broken too");
  });
});

describe("ingress — batch summary", () => {
  it("reports partial when some events in a batch are quarantined", async () => {
    const h = harness();
    const good = await ingest(
      {
        envelope: await envelope(JSON.stringify({ objectId: 1 }), { delivery_id: "a" }),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );
    const bad = await ingest(
      {
        envelope: await envelope("{broken", { delivery_id: "b" }),
        method: "POST",
        url: "https://ingress.test/webhooks/hubspot",
      },
      h.deps
    );

    const summary = summarizeOutcomes([good, bad]);
    expect(summary.disposition).toBe("partial");
    expect(summary.accepted).toBe(1);
    expect(summary.quarantined).toBe(1);
    expect(summary.handoff_confirmed).toBe(false);
  });
});

describe("delivery key", () => {
  it("is stable across receive time and trace id", async () => {
    const digest = await digestPayload("{}");
    const a = deriveDeliveryKey({
      source_kind: "webhook",
      provider: "HubSpot",
      tenant_id: TENANT,
      delivery_id: "abc",
      payload_digest: digest,
    });
    const b = deriveDeliveryKey({
      source_kind: "webhook",
      provider: "hubspot",
      tenant_id: TENANT,
      delivery_id: "abc",
      payload_digest: digest,
    });
    expect(a).toBe(b);
    expect(a).toBe("webhook:hubspot:tenant:tenant-alpha:id:abc");
  });

  it("is scoped to the tenant, so two tenants never share a key", async () => {
    const digest = await digestPayload("{}");
    const input = { source_kind: "webhook" as const, provider: "hubspot", payload_digest: digest };

    expect(deriveDeliveryKey({ ...input, tenant_id: "tenant-alpha", delivery_id: "abc" })).not.toBe(
      deriveDeliveryKey({ ...input, tenant_id: "tenant-beta", delivery_id: "abc" })
    );
    expect(deriveDeliveryKey({ ...input, tenant_id: "tenant-alpha", delivery_id: null })).not.toBe(
      deriveDeliveryKey({ ...input, tenant_id: "tenant-beta", delivery_id: null })
    );
  });

  it("marks a delivery with no verified tenant as unattributed", async () => {
    const digest = await digestPayload("{}");
    const input = { source_kind: "webhook" as const, provider: "hubspot", payload_digest: digest };

    expect(deriveDeliveryKey({ ...input, tenant_id: null, delivery_id: "abc" })).toBe(
      "webhook:hubspot:unattributed:id:abc"
    );
    expect(deriveDeliveryKey({ ...input, tenant_id: "  ", delivery_id: "abc" })).toBe(
      "webhook:hubspot:unattributed:id:abc"
    );
    // A tenant literally named "unattributed" is still a tenant-scoped key.
    expect(deriveDeliveryKey({ ...input, tenant_id: "unattributed", delivery_id: "abc" })).toBe(
      "webhook:hubspot:tenant:unattributed:id:abc"
    );
  });

  it("encodes the tenant so a colon in it cannot shift the key segments", async () => {
    const digest = await digestPayload("{}");
    const input = { source_kind: "webhook" as const, provider: "hubspot", payload_digest: digest };

    expect(deriveDeliveryKey({ ...input, tenant_id: "x:id", delivery_id: "y" })).not.toBe(
      deriveDeliveryKey({ ...input, tenant_id: "x", delivery_id: "id:y" })
    );
  });
});

describe("ingress — tenant attribution", () => {
  const url = "https://ingress.test/webhooks/hubspot";

  function attribution(overrides: Partial<TenantAttribution> = {}): TenantAttribution {
    return {
      status: "verified",
      mapping_keys: ["hubspot:portal:101:tenant"],
      mapped_tenant_ids: [TENANT],
      ...overrides,
    };
  }

  it("credits a delivery whose tenant a provider-account mapping verified", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 1 });

    const outcome = await ingest(
      {
        envelope: await envelope(body, { tenant_attribution: attribution() }),
        method: "POST",
        url,
      },
      h.deps
    );

    expect(outcome.disposition).toBe("accepted");
    expect(outcome.tenant_id).toBe(TENANT);
    expect(outcome.delivery_key).toBe("webhook:hubspot:tenant:tenant-alpha:id:delivery-1");
    expect(h.enqueued).toHaveLength(1);
    expect(h.enqueued[0].tenant_id).toBe(TENANT);
  });

  it("quarantines an unmapped delivery as tenant_unverified even when a tenant is claimed", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 2 });

    const outcome = await ingest(
      {
        envelope: await envelope(body, {
          tenant_id: "tenant-claimed",
          tenant_attribution: attribution({
            status: "unverified",
            mapped_tenant_ids: [],
            claimed_tenant_id: "tenant-claimed",
          }),
        }),
        method: "POST",
        url,
      },
      h.deps
    );

    expect(outcome.disposition).toBe("quarantined");
    expect(outcome.reason_code).toBe("tenant_unverified");
    expect(outcome.http_status).toBe(422);
    expect(outcome.tenant_id).toBeUndefined();
    expect(outcome.delivery_key).toBe("webhook:hubspot:unattributed:id:delivery-1");
    expect(h.enqueued).toHaveLength(0);

    // The claimed tenant is kept for the operator, but nothing is filed under it.
    expect(await h.deps.quarantine.list({ tenant_id: "tenant-claimed" })).toHaveLength(0);
    expect(await h.deps.ledger.list({ tenant_id: "tenant-claimed" })).toHaveLength(0);
    const [entry] = await h.deps.quarantine.list({});
    expect(entry.tenant_id).toBeUndefined();
    expect(entry.reason_code).toBe("tenant_unverified");
    expect(entry.raw_body).toBe(body);
    expect(entry.provenance.tenant_attribution?.claimed_tenant_id).toBe("tenant-claimed");
  });

  it("quarantines a delivery whose claimed tenant disagrees with the mapping as tenant_conflict", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 3 });

    const outcome = await ingest(
      {
        envelope: await envelope(body, {
          tenant_id: null,
          tenant_attribution: attribution({
            status: "conflict",
            mapped_tenant_ids: [TENANT],
            claimed_tenant_id: "tenant-beta",
          }),
        }),
        method: "POST",
        url,
      },
      h.deps
    );

    expect(outcome.disposition).toBe("quarantined");
    expect(outcome.reason_code).toBe("tenant_conflict");
    expect(outcome.delivery_key).toBe("webhook:hubspot:unattributed:id:delivery-1");
    expect(h.enqueued).toHaveLength(0);
    expect(await h.deps.quarantine.list({ tenant_id: TENANT })).toHaveLength(0);
    expect(await h.deps.quarantine.list({ tenant_id: "tenant-beta" })).toHaveLength(0);
  });

  it("does not honour a verified status for a tenant the mapping did not resolve", async () => {
    const h = harness();

    const outcome = await ingest(
      {
        envelope: await envelope(JSON.stringify({ objectId: 4 }), {
          tenant_id: "tenant-beta",
          tenant_attribution: attribution({ mapped_tenant_ids: [TENANT] }),
        }),
        method: "POST",
        url,
      },
      h.deps
    );

    expect(outcome.disposition).toBe("quarantined");
    expect(outcome.reason_code).toBe("tenant_unverified");
    expect(h.enqueued).toHaveLength(0);
  });

  it("keeps an unattributed delivery idempotent", async () => {
    const h = harness();
    const env = await envelope(JSON.stringify({ objectId: 5 }), {
      tenant_id: null,
      tenant_attribution: attribution({ status: "unverified", mapped_tenant_ids: [] }),
    });

    const first = await ingest({ envelope: env, method: "POST", url }, h.deps);
    const second = await ingest({ envelope: env, method: "POST", url }, h.deps);

    expect(first.reason_code).toBe("tenant_unverified");
    expect(second.disposition).toBe("quarantined");
    expect(second.delivery_key).toBe(first.delivery_key);
    expect(await h.deps.quarantine.list({})).toHaveLength(1);
    expect(h.enqueued).toHaveLength(0);
  });

  it("accepts the same provider delivery for two tenants as two records", async () => {
    const h = harness();
    const body = JSON.stringify({ objectId: 6 });

    const alpha = await ingest(
      {
        envelope: await envelope(body, { tenant_attribution: attribution() }),
        method: "POST",
        url,
      },
      h.deps
    );
    const beta = await ingest(
      {
        envelope: await envelope(body, {
          tenant_id: "tenant-beta",
          tenant_attribution: attribution({
            mapping_keys: ["hubspot:portal:202:tenant"],
            mapped_tenant_ids: ["tenant-beta"],
          }),
        }),
        method: "POST",
        url,
      },
      h.deps
    );

    expect(alpha.disposition).toBe("accepted");
    expect(beta.disposition).toBe("accepted");
    expect(alpha.delivery_key).not.toBe(beta.delivery_key);
    expect(h.enqueued.map((handoff) => handoff.tenant_id)).toEqual([TENANT, "tenant-beta"]);
    expect(await h.deps.ledger.list({})).toHaveLength(2);
  });
});

describe("ingress — enqueue is never called for rejected deliveries", () => {
  it("keeps the enqueue spy untouched", async () => {
    const enqueue = vi.fn(async () => undefined);
    const h = harness({ enqueue });
    const env = await envelope(JSON.stringify({ objectId: 1 }));
    env.headers["x-hubspot-signature"] = "nope";

    await ingest(
      { envelope: env, method: "POST", url: "https://ingress.test/webhooks/hubspot" },
      h.deps
    );

    expect(enqueue).not.toHaveBeenCalled();
  });
});
