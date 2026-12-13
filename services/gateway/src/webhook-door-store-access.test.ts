/** The production door retains verified main/live signature dispatch. The
 * unfinished capture-grant resolver is tested independently, never injected
 * as an allow bypass into the real handler. */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { authorizeWebhookCapture, resolveWebhookCaptureAuthorizer, webhookCaptureRejection, type WebhookCaptureAuthorizer } from "./webhook-store-access";
const secret = "fixture-github-secret";
const body = JSON.stringify({ installation: { id: 99 }, action: "opened" });
function request(provider = "github", signature = true, payload = body) {
  return new Request(`https://gateway.spineworkspace.com/webhooks/${provider}`, { method: "POST",
    headers: signature ? { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` } : {},
    body: payload });
}
function fixture() {
  const ingress = vi.fn(async (_request: Request) => new Response("ingress ok"));
  const billing = vi.fn(async (_request: Request) => new Response("billing ok"));
  const env = {
    DB: { prepare: vi.fn(() => ({ bind: vi.fn().mockReturnThis(), first: vi.fn(async () => null) })) },
    WEBHOOK_INGRESS: { fetch: ingress }, BILLING: { fetch: billing },
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
    SESSIONS: { get: vi.fn(async () => null), put: vi.fn(async () => undefined) },
    GITHUB_WEBHOOK_SECRET: secret,
  } as unknown as Env;
  return { env, ingress, billing };
}
const context = () => ({ waitUntil: vi.fn(), passThroughOnException: vi.fn() }) as unknown as ExecutionContext;
beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => undefined); });
afterEach(() => vi.restoreAllMocks());
describe("production signed webhook compatibility", () => {
  it("forwards valid GitHub bytes unchanged without a synthetic store grant", async () => {
    const f = fixture();
    const response = await gateway.fetch(request(), f.env, context());
    expect(response.status).toBe(200);
    expect(f.ingress).toHaveBeenCalledTimes(1);
    expect(await f.ingress.mock.calls[0][0].text()).toBe(body);
  });
  it.each(["tampered", "missing-signature", "missing-secret", "unknown", "nango"])("rejects %s before ingress", async scenario => {
    const f = fixture();
    if (scenario === "missing-secret") delete f.env.GITHUB_WEBHOOK_SECRET;
    const response = await gateway.fetch(request(
      ["unknown", "nango"].includes(scenario) ? scenario : "github",
      scenario !== "missing-signature", scenario === "tampered" ? "changed" : body,
    ), f.env, context());
    expect(response.status).toBe(401);
    expect(f.ingress).not.toHaveBeenCalled();
  });
  it("keeps billing verification with its existing billing owner", async () => {
    const f = fixture();
    const response = await gateway.fetch(request("billing/stripe", false), f.env, context());
    expect(response.status).toBe(200);
    expect(f.billing).toHaveBeenCalledTimes(1);
    expect(f.ingress).not.toHaveBeenCalled();
  });
});
describe("deferred capture access contract remains fail-closed", () => {
  it("an unresolved authority never supplies permission", async () => {
    expect(await authorizeWebhookCapture(resolveWebhookCaptureAuthorizer({}), { provider: "github", request: request() }))
      .toMatchObject({ allowed: false, code: "STORE_ACCESS_UNAVAILABLE" });
  });
  it.each([null, {}, { allowed: "yes" }, { allowed: false, code: "unknown" }])("rejects malformed authority decisions", async value => {
    const authorizer = (async () => value) as unknown as WebhookCaptureAuthorizer;
    expect(await authorizeWebhookCapture(authorizer, { provider: "github", request: request() }))
      .toMatchObject({ allowed: false, code: "STORE_ACCESS_UNAVAILABLE" });
  });
  it("contains authority errors and keeps denial reasons out of response bodies", async () => {
    expect(await authorizeWebhookCapture(async () => { throw new Error("internal"); }, { provider: "github", request: request() }))
      .toMatchObject({ allowed: false, code: "STORE_ACCESS_UNAVAILABLE" });
    const response = webhookCaptureRejection({ allowed: false, code: "STORE_ACCESS_DENIED", reason: "private" });
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("private");
  });
});
