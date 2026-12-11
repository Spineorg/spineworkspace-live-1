import { describe, expect, it } from "vitest";

import { createSessionCodec, credentialBinding, isChangeRequest, stripBearer, type SessionState } from "./index";

const SECRET = "0123456789abcdef0123456789abcdef";
const PURPOSE = "platform-console-session-v1";
const codec = createSessionCodec({ secret: SECRET, purpose: PURPOSE });
const now = Math.floor(Date.now() / 1000);

async function state(overrides: Partial<SessionState> = {}): Promise<SessionState> {
  return {
    principalId: "user-1",
    tenantId: "tenant-a",
    credentialBinding: await credentialBinding("Bearer token-1"),
    signedInAt: now - 60,
    expiresAt: now + 3600,
    credentialExpiresAt: now + 3600,
    ...overrides,
  };
}

describe("shared session codec", () => {
  it("round-trips a state bound to its credential", async () => {
    const encoded = await codec.encode(await state());
    expect(await codec.decode(encoded, "Bearer token-1")).toMatchObject({ principalId: "user-1", tenantId: "tenant-a" });
  });

  it("rejects a different credential, a different purpose, tampering and expiry", async () => {
    const encoded = await codec.encode(await state());
    expect(await codec.decode(encoded, "Bearer other")).toBeNull();

    const otherPurpose = createSessionCodec({ secret: SECRET, purpose: "platform-workbench-session-v1" });
    expect(await otherPurpose.decode(encoded, "Bearer token-1")).toBeNull();

    expect(await codec.decode(encoded.replace(/.$/, "A"), "Bearer token-1")).toBeNull();

    const expired = await codec.encode(await state({ signedInAt: now - 7200, expiresAt: now - 60, credentialExpiresAt: now + 3600 }));
    expect(await codec.decode(expired, "Bearer token-1")).toBeNull();
  });

  it("refuses a lifetime longer than the configured maximum", async () => {
    const tooLong = await codec.encode(await state({ expiresAt: now + 12 * 3600 }));
    expect(await codec.decode(tooLong, "Bearer token-1")).toBeNull();
  });

  it("requires a recent sign-in only for change requests", async () => {
    expect(codec.isRecentSignIn(await state())).toBe(true);
    expect(codec.isRecentSignIn(await state({ signedInAt: now - 3600 }))).toBe(false);
    expect(isChangeRequest(new Request("https://x", { method: "GET" }))).toBe(false);
    expect(isChangeRequest(new Request("https://x", { method: "POST" }))).toBe(true);
  });

  it("throws when no secret is configured, and strips a bearer prefix", async () => {
    const unconfigured = createSessionCodec({ purpose: PURPOSE });
    await expect(unconfigured.encode(await state())).rejects.toThrow("session_unconfigured");
    expect(stripBearer("Bearer abc")).toBe("abc");
    expect(codec.cookieOptions(60, true)).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 60 });
  });
});
