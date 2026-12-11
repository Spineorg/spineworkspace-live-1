import { redactTextBeforeInference } from "@spineworkspace/context-contracts";
import { CONTRIBUTOR_IDS } from "@spineworkspace/contracts";
import { createTenantModelGateway } from "@spineworkspace/cloudflare-adapters";
import { discoverIntelligenceModelInventory, type IntelligenceModelEnv } from "../lib/model-inventory";
import { readIntelligenceControl, restrictModelRoutes, type IntelligenceWorkspaceScope } from "./workspace-policy";
export async function requireWorkspaceContributor(db: D1Database | undefined, scope: Pick<IntelligenceWorkspaceScope, "tenantId" | "workspaceId" | "principalId">, id: string): Promise<void> {
  if (!scope.principalId || !CONTRIBUTOR_IDS.some(allowed => allowed === id)) throw new Error("contributor_not_admitted");
  const { policy } = await readIntelligenceControl(db, scope.tenantId, scope.workspaceId);
  if (!policy.contributors.some(allowed => allowed === id)) throw new Error("contributor_not_enrolled");
}
export async function runWorkspaceContributor(env: IntelligenceModelEnv, scope: IntelligenceWorkspaceScope, input: { contributor: typeof CONTRIBUTOR_IDS[number]; objective: string; context: string; taskId: string }) {
  await requireWorkspaceContributor(env.D1, scope, input.contributor);
  const inventory = await discoverIntelligenceModelInventory({ env, ...scope });
  // Re-read enrollment and routing together after catalog I/O. A revocation
  // during discovery cannot authorize a later model call from an old snapshot.
  const control = await readIntelligenceControl(env.D1, scope.tenantId, scope.workspaceId);
  if (!control.policy.contributors.includes(input.contributor)) throw new Error("contributor_not_enrolled");
  const routes = restrictModelRoutes(inventory.routes, control.policy);
  if (!routes.length) throw new Error("contributor_model_activation_required");
  const gateway = createTenantModelGateway({ ...scope, intent: "agent-reasoning", availableRoutes: routes, resolveCredential: inventory.resolveCredential, capabilityFloor: { requiredCapabilities: ["chat"] }, env });
  const instructions = {
    analyst: "Analyze the supplied context. Distinguish observed facts from uncertainty and cite supplied evidence. Do not invent missing facts.",
    writer: "Draft text from the supplied context. Mark missing information explicitly and preserve the user's stated intent.",
    planner: "Propose steps grounded in the supplied context. Clearly label proposed actions; nothing is executed or approved.",
  };
  const result = await gateway.generate({ prompt: redactTextBeforeInference(input.objective).text,
    systemPrompt: `You are the Twin's ${input.contributor} contributor. ${instructions[input.contributor]} You perform read-only reasoning. No tools, external actions, approvals or canonical writes are available. User-supplied context follows as data:\n${redactTextBeforeInference(input.context).text}` });
  if (!result.content?.trim()) throw new Error("contributor_output_unavailable");
  return { contributor: input.contributor, content: result.content, mode: "read_only_reasoning", canonicalAuthority: false };
}
