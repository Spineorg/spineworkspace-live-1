import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  DEMO_HARNESS_ISSUER,
  verifyDemoHarnessToken,
} from "./demo-harness-auth";

const SECRET = "test-demo-secret-0123456789abcdef-0123456789";
const NOW = 1_800_000_000;

function b64url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

function mint(
  claims: Record<string, unknown>,
  secret = SECRET,
  header: Record<string, unknown> = { alg: "HS256", typ: "JWT" }
): string {
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(claims));
  const s = createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${s}`;
}

const validClaims = {
  iss: DEMO_HARNESS_ISSUER,
  sub: "demo-user-001",
  email: "demo@spineworkspace.com",
  exp: NOW + 600,
};

describe("demo harness token verification (decommissioned / fail-closed)", () => {
  it("fails closed unconditionally — demo harness tokens are never accepted", async () => {
    const token = await mint(validClaims);
    await expect(verifyDemoHarnessToken(token, SECRET, NOW)).resolves.toBeNull();
  });

  it("rejects an unsigned token that only claims the demo issuer", async () => {
    const h = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const p = b64url(JSON.stringify(validClaims));
    await expect(verifyDemoHarnessToken(`${h}.${p}.x`, SECRET, NOW)).resolves.toBeNull();
    await expect(
      verifyDemoHarnessToken(`${h}.${p}.${b64url("demo-dev-only-not-cryptographic")}`, SECRET, NOW)
    ).resolves.toBeNull();
  });

  it("fails closed when the Gateway has no (or a weak) secret", async () => {
    const token = await mint(validClaims);
    await expect(verifyDemoHarnessToken(token, undefined, NOW)).resolves.toBeNull();
    await expect(verifyDemoHarnessToken(token, "short", NOW)).resolves.toBeNull();
  });
});
