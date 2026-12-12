import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlatformClient } from "./index";
import { createNeonAccessTokenProvider } from "./neon-auth";

const NOW = Date.parse("2026-11-09T12:00:00Z");

function jwt(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  const encode = (value: Record<string, unknown>) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "RS256", ...header })}.${encode({ sub: "alice", exp: NOW / 1000 + 900, ...claims })}.c2lnbmF0dXJl`;
}

function signedIn(token: string) {
  return { data: { token }, error: null };
}

afterEach(() => vi.useRealTimers());

describe("Neon JWT adapter", () => {
  it("gets the current JWT for each operation without retaining the earlier credential", async () => {
    vi.setSystemTime(NOW);
    const first = jwt({ jti: "first" });
    const renewed = jwt({ jti: "renewed" });
    const token = vi.fn().mockResolvedValueOnce(signedIn(first)).mockResolvedValueOnce(signedIn(renewed));
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({}));
    const client = createPlatformClient({
      baseUrl: "https://gateway.example.test",
      getAccessToken: createNeonAccessTokenProvider({ token }),
      credentials: "omit",
      fetch,
    });
    await client.session.me();
    await client.session.me();
    expect(fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization")))
      .toEqual([`Bearer ${first}`, `Bearer ${renewed}`]);
    expect(token).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["absent response", null],
    ["missing token", { data: {} }],
    ["opaque session credential", signedIn("opaque-session-cookie")],
    ["malformed JSON", signedIn("e30.bm90LWpzb24.c2ln")],
    ["unsigned JWT", signedIn(jwt({}, { alg: "none" }))],
    ["missing subject", signedIn(jwt({ sub: "" }))],
    ["missing expiry", signedIn(jwt({ exp: undefined }))],
    ["string expiry", signedIn(jwt({ exp: String(NOW / 1000 + 900) }))],
    ["expired JWT", signedIn(jwt({ exp: NOW / 1000 - 1 }))],
    ["exact expiry", signedIn(jwt({ exp: NOW / 1000 }))],
    ["not active yet", signedIn(jwt({ nbf: NOW / 1000 + 60 }))],
    ["provider error alongside token", { ...signedIn(jwt()), error: { message: "sensitive provider error" } }],
  ])("does not dispatch a command with %s", async (_label, response) => {
    vi.setSystemTime(NOW);
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createPlatformClient({
      baseUrl: "https://gateway.example.test",
      getAccessToken: createNeonAccessTokenProvider({ token: async () => response }),
      fetch,
    });
    await expect(client.capability.approve("plan-1")).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not reuse an earlier token or expose the provider exception after session failure", async () => {
    vi.setSystemTime(NOW);
    const token = vi.fn()
      .mockResolvedValueOnce(signedIn(jwt()))
      .mockRejectedValueOnce(new Error("private provider response"))
      .mockResolvedValueOnce({ data: null, error: null });
    const getAccessToken = createNeonAccessTokenProvider({ token });
    expect(await getAccessToken()).toBe(jwt());
    expect(await getAccessToken()).toBeNull();
    expect(await getAccessToken()).toBeNull();
  });

  it.each([null, "bob"])("discards an in-flight token when the current principal becomes %s", async (nextPrincipal) => {
    vi.setSystemTime(NOW);
    let principal: string | null = "alice";
    let finish: (response: unknown) => void = () => { throw new Error("token request not started"); };
    const token = vi.fn(() => new Promise<unknown>((resolve) => { finish = resolve; }));
    const getAccessToken = createNeonAccessTokenProvider({ token, getExpectedPrincipalId: () => principal });
    const pending = getAccessToken();
    principal = nextPrincipal;
    finish(signedIn(jwt()));
    expect(await pending).toBeNull();
  });

  it("rejects a different token subject and waits for a resolved sign-in state", async () => {
    vi.setSystemTime(NOW);
    let principal: string | null = null;
    const token = vi.fn().mockResolvedValue(signedIn(jwt({ sub: "bob" })));
    const getAccessToken = createNeonAccessTokenProvider({ token, getExpectedPrincipalId: () => principal });
    expect(await getAccessToken()).toBeNull();
    expect(token).not.toHaveBeenCalled();
    principal = "alice";
    expect(await getAccessToken()).toBeNull();
    principal = "bob";
    expect(await getAccessToken()).toBe(jwt({ sub: "bob" }));
  });

  it("leaves a Gateway denial final without retrying a governed command", async () => {
    vi.setSystemTime(NOW);
    const token = vi.fn().mockResolvedValue(signedIn(jwt()));
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({ error: "revoked" }, { status: 401 }));
    const client = createPlatformClient({
      baseUrl: "https://gateway.example.test",
      getAccessToken: createNeonAccessTokenProvider({ token }),
      fetch,
    });
    await expect(client.capability.approve("plan-1")).rejects.toMatchObject({ status: 401, code: "revoked" });
    expect(token).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
