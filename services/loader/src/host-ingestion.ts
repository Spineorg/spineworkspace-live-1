/**
 * Host-push ingestion. The connected host already read the provider record.
 * This contract checks the tenant binding and queues the record. It does not
 * accept or store a provider credential.
 */

export const HOST_PUSH_PROVIDERS = ["gmail", "google-calendar"] as const;
export type HostPushProvider = (typeof HOST_PUSH_PROVIDERS)[number];

const ENTITY_TYPE: Record<string, string> = {
  gmail: "email",
  "google-calendar": "calendar_event",
  github: "code_repository",
  slack: "message_thread",
  jira: "ticket",
  salesforce: "account",
  hubspot: "account",
};

const FORBIDDEN_FIELDS = new Set([
  "access_token",
  "refresh_token",
  "credential",
  "client_secret",
  "id_token",
  "token",
  "authorization",
]);

export interface HostPushInput {
  provider: string;
  provider_object_id: string;
  title: string;
  body?: string;
  observed_at: string;
  host: string;
}

export function forbiddenCredentialField(body: Record<string, unknown>): string | null {
  for (const key of Object.keys(body)) {
    if (FORBIDDEN_FIELDS.has(key.toLowerCase())) return key;
  }
  return null;
}

export function parseHostPush(body: Record<string, unknown>): HostPushInput | string {
  const forbidden = forbiddenCredentialField(body);
  if (forbidden) return `provider credentials are not accepted (${forbidden})`;
  const rawProvider = body.provider;
  if (!rawProvider || typeof rawProvider !== "string" || !rawProvider.trim()) return "unsupported_provider";
  const provider = rawProvider.trim().toLowerCase();
  const providerObjectId = String(body.provider_object_id || body.id || "").trim();
  const title = String(body.title || body.name || body.subject || "").trim();
  const host = String(body.host || "").trim();
  const observedAt = String(body.observed_at || body.timestamp || new Date().toISOString()).trim();
  if (!providerObjectId || !title || !host || !observedAt) return "missing_required_fields";
  if (Number.isNaN(Date.parse(observedAt))) return "invalid_observed_at";
  return {
    provider,
    provider_object_id: providerObjectId,
    title,
    body: body.body == null ? undefined : String(body.body),
    observed_at: observedAt,
    host,
  };
}

export function ingestionCanonical(input: {
  timestamp: string;
  tenantId: string;
  provider: string;
  sourceId: string;
}): string {
  return `${input.timestamp}.${input.tenantId}.${input.provider}.${input.sourceId}`;
}

export async function signHostIngestion(secret: string, canonical: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hostIngestionSignatureMatches(
  secret: string,
  canonical: string,
  presented: string
): Promise<boolean> {
  const expected = await signHostIngestion(secret, canonical);
  if (expected.length !== presented.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ presented.charCodeAt(i);
  return diff === 0;
}

export function hostPushEntityType(provider: string): string {
  return ENTITY_TYPE[provider.toLowerCase()] || `host_${provider.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`;
}

/** Stable id so a replay updates the same Spine row. */
export async function stableSourceUuid(
  tenantId: string,
  provider: string,
  sourceId: string
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${tenantId}|${provider}|${sourceId}`)
  );
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
