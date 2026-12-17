import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const identity = vi.hoisted(() => ({ claims: null as null | { sub: string; email: string; exp: number } }));
vi.mock("@spineworkspace/types", async original => ({
  ...await original<typeof import("@spineworkspace/types")>(), verifyNeonAuthJwt: vi.fn(async () => identity.claims),
}));
import { handleOAuthAuthorize, handleOAuthLogin, type OAuthAuthServerEnv } from "./lib/oauth-auth-server";

const origin = "https://auth.example.test", provider = "https://identity.example.test/auth";
let store: Map<string, string>, env: OAuthAuthServerEnv, fetcher: ReturnType<typeof vi.fn>, members: Array<{ user_id: string; tenant_id: string; role: string }>;
const time = Date.parse("2026-11-01T12:00:00Z");
function seed(id = "txn-fixture") {
  store.set(`oauth_txn:${id}`, JSON.stringify({ txn_id: id, client_id: "registered-client", redirect_uri: "https://client.example.test/callback",
    scope: "mcp:tools continuity:observe", consent_nonce: "fixture-consent-nonce", client_state: "client-state", created_at: Math.floor(Date.now() / 1000) }));
  return id;
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(time); store = new Map();
  identity.claims = { sub: "verified-member", email: "member@example.test", exp: Math.floor(Date.now() / 1000) + 900 };
  members = [{ user_id: "verified-member", tenant_id: "existing-tenant", role: "member" }];
  env = { OAUTH_ISSUER: origin, WEB_APP_URL: "https://app.example.test", NEON_AUTH_URL: provider, OAUTH_HS256_SECRET: "local-fixture-cookie-signing-key",
    MCP_EXTERNAL_OAUTH_ENABLED: "true", OAUTH_STATE_KV: { get: async key => store.get(key) ?? null,
      put: async (key, value) => { store.set(key, value); }, delete: async key => { store.delete(key); } },
    DB: { prepare: vi.fn(() => ({ bind: vi.fn(() => ({ all: async () => ({ results: members }) })) })) } as unknown as D1Database };
  fetcher = vi.fn(async (url: string) => {
    if (url.endsWith("/send-verification-otp") || url.endsWith("/check-verification-otp")) return Response.json({ success: true });
    if (url.endsWith("/sign-in/email-otp") || url.endsWith("/sign-in/email")) return new Response(JSON.stringify({ user: { emailVerified: true }, token: "opaque-provider-session" }), {
      headers: { "content-type": "application/json", "set-cookie": "neon_fixture=private; Path=/; HttpOnly" },
    });
    if (url.endsWith("/token")) return Response.json({ token: "fixture.signed.credential" });
    throw new Error("Unexpected provider endpoint");
  });
  vi.stubGlobal("fetch", fetcher); seed();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
async function open(txn = "txn-fixture", method = "") {
  const response = await handleOAuthLogin(new Request(`${origin}/oauth/login?txn=${txn}${method ? `&method=${method}` : ""}`), env);
  const html = await response.text();
  return { response, html, txn, nonce: html.match(/name="login_nonce" value="([^"]+)"/)?.[1] ?? "",
    cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
type Binding = Awaited<ReturnType<typeof open>>;
async function post(binding: Binding, fields: Record<string, string>, headers: Record<string, string> = {}) {
  return handleOAuthLogin(new Request(`${origin}/oauth/login`, { method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: binding.cookie, ...headers },
    body: new URLSearchParams({ txn: binding.txn, login_nonce: binding.nonce, ...fields }) }), env);
}
async function sent() { const binding = await open(); expect((await post(binding, { action: "send-code", email: "member@example.test" })).status).toBe(200); fetcher.mockClear(); return binding; }

describe("OAuth email-code login transaction", () => {
  it("renders accessible separate methods and a signed browser binding without sending email", async () => {
    const view = await open();
    expect(view.html).toContain("Sign in to connect your AI app"); expect(view.html).toContain('name="viewport"');
    // no-referrer makes native Chromium form POSTs send Origin:null, which the
    // strict same-origin handler correctly rejects. Preserve same-origin posts
    // while suppressing referrers on cross-origin signup links.
    expect(view.response.headers.get("referrer-policy")).toBe("same-origin");
    expect(view.html).toContain('name="referrer" content="same-origin"');
    expect(view.html).not.toContain('name="password"'); expect(view.html).toContain("Use a password instead");
    expect(view.response.headers.get("set-cookie")).toContain("Path=/oauth/; HttpOnly; SameSite=Lax");
    expect(view.response.headers.get("set-cookie")).toContain("Secure"); expect(view.response.headers.get("set-cookie")).not.toContain("Domain=");
    expect(fetcher).not.toHaveBeenCalled();
    expect((await open("txn-fixture", "password")).html).toContain('autocomplete="current-password"');
  });
  it("rejects expired transactions before email, identity or cookie writes", async () => {
    vi.setSystemTime(time + 601000); const view = await open();
    expect(view.response.status).toBe(400); expect(view.html).toContain("Return to your AI app");
    expect(view.response.headers.get("set-cookie")).toBeNull(); expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["foreign-origin", "no-cookie", "bad-nonce", "other-transaction"])("rejects %s before contacting the provider", async mode => {
    const binding = await open(); const fields = { action: "send-code", email: "member@example.test" };
    const headers: Record<string, string> = {};
    if (mode === "foreign-origin") headers.origin = "https://foreign.example";
    if (mode === "no-cookie") headers.cookie = "";
    if (mode === "bad-nonce") binding.nonce = "forged";
    if (mode === "other-transaction") { seed("txn-other"); binding.txn = "txn-other"; }
    expect((await post(binding, fields, headers)).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("sends only sign-in purpose, binds email server-side, and retains client/scopes/return state", async () => {
    const binding = await open(); const response = await post(binding, { action: "send-code", email: " MEMBER@example.test " });
    expect(response.status).toBe(200); expect(response.headers.get("set-cookie")).toBeNull();
    const html = await response.text(); expect(html).toContain("If this email has an account"); expect(html).toContain('autocomplete="one-time-code"');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ email: "member@example.test", type: "sign-in" });
    expect(JSON.parse(store.get("oauth_txn:txn-fixture")!)).toMatchObject({ client_id: "registered-client", client_state: "client-state",
      scope: "mcp:tools continuity:observe", redirect_uri: "https://client.example.test/callback", email_code: { email: "member@example.test", sends: 1 } });
  });
  it("enforces a resend cooldown across reloads, method switches and new transactions for the same email", async () => {
    const binding = await sent();
    await open("txn-fixture", "password"); await open("txn-fixture", "email");
    for (const current of [binding, await open(seed("txn-other"))]) {
      const response = await post(current, { action: "send-code", email: "member@example.test" });
      expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("30");
    }
    expect(fetcher).not.toHaveBeenCalled();
    vi.setSystemTime(time + 30000); expect((await post(binding, { action: "send-code" })).status).toBe(200);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("caps resend and verify attempts without sending provider requests after the cap", async () => {
    const binding = await sent();
    for (let n = 1; n < 3; n++) { vi.setSystemTime(time + n * 30000); expect((await post(binding, { action: "send-code" })).status).toBe(200); }
    vi.setSystemTime(time + 90000); fetcher.mockClear();
    expect((await post(binding, { action: "send-code" })).status).toBe(429); expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValue(Response.json({ error: "INVALID_OTP" }, { status: 400 }));
    for (let n = 0; n < 5; n++) expect((await post(binding, { action: "verify-code", code: "123456" })).status).toBe(401);
    expect((await post(binding, { action: "verify-code", code: "123456" })).status).toBe(429); expect(fetcher).toHaveBeenCalledTimes(5);
  });
  it("keeps a changed email in entry mode when the previous email's cooldown blocks sending", async () => {
    const binding = await sent();
    const response = await post(binding, { action: "send-code", email: "other@example.test" });
    const html = await response.text();
    expect(response.status).toBe(429); expect(html).toContain('id="email"'); expect(html).not.toContain('id="code"');
    expect(html).toContain('value="other@example.test"');
    expect(JSON.parse(store.get("oauth_txn:txn-fixture")!).email_code.email).toBe("member@example.test");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([400, 404, 429, 500])("does not consume sign-in OTP when the existing-user check returns %s", async status => {
    const binding = await sent(); fetcher.mockResolvedValue(Response.json({ error: "USER_NOT_FOUND" }, { status }));
    const response = await post(binding, { action: "verify-code", code: "123456" });
    expect(response.status).toBe(401); expect(response.headers.get("set-cookie")).toBeNull();
    expect(fetcher).toHaveBeenCalledOnce(); expect(fetcher.mock.calls[0][0]).toContain("/check-verification-otp");
    const html = await response.text(); expect(html).not.toContain("USER_NOT_FOUND"); expect(html).not.toContain("123456");
    expect(html).toContain("member@example.test"); expect(html).toContain('role="alert"');
  });
  it("requires explicit check success rather than treating any 200 as verified", async () => {
    const binding = await sent(); fetcher.mockResolvedValue(Response.json({}));
    expect((await post(binding, { action: "verify-code", code: "123456" })).status).toBe(401);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("refuses an unverified provider identity before fetching a JWT or issuing a cookie", async () => {
    const binding = await sent();
    fetcher.mockResolvedValueOnce(Response.json({ success: true })).mockResolvedValueOnce(Response.json({ user: { emailVerified: false } }));
    const response = await post(binding, { action: "verify-code", code: "123456" });
    expect(response.status).toBe(401); expect(response.headers.get("set-cookie")).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("checks existing user, consumes the same code, exchanges provider cookie for JWT, then opens consent without granting access", async () => {
    const binding = await sent();
    const response = await post(binding, { action: "verify-code", code: "123 456", email: "forged@example.test", tenant_id: "forged" });
    expect(response.status).toBe(302);
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([`${provider}/email-otp/check-verification-otp`, `${provider}/sign-in/email-otp`, `${provider}/token`]);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ email: "member@example.test", type: "sign-in", otp: "123456" });
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ email: "member@example.test", otp: "123456" });
    expect(fetcher.mock.calls[2][1].headers.cookie).toBe("neon_fixture=private");
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain("iw_neon_oauth_sess="); expect(cookie).not.toContain("neon_fixture"); expect(cookie).not.toContain("fixture.signed.credential");
    expect(response.headers.get("location")).toBe(`${origin}/oauth/authorize?txn=txn-fixture`);
    const consent = await handleOAuthAuthorize(new Request(response.headers.get("location")!, { headers: { cookie: cookie.split(";")[0] } }), env);
    expect(consent.status).toBe(200); expect(await consent.text()).toContain("Receive source records for review");
    expect([...store.keys()].some(key => key.startsWith("oauth_code:"))).toBe(false);
  });
  it.each(["invalid-jwt", "wrong-email", "revoked", "multiple-memberships"])("refuses %s without issuing an OAuth cookie", async mode => {
    const binding = await sent();
    if (mode === "invalid-jwt") identity.claims = null;
    if (mode === "wrong-email") identity.claims!.email = "different@example.test";
    if (mode === "revoked") members = [];
    if (mode === "multiple-memberships") members.push({ ...members[0], tenant_id: "another-tenant" });
    const response = await post(binding, { action: "verify-code", code: "123456" });
    expect([401, 403]).toContain(response.status); expect(response.headers.get("set-cookie")).toBeNull();
  });
  it("keeps password sign-in available with the same browser and transaction binding", async () => {
    const binding = await open("txn-fixture", "password");
    const response = await post(binding, { action: "password", email: "member@example.test", password: "fixture-password" });
    expect(response.status).toBe(302); expect(fetcher.mock.calls[0][0]).toBe(`${provider}/sign-in/email`);
  });
  it("escapes entered email and never renders submitted code/password or raw provider errors", async () => {
    const binding = await open();
    const response = await post(binding, { action: "send-code", email: '<script>alert("x")</script>' });
    const html = await response.text(); expect(html).not.toContain('<script>alert("x")</script>'); expect(fetcher).not.toHaveBeenCalled();
  });
});
