import { z } from "zod";

export const ApiKeyPermissionSchema = z.enum(["workspace:read", "activation:read"]);
export type ApiKeyPermission = z.infer<typeof ApiKeyPermissionSchema>;
const identifier = z.string().min(1).max(240);
const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));
export const ApiKeyScopeSchema = z
  .object({ tenantId: identifier, workspaceId: identifier, principalId: identifier })
  .strict();
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;
export const ApiKeyIssueSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((value) => ![...value].some((char) => char.charCodeAt(0) < 32)),
    permissions: z
      .array(ApiKeyPermissionSchema)
      .min(1)
      .max(2)
      .refine((value) => new Set(value).size === value.length),
    expiresInDays: z.number().int().min(1).max(90),
    requestKey: z.string().regex(/^[\w-]{8,120}$/),
  })
  .strict();
export const ApiKeyRevokeSchema = z
  .object({
    requestKey: z.string().regex(/^[\w-]{8,120}$/),
    expectedRevision: z.number().int().min(1).max(2),
  })
  .strict();
export const ApiKeyRecordSchema = z
  .object({
    id: z.string().regex(/^key_[a-f0-9]{64}$/),
    name: z.string().min(1).max(80),
    prefix: z.string().regex(/^spk_[a-f0-9]{12}$/),
    permissions: z.array(ApiKeyPermissionSchema).min(1).max(2),
    createdBy: identifier,
    createdAt: timestamp,
    expiresAt: timestamp,
    revokedAt: timestamp.nullable(),
    lastUsedAt: timestamp.nullable(),
    revision: z.number().int().min(1).max(2),
    effective: z.boolean(),
    status: z.enum(["active", "expired", "revoked", "issuer_inactive"]),
    audit: z.object({ issued: identifier, revoked: identifier.nullable() }).strict(),
  })
  .strict();
export type ApiKeyRecord = z.infer<typeof ApiKeyRecordSchema>;
export const ApiKeyInventorySchema = z
  .object({
    version: z.literal("api-keys.v1"),
    scope: ApiKeyScopeSchema,
    observedAt: timestamp,
    truncated: z.boolean(),
    records: z.array(ApiKeyRecordSchema).max(100),
  })
  .strict();
export type ApiKeyInventory = z.infer<typeof ApiKeyInventorySchema>;
export const ApiKeyIssueResultSchema = z
  .object({
    scope: ApiKeyScopeSchema,
    record: ApiKeyRecordSchema,
    secret: z
      .string()
      .regex(/^spk_[a-f0-9]{64}\.[a-f0-9]{64}$/)
      .nullable(),
    replayed: z.boolean(),
  })
  .strict();
export type ApiKeyIssueResult = z.infer<typeof ApiKeyIssueResultSchema>;
export function parseApiKeyInventory(value: unknown, scope: ApiKeyScope): ApiKeyInventory | null {
  const parsed = ApiKeyInventorySchema.safeParse(value);
  return parsed.success && sameApiKeyScope(parsed.data.scope, scope) ? parsed.data : null;
}
export function sameApiKeyScope(actual: ApiKeyScope, expected: ApiKeyScope) {
  return (
    actual.tenantId === expected.tenantId &&
    actual.workspaceId === expected.workspaceId &&
    actual.principalId === expected.principalId
  );
}
export const ApiKeyReadSchema = z.discriminatedUnion("operation", [
  z
    .object({
      version: z.literal("api-key-read.v1"),
      operation: z.literal("workspace:read"),
      keyId: identifier,
      scope: z.object({ tenantId: identifier, workspaceId: identifier }).strict(),
      observedAt: timestamp,
      auditId: identifier,
      workspace: z
        .object({ id: identifier, name: z.string(), type: z.string(), createdAt: timestamp })
        .strict(),
    })
    .strict(),
  z
    .object({
      version: z.literal("api-key-read.v1"),
      operation: z.literal("activation:read"),
      keyId: identifier,
      scope: z.object({ tenantId: identifier, workspaceId: identifier }).strict(),
      observedAt: timestamp,
      auditId: identifier,
      activation: z
        .object({
          version: z.number().int().positive(),
          contentHash: z.string().regex(/^[a-f0-9]{64}$/),
          createdAt: timestamp,
        })
        .strict()
        .nullable(),
    })
    .strict(),
]);
