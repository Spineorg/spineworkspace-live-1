import { z } from "zod";
const id = z.string().min(1).max(240);
const instant = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const scope = z.object({ tenantId: id, workspaceId: id, principalId: id }).strict();
export const AccessGrantRecordSchema = z
  .object({
    id,
    clientId: id,
    host: id.nullable(),
    scopes: z.array(id).max(64),
    decision: z.enum(["granted", "denied", "revoked"]),
    createdAt: instant,
    expiresAt: instant.nullable(),
    revokedAt: instant.nullable(),
    effective: z.boolean(),
    currentDecisionId: id,
    currentClientEffective: z.boolean(),
  })
  .strict();
export const AccessGrantsEvidenceSchema = z
  .object({
    version: z.literal("access-grants.v1"),
    kind: z.literal("continuity_consent"),
    appliesTo: z.literal("organization"),
    scope,
    observedAt: instant,
    records: z.array(AccessGrantRecordSchema).max(100),
    truncated: z.boolean(),
  })
  .strict();
export const AccessGrantRevokeSchema = z.object({ requestKey: z.string().uuid() }).strict();
export const AccessGrantRevokeAckSchema = z
  .object({ scope, grantId: id, revocationId: id })
  .strict();
export type AccessGrantsEvidence = z.infer<typeof AccessGrantsEvidenceSchema>;
export type AccessGrantRecord = z.infer<typeof AccessGrantRecordSchema>;
export type AccessGrantScope = AccessGrantsEvidence["scope"];
export function parseAccessGrants(
  value: unknown,
  expected: AccessGrantScope
): AccessGrantsEvidence | null {
  const parsed = AccessGrantsEvidenceSchema.safeParse(value);
  if (
    !parsed.success ||
    Object.keys(expected).some(
      (key) =>
        parsed.data.scope[key as keyof AccessGrantScope] !== expected[key as keyof AccessGrantScope]
    ) ||
    new Set(parsed.data.records.map((row) => row.id)).size !== parsed.data.records.length
  )
    return null;
  return parsed.data;
}
export function parseAccessGrantRevokeAck(
  value: unknown,
  expected: AccessGrantScope,
  grantId: string
) {
  const parsed = AccessGrantRevokeAckSchema.safeParse(value);
  return parsed.success &&
    parsed.data.grantId === grantId &&
    Object.keys(expected).every(
      (key) =>
        parsed.data.scope[key as keyof AccessGrantScope] === expected[key as keyof AccessGrantScope]
    )
    ? parsed.data
    : null;
}
