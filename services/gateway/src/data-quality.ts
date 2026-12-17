import { parseDataQualityEvidence, type DataQualityScope } from "../../../packages/contracts/src/data-quality";
import type { BoundService } from "./onboarding-schema";

export type PipelineReadbackDeps = { pipeline?: BoundService; serviceSecret?: string };
export type PipelineReadbackScope = DataQualityScope & { membershipRole: string };

function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

/** Recovered Gateway projection: accept only evidence for the verified scope. */
export function handleDataQualityGateway(
  request: Request,
  scope: PipelineReadbackScope,
  deps: PipelineReadbackDeps,
): Promise<Response> {
  return pipelineReadback(request, scope, deps, {
    path: "/internal/console/data-quality",
    unavailable: "data_quality_unavailable",
    invalid: "data_quality_invalid_evidence",
    parse: parseDataQualityEvidence,
  });
}

export async function pipelineReadback(
  request: Request,
  { tenantId, workspaceId, principalId, membershipRole }: PipelineReadbackScope,
  deps: PipelineReadbackDeps,
  route: { path: string; unavailable: string; invalid: string; parse(value: unknown, scope: DataQualityScope): unknown },
): Promise<Response> {
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  if (new URL(request.url).search) return reply({ error: "invalid_readback_request" }, 400);
  if (!["owner", "admin", "member", "manager", "analyst", "operator"].includes(membershipRole)) {
    return reply({ error: "forbidden" }, 403);
  }
  if (request.headers.get("x-expected-workspace-id") !== workspaceId) {
    return reply({ error: "workspace_scope_changed" }, 409);
  }
  if (!deps.pipeline || !deps.serviceSecret) return reply({ error: route.unavailable }, 503);

  try {
    const response = await deps.pipeline.fetch(new Request(`https://pipeline${route.path}`, {
      headers: {
        "x-service-secret": deps.serviceSecret,
        "x-tenant-id": tenantId,
        "x-workspace-id": workspaceId,
        "x-actor-id": principalId,
        "x-actor-role": membershipRole,
      },
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    }));
    if (!response.ok) {
      const status = response.status === 403 || response.status === 404 ? response.status : 503;
      return reply({ error: route.unavailable }, status);
    }
    const evidence = route.parse(await response.json(), { tenantId, workspaceId, principalId });
    return evidence ? reply(evidence) : reply({ error: route.invalid }, 503);
  } catch {
    return reply({ error: route.unavailable }, 503);
  }
}
