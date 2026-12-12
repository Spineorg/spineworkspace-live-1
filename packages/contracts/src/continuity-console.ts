import { z } from "zod";
const id = z.string().min(1).max(240);
const state = z.string().min(1).max(80);
const instant = z.string().refine(value => Number.isFinite(Date.parse(value)));
export const ContinuityConsoleSchema = z.object({
  version: z.literal("continuity-console.v1"),
  scope: z.object({ tenantId: id, workspaceId: id, principalId: id }).strict(),
  observedAt: instant, truncated: z.boolean(),
  runs: z.array(z.object({ runId: id, workId: id, workTitle: z.string().min(1).max(1000), currentStage: state, status: state,
    capabilityId: id.nullable(), planId: z.string().regex(/^xpl_[\w-]{1,150}$/).nullable(), executionId: id.nullable(), receiptId: id.nullable(),
    verificationState: state.nullable(), reconciliationState: state.nullable(),
    startedAt: instant, updatedAt: instant, completedAt: instant.nullable(), verifiedAt: instant.nullable(), reconciledAt: instant.nullable(), canonicalRefreshAt: instant.nullable(),
    stages: z.array(z.object({ stage: state, enteredAt: instant, outcome: z.string().max(240).nullable() }).strict()).max(48), stagesTruncated: z.boolean(),
  }).strict()).max(50),
}).strict();
export type ContinuityConsoleEvidence = z.infer<typeof ContinuityConsoleSchema>;
export function parseContinuityConsoleEvidence(value: unknown, expected: ContinuityConsoleEvidence["scope"]): ContinuityConsoleEvidence | null {
  const parsed = ContinuityConsoleSchema.safeParse(value); if (!parsed.success) return null;
  const scope = parsed.data.scope;
  return scope.tenantId === expected.tenantId && scope.workspaceId === expected.workspaceId && scope.principalId === expected.principalId ? parsed.data : null;
}
