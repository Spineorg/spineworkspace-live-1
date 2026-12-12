/**
 * Session scope policy for independently deployed applications.
 *
 * ADR-2026-12-02-04 makes `packages/session` the shared session implementation, and that package is deliberately
 * built so each application holds its own cookie with its own cryptographic purpose. A cookie on the registrable
 * domain would be readable by every subdomain - including legacy apps, the public marketing site and any host we do
 * not control - so it is not the default here and it is not a convenience flag.
 *
 * Shared identity does not require a shared authentication cookie. What crosses applications is the credential and
 * the actor resolved from it; what stays local is the session cookie.
 */

import type { SharedApplicationId } from "./application-switching";

/** Hosts that may hold an application session. A host outside this list cannot be given one. */
export const SESSION_HOSTS: Record<SharedApplicationId, string> = {
  "human-workbench": "cs.spineworkspace.com",
  "agentic-home": "ai.spineworkspace.com",
  "spine-fabric": "fabric.spineworkspace.com",
  "platform-console": "platform.spineworkspace.com",
  "one-auth": "auth.spineworkspace.com",
  docs: "docs.spineworkspace.com",
  admin: "admin.spineworkspace.com",
};

export interface ApplicationSessionScope {
  app: SharedApplicationId;
  host: string;
  /** Cookie name is application-specific: a cookie from another app must not even be a candidate here. */
  cookieName: string;
  /** Verification purpose; packages/session refuses a cookie signed for a different purpose. */
  purpose: string;
  path: string;
  sameSite: "strict" | "lax";
  httpOnly: true;
  secure: boolean;
}

/**
 * The scope one application uses. Bound to the application's own host and purpose, so a session established for
 * the Human Workbench cannot be presented as an AI Workbench session.
 */
export function applicationSessionScope(app: SharedApplicationId, options: { production?: boolean } = {}): ApplicationSessionScope {
  const host = SESSION_HOSTS[app];
  if (!host) throw new Error(`Unknown shared application: ${app}`);
  return {
    app,
    host,
    cookieName: `spine_${app.replace(/-/g, "_")}_session`,
    purpose: `spine:${app}:session`,
    path: "/",
    sameSite: "strict",
    httpOnly: true,
    secure: options.production ?? process.env.NODE_ENV === "production",
  };
}

export interface SharedDomainCookieRequest {
  domain: string;
  hosts: readonly string[];
  /** Named approver and ADR. A shared-domain cookie is a decision somebody signs, not a setting. */
  approvedBy?: string;
  adr?: string;
  sameSite?: "strict" | "lax" | "none";
  maxAgeSeconds?: number;
  /** A shared cookie without revocation is an unrevokable estate-wide credential. */
  revocation?: () => void | Promise<void>;
}

export interface SharedDomainCookie {
  domain: string;
  hosts: readonly string[];
  cookieName: "spine_estate_session";
  httpOnly: true;
  secure: true;
  sameSite: "strict" | "lax";
  maxAgeSeconds: number;
  approvedBy: string;
  adr: string;
  revocation: () => void | Promise<void>;
}

const MAX_SHARED_LIFETIME = 8 * 60 * 60;

/**
 * Refuse by default. A shared-domain cookie is returned only when a named approver and an ADR are supplied, every
 * host is a known workspace host, the lifetime is inside the session policy, revocation exists, and no attribute
 * weakens it. Anything less throws - the failure mode here is an estate-wide credential nobody can revoke.
 */
export function sharedDomainCookie(request: SharedDomainCookieRequest): SharedDomainCookie {
  if (!request.approvedBy || !request.adr) {
    throw new Error("A shared-domain session cookie requires a named approver and an ADR; use applicationSessionScope instead");
  }
  if (request.domain.replace(/^\./, "") !== "spineworkspace.com") {
    throw new Error(`Refusing a shared cookie on ${request.domain}; only the product registrable domain is eligible`);
  }
  const known = new Set(Object.values(SESSION_HOSTS));
  for (const host of request.hosts) {
    if (!known.has(host)) throw new Error(`${host} is not an approved workspace host`);
  }
  if (request.hosts.length < 2) throw new Error("A shared cookie across fewer than two hosts has no purpose");
  if (!request.revocation) throw new Error("A shared-domain cookie requires a revocation path before it is issued");
  if (request.sameSite === "none") throw new Error("sameSite=none on an authentication cookie is not permitted");
  const maxAgeSeconds = request.maxAgeSeconds ?? 60 * 60;
  if (maxAgeSeconds > MAX_SHARED_LIFETIME) throw new Error(`Shared session lifetime exceeds ${MAX_SHARED_LIFETIME}s`);
  return {
    domain: "spineworkspace.com",
    hosts: [...request.hosts],
    cookieName: "spine_estate_session",
    httpOnly: true,
    secure: true,
    sameSite: request.sameSite ?? "strict",
    maxAgeSeconds,
    approvedBy: request.approvedBy,
    adr: request.adr,
    revocation: request.revocation,
  };
}
