import {
  parsePersonalContinuity,
  PERSONAL_MEMORY_ID,
  TWIN_DOMAIN_CONTEXT_HEADER,
  twinDomainContextHeader,
  type TwinDomainContext,
  type PersonalMemoryRecord,
} from "@spineworkspace/contracts";
import type { IntelligenceWorkspaceScope } from "./workspace-policy";
export async function readPersonalContext(
  env: {
    PIPELINE?: { fetch(request: Request): Promise<Response> };
    SERVICE_SECRET?: string;
  },
  scope: IntelligenceWorkspaceScope,
  access: TwinDomainContext,
  id: string
): Promise<PersonalMemoryRecord> {
  if (
    access.domainId !== "personal" ||
    !access.contextKey ||
    !PERSONAL_MEMORY_ID.test(id) ||
    !env.PIPELINE ||
    !env.SERVICE_SECRET
  )
    throw new Error("personal_context_unavailable");
  const response = await env.PIPELINE.fetch(
    new Request(`https://pipeline/internal/personal-continuity/${id}`, {
      headers: {
        "x-service-secret": env.SERVICE_SECRET,
        "x-tenant-id": scope.tenantId,
        "x-workspace-id": scope.workspaceId,
        "x-actor-id": scope.principalId,
        [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader(access),
      },
      signal: AbortSignal.timeout(8000),
      redirect: "manual",
    })
  );
  if (!response.ok) throw new Error("personal_context_unavailable");
  const evidence = parsePersonalContinuity(await response.json(), scope),
    record = evidence?.records[0];
  if (
    !evidence ||
    evidence.contextKey !== access.contextKey ||
    evidence.records.length !== 1 ||
    record?.id !== id ||
    record.state !== "active"
  )
    throw new Error("personal_context_unavailable");
  return record;
}
