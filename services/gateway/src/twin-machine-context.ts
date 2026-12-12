import {
  contextConfigPinFromEnv,
  deriveContextPermissions,
  routeContextFetchRequest,
} from "./context-fetch";

export type TwinMachineContextEnv = {
  DB?: D1Database;
  GATEWAY_CONNECTOR_AUTH_SECRET?: string | { get(): Promise<string> };
  CONTEXT_FETCH_ASSERTION_SECRET?: string | { get(): Promise<string> };
  CONTEXT_FETCH?: Fetcher;
  TWIN_SERVICE_PRINCIPAL_ID?: string;
  EFFECTIVE_CONFIG_SHA?: string;
  EFFECTIVE_CONFIG_AUTHORITY?: string;
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function resolveSecretString(raw: unknown): Promise<string> {
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { get?: unknown }).get === "function") {
    return (raw as { get(): Promise<string> }).get();
  }
  return "";
}

function secretsEqual(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) {
    mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Twin Observe/Orient is machine-to-machine: bound service principal + bound tenant.
 * Caller-supplied x-tenant-id is confirmation only. Secret mismatch is 401.
 */
export async function routeTwinMachineContextFetch(
  request: Request,
  env: TwinMachineContextEnv
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  }

  const expectedAuth = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
  const presentedAuth = request.headers.get("x-iw-gateway-auth")?.trim() ?? "";
  if (!expectedAuth || !secretsEqual(presentedAuth, expectedAuth)) {
    return json({ error: "Unauthorized", code: "TWIN_GATEWAY_AUTH_REQUIRED" }, 401);
  }

  const principalId = (env.TWIN_SERVICE_PRINCIPAL_ID ?? "").trim();
  if (!principalId) {
    return json({ error: "PRINCIPAL_REQUIRED", code: "TWIN_PRINCIPAL_UNBOUND" }, 503);
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json({ error: "INVALID_REQUEST" }, 400);
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return json({ error: "INVALID_REQUEST" }, 400);
  }

  const body = input as Record<string, unknown>;
  const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
  if (!tenantId) {
    return json({ error: "TENANT_REQUIRED" }, 403);
  }

  const headerTenant = request.headers.get("x-tenant-id")?.trim() ?? "";
  if (headerTenant && headerTenant !== tenantId) {
    return json({ error: "TENANT_MISMATCH" }, 403);
  }

  const assertionSecret = await resolveSecretString(env.CONTEXT_FETCH_ASSERTION_SECRET);
  const forwarded = new Request(request.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      tenantId,
      purpose: typeof body.purpose === "string" ? body.purpose : "twin_observe",
      ...(typeof body.workId === "string" ? { workId: body.workId } : {}),
      ...(typeof body.intendedCapability === "string"
        ? { intendedCapability: body.intendedCapability }
        : {}),
      ...(typeof body.temporalScope === "object" && body.temporalScope
        ? { temporalScope: body.temporalScope }
        : {}),
      requestedScopes: Array.isArray(body.requestedScopes)
        ? body.requestedScopes
        : ["memory", "entity", "evidence", "knowledge", "capabilities"],
      returnState: body.returnState ?? { purpose: "twin_observe" },
      ...(typeof body.selection === "object" && body.selection ? { selection: body.selection } : {}),
      ...(typeof body.projection === "object" && body.projection
        ? { projection: body.projection }
        : {}),
    }),
  });

  return routeContextFetchRequest(
    forwarded,
    env.CONTEXT_FETCH,
    {
      tenantId,
      principalId,
      sessionId: `twin-m2m:${principalId}:${tenantId}`,
      roles: ["twin"],
      permissions: deriveContextPermissions("owner"),
    },
    assertionSecret,
    contextConfigPinFromEnv(env),
    env.DB
  );
}
