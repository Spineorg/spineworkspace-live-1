/**
 * Lovable Cloud sessions for the connected Lovable project.
 *
 * The project is the session surface. Login is not pinned to one host:
 * Claude, Cursor, ChatGPT, and every other registered host adapter may be
 * the host that completed login. Issuer, audience, and algorithm come only
 * from Gateway configuration. Tenant, role, and host identity come only from
 * the operator-managed `lovable_identity_bindings` table. A token claim cannot
 * choose the host, and an unknown host adapter fails closed.
 */
import hostAdapters from "../../../config/hosts/host-adapters.json";
import { mapDescopePrincipal, type VerifiedPrincipal } from "./descope-auth";

export const CONNECTED_LOVABLE_PROJECT = {
  id: "7961e42c-9b6e-465a-aaa1-e798fdba1f14",
  editorUrl: "https://lovable.dev/projects/7961e42c-9b6e-465a-aaa1-e798fdba1f14",
} as const;

export const CONNECTED_LOVABLE_PROJECTS = {
  accountSuccess: {
    id: "7961e42c-9b6e-465a-aaa1-e798fdba1f14",
    editorUrl: "https://lovable.dev/projects/7961e42c-9b6e-465a-aaa1-e798fdba1f14",
    repository: "NirmalPrinceJ/account-success",
    surfaceOrigin: "https://cs.spineworkspace.com",
  },
  platformConsole: {
    id: "801cd4e6-d812-43c6-809c-4a0bbb6bc210",
    editorUrl: "https://lovable.dev/projects/801cd4e6-d812-43c6-809c-4a0bbb6bc210",
    repository: "NirmalPrinceJ/archive-to-app-bridge-85",
    surfaceOrigin: "https://platform.spineworkspace.com",
  },
} as const;

const registeredHostIds = new Set(
  (hostAdapters.adapters as ReadonlyArray<{ id: string }>).map((adapter) => adapter.id),
);

/** A login host is any adapter declared in the host registry. */
export function isRegisteredLoginHost(hostAdapter: string): boolean {
  return registeredHostIds.has(hostAdapter);
}

export type LovableCloudEnv = {
  LOVABLE_CLOUD_AUTH_ISSUER?: string;
  DB?: { prepare(sql: string): { bind(...args: unknown[]): { first<T>(): Promise<T | null> } } };
};

type Jwk = JsonWebKey & { kid?: string };
const AUDIENCE = "authenticated";
const CLOCK_SKEW_SECONDS = 60;
const JWKS_TTL_MS = 10 * 60 * 1000;
let jwksCache: { issuer: string; keys: Jwk[]; fetchedAt: number } | null = null;

export function clearLovableCloudJwksCache() { jwksCache = null; }

function b64urlJson(part: string): Record<string, unknown> | null {
  try { return JSON.parse(new TextDecoder().decode(b64urlBytes(part))); } catch { return null; }
}
function b64urlBytes(part: string): Uint8Array {
  const s = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function jwks(issuer: string, force = false): Promise<Jwk[]> {
  if (!force && jwksCache && jwksCache.issuer === issuer && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetch(`${issuer}/.well-known/jwks.json`, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  if (!res.ok) return [];
  const body = (await res.json().catch(() => null)) as { keys?: Jwk[] } | null;
  const keys = Array.isArray(body?.keys) ? body.keys.filter((k) => k.kty === "EC" && k.crv === "P-256" && typeof k.kid === "string") : [];
  jwksCache = { issuer, keys, fetchedAt: Date.now() };
  return keys;
}

export type LovableCloudClaims = { sub: string; email: string; name: string };

/** Signature plus pinned issuer, audience, and algorithm. Returns null on any failure. */
export async function verifyLovableCloudJwt(token: string, issuer: string, now = Date.now()): Promise<LovableCloudClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (!header || !payload || header.alg !== "ES256" || typeof header.kid !== "string") return null;
  let key = (await jwks(issuer)).find((k) => k.kid === header.kid);
  if (!key) key = (await jwks(issuer, true)).find((k) => k.kid === header.kid);
  if (!key) return null;
  try {
    const { kid: _kid, alg: _alg, key_ops: _ops, use: _use, ...publicJwk } = key;
    const cryptoKey = await crypto.subtle.importKey("jwk", publicJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, cryptoKey, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
  } catch { return null; }
  const seconds = Math.floor(now / 1000);
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (payload.iss !== issuer || !aud.includes(AUDIENCE)) return null;
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_SECONDS < seconds) return null;
  if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_SECONDS > seconds) return null;
  if (typeof payload.sub !== "string" || !payload.sub) return null;
  const meta = (payload.user_metadata && typeof payload.user_metadata === "object" ? payload.user_metadata : {}) as Record<string, unknown>;
  return {
    sub: payload.sub,
    email: typeof payload.email === "string" ? payload.email : "",
    name: typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : "",
  };
}

type Binding = { tenant_id: string; role: string; host_adapter: string | null };

/** Resolve a verified Lovable Cloud session. Host identity is the binding, never the token. */
export async function resolveLovableCloudPrincipal(token: string, env: LovableCloudEnv): Promise<VerifiedPrincipal | null> {
  const issuer = env.LOVABLE_CLOUD_AUTH_ISSUER?.trim().replace(/\/$/, "");
  if (!issuer) return null;
  const claims = await verifyLovableCloudJwt(token, issuer);
  if (!claims) return null;
  let binding: Binding | null = null;
  if (env.DB) {
    binding = await env.DB
      .prepare("SELECT tenant_id, role, host_adapter FROM lovable_identity_bindings WHERE issuer = ? AND lovable_user_id = ? AND status = 'active'")
      .bind(issuer, claims.sub)
      .first<Binding>();
  }
  const hostAdapter = binding?.host_adapter?.trim() || "";
  if (hostAdapter && !isRegisteredLoginHost(hostAdapter)) return null;
  if (binding?.role === "host") {
    if (!hostAdapter) return null;
    return mapDescopePrincipal(
      {
        userId: `lovable:${claims.sub}`,
        email: "",
        name: "Lovable host",
        roles: ["host"],
        tenants: [binding.tenant_id],
        selectedTenantId: binding.tenant_id,
        hostAdapter,
      },
      { surface: "spineworkspace-web" },
    );
  }
  return mapDescopePrincipal(
    {
      userId: `lovable:${claims.sub}`,
      email: claims.email,
      name: claims.name,
      roles: binding ? [binding.role] : [],
      tenants: binding ? [binding.tenant_id] : [],
      selectedTenantId: binding?.tenant_id,
      hostAdapter: hostAdapter || undefined,
    },
    { surface: "spineworkspace-web" },
  );
}
