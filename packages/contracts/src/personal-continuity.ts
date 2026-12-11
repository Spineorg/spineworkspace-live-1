import { z } from "zod";
const ref = z.string().trim().min(1).max(240);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const PERSONAL_MEMORY_ID = /^pmr_[a-f0-9]{64}$/;
export const PersonalMemoryIdSchema = z.string().regex(PERSONAL_MEMORY_ID);
export const PersonalContinuityScopeSchema = z
  .object({ tenantId: ref, workspaceId: ref, principalId: ref })
  .strict();
export type PersonalContinuityScope = z.infer<typeof PersonalContinuityScopeSchema>;
export const PersonalMemorySaveSchema = z
  .object({
    requestKey: z.string().uuid(),
    threadId: z.string().uuid(),
    title: z.string().trim().min(1).max(200),
    content: z.string().trim().min(1).max(8000),
    parentRecordId: PersonalMemoryIdSchema.optional(),
  })
  .strict();
export const PersonalMemoryDeleteSchema = z.object({ requestKey: z.string().uuid() }).strict();
export const PersonalMemoryRecordSchema = z
  .object({
    id: PersonalMemoryIdSchema,
    threadId: z.string().uuid(),
    parentRecordId: PersonalMemoryIdSchema.nullable(),
    authorship: z.literal("human"),
    source: z.literal("explicit_user_note"),
    origin: z
      .object({
        contextKey: hash,
        route: z.string().regex(/^\/workspace\/personal(?:\/[^?#]*)?$/),
        threadProvenance: z.literal("user_supplied_correlation"),
      })
      .strict(),
    state: z.enum(["active", "deleted"]),
    title: z.string().min(1).max(200).nullable(),
    content: z.string().min(1).max(8000).nullable(),
    createdAt: z.string().datetime(),
    deletedAt: z.string().datetime().nullable(),
  })
  .strict()
  .superRefine((row, ctx) => {
    if (
      row.state === "active"
        ? !row.title || !row.content || row.deletedAt !== null
        : row.title !== null || row.content !== null || row.deletedAt === null
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid Personal memory lifecycle",
      });
  });
export type PersonalMemoryRecord = z.infer<typeof PersonalMemoryRecordSchema>;
export const PersonalContinuityEvidenceSchema = z
  .object({
    version: z.literal("personal-continuity.v1"),
    scope: PersonalContinuityScopeSchema,
    observedAt: z.string().datetime(),
    contextKey: hash,
    records: z.array(PersonalMemoryRecordSchema).max(50),
    truncated: z.boolean(),
    canonicalAuthority: z.literal(false),
  })
  .strict();
export type PersonalContinuityEvidence = z.infer<typeof PersonalContinuityEvidenceSchema>;
export const PersonalContinuityAckSchema = z
  .object({
    version: z.literal("personal-continuity-command.v1"),
    scope: PersonalContinuityScopeSchema,
    commandId: z.string().regex(/^pmc_[a-f0-9]{64}$/),
    recordId: PersonalMemoryIdSchema,
    operation: z.enum(["save", "delete"]),
  })
  .strict();
export function parsePersonalContinuity(
  value: unknown,
  scope: PersonalContinuityScope
): PersonalContinuityEvidence | null {
  const result = PersonalContinuityEvidenceSchema.safeParse(value);
  if (!result.success || !samePersonalScope(result.data.scope, scope)) return null;
  if (new Set(result.data.records.map((row) => row.id)).size !== result.data.records.length)
    return null;
  return result.data;
}
export function samePersonalScope(
  left: PersonalContinuityScope,
  right: PersonalContinuityScope
): boolean {
  return (
    left.tenantId === right.tenantId &&
    left.workspaceId === right.workspaceId &&
    left.principalId === right.principalId
  );
}

export const PersonalContextSelectSchema = z.object({ requestKey: z.string().uuid() }).strict();
export const PersonalContextEvidenceSchema = z
  .object({
    version: z.literal("personal-context.v1"),
    scope: PersonalContinuityScopeSchema,
    contextKey: hash,
    observedAt: z.string().datetime(),
  })
  .strict();
/** Deterministic lookup identity, never authority; the owner still verifies scope. */
export async function personalMemoryRecordId(
  scope: PersonalContinuityScope,
  requestKey: string
): Promise<string> {
  const value = JSON.stringify([scope.tenantId, scope.workspaceId, scope.principalId, requestKey]);
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");
  return `pmr_${hash}`;
}
