import { NextResponse } from "next/server";
import { agenticGatewayOrigin } from "./runtime";

export interface VerifiedAgenticActor {
  bearer: string;
  base: string;
  authHeaders: Record<string, string>;
  actor: {
    userId: string | null;
    tenantId: string | null;
    workspaceId: string | null;
    roles: string[];
  };
}

export function extractBearer(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return null;
}

export async function verifyAgenticActor(
  request: Request
): Promise<
  | { ok: true; session: VerifiedAgenticActor }
  | { ok: false; response: NextResponse }
> {
  const bearer = extractBearer(request);
  if (!bearer) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "sign_in_required", message: "A verified Gateway session bearer is required." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  const base = agenticGatewayOrigin();
  const authHeaders: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${bearer}`,
  };

  const actorRes = await fetch(`${base}/api/v1/workbench/actor`, {
    headers: authHeaders,
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  })
    .then(async (r) => ({
      ok: r.ok,
      status: r.status,
      data: (await r.json().catch(() => null)) as Record<string, unknown> | null,
    }))
    .catch(() => ({ ok: false, status: 503, data: null }));

  if (!actorRes.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            actorRes.status === 401
              ? "sign_in_required"
              : actorRes.status === 403
                ? "access_denied"
                : "gateway_unavailable",
          message: "Gateway actor verification failed.",
        },
        {
          status: actorRes.status === 401 || actorRes.status === 403 ? actorRes.status : 503,
          headers: { "Cache-Control": "no-store" },
        }
      ),
    };
  }

  return {
    ok: true,
    session: {
      bearer,
      base,
      authHeaders,
      actor: {
        userId: typeof actorRes.data?.actor_id === "string" ? actorRes.data.actor_id : null,
        tenantId: typeof actorRes.data?.tenant_id === "string" ? actorRes.data.tenant_id : null,
        workspaceId: typeof actorRes.data?.workspace_id === "string" ? actorRes.data.workspace_id : null,
        roles: Array.isArray(actorRes.data?.roles) ? (actorRes.data.roles as string[]) : [],
      },
    },
  };
}

export async function fetchGatewayJson(
  url: string,
  headers: Record<string, string>,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  return fetch(url, {
    ...init,
    headers: { ...headers, ...(init?.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  })
    .then(async (r) => ({
      ok: r.ok,
      status: r.status,
      data: (await r.json().catch(() => null)) as Record<string, unknown> | null,
    }))
    .catch(() => ({ ok: false, status: 503, data: null }));
}
