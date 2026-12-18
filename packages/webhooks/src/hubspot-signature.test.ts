/**
 * HubSpot request signatures.
 *
 * Expected signatures are built here independently of the implementation: the
 * documented source string is concatenated in the test and hashed with Web
 * Crypto. The first group uses the worked examples published in HubSpot's
 * developer documentation ("Validating requests"):
 *   https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation
 *   https://developers.hubspot.com/docs/apps/legacy-apps/authentication/validating-requests
 * The client secrets in that group are HubSpot's published example values, not
 * credentials.
 */

import { describe, expect, it } from "vitest";

import type { IngressSourceDescriptor } from "./contracts";
import { authorizeSource } from "./source-authorization";

const encoder = new TextEncoder();

async function expectedSha256Hex(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(source));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function expectedHmacBase64(secret: string, source: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(source)));
  let binary = "";
  for (const byte of mac) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const SECRET_REF = "HUBSPOT_CLIENT_SECRET";
const SECRET = "test-client-secret";
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const FIVE_MINUTES = 5 * 60 * 1000;

const descriptor: IngressSourceDescriptor = {
  provider: "hubspot",
  source_kind: "webhook",
  enabled: true,
  flow: "A",
  auth: { mode: "hubspot_signature", secret_ref: SECRET_REF, tolerance_seconds: 300 },
};

function verify(request: {
  secret: string | undefined;
  url: string;
  body: string;
  headers: Record<string, string>;
  method?: string;
  nowMs?: number;
}) {
  return authorizeSource({
    descriptor,
    raw_body: request.body,
    headers: request.headers,
    method: request.method ?? "POST",
    url: request.url,
    environment: "test",
    resolveSecret: async (ref) => (ref === SECRET_REF ? request.secret : undefined),
    clock_ms: () => request.nowMs ?? NOW,
  });
}

describe("HubSpot signatures — HubSpot's published examples", () => {
  const exampleSecret = "yyyyyyyy-yyyy-yyyy-yyyy-yyyyyyyyyyyy";

  it("accepts the documented v1 example", async () => {
    const body =
      '[{"eventId":1,"subscriptionId":12345,"portalId":62515,"occurredAt":1564113600000,"subscriptionType":"contact.creation","attemptNumber":0,"objectId":123,"changeSource":"CRM","changeFlag":"NEW","appId":54321}]';

    const decision = await verify({
      secret: exampleSecret,
      url: "https://ingress.test/webhooks/hubspot",
      body,
      headers: {
        "x-hubspot-signature": "232db2615f3d666fe21a8ec971ac7b5402d33b9a925784df3ca654d05f4817de",
        "x-hubspot-signature-version": "v1",
      },
    });

    expect(decision.authorized).toBe(true);
  });

  it("accepts the documented v2 GET and POST examples", async () => {
    const url = "https://www.example.com/webhook_uri";

    const get = await verify({
      secret: exampleSecret,
      method: "GET",
      url,
      body: "",
      headers: {
        "x-hubspot-signature": "eee2dddcc73c94d699f5e395f4b9d454a069a6855fbfa152e91e88823087200e",
        "x-hubspot-signature-version": "v2",
      },
    });
    const post = await verify({
      secret: exampleSecret,
      method: "POST",
      url,
      body: '{"example_field":"example_value"}',
      headers: {
        "x-hubspot-signature": "9569219f8ba981ffa6f6f16aa0f48637d35d728c7e4d93d0d52efaa512af7900",
        "x-hubspot-signature-version": "v2",
      },
    });

    expect(get.authorized).toBe(true);
    expect(post.authorized).toBe(true);
  });

  it("accepts the documented v3 example within five minutes of its timestamp, and rejects it later", async () => {
    const timestamp = 1752613922216;
    const request = {
      secret: "cfc68c0b-4b4e-4ef8-b764-95350e4ea479",
      url: "https://webhook.site/335453f5-94b3-49d9-b684-a55354d4b8df",
      body: '[{"eventId":531833541,"subscriptionId":3923621,"portalId":48807704,"appId":16111050,"occurredAt":1752613920733,"subscriptionType":"contact.creation","attemptNumber":0,"objectId":138017612137,"changeFlag":"CREATED","changeSource":"CRM_UI","sourceId":"userId:76023669"}]',
      headers: {
        "x-hubspot-signature-v3": "gbj1XPRvUt0noT7i7fXfTzOD4sLzQmf0VT28ZYq0EYg=",
        "x-hubspot-request-timestamp": String(timestamp),
      },
    };

    const fresh = await verify({ ...request, nowMs: timestamp + 1_000 });
    const stale = await verify({ ...request, nowMs: timestamp + FIVE_MINUTES + 1 });

    expect(fresh.authorized).toBe(true);
    expect(stale.authorized).toBe(false);
    expect(stale.reason_code).toBe("signature_invalid");
  });
});

describe("HubSpot signatures — vectors computed in the test", () => {
  const body = JSON.stringify([{ eventId: 7, portalId: 101, subscriptionType: "deal.creation" }]);
  const tampered = JSON.stringify([{ eventId: 7, portalId: 202, subscriptionType: "deal.creation" }]);

  it("verifies v1 over the client secret and body, and rejects a tampered body", async () => {
    const headers = {
      "x-hubspot-signature": await expectedSha256Hex(`${SECRET}${body}`),
      "x-hubspot-signature-version": "v1",
    };
    const url = "https://ingress.test/webhooks/hubspot";

    expect((await verify({ secret: SECRET, url, body, headers })).authorized).toBe(true);
    const forged = await verify({ secret: SECRET, url, body: tampered, headers });
    expect(forged.authorized).toBe(false);
    expect(forged.reason_code).toBe("signature_invalid");
  });

  it("verifies v2 over the client secret, method, exact URI and body", async () => {
    const url = "https://ingress.test/webhooks/hubspot?portal=101&flag=a%3Ab";
    const headers = {
      "x-hubspot-signature": await expectedSha256Hex(`${SECRET}POST${url}${body}`),
      "x-hubspot-signature-version": "v2",
    };

    expect((await verify({ secret: SECRET, url, body, headers })).authorized).toBe(true);

    const tamperedBody = await verify({ secret: SECRET, url, body: tampered, headers });
    const otherUri = await verify({
      secret: SECRET,
      url: "https://ingress.test/webhooks/hubspot?portal=202&flag=a%3Ab",
      body,
      headers,
    });
    const otherMethod = await verify({ secret: SECRET, method: "PUT", url, body, headers });
    expect(tamperedBody.reason_code).toBe("signature_invalid");
    expect(otherUri.reason_code).toBe("signature_invalid");
    expect(otherMethod.reason_code).toBe("signature_invalid");
  });

  it("verifies v3 over method, URI with the query escapes decoded, body and timestamp", async () => {
    // As received: the path keeps %2F, the query escapes are decoded before signing,
    // and the fragment is not part of the signed URI.
    const url = "https://ingress.test/webhooks/hub%2Fspot?source=crm%3Acontacts%2Clists&next=%2Fdone#ignored";
    const signedUri = "https://ingress.test/webhooks/hub%2Fspot?source=crm:contacts,lists&next=/done";
    const timestamp = String(NOW - 60_000);
    const headers = {
      "x-hubspot-signature-v3": await expectedHmacBase64(SECRET, `POST${signedUri}${body}${timestamp}`),
      "x-hubspot-request-timestamp": timestamp,
    };

    expect((await verify({ secret: SECRET, url, body, headers })).authorized).toBe(true);

    const forged = await verify({ secret: SECRET, url, body: tampered, headers });
    expect(forged.authorized).toBe(false);
    expect(forged.reason_code).toBe("signature_invalid");

    // A signature over the undecoded URI is not what HubSpot sends.
    const undecoded = await verify({
      secret: SECRET,
      url,
      body,
      headers: {
        ...headers,
        "x-hubspot-signature-v3": await expectedHmacBase64(
          SECRET,
          `POST${url.split("#")[0]}${body}${timestamp}`
        ),
      },
    });
    expect(undecoded.authorized).toBe(false);
  });

  it("rejects v3 timestamps outside five minutes, in either direction", async () => {
    const url = "https://ingress.test/webhooks/hubspot";
    const signedAt = async (timestamp: number) => ({
      "x-hubspot-signature-v3": await expectedHmacBase64(SECRET, `POST${url}${body}${timestamp}`),
      "x-hubspot-request-timestamp": String(timestamp),
    });

    const withinWindow = await verify({ secret: SECRET, url, body, headers: await signedAt(NOW - 4 * 60_000) });
    const stale = await verify({ secret: SECRET, url, body, headers: await signedAt(NOW - FIVE_MINUTES - 1) });
    const future = await verify({ secret: SECRET, url, body, headers: await signedAt(NOW + FIVE_MINUTES + 1) });
    const seconds = await verify({
      secret: SECRET,
      url,
      body,
      headers: await signedAt(Math.floor(NOW / 1000)),
    });

    expect(withinWindow.authorized).toBe(true);
    for (const decision of [stale, future, seconds]) {
      expect(decision.authorized).toBe(false);
      expect(decision.reason_code).toBe("signature_invalid");
      expect(decision.reason_detail).toMatch(/outside the accepted window/);
    }
  });

  it("requires a numeric v3 timestamp", async () => {
    const url = "https://ingress.test/webhooks/hubspot";
    const signature = await expectedHmacBase64(SECRET, `POST${url}${body}${NOW}`);

    const missing = await verify({
      secret: SECRET,
      url,
      body,
      headers: { "x-hubspot-signature-v3": signature },
    });
    const malformed = await verify({
      secret: SECRET,
      url,
      body,
      headers: { "x-hubspot-signature-v3": signature, "x-hubspot-request-timestamp": "soon" },
    });

    expect(missing.reason_code).toBe("signature_missing");
    expect(malformed.reason_code).toBe("signature_invalid");
  });
});

describe("HubSpot signatures — version selection and failures", () => {
  const url = "https://ingress.test/webhooks/hubspot";
  const body = JSON.stringify([{ eventId: 9, portalId: 101 }]);

  it("lets a present v3 signature decide, even next to a valid v1 signature", async () => {
    const decision = await verify({
      secret: SECRET,
      url,
      body,
      headers: {
        "x-hubspot-signature-v3": await expectedHmacBase64("not-the-secret", `POST${url}${body}${NOW}`),
        "x-hubspot-request-timestamp": String(NOW),
        "x-hubspot-signature": await expectedSha256Hex(`${SECRET}${body}`),
        "x-hubspot-signature-version": "v1",
      },
    });

    expect(decision.authorized).toBe(false);
    expect(decision.reason_code).toBe("signature_invalid");
  });

  it("rejects an older signature that does not declare its version", async () => {
    const signature = await expectedSha256Hex(`${SECRET}${body}`);

    const undeclared = await verify({
      secret: SECRET,
      url,
      body,
      headers: { "x-hubspot-signature": signature },
    });
    const unknown = await verify({
      secret: SECRET,
      url,
      body,
      headers: { "x-hubspot-signature": signature, "x-hubspot-signature-version": "v4" },
    });

    expect(undeclared.reason_code).toBe("signature_missing");
    expect(unknown.reason_code).toBe("signature_invalid");
  });

  it("rejects a request with no HubSpot signature", async () => {
    const decision = await verify({ secret: SECRET, url, body, headers: {} });

    expect(decision.authorized).toBe(false);
    expect(decision.reason_code).toBe("signature_missing");
  });

  it("rejects every version when the client secret is not configured", async () => {
    const decision = await verify({
      secret: undefined,
      url,
      body,
      headers: {
        "x-hubspot-signature": await expectedSha256Hex(`${SECRET}${body}`),
        "x-hubspot-signature-version": "v1",
      },
    });

    expect(decision.authorized).toBe(false);
    expect(decision.reason_code).toBe("secret_unavailable");
  });
});
