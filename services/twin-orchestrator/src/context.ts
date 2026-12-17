import {
  ACTIVE_CONTEXT_CONTRACT_VERSION,
  allocateActiveContextBudget,
  buildContextAssemblyReceipt,
  renderInferenceContextFromBundle,
  type ActiveContextBundle,
} from "../../../packages/context-contracts/src/active-context";
import type { Env, TwinContext } from "./types";

const TWIN_SCOPES = ["memory", "entity", "evidence", "knowledge", "capabilities"] as const;

async function resolveSecretString(raw: unknown): Promise<string> {
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { get?: unknown }).get === "function") {
    return (raw as { get(): Promise<string> }).get();
  }
  return "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function coerceActiveContextBundle(
  assembled: Record<string, unknown>,
  tenantId: string,
  nowIso: string
): ActiveContextBundle {
  const memory = asRecord(assembled.memory);
  const evidence = asRecord(assembled.evidence);
  const knowledge = asRecord(assembled.knowledge);
  const policy = asRecord(assembled.policy);
  const freshness = asRecord(assembled.freshness);
  const uncertainty = asRecord(assembled.uncertainty);
  const receipt = asRecord(assembled.receipt);
  const selection = asRecord(assembled.selection);
  const entityContext = asRecord(assembled.entityContext);

  const rawSignals = asArray(evidence.items ?? evidence.signals ?? assembled.signals);
  const normalizedEvidenceItems = rawSignals.map((item, idx) => {
    const r = asRecord(item);
    return {
      evidenceId: String(r.evidenceId ?? r.id ?? `ev-${idx}`),
      kind: (r.kind as "signal" | "metric" | "activity" | "document" | "outcome" | "external") ?? "signal",
      label: String(r.label ?? r.title ?? r.type ?? `Signal ${idx + 1}`),
      value: r.value as string | number | boolean | null | undefined,
      sourceRef: String(r.sourceRef ?? r.id ?? `sig:${idx}`),
      observedAt: String(r.observedAt ?? r.created_at ?? nowIso),
      freshness: (r.freshness as "live" | "recent" | "stale" | "historical") ?? "live",
      authority: "derived" as const,
      redacted: false,
    };
  });

  return {
    contractVersion: ACTIVE_CONTEXT_CONTRACT_VERSION,
    contextId: String(assembled.contextId ?? `ctx-${tenantId}`),
    tenantId,
    selection: {
      entityId: String(selection.entityId ?? tenantId),
      entityType: typeof selection.entityType === "string" ? selection.entityType : "account",
      fields: {},
      domain: String(selection.domain ?? "workspace"),
      view: String(selection.view ?? "overview"),
      workId: typeof selection.workId === "string" ? selection.workId : undefined,
      ...selection,
    } as unknown as ActiveContextBundle["selection"],
    entityContext: {
      entityType: String(entityContext.entityType ?? "account"),
      entityId: String(entityContext.entityId ?? tenantId),
      label: String(entityContext.label ?? tenantId),
      status: String(entityContext.status ?? "active"),
      owner: typeof entityContext.owner === "string" ? entityContext.owner : null,
      updatedAt: String(entityContext.updatedAt ?? nowIso),
      summary: asRecord(entityContext.summary ?? entityContext),
      ...entityContext,
    } as unknown as ActiveContextBundle["entityContext"],
    entity360: (asRecord(assembled.entity360) as unknown as ActiveContextBundle["entity360"]) ?? null,
    canonicalSpine: (assembled.canonicalSpine as ActiveContextBundle["canonicalSpine"]) ?? undefined,
    workRoot: (assembled.workRoot as ActiveContextBundle["workRoot"]) ?? null,
    businessContext: (assembled.businessContext as ActiveContextBundle["businessContext"]) ?? null,
    goalsContext: (assembled.goalsContext as ActiveContextBundle["goalsContext"]) ?? undefined,
    ranking: (assembled.ranking as ActiveContextBundle["ranking"]) ?? undefined,
    knowledge: {
      items: asArray(knowledge.items ?? knowledge.results) as ActiveContextBundle["knowledge"]["items"],
      completeness:
        (knowledge.completeness as ActiveContextBundle["knowledge"]["completeness"]) ?? "partial",
      missingSources: asArray(knowledge.missingSources).map(String),
    },
    memory: {
      work: asArray(memory.work) as ActiveContextBundle["memory"]["work"],
      entity: asArray(memory.entity ?? memory.results) as ActiveContextBundle["memory"]["entity"],
      organization: asArray(memory.organization) as ActiveContextBundle["memory"]["organization"],
      user: asArray(memory.user) as ActiveContextBundle["memory"]["user"],
      session: asArray(memory.session) as ActiveContextBundle["memory"]["session"],
    },
    evidence: {
      items: normalizedEvidenceItems as unknown as ActiveContextBundle["evidence"]["items"],
      aiOutputs: asArray(evidence.aiOutputs) as ActiveContextBundle["evidence"]["aiOutputs"],
    },
    capabilities: asArray(assembled.capabilities) as ActiveContextBundle["capabilities"],
    policy: {
      policyId: String(policy.policyId ?? "default-policy"),
      version: String(policy.policyVersion ?? policy.version ?? "1.0"),
      evaluatedAt: String(policy.evaluatedAt ?? nowIso),
      maximumRelationshipDepth: Number(policy.maximumRelationshipDepth ?? 1),
      role: String(policy.role ?? "member"),
      department: String(policy.department ?? "general"),
      allowedPlanes: asArray(policy.allowedPlanes) ?? ["Spine", "Know", "Mem", "Act", "Gov"],
      redactedFields: asArray(policy.redactedFields).map(String),
      approvalRequiredCapabilities: asArray(policy.approvalRequiredCapabilities).map(String),
      allowDegradedEntity360: true,
      allowedScopes: ["entity", "memory"],
      ...policy,
    } as unknown as ActiveContextBundle["policy"],
    freshness: {
      status: (freshness.status as ActiveContextBundle["freshness"]["status"]) ?? "live",
      overall: (freshness.overall as string) ?? "live",
      assembledAt: String(freshness.assembledAt ?? nowIso),
      sources: asArray(freshness.sources) as ActiveContextBundle["freshness"]["sources"],
      ...freshness,
    } as unknown as ActiveContextBundle["freshness"],
    uncertainty: {
      items: asArray(uncertainty.items) as ActiveContextBundle["uncertainty"]["items"],
      unresolvedLinkCount: Number(uncertainty.unresolvedLinkCount ?? 0),
    },
    receipt:
      receipt.policyId && receipt.assembledAt
        ? (receipt as unknown as ActiveContextBundle["receipt"])
        : buildContextAssemblyReceipt({
            pin: { configSha: null, configAuthority: "unknown" },
            policyId: String(policy.policyId ?? "default-policy"),
            policyVersion: String(policy.policyVersion ?? policy.version ?? "1.0"),
            assembledAt: nowIso,
            sourceRefs: normalizedEvidenceItems.map((e) => e.sourceRef),
          }),
  } as unknown as ActiveContextBundle;
}

/**
 * Twin Orient reads ActiveContextBundle through Gateway context:fetch,
 * allocates typed section budgets, and produces a pre-redacted inference context.
 * Direct MCP / D1 / Neon / Vectorize reads are not Twin's assembly path.
 */
export async function buildTwinContext(env: Env, tenantId: string): Promise<TwinContext> {
  const now = new Date();
  const nowIso = now.toISOString();
  const tid = tenantId.trim();
  if (!tid) {
    throw new Error("TENANT_REQUIRED: Twin has no verified tenant binding");
  }

  const principalId = (env.TWIN_SERVICE_PRINCIPAL_ID ?? "").trim();
  if (!principalId) {
    throw new Error("PRINCIPAL_REQUIRED: Twin has no verified service principal");
  }
  if (!env.GATEWAY) {
    throw new Error("GATEWAY_REQUIRED: Twin context assembly goes through Gateway");
  }

  const gatewayAuth = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
  if (!gatewayAuth) {
    throw new Error("TWIN_GATEWAY_AUTH_UNAVAILABLE");
  }

  const response = await env.GATEWAY.fetch(
    new Request("http://gateway/internal/v1/twin/context:fetch", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-iw-gateway-auth": gatewayAuth,
        "x-tenant-id": tid,
      },
      body: JSON.stringify({
        tenantId: tid,
        requestedScopes: [...TWIN_SCOPES],
        returnState: { purpose: "twin_observe" },
      }),
    })
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`CONTEXT_FETCH_FAILED: Gateway returned ${response.status} ${detail.slice(0, 200)}`);
  }

  const assembled = asRecord(await response.json());
  const memory = asRecord(assembled.memory);
  const evidence = asRecord(assembled.evidence);
  const knowledge = asRecord(assembled.knowledge);
  const capabilities = asArray(assembled.capabilities);
  const freshness = asRecord(assembled.freshness);

  const bundle = coerceActiveContextBundle(assembled, tid, nowIso);
  const budgeted = allocateActiveContextBudget(bundle);
  const renderedInferenceContext = renderInferenceContextFromBundle(budgeted);

  const timeTriggers = [];
  const hour = now.getHours();
  const lastBrief = await env.CACHE?.get("last_morning_brief");
  if (hour === 7 && (!lastBrief || !isToday(lastBrief))) {
    timeTriggers.push({ type: "morning_brief", reason: "7am schedule" });
  }

  return {
    timestamp: nowIso,
    assembled,
    budgetedContext: budgeted as unknown as Record<string, unknown>,
    renderedInferenceContext,
    memory,
    signals: asArray(evidence.signals ?? evidence.items ?? assembled.signals),
    proposals: capabilities.filter((item) => asRecord(item).role === "agent_proposal"),
    spineChanges: assembled.canonicalSpine ?? assembled.entityContext ?? {},
    operationsHealth: {
      continuity_sessions: freshness.continuity_sessions ?? 0,
      pipeline_status: freshness.status ?? assembled.formation ?? "unknown",
    },
    timeTriggers,
    vectorSearch: asArray(knowledge.items ?? knowledge.results),
  };
}

function isToday(isoString: string): boolean {
  const d = new Date(isoString);
  const now = new Date();
  return d.toDateString() === now.toDateString();
}
