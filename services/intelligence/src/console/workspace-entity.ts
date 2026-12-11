import { parseWorkspaceCanonicalEntity, type WorkspaceCanonicalEntityEvidence } from "@spineworkspace/contracts";
import type { IntelligenceWorkspaceScope } from "./workspace-policy";
export async function readWorkspaceEntity(env: { PIPELINE?: { fetch(request: Request): Promise<Response> }; SERVICE_SECRET?: string }, scope: IntelligenceWorkspaceScope, reference: string): Promise<WorkspaceCanonicalEntityEvidence> {
  if (!env.PIPELINE || !env.SERVICE_SECRET || !reference.trim() || reference.length > 240) throw new Error("workspace_entity_unavailable");
  const response = await env.PIPELINE.fetch(new Request(`https://pipeline/internal/console/context-graph?entity_ref=${encodeURIComponent(reference)}`, { headers: { "x-service-secret": env.SERVICE_SECRET, "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": scope.role }, redirect: "manual", signal: AbortSignal.timeout(8000) }));
  if (!response.ok) throw new Error(response.status === 404 ? "workspace_entity_not_admitted" : "workspace_entity_unavailable");
  const evidence = parseWorkspaceCanonicalEntity(await response.json(), scope, reference);
  if (!evidence) throw new Error("workspace_entity_evidence_invalid");
  return evidence;
}
