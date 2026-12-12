/**
 * Shared session codec for SpineWorkspace frontends.
 *
 * This is the Console's session logic (apps/platform/lib/server/console-session.ts, ADR-2026-11-20-01) with the
 * application-specific parts lifted into a config object: cookie names, signing purpose, absolute lifetime and
 * recent-sign-in window. Nothing here reads a request; each application supplies its own cookie jar and its own
 * purpose, so one authority can issue application-scoped sessions without a parent-domain cookie.
 *
 * It is deliberately additive: the Console still runs its own module, so adopting this package is a separate,
 * testable change. Behaviour must stay byte-identical to the Console's for the same purpose and secret.
 */

export interface SessionState {
  principalId: string;
  tenantId: string;
  /** SHA-256 (hex) of the credential this state belongs to. */
  credentialBinding: string;
  signedInAt: number;
  expiresAt: number;
  credentialExpiresAt: number;
}

export interface SessionConfig {
  /** Environment variable holding the HMAC secret. Minimum 16 characters. */
  secretEnv?: string;
  /** Literal secret, for tests and for callers that resolve it themselves. */
  secret?: string;
  /** Cryptographic purpose. Applications must not verify each other's cookies with a different purpose. */
  purpose: string;
  maxSeconds?: number;
  recentSignInSeconds?: number;
  maxCookieLength?: number;
}

const DEFAULT_MAX_SECONDS = 8 * 60 * 60;
const DEFAULT_RECENT_SECONDS = 15 * 60;
const DEFAULT_MAX_COOKIE = 4096;

function resolveSecret(config: SessionConfig): string | null {
  const secret = config.secret ?? (config.secretEnv ? process.env[config.secretEnv] : undefined);
  return secret && secret.length >= 16 ? secret : null;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export function stripBearer(credential: string): string {
  return credential.replace(/^Bearer\s+/i, "").trim();
}

export async function credentialBinding(credential: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stripBearer(credential)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isText(value: unknown, max = 200): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function createSessionCodec(config: SessionConfig) {
  const purpose = config.purpose;
  const maxSeconds = config.maxSeconds ?? DEFAULT_MAX_SECONDS;
  const recentSignInSeconds = config.recentSignInSeconds ?? DEFAULT_RECENT_SECONDS;
  const maxCookieLength = config.maxCookieLength ?? DEFAULT_MAX_COOKIE;

  async function encode(state: SessionState): Promise<string> {
    const secret = resolveSecret(config);
    if (!secret) throw new Error("session_unconfigured");
    const payload = base64Url(new TextEncoder().encode(JSON.stringify(state)));
    const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), new TextEncoder().encode(`${purpose}:${payload}`));
    return `${payload}.${base64Url(new Uint8Array(signature))}`;
  }

  async function decode(value: string | undefined, credential: string, now = Math.floor(Date.now() / 1000)): Promise<SessionState | null> {
    const secret = resolveSecret(config);
    if (!secret || !value || value.length > maxCookieLength) return null;
    try {
      const [payload, signature, extra] = value.split(".");
      if (!payload || !signature || extra !== undefined) return null;
      const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), fromBase64Url(signature) as BufferSource, new TextEncoder().encode(`${purpose}:${payload}`));
      if (!valid) return null;
      const decoded: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
      if (!decoded || typeof decoded !== "object") return null;
      const state = decoded as Partial<SessionState>;
      if (
        !isText(state.principalId) ||
        !isText(state.tenantId) ||
        typeof state.credentialBinding !== "string" ||
        !/^[a-f0-9]{64}$/.test(state.credentialBinding) ||
        !isSeconds(state.signedInAt) ||
        !isSeconds(state.expiresAt) ||
        !isSeconds(state.credentialExpiresAt) ||
        state.expiresAt - state.signedInAt > maxSeconds ||
        state.expiresAt <= now ||
        state.credentialExpiresAt <= now
      )
        return null;
      if ((await credentialBinding(credential)) !== state.credentialBinding) return null;
      return state as SessionState;
    } catch {
      return null;
    }
  }

  function isRecentSignIn(state: SessionState, now = Math.floor(Date.now() / 1000)): boolean {
    return now - state.signedInAt <= recentSignInSeconds;
  }

  function cookieOptions(maxAge: number, production = process.env.NODE_ENV === "production") {
    return { httpOnly: true, secure: production, sameSite: "strict" as const, path: "/", maxAge: Math.max(0, Math.floor(maxAge)) };
  }

  return { encode, decode, isRecentSignIn, cookieOptions };
}

/** Methods that change state require a recent interactive sign-in. */
export function isChangeRequest(request: Request): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
}

export {
  HANDOFF_TTL_SECONDS,
  HandoffError,
  createHandoff,
  d1HandoffStore,
  memoryHandoffStore,
  redeemHandoff,
  type HandoffRecord,
  type HandoffStore,
} from "./handoff";
