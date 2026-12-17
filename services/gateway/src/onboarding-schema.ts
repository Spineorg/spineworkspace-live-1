export type BoundService = { fetch(request: Request): Promise<Response> };

export type OnboardingSchemaScope = {
  tenantId: string;
  actorId: string;
};

export type OnboardingSchemaDeps = {
  schemaAi?: BoundService;
  internalToken?: string;
  resolveWorkspaceId?: (tenantId: string) => Promise<string | null>;
};

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Recovered from SpineInnovTech/spineworkspace-live's Gateway. The caller
 * verifies current membership and supplies the organization's primary workspace
 * resolver. Neither the browser nor the current workspace chooses the journal.
 */
export async function handleOnboardingSchema(
  request: Request,
  scope: OnboardingSchemaScope,
  deps: OnboardingSchemaDeps,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return reply({ error: "method_not_allowed" }, 405);
  }
  if (new URL(request.url).search) return reply({ error: "invalid_schema_request" }, 400);
  if (request.method === "POST") {
    const body: unknown = await request.json().catch(() => null);
    if (!isRecord(body) || body.action !== "bootstrap" || Object.keys(body).length !== 1) {
      return reply({ error: "schema_bootstrap_required" }, 400);
    }
  }
  if (!deps.schemaAi || !deps.internalToken) {
    return reply({ error: "schema_service_unavailable", retryable: true }, 503);
  }

  let workspaceId: string | null | undefined;
  try {
    workspaceId = await deps.resolveWorkspaceId?.(scope.tenantId);
  } catch {
    return reply({ error: "workspace_unavailable", retryable: true }, 503);
  }
  if (!workspaceId?.trim()) return reply({ error: "workspace_unavailable", retryable: true }, 503);

  const operation = request.method === "GET" ? "current" : "bootstrap";
  try {
    const upstream = await deps.schemaAi.fetch(new Request(`https://schema-ai/schema/versions/${operation}`, {
      method: request.method,
      headers: {
        "x-iw-internal-token": deps.internalToken,
        "x-iw-tenant-id": scope.tenantId,
        "x-iw-workspace-id": workspaceId,
        "x-iw-actor-id": scope.actorId,
      },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }));
    if (upstream.status === 403) return reply({ error: "schema_service_misconfigured" }, 502);
    if (upstream.status === 404 && operation === "current") return reply({ error: "schema_not_applied" }, 404);
    if (!upstream.ok) return reply({ error: "schema_service_unavailable", retryable: true }, 503);

    const payload: unknown = await upstream.json();
    const record = isRecord(payload) ? payload.record : null;
    if (!isRecord(record) || record.tenantId !== scope.tenantId || record.workspaceId !== workspaceId ||
        record.status !== "validated" || typeof record.schemaId !== "string" ||
        typeof record.version !== "number" || !Number.isSafeInteger(record.version) || record.version < 1 ||
        !isRecord(record.schema) ||
        ![record.schema.entityTypes, record.schema.domains, record.schema.capabilities].every(Array.isArray)) {
      return reply({ error: "schema_readback_invalid" }, 502);
    }
    const adaptiveState = record.adaptiveState;
    if (adaptiveState !== undefined &&
        (!isRecord(adaptiveState) || adaptiveState.tenantId !== scope.tenantId || adaptiveState.workspaceId !== workspaceId)) {
      return reply({ error: "schema_readback_invalid" }, 502);
    }
    return reply(payload, upstream.status);
  } catch {
    return reply({ error: "schema_service_unavailable", retryable: true }, 503);
  }
}
