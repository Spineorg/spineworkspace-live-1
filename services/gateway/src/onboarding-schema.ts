/**
 * Onboarding Spine schema application (ADR-2026-11-02-01).
 *
 *   POST /api/v1/onboarding/schema   { schema }  → apply a validated, versioned schema
 *   GET  /api/v1/onboarding/schema               → current validated schema for the workspace
 *
 * Tenant and actor come from the Gateway-verified session; the workspace is the
 * tenant's primary workspace. The request body never selects scope.
 */

export interface OnboardingSchemaDeps {
  schemaAi?: Fetcher;
  internalToken?: string;
  resolveWorkspaceId: (tenantId: string) => Promise<string>;
}

export interface OnboardingSchemaScope {
  tenantId: string | null;
  actorId: string;
}

const PROPAGATION_FIELDS = [
  "connectorId",
  "namespace",
  "entityTypes",
  "domains",
  "capabilities",
  "industryVertical",
  "attributes",
  "rawPayloadId",
  "confidenceScore",
  "propagatedAt",
] as const;
const ATTRIBUTE_KEY = /^[a-z][a-zA-Z0-9_.-]{0,63}$/;
const SECRET_SHAPED = /(secret|token|password|passwd|credential|private[_-]?key|api[_-]?key|authorization|cookie|signature)/i;
const MAX_LIST = 200;
const MAX_ATTRIBUTE_BYTES = 4096;

export type PropagationSanitization =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: string };

function scalarList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_LIST) return null;
  if (!value.every((item) => typeof item === "string" && item.length > 0 && item.length <= 64)) return null;
  return value as string[];
}

/**
 * The schema journal records approved mapping metadata, never an observation.
 * Unknown keys (a raw provider payload, records, samples) are dropped here so
 * they cannot reach Schema AI by being passed through, and a secret-shaped
 * attribute is refused rather than stored or silently dropped.
 */
export function sanitizePropagation(input: unknown): PropagationSanitization {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, reason: "propagation_required" };
  }
  const raw = input as Record<string, unknown>;
  const connectorId = typeof raw.connectorId === "string" ? raw.connectorId.trim() : "";
  if (!connectorId || connectorId.length > 120) return { ok: false, reason: "connector_id_required" };

  const value: Record<string, unknown> = { connectorId };
  for (const field of PROPAGATION_FIELDS.slice(1)) {
    if (!Object.hasOwn(raw, field) || raw[field] === undefined) continue;
    const item = raw[field];
    if (field === "entityTypes" || field === "domains" || field === "capabilities") {
      const list = scalarList(item);
      if (!list) return { ok: false, reason: `${field}_invalid` };
      value[field] = list;
    } else if (field === "attributes") {
      if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, reason: "attributes_invalid" };
      const attributes: Record<string, string | number | boolean | null> = {};
      for (const [key, attribute] of Object.entries(item as Record<string, unknown>)) {
        if (!ATTRIBUTE_KEY.test(key)) return { ok: false, reason: "attribute_key_invalid" };
        if (attribute === null || typeof attribute === "boolean") attributes[key] = attribute;
        else if (typeof attribute === "number" && Number.isFinite(attribute)) attributes[key] = attribute;
        else if (typeof attribute === "string" && attribute.length <= 512) {
          if (SECRET_SHAPED.test(key)) return { ok: false, reason: "attribute_secret_shaped" };
          attributes[key] = attribute;
        } else return { ok: false, reason: "attribute_value_invalid" };
      }
      if (new TextEncoder().encode(JSON.stringify(attributes)).byteLength > MAX_ATTRIBUTE_BYTES) {
        return { ok: false, reason: "attributes_too_large" };
      }
      value.attributes = attributes;
    } else if (field === "confidenceScore") {
      if (typeof item !== "number" || !Number.isFinite(item) || item < 0 || item > 1) {
        return { ok: false, reason: "confidence_score_invalid" };
      }
      value[field] = item;
    } else if (field === "propagatedAt") {
      if (typeof item !== "string" || !Number.isFinite(Date.parse(item))) {
        return { ok: false, reason: "propagated_at_invalid" };
      }
      value[field] = item;
    } else if (typeof item === "string" && item.length <= 240) {
      value[field] = item;
    } else {
      return { ok: false, reason: `${field}_invalid` };
    }
  }
  return { ok: true, value };
}

function respond(body: unknown, status: number, corsOrigin: string): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": corsOrigin },
  });
}

export async function handleOnboardingSchema(
  request: Request,
  scope: OnboardingSchemaScope,
  deps: OnboardingSchemaDeps,
  corsOrigin: string
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return respond({ error: "method_not_allowed" }, 405, corsOrigin);
  }
  if (!scope.tenantId) return respond({ error: "tenant_required" }, 409, corsOrigin);
  if (!deps.schemaAi || !deps.internalToken) {
    return respond({ error: "schema_service_unavailable", retryable: true }, 503, corsOrigin);
  }

  let workspaceId: string;
  try {
    workspaceId = await deps.resolveWorkspaceId(scope.tenantId);
  } catch {
    return respond({ error: "workspace_unavailable", retryable: true }, 503, corsOrigin);
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-iw-internal-token": deps.internalToken,
    "x-iw-tenant-id": scope.tenantId,
    "x-iw-workspace-id": workspaceId,
    "x-iw-actor-id": scope.actorId,
  };

  let upstream: Response;
  try {
    if (request.method === "GET") {
      const reqUrl = new URL(request.url);
      const provision = reqUrl.searchParams.get("provision");
      const targetUrl =
        provision === "base"
          ? "https://schema-ai/schema/versions/current?provision=base"
          : "https://schema-ai/schema/versions/current";
      upstream = await deps.schemaAi.fetch(targetUrl, {
        method: "GET",
        headers,
      });
    } else {
      const body = (await request.json().catch(() => null)) as {
        action?: string;
        schema?: unknown;
        propagation?: unknown;
      } | null;
      if (body?.action === "bootstrap") {
        upstream = await deps.schemaAi.fetch("https://schema-ai/schema/versions/bootstrap", {
          method: "POST",
          headers,
          body: JSON.stringify({}),
        });
      } else if (body?.action === "propagate") {
        const sanitized = sanitizePropagation(body.propagation);
        if (!sanitized.ok) return respond({ error: "propagation_invalid", reason: sanitized.reason }, 400, corsOrigin);
        upstream = await deps.schemaAi.fetch("https://schema-ai/schema/versions/propagate", {
          method: "POST",
          headers,
          body: JSON.stringify({ propagation: sanitized.value }),
        });
      } else {
        upstream = await deps.schemaAi.fetch("https://schema-ai/schema/versions/apply", {
          method: "POST",
          headers,
          body: JSON.stringify({ schema: body?.schema }),
        });
      }
    }
  } catch {
    return respond({ error: "schema_service_unavailable", retryable: true }, 503, corsOrigin);
  }

  const payload = await upstream.json().catch(() => null);
  if (upstream.status === 403) {
    // Internal token mismatch is a deployment misconfiguration, not a user error.
    return respond({ error: "schema_service_misconfigured" }, 502, corsOrigin);
  }
  return respond(payload ?? { error: `schema_service_${upstream.status}` }, upstream.status, corsOrigin);
}
