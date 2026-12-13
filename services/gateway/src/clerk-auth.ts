/**
 * Clerk authentication adapter (common One Auth across auth/app/platform/cs/gateway).
 * Gateway session verification uses this module alongside Neon Auth so any
 * `.spineworkspace.com` surface can authenticate with Clerk `__session` or `iw_session`.
 *
 * Frontend/vis-ui ownership: browser session acquisition is handled elsewhere.
 * This module owns server-side session validation and principal mapping only.
 *
 * Clerk JWT verification uses the production issuer, JWKS endpoint, and SPKI key:
 * - Issuer / FAPI: https://clerk.spineworkspace.com
 * - Backend API:   https://api.clerk.com
 * - JWKS:          https://clerk.spineworkspace.com/.well-known/jwks.json
 */

export const DEFAULT_CLERK_ISSUER = "https://clerk.spineworkspace.com";
export const DEFAULT_CLERK_API_URL = "https://api.clerk.com";
export const DEFAULT_CLERK_JWKS_URL = "https://clerk.spineworkspace.com/.well-known/jwks.json";
export const DEFAULT_CLERK_PUBLISHABLE_KEY = "pk_live_Y2xlcmsuc3BpbmV3b3Jrc3BhY2UuY29tJA";
export const DEFAULT_CLERK_JWT_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqVNKOAos7aMFpE8n9QEQ
ggPdOclPwXUt7IskYITTa7af2wlk5VfCdMxcQENkLwiC3h0UqCA0Rpgz+LonoMkB
MB0k2nn0ZnrusJs9ieyX/toq5eOvGDSIrPiE5ANgun8byZUTy7mSNB1czluYJ56c
9KuJLQQB+flOGx/+VcTt8bvnbuVpdBeCBiJe5oP0jh0uJU5uZO3sj5n5sMGfwpnL
9LNapk3t7uwTE33kCjYfnRRMgn8Hn7DSBHcJ7sjTGAvT0c5c0954PG5Uas8ZZ/bJ
nwt6mRnE6t8ydqVxNtVmzz5nbOJyhmSakZ2epmy4Hd9y+kzcHCtD3oaPSHDiVsPU
QQIDAQAB
-----END PUBLIC KEY-----`;

export const DEFAULT_CLERK_AUTHORIZED_PARTIES = [
  "https://clerk.spineworkspace.com",
  "https://auth.spineworkspace.com",
  "https://app.spineworkspace.com",
  "https://platform.spineworkspace.com",
  "https://cs.spineworkspace.com",
  "https://gateway.spineworkspace.com",
  "https://mcp.spineworkspace.com",
  "https://spine.spineworkspace.com",
  "https://archive-to-app-bridge-85.lovable.app",
  "https://account-success.lovable.app",
  "https://id-preview--801cd4e6-d812-43c6-809c-4a0bbb6bc210.lovable.app",
  "https://id-preview--7961e42c-9b6e-465a-aaa1-e798fdba1f14.lovable.app",
] as const;

export function resolveClerkAuthorizedParties(raw?: string): string[] {
  const parties = new Set<string>(DEFAULT_CLERK_AUTHORIZED_PARTIES);
  if (raw) {
    for (const part of raw.split(",")) {
      const normalized = part.trim().replace(/\/+$/, "");
      if (normalized) parties.add(normalized);
    }
  }
  return [...parties];
}


export type Surface = "spineworkspace-web" | "spineworkspace-api" | "iw-mcp";

export interface VerifiedPrincipal {
  userId: string;
  email?: string;
  name?: string;
  roles: readonly string[];
  tenantId: string;
  organizationId?: string;
  surface: Surface;
  isAgent?: boolean;
  agentId?: string;
  delegationRef?: string;
  issuedAt?: number;
  expiresAt?: number;
}

export interface ClerkPrincipal {
  sub: string; // Clerk user ID
  email?: string;
  emailVerified?: boolean;
  name?: string;
  org_id?: string; // Clerk organization ID
  org_role?: string; // Clerk organization role
  org_permissions?: string[];
  metadata?: Record<string, unknown>;
}

export interface MapClerkPrincipalOptions {
  surface: Surface;
  now?: number;
  /** Deployment's Customer Zero domain — defaults to spineworkspace.com. */
  customerZeroDomain?: string;
}

export interface ValidateClerkOptions {
  surface: Surface;
}

/**
 * Map Clerk JWT claims to VerifiedPrincipal.
 * Clerk JWTs contain: sub, email, name, org_id, org_role, org_permissions
 */
export function mapClerkPrincipal(
  input: ClerkPrincipal,
  options: MapClerkPrincipalOptions = { surface: "spineworkspace-web" }
): VerifiedPrincipal {
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const email = input.email?.toLowerCase();

  let tenantId = "";
  let organizationId: string | undefined;
  let roles: string[] = [];

  // Map Clerk org_role to SpineWorkspace roles
  if (input.org_role) {
    roles = [input.org_role];
  }

  // Clerk organization membership is the grant. Email domain is not a tenant.
  if (input.org_id) {
    tenantId = input.org_id;
    organizationId = input.org_id;
  }

  return {
    userId: input.sub || `user-${email?.split("@")[0] ?? "unknown"}`,
    email,
    name: input.name,
    roles,
    tenantId,
    organizationId,
    surface: options.surface,
    issuedAt: now,
    expiresAt: now + 86400,
  };
}

/**
 * Classify tenant from email (for unauthenticated contexts).
 */
export function classifyTenantFromClerk(_email?: string, _customerZeroDomain?: string): {
  tenantId: string;
  organizationId?: string;
  roles: string[];
} {
  return { tenantId: "", roles: [] };
}

/**
 * Verify a Clerk JWT signature locally using WebCrypto RS256 SPKI PEM.
 */
export async function verifyClerkJwtSignature(
  token: string,
  pemPublicKey: string = DEFAULT_CLERK_JWT_PUBLIC_KEY
): Promise<Record<string, unknown> | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = decodeJwtSegment(headerB64);
    const payload = decodeJwtSegment(payloadB64);
    if (!header || !payload || header.alg !== "RS256") return null;

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === "number" && payload.exp <= now) {
      return null;
    }
    if (typeof payload.nbf === "number" && payload.nbf > now + 60) {
      return null;
    }

    const spki = pemToArrayBuffer(pemPublicKey);
    const key = await crypto.subtle.importKey(
      "spki",
      spki,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sig = base64UrlToUint8Array(sigB64);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, data);
    return valid ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Verify a Clerk JWT token via RS256 public key / JWKS and/or Clerk Backend API.
 */
export async function verifyClerkToken(
  token: string,
  clerkSecretKey?: string,
  options?: {
    authorizedParties?: readonly string[];
    jwtKey?: string;
    apiUrl?: string;
    issuer?: string;
  }
): Promise<ClerkPrincipal | null> {
  try {
    const payload = decodeJwtPayload(token);
    if (!payload?.sid && !payload?.sub) {
      console.error("[Clerk Auth] No session or subject ID in token");
      return null;
    }

    const expectedIssuer = (options?.issuer ?? DEFAULT_CLERK_ISSUER).replace(/\/+$/, "");
    if (typeof payload.iss === "string" && payload.iss.trim()) {
      const normalizedIss = payload.iss.trim().replace(/\/+$/, "");
      if (normalizedIss !== expectedIssuer) {
        console.error("[Clerk Auth] Unexpected issuer:", normalizedIss);
        return null;
      }
    }

    if (typeof payload.azp === "string" && /^https?:\/\//i.test(payload.azp)) {
      const allowed = options?.authorizedParties ?? DEFAULT_CLERK_AUTHORIZED_PARTIES;
      const normalizedAzp = payload.azp.trim().replace(/\/+$/, "");
      if (!allowed.includes(normalizedAzp)) {
        console.error("[Clerk Auth] Unauthorized party (azp):", normalizedAzp);
        return null;
      }
    }

    const apiBase = (options?.apiUrl ?? DEFAULT_CLERK_API_URL).replace(/\/+$/, "");
    const jwtKey = options?.jwtKey?.trim() || DEFAULT_CLERK_JWT_PUBLIC_KEY;
    const verifiedClaims = await verifyClerkJwtSignature(token, jwtKey);

    let userId = typeof verifiedClaims?.sub === "string" ? verifiedClaims.sub : "";
    let claimOrgId =
      typeof verifiedClaims?.org_id === "string"
        ? verifiedClaims.org_id
        : typeof (verifiedClaims?.o as Record<string, unknown> | undefined)?.id === "string"
          ? String((verifiedClaims?.o as Record<string, unknown>).id)
          : undefined;
    let claimOrgRole =
      typeof verifiedClaims?.org_role === "string"
        ? verifiedClaims.org_role
        : typeof (verifiedClaims?.o as Record<string, unknown> | undefined)?.rol === "string"
          ? String((verifiedClaims?.o as Record<string, unknown>).rol)
          : undefined;

    if (!verifiedClaims) {
      if (!clerkSecretKey || !payload.sid) {
        console.error("[Clerk Auth] Token failed RS256 verification and no session verify fallback available");
        return null;
      }

      const response = await fetch(`${apiBase}/v1/sessions/${payload.sid}/verify`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${clerkSecretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token }),
      });

      if (!response.ok) {
        console.error("[Clerk Auth] Session verification failed:", response.status);
        return null;
      }

      const session = (await response.json()) as any;
      if (session.status !== "active") {
        console.error("[Clerk Auth] Session not active:", session.status);
        return null;
      }
      userId = session.user_id;
    }

    if (!userId) return null;

    let email = typeof verifiedClaims?.email === "string" ? verifiedClaims.email : undefined;
    let emailVerified = verifiedClaims?.email_verified === true;
    let name = typeof verifiedClaims?.name === "string" ? verifiedClaims.name : undefined;
    let orgId = claimOrgId;
    let orgRole = claimOrgRole;
    let metadata =
      verifiedClaims?.public_metadata && typeof verifiedClaims.public_metadata === "object"
        ? (verifiedClaims.public_metadata as Record<string, unknown>)
        : undefined;

    if (clerkSecretKey && (!verifiedClaims || !email || !orgId)) {
      const userResponse = await fetch(`${apiBase}/v1/users/${userId}`, {
        headers: {
          Authorization: `Bearer ${clerkSecretKey}`,
        },
      });

      if (userResponse.ok) {
        const user = (await userResponse.json()) as any;
        const primaryEmail = user.email_addresses?.[0];
        email = primaryEmail?.email_address ?? email;
        emailVerified = emailVerified || primaryEmail?.verification?.status === "verified";
        name = `${user.first_name || ""} ${user.last_name || ""}`.trim() || name;
        metadata = user.public_metadata ?? metadata;

        const orgResponse = await fetch(
          `${apiBase}/v1/users/${userId}/organization_memberships`,
          {
            headers: {
              Authorization: `Bearer ${clerkSecretKey}`,
            },
          }
        );

        if (orgResponse.ok) {
          const orgs = (await orgResponse.json()) as any;
          if (orgs.data && orgs.data.length > 0) {
            orgId = orgId ?? orgs.data[0].organization.id;
            orgRole = orgRole ?? orgs.data[0].role;
          }
        }
      } else if (!verifiedClaims) {
        console.error("[Clerk Auth] Failed to fetch user:", userResponse.status);
        return null;
      }
    }

    return {
      sub: userId,
      email,
      emailVerified,
      name,
      org_id: orgId,
      org_role: orgRole,
      metadata,
    };
  } catch (error) {
    console.error("[Clerk Auth] Verification error:", error);
    return null;
  }
}

function decodeJwtSegment(segment: string): Record<string, unknown> | null {
  try {
    const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=");
    const decoded = atob(padded);
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function base64UrlToUint8Array(segment: string): Uint8Array<ArrayBuffer> {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Decode JWT payload (without verification).
 * Used to extract claims before signature / session verification.
 */
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    return decodeJwtSegment(parts[1]);
  } catch {
    return null;
  }
}
