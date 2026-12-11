export const CONTEXT_GATEWAY_ASSERTION_VERSION = "context-gateway.v1" as const;

export interface ContextGatewayAssertionClaim {
  version: typeof CONTEXT_GATEWAY_ASSERTION_VERSION;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  method: string;
  path: string;
  bodyDigest: string;
  tenantId: string;
  principalId: string;
  sessionId: string;
  workspaceId?: string;
  roles: string[];
  permissions: string[];
}

const CLAIM_KEYS = new Set([
  "version",
  "nonce",
  "issuedAt",
  "expiresAt",
  "method",
  "path",
  "bodyDigest",
  "tenantId",
  "principalId",
  "sessionId",
  "workspaceId",
  "roles",
  "permissions",
]);

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(nonempty);
}

function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Deterministic JSON for context assertions. Object keys are recursively
 * code-point sorted. Array order is semantic and is therefore preserved;
 * authority-set normalization is applied separately only to roles/permissions.
 */
export function canonicalizeContextAssertionValue(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite context assertion number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeContextAssertionValue).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => compareCodePoints(left, right));
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalizeContextAssertionValue(item)}`)
      .join(",")}}`;
  }
  throw new Error("Unsupported context assertion value");
}

function normalizeAuthoritySet(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort(compareCodePoints);
}

function normalizeContextGatewayAssertionClaim(
  claim: ContextGatewayAssertionClaim
): ContextGatewayAssertionClaim {
  return {
    ...claim,
    roles: normalizeAuthoritySet(claim.roles),
    permissions: normalizeAuthoritySet(claim.permissions),
  };
}

function isContextGatewayAssertionClaim(value: unknown): value is ContextGatewayAssertionClaim {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const claim = value as Record<string, unknown>;
  if (Object.keys(claim).some((key) => !CLAIM_KEYS.has(key))) return false;
  return (
    claim.version === CONTEXT_GATEWAY_ASSERTION_VERSION &&
    nonempty(claim.nonce) &&
    typeof claim.issuedAt === "number" &&
    Number.isInteger(claim.issuedAt) &&
    typeof claim.expiresAt === "number" &&
    Number.isInteger(claim.expiresAt) &&
    nonempty(claim.method) &&
    nonempty(claim.path) &&
    nonempty(claim.bodyDigest) &&
    nonempty(claim.tenantId) &&
    nonempty(claim.principalId) &&
    nonempty(claim.sessionId) &&
    (claim.workspaceId === undefined || nonempty(claim.workspaceId)) &&
    stringList(claim.roles) &&
    stringList(claim.permissions)
  );
}

async function hmacKey(secret: string, usage: Array<"sign" | "verify">): Promise<CryptoKey> {
  if (secret.length < 16) throw new Error("Context assertion secret is too short");
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usage
  );
}

export async function digestContextRequestBody(body: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return encodeBase64Url(new Uint8Array(digest));
}

export async function signContextGatewayAssertion(
  secret: string,
  claim: ContextGatewayAssertionClaim
): Promise<string> {
  const normalizedClaim = normalizeContextGatewayAssertionClaim(claim);
  if (!isContextGatewayAssertionClaim(normalizedClaim)) {
    throw new Error("Invalid context Gateway claim");
  }
  const payload = encodeBase64Url(
    new TextEncoder().encode(canonicalizeContextAssertionValue(normalizedClaim))
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret, ["sign"]),
    new TextEncoder().encode(payload)
  );
  return `${payload}.${encodeBase64Url(new Uint8Array(signature))}`;
}

export async function verifyContextGatewayAssertion(
  secret: string,
  assertion: string
): Promise<ContextGatewayAssertionClaim | null> {
  if (assertion.length > 8192) return null;
  const parts = assertion.split(".");
  if (parts.length !== 2) return null;
  const [payload, encodedSignature] = parts;
  const signature = decodeBase64Url(encodedSignature);
  const payloadBytes = decodeBase64Url(payload);
  if (!signature || !payloadBytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as unknown;
    if (!isContextGatewayAssertionClaim(parsed)) return null;
    const claim = normalizeContextGatewayAssertionClaim(parsed);
    const canonicalPayload = encodeBase64Url(
      new TextEncoder().encode(canonicalizeContextAssertionValue(claim))
    );
    // Web Crypto's HMAC verification compares authentication material without
    // exposing a timing-dependent JavaScript string comparison.
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret, ["verify"]),
      signature.slice().buffer as ArrayBuffer,
      new TextEncoder().encode(canonicalPayload)
    );
    if (!valid) return null;
    // Time-bounded egress: an expired assertion must not verify even though its
    // HMAC is valid — the signature authenticates the claim, the window
    // authorizes it. Both must hold (fail closed on staleness).
    const expiresAtMs = claim.expiresAt < 10_000_000_000 ? claim.expiresAt * 1000 : claim.expiresAt;
    if (expiresAtMs <= Date.now()) return null;
    return claim;
  } catch {
    return null;
  }
}
