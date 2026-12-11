import { z } from "zod";
const id = z.string().min(1).max(240);
const instant = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const scope = z.object({ tenantId: id, workspaceId: id, principalId: id }).strict();
export const DomainRoleSchema = z.enum(["viewer", "contributor", "revoked"]);
export const DomainRoleCommandSchema = z
  .object({
    requestKey: z.string().uuid(),
    expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
    domainId: id,
    role: DomainRoleSchema,
  })
  .strict();
const domain = z
  .object({
    id,
    label: id,
    role: DomainRoleSchema,
    source: z.enum(["membership", "explicit", "invalid"]),
    decisionId: id.nullable(),
    changedAt: instant.nullable(),
    changedBy: id.nullable(),
  })
  .strict();
export const DomainRolesEvidenceSchema = z
  .object({
    version: z.literal("domain-roles.v1"),
    appliesTo: z.literal("organization"),
    scope,
    observedAt: instant,
    canManage: z.boolean(),
    members: z
      .array(z.object({ id, principalId: id, name: id, membershipRole: id }).strict())
      .max(100),
    truncated: z.boolean(),
    target: z
      .object({
        id,
        principalId: id,
        name: id,
        membershipRole: id,
        revision: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
    domains: z.array(domain).max(64),
  })
  .strict();
export const DomainRoleAckSchema = z
  .object({ scope, memberId: id, domainId: id, role: DomainRoleSchema, decisionId: id })
  .strict();
export type DomainRolesEvidence = z.infer<typeof DomainRolesEvidenceSchema>;
export type DomainRoleScope = DomainRolesEvidence["scope"];
export type DomainRoleCommand = z.infer<typeof DomainRoleCommandSchema>;
export function parseDomainRoles(value: unknown, expected: DomainRoleScope, memberId?: string) {
  const parsed = DomainRolesEvidenceSchema.safeParse(value);
  if (
    !parsed.success ||
    !Object.keys(expected).every(
      (key) =>
        parsed.data.scope[key as keyof DomainRoleScope] === expected[key as keyof DomainRoleScope]
    ) ||
    (memberId && parsed.data.target.id !== memberId) ||
    new Set(parsed.data.domains.map((entry) => entry.id)).size !== parsed.data.domains.length ||
    new Set(parsed.data.members.map((entry) => entry.id)).size !== parsed.data.members.length ||
    parsed.data.domains.some((entry) =>
      entry.source === "explicit"
        ? !entry.decisionId || !entry.changedAt || !entry.changedBy
        : entry.decisionId !== null || entry.changedAt !== null || entry.changedBy !== null
    ) ||
    (!parsed.data.canManage &&
      (parsed.data.target.principalId !== expected.principalId ||
        parsed.data.members.some((member) => member.principalId !== expected.principalId)))
  )
    return null;
  return parsed.data;
}
export function parseDomainRoleAck(
  value: unknown,
  expected: DomainRoleScope,
  memberId: string,
  command: DomainRoleCommand
) {
  const parsed = DomainRoleAckSchema.safeParse(value);
  return parsed.success &&
    Object.keys(expected).every(
      (key) =>
        parsed.data.scope[key as keyof DomainRoleScope] === expected[key as keyof DomainRoleScope]
    ) &&
    parsed.data.memberId === memberId &&
    parsed.data.domainId === command.domainId &&
    parsed.data.role === command.role
    ? parsed.data
    : null;
}
