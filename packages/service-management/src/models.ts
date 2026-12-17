// Ported from the Console's model delegation service (apps/platform/api/services/model-delegation.ts), with the
// principal and store passed in. Provider keys and endpoints still come from process.env, as models.dev reads
// them; a Worker with nodejs_compat fills process.env from its variables and secrets.
import type { ModelDelegationStore } from "../../database/src/model-delegation";
import { agentRegistry, getAgentDefinition } from "../../agents/src/registry";
import { generateModelResponse, providerCatalog, selectModelRoute } from "../../models.dev/src/index";
import type { RuntimePrincipal, RuntimeProfile } from "../../../contracts/marketplace-bindings/runtime-binding.mjs";
import type { ModelDelegationCatalog, ModelDelegationInput, ModelDelegationRecord, ModelDelegationResult } from "../../../contracts/model-delegation";

const publicAgentNames: Record<string, string> = {
  "twin-coordinator": "Twin",
  "connector-audit": "Connector audit",
  "renewal-context": "Renewal context",
  "evidence-review": "Evidence review",
  churnshield: "Churn prediction",
  vaultguard: "Secrets rotation",
  datasentinel: "Data quality monitoring",
  architectiq: "Architecture recommendations",
  templateforge: "Content generation",
  successpilot: "Full orchestration",
  dealdesk: "Deal management",
  "marketplace-onboarding": "Marketplace onboarding",
};

type Scope = { tenantId: string; workspaceId: string };

function scopeOf(principal: RuntimePrincipal | null): Scope | null {
  return principal?.tenantId && principal.workspaceId ? { tenantId: principal.tenantId, workspaceId: principal.workspaceId } : null;
}

/** Admitted providers, agents and the declared route for a profile. A declared route is not live inference. */
export function getModelCatalog(profile: RuntimeProfile): ModelDelegationCatalog {
  const route = selectModelRoute(profile);
  return {
    profile,
    providers: providerCatalog(),
    agents: agentRegistry.map((agent) => ({
      id: agent.id,
      name: publicAgentNames[agent.id] ?? agent.name,
      family: agent.family,
      autonomy: agent.autonomy,
      maxAutonomy: agent.maxAutonomy,
      skills: [...agent.skills],
    })),
    route: {
      state: route.state,
      selectedModel: route.selectedModel,
      fallbackModel: route.fallbackModel,
      reason: "reason" in route ? route.reason : undefined,
    },
    note: "Provider admission and declared routes are not live inference evidence. A runnable delegation needs both a credential and an endpoint, plus a signed-in tenant and workspace.",
  };
}

/** Persists a run before calling the provider, then records exactly what the provider returned, or why not. */
export async function delegateModelTask(principal: RuntimePrincipal | null, input: ModelDelegationInput, store: ModelDelegationStore): Promise<ModelDelegationResult> {
  const scope = scopeOf(principal);
  if (!principal || !scope) return { state: "authentication_required", reason: "sign_in_required" };
  const agent = getAgentDefinition(input.agentId);
  const id = `run_${crypto.randomUUID()}`;
  const workId = `delegation_${crypto.randomUUID()}`;
  const contextRevision = input.contextRevision ?? 1;
  const route = selectModelRoute(principal.profile, input.preferredModel);
  const timestamp = new Date().toISOString();
  const agentName = publicAgentNames[agent.id] ?? agent.name;
  const record: ModelDelegationRecord = {
    id,
    workId,
    agentId: agent.id,
    agentName,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    modelRouteId: route.selectedModel ?? input.preferredModel ?? null,
    provider: ("provider" in route ? route.provider : null) ?? null,
    model: route.selectedModel ?? input.preferredModel ?? null,
    contextRevision,
    autonomy: "read",
    state: "queued",
    reason: route.state === "not_configured" ? route.reason ?? null : null,
    output: null,
    usage: null,
    trace: [
      { stage: "principal_resolved", state: "verified", detail: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, subjectType: principal.subjectType } },
      { stage: "route_evaluated", state: route.state, detail: { selectedModel: route.selectedModel, fallbackModel: route.fallbackModel, reason: "reason" in route ? route.reason : undefined } },
    ],
    simulated: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await store.put(record);
  await store.put({ ...record, state: "running", updatedAt: new Date().toISOString() });

  try {
    const response = await generateModelResponse({ profile: principal.profile, prompt: `Agent: ${agentName}\nTask: ${input.prompt}`, workId, contextRevision, model: input.preferredModel });
    const completed: ModelDelegationRecord = {
      ...record,
      provider: ("provider" in response ? response.provider : undefined) ?? record.provider,
      model: ("model" in response ? response.model : undefined) ?? record.model,
      state: response.state === "observed" ? "completed" : "unavailable",
      reason: ("reason" in response ? response.reason : undefined) ?? record.reason,
      output: ("output" in response ? response.output : null) ?? null,
      usage: ("usage" in response ? response.usage : null) ?? null,
      trace: [...record.trace, { stage: "provider_response", state: response.state, detail: { reason: "reason" in response ? response.reason : undefined, usage: "usage" in response ? response.usage ?? null : null } }],
      updatedAt: new Date().toISOString(),
    };
    await store.put(completed);
    return { state: completed.state === "completed" ? "completed" : "unavailable", reason: completed.reason ?? undefined, delegation: completed };
  } catch {
    const failed: ModelDelegationRecord = {
      ...record,
      state: "failed",
      reason: "provider_request_failed",
      trace: [...record.trace, { stage: "provider_response", state: "failed", detail: { reason: "provider_request_failed" } }],
      updatedAt: new Date().toISOString(),
    };
    await store.put(failed);
    return { state: "failed", reason: "provider_request_failed", delegation: failed };
  }
}

/** A run is readable only inside the tenant and workspace that created it. */
export async function getModelRun(principal: RuntimePrincipal | null, store: ModelDelegationStore, id: string): Promise<ModelDelegationRecord | null> {
  const scope = scopeOf(principal);
  return scope ? store.get(scope.tenantId, scope.workspaceId, id) : null;
}

export async function listModelRuns(principal: RuntimePrincipal | null, store: ModelDelegationStore, limit = 30): Promise<ModelDelegationRecord[]> {
  const scope = scopeOf(principal);
  return scope ? store.list(scope.tenantId, scope.workspaceId, Math.min(Math.max(limit, 1), 100)) : [];
}
