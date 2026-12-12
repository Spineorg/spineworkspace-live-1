import { verifyNeonAuthJwt } from "@spineworkspace/types";
import {
  HostModelHandoffRequiredError,
  type ModelGatewayFailureCode,
  type ModelRouteInventoryResolver,
  type TrustedModelActor,
} from "@spineworkspace/cloudflare-adapters";
import { deriveHostModelRoutes, type ModelRoute } from "@spineworkspace/cloudflare-adapters";

export interface ModelActorEnv {
  NEON_AUTH_URL?: string;
  IW_GATEWAY_URL?: string;
  GATEWAY_URL?: string;
  [key: string]: unknown;
}

export type ModelActorResolution =
  | { ok: true; actor: TrustedModelActor; bearerToken: string }
  | { ok: false; status: 401 | 403 | 503; code: "AUTHENTICATION_REQUIRED" | "TENANT_MEMBERSHIP_REQUIRED" | "AUTH_UNAVAILABLE" };

function bearerFrom(request: Request): string | undefined {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || undefined;
}

/**
 * Derives principal, tenant and membership from a verified session token only.
 * Body fields and x-tenant-id / x-user-id headers never establish authority here.
 * Workspace is not carried by the verified claims, so it stays undefined until a
 * verified source provides it.
 */
export async function resolveTrustedModelActor(
  request: Request,
  env: ModelActorEnv
): Promise<ModelActorResolution> {
  const bearerToken = bearerFrom(request);
  if (!bearerToken) return { ok: false, status: 401, code: "AUTHENTICATION_REQUIRED" };
  if (!env.NEON_AUTH_URL) return { ok: false, status: 503, code: "AUTH_UNAVAILABLE" };

  const claims = await verifyNeonAuthJwt(bearerToken, env.NEON_AUTH_URL);
  if (!claims) return { ok: false, status: 401, code: "AUTHENTICATION_REQUIRED" };

  const tenantId = claims.tenantId;
  if (!tenantId || !claims.membershipTenantIds.includes(tenantId)) {
    return { ok: false, status: 403, code: "TENANT_MEMBERSHIP_REQUIRED" };
  }

  return {
    ok: true,
    bearerToken,
    actor: {
      tenantId,
      principalId: claims.sub,
      membershipId: `${claims.sub}@${tenantId}`,
      roles: claims.role ? [claims.role] : undefined,
      source: "verified_user_token",
    },
  };
}

/**
 * Current approved connection route inventory: the tenant's host estate as served by the
 * gateway for the verified bearer. Fails loudly when the source is unreachable so callers
 * can report route_inventory_unavailable instead of treating it as "no models".
 */
export function createConnectionRouteInventory(
  env: ModelActorEnv,
  bearerToken: string,
  fetchImpl: typeof fetch = fetch
): ModelRouteInventoryResolver {
  return async (actor): Promise<readonly ModelRoute[]> => {
    const origin = (env.IW_GATEWAY_URL || env.GATEWAY_URL || "").replace(/\/+$/, "");
    if (!origin) throw new Error("gateway origin is not configured");

    const response = await fetchImpl(`${origin}/api/v1/integrations/host-estate`, {
      headers: { authorization: `Bearer ${bearerToken}`, accept: "application/json" },
    });
    if (!response.ok) throw new Error(`host estate request failed (${response.status})`);

    return deriveHostModelRoutes(await response.json(), undefined, {
      context: {
        tenantId: actor.tenantId,
        workspaceId: actor.workspaceId,
        actorId: actor.principalId,
      },
    });
  };
}

const FAILURE_STATUS: Record<ModelGatewayFailureCode, 401 | 403 | 409 | 502 | 503> = {
  actor_untrusted: 401,
  authorization_denied: 403,
  activation_required: 409,
  credential_unavailable: 409,
  route_inventory_missing: 503,
  route_inventory_unavailable: 503,
  route_unavailable: 503,
  transport_unavailable: 503,
};

export interface ModelFailureBody {
  error: string;
  state: "host_handoff_required" | "failed";
  target_host?: string;
}

/** Maps a gateway failure to an explicit response. Never produces a synthetic result. */
export function modelFailureResponse(error: unknown): { status: number; body: ModelFailureBody } {
  if (error instanceof HostModelHandoffRequiredError) {
    return {
      status: 202,
      body: { error: "HOST_HANDOFF_REQUIRED", state: "host_handoff_required", target_host: error.route.host_adapter },
    };
  }
  const typed = error as { name?: string; code?: ModelGatewayFailureCode } | undefined;
  if (typed?.name === "ModelGatewayError" && typed.code && typed.code in FAILURE_STATUS) {
    return { status: FAILURE_STATUS[typed.code], body: { error: typed.code.toUpperCase(), state: "failed" } };
  }
  return { status: 502, body: { error: "MODEL_EXECUTION_FAILED", state: "failed" } };
}
