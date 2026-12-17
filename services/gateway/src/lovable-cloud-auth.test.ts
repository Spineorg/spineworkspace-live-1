import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import hostAdapters from "../../../config/hosts/host-adapters.json";
import { resolveIdentityPrincipal } from "./identity-principal";
import {
  CONNECTED_LOVABLE_PROJECT,
  CONNECTED_LOVABLE_PROJECTS,
  clearLovableCloudJwksCache,
  isRegisteredLoginHost,
  resolveLovableCloudPrincipal,
  verifyLovableCloudJwt,
} from "./lovable-cloud-auth";

const issuer = "https://project.example.test/auth/v1";
let keys: CryptoKeyPair;
let jwk: JsonWebKey;

beforeAll(async () => {
  keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  jwk = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
});
afterEach(() => { clearLovableCloudJwksCache(); vi.unstubAllGlobals(); });

async function token(payload: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const input = `${enc({ alg: "ES256", kid: "k1", typ: "JWT", ...header })}.${enc({ sub: "u1", iss: issuer, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 600, email: "p@example.test", ...payload })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, new TextEncoder().encode(input));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ keys: [{ ...jwk, kid: "k1", alg: "ES256" }] })));
  return `${input}.${Buffer.from(sig).toString("base64url")}`;
}

function db(row: unknown) {
  return { prepare: () => ({ bind: () => ({ first: async () => row }) }) } as never;
}

describe("connected Lovable project", () => {
  it("records the project the platform connects to", () => {
    const lovable = (hostAdapters.adapters as Array<{ id: string; project_id?: string; project_ids?: string[] }>).find((adapter) => adapter.id === "lovable");
    expect(lovable?.project_id).toBe(CONNECTED_LOVABLE_PROJECT.id);
    expect(CONNECTED_LOVABLE_PROJECT.editorUrl).toBe(`https://lovable.dev/projects/${CONNECTED_LOVABLE_PROJECT.id}`);
    expect(CONNECTED_LOVABLE_PROJECTS.accountSuccess.id).toBe("7961e42c-9b6e-465a-aaa1-e798fdba1f14");
    expect(CONNECTED_LOVABLE_PROJECTS.accountSuccess.editorUrl).toBe("https://lovable.dev/projects/7961e42c-9b6e-465a-aaa1-e798fdba1f14");
    expect(CONNECTED_LOVABLE_PROJECTS.platformConsole.id).toBe("801cd4e6-d812-43c6-809c-4a0bbb6bc210");
    expect(CONNECTED_LOVABLE_PROJECTS.platformConsole.editorUrl).toBe("https://lovable.dev/projects/801cd4e6-d812-43c6-809c-4a0bbb6bc210");
    expect(lovable?.project_ids).toEqual([
      CONNECTED_LOVABLE_PROJECTS.accountSuccess.id,
      CONNECTED_LOVABLE_PROJECTS.platformConsole.id,
    ]);
  });
});

describe("Lovable Cloud session verification", () => {
  it("accepts a valid ES256 token from the pinned issuer", async () => {
    expect((await verifyLovableCloudJwt(await token(), issuer))?.sub).toBe("u1");
  });
  it("rejects another issuer", async () => {
    expect(await verifyLovableCloudJwt(await token({ iss: "https://other.example.test/auth/v1" }), issuer)).toBeNull();
  });
  it("rejects an expired token", async () => {
    expect(await verifyLovableCloudJwt(await token({ exp: Math.floor(Date.now() / 1000) - 3600 }), issuer)).toBeNull();
  });
  it("rejects the wrong audience", async () => {
    expect(await verifyLovableCloudJwt(await token({ aud: "anon" }), issuer)).toBeNull();
  });
  it("rejects HS256 and tampered payloads", async () => {
    expect(await verifyLovableCloudJwt(await token({}, { alg: "HS256" }), issuer)).toBeNull();
    const [h, , s] = (await token()).split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "admin", iss: issuer, aud: "authenticated", exp: 9999999999 })).toString("base64url");
    expect(await verifyLovableCloudJwt(`${h}.${forged}.${s}`, issuer)).toBeNull();
  });
});

describe("login host is any registered adapter", () => {
  it.each(["claude-code", "claude-desktop", "cursor", "openai-chatgpt"])(
    "accepts %s as the host that completed login",
    async (host) => {
      expect(isRegisteredLoginHost(host)).toBe(true);
      const principal = await resolveLovableCloudPrincipal(await token({ host_adapter: "forged" }), {
        LOVABLE_CLOUD_AUTH_ISSUER: issuer,
        DB: db({ tenant_id: "t1", role: "member", host_adapter: host }),
      });
      expect(principal?.hostAdapter).toBe(host);
      expect(principal?.roles).toEqual(["member"]);
      expect(principal?.email).toBe("p@example.test");
      expect(principal?.tenantId).toBe("t1");
    },
  );

  it("rejects a host that is not in the registry", async () => {
    expect(isRegisteredLoginHost("chatgpt")).toBe(false);
    const principal = await resolveLovableCloudPrincipal(await token(), {
      LOVABLE_CLOUD_AUTH_ISSUER: issuer,
      DB: db({ tenant_id: "t1", role: "member", host_adapter: "not-a-host" }),
    });
    expect(principal).toBeNull();
  });

  it("keeps a host-class binding on the named registered host", async () => {
    const host = await resolveLovableCloudPrincipal(await token({ host_adapter: "lovable" }), {
      LOVABLE_CLOUD_AUTH_ISSUER: issuer,
      DB: db({ tenant_id: "t1", role: "host", host_adapter: "cursor" }),
    });
    expect(host?.hostAdapter).toBe("cursor");
    expect(host?.roles).toEqual(["host"]);
    expect(host?.email).toBeFalsy();
  });
});

describe("Lovable Cloud principal binding", () => {
  it("is disabled without a configured issuer and does not fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(await resolveIdentityPrincipal("a.b.c", {})).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await resolveLovableCloudPrincipal(await token(), {})).toBeNull();
  });
  it("lets Cursor complete login when Neon Auth is not configured", async () => {
    const env = {
      LOVABLE_CLOUD_AUTH_ISSUER: issuer,
      DB: db({ tenant_id: "t1", role: "member", host_adapter: "cursor" }),
    };
    const principal = await resolveIdentityPrincipal(await token({ host_adapter: "forged" }), env);
    expect(principal?.hostAdapter).toBe("cursor");
    expect(principal?.roles).toEqual(["member"]);
  });
  it("an unbound user verifies but has no tenant", async () => {
    const principal = await resolveLovableCloudPrincipal(await token(), { LOVABLE_CLOUD_AUTH_ISSUER: issuer, DB: db(null) });
    expect(principal?.tenantId).toBe("");
    expect(principal?.roles).toEqual([]);
    expect(principal?.hostAdapter).toBeUndefined();
  });
  it("tenant and role come from the binding, not token claims", async () => {
    const principal = await resolveLovableCloudPrincipal(await token({ role: "owner", tenant_id: "forged" }), {
      LOVABLE_CLOUD_AUTH_ISSUER: issuer,
      DB: db({ tenant_id: "t1", role: "member", host_adapter: null }),
    });
    expect(principal?.tenantId).toBe("t1");
    expect(principal?.roles).toEqual(["member"]);
    expect(principal?.hostAdapter).toBeUndefined();
  });
});
