import { z } from "zod";
const text = z.string().min(1).max(240);
const instant = z.string().refine(value => Number.isFinite(Date.parse(value)));
export const OperatorReconciliationSchema = z.object({ version: z.literal("operator-reconciliation.v1"),
  scope: z.object({ tenantId: text, workspaceId: text, principalId: text }).strict(), observedAt: instant,
  authority: z.object({ role: z.enum(["operator", "observer"]), verifiedAt: instant }).strict(), truncated: z.boolean(),
  failures: z.array(z.object({ tenantId: text, workspaceId: text, runId: text, correlationId: text, stage: text, status: text,
    verificationState: text.nullable(), reconciliationState: text.nullable(), updatedAt: instant }).strict()).max(100),
}).strict();
export type OperatorReconciliationEvidence = z.infer<typeof OperatorReconciliationSchema>;
export function parseOperatorReconciliation(value: unknown, expected: OperatorReconciliationEvidence["scope"]): OperatorReconciliationEvidence | null {
  const parsed = OperatorReconciliationSchema.safeParse(value); if (!parsed.success) return null; const scope = parsed.data.scope;
  return scope.tenantId === expected.tenantId && scope.workspaceId === expected.workspaceId && scope.principalId === expected.principalId ? parsed.data : null;
}
