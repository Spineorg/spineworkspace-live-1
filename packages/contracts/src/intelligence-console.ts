import { z } from "zod";
export const CONTRIBUTOR_IDS = ["analyst", "writer", "planner"] as const;
const text = z.string().trim().min(1).max(240);
const instant = z.string().refine(value => Number.isFinite(Date.parse(value)));
export const WorkspaceIntelligencePolicySchema = z.object({
  routing: z.object({ enabled: z.boolean(), allowedRouteIds: z.array(text).max(100).refine(ids => new Set(ids).size === ids.length) }).strict(),
  memory: z.object({ mode: z.enum(["disabled", "read_only", "read_write"]), recallLimit: z.number().int().min(1).max(20) }).strict(),
  contributors: z.array(z.enum(CONTRIBUTOR_IDS)).max(3).refine(ids => new Set(ids).size === ids.length),
}).strict();
export type WorkspaceIntelligencePolicy = z.infer<typeof WorkspaceIntelligencePolicySchema>;
export const DEFAULT_WORKSPACE_INTELLIGENCE_POLICY: WorkspaceIntelligencePolicy = { routing: { enabled: false, allowedRouteIds: [] }, memory: { mode: "disabled", recallLimit: 8 }, contributors: [] };
export const IntelligenceControlSchema = z.object({ revision: z.number().int().nonnegative(), updatedAt: instant.nullable(), updatedBy: text.nullable(), policy: WorkspaceIntelligencePolicySchema }).strict();
export type IntelligenceControl = z.infer<typeof IntelligenceControlSchema>;
const ScopeSchema = z.object({ tenantId: text, workspaceId: text, principalId: text }).strict();
export const IntelligencePreviewSchema = z.object({ id: z.string().regex(/^ipr_[a-f0-9]{64}$/), createdAt: instant, policyRevision: z.number().int().nonnegative(), intent: z.enum(["chat", "agent-reasoning"]), contributor: z.enum(CONTRIBUTOR_IDS).nullable(), promptHash: z.string().regex(/^[a-f0-9]{64}$/), promptCharacters: z.number().int().nonnegative(), contextCharacters: z.number().int().nonnegative(), disposition: z.enum(["eligible", "blocked"]), reason: text, routeId: text.nullable(), providerId: text.nullable(), modelId: text.nullable(), inferencePerformed: z.literal(false) }).strict();
export type IntelligencePreview = z.infer<typeof IntelligencePreviewSchema>;
export const IntelligenceConsoleSchema = z.object({ version: z.literal("intelligence-console.v1"), scope: ScopeSchema, observedAt: instant,
  control: IntelligenceControlSchema, catalogState: z.enum(["loaded", "unavailable"]),
  routes: z.array(z.object({ id: text, provider: text, model: text, contextWindow: z.number().int().positive().nullable(), admitted: z.boolean() }).strict()).max(200), routesTruncated: z.boolean(),
  memoryProvider: z.object({ id: z.literal("supermemory"), configured: z.boolean(), scope: z.literal("tenant_workspace_user"), canonicalAuthority: z.literal(false) }).strict(),
  previews: z.array(IntelligencePreviewSchema).max(20),
}).strict();
export type IntelligenceConsoleEvidence = z.infer<typeof IntelligenceConsoleSchema>;
export function parseIntelligenceConsoleEvidence(value: unknown, expected: IntelligenceConsoleEvidence["scope"]): IntelligenceConsoleEvidence | null {
  const result = IntelligenceConsoleSchema.safeParse(value);
  if (!result.success) return null;
  const actual = result.data.scope;
  return actual.tenantId === expected.tenantId && actual.workspaceId === expected.workspaceId && actual.principalId === expected.principalId ? result.data : null;
}

export const WorkspaceTwinAnswerSchema = z.object({ version: z.literal("workspace-twin-answer.v1"), scope: ScopeSchema, response: z.string().min(1).max(64000), citations: z.array(z.string().max(1000)).max(100), canonicalAuthority: z.literal(false) }).strict();
export const WorkspaceTwinPlanSchema = z.object({ version: z.literal("workspace-twin-plan.v1"), scope: ScopeSchema, planId: z.string().regex(/^tpl_[a-f0-9]{64}$/), createdAt: instant, policyRevision: z.number().int().nonnegative(), proposal: z.object({ type: z.literal("read_only_plan"), text: z.string().min(1).max(64000), executionAuthorized: z.literal(false), canonicalAuthority: z.literal(false) }).strict() }).strict();
export const WorkspaceTwinSignalsSchema = z.object({ version: z.literal("workspace-twin-signals.v1"), scope: ScopeSchema, source: z.literal("canonical_admission"), observedAt: instant, inferencePerformed: z.literal(false), truncated: z.boolean(), signals: z.array(z.object({ id: z.string().max(1000), entityId: z.string().max(1000), label: z.string().max(1000), entityType: z.string().max(1000), version: z.number().int().positive(), admittedAt: instant, evidenceRef: z.string().regex(/^intake:[a-f0-9]{64}$/) }).strict()).max(100) }).strict();
export type WorkspaceTwinAnswer = z.infer<typeof WorkspaceTwinAnswerSchema>;
export type WorkspaceTwinPlan = z.infer<typeof WorkspaceTwinPlanSchema>;
export type WorkspaceTwinSignals = z.infer<typeof WorkspaceTwinSignalsSchema>;
