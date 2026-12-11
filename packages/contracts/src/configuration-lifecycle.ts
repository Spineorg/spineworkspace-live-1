import { z } from "zod";

const identifier = z.string().min(1).max(240);
const instant = z.string().datetime();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const configurationPayloadSchema = z.object({
  workspace: z.object({ name: z.string().min(1).max(200).refine(value => value.trim().length > 0) }).strict(),
}).strict();
export const configurationValidationSchema = z.object({
  valid: z.boolean(),
  issues: z.array(z.object({ path: z.string().max(240), message: z.string().max(1000), severity: z.enum(["error", "warning"]) }).strict()).max(20),
  validatedAt: instant, validatedBy: identifier,
}).strict();
export const configurationObservationSchema = z.object({
  state: z.enum(["verified", "partial", "failed", "unverified"]), detail: z.string().min(1).max(2000),
  observedAt: instant, source: z.literal("tenants.workspace"),
}).strict();
export const configurationVersionSchema = z.object({
  id: identifier, tenantId: identifier, workspaceId: identifier, version: z.number().int().positive(),
  status: z.enum(["draft", "validated", "active", "observed", "superseded", "rejected"]),
  payload: configurationPayloadSchema, payloadHash: hash,
  validation: configurationValidationSchema.nullable(), observation: configurationObservationSchema.nullable(),
  createdBy: identifier, createdAt: instant, validatedAt: instant.nullable(), activatedAt: instant.nullable(),
  supersededAt: instant.nullable(), rollbackOf: identifier.nullable(),
}).strict();
export const configurationImpactSchema = z.object({
  versionId: identifier, payloadHash: hash, activeVersionId: identifier.nullable(), runtimeRevision: hash,
  changes: z.array(z.object({ path: z.literal("workspace.name"), before: z.string().max(200), after: z.string().max(200) }).strict()).max(1),
  affectedCapabilities: z.array(z.string()).max(0), affectedConnections: z.array(z.string()).max(0),
  requiresActivation: z.boolean(), blockers: z.array(z.string().max(1000)).max(10),
}).strict();
export const configurationApplySchema = z.object({
  payloadHash: hash, expectedActiveVersionId: identifier.nullable(), expectedRuntimeRevision: hash,
}).strict();
export const configurationAuditSchema = z.object({
  id: identifier, tenantId: identifier, workspaceId: identifier, actorId: identifier, actorRole: identifier,
  action: z.string().min(1).max(100), targetType: z.literal("config_version"), targetId: identifier,
  outcome: z.enum(["succeeded", "failed", "denied", "blocked"]),
  detail: z.object({ version: z.number().int().positive(), status: configurationVersionSchema.shape.status,
    payloadHash: hash, rollbackOf: identifier.nullable() }).strict(),
  traceId: identifier, occurredAt: instant,
}).strict();
export const configurationLifecycleDataSchemas = {
  versions: z.object({ versions: z.array(configurationVersionSchema).max(200), activeVersionId: identifier.nullable(), truncated: z.boolean() }).strict(),
  version: z.object({ version: configurationVersionSchema }).strict(),
  active: z.object({ version: configurationVersionSchema.nullable() }).strict(),
  validate: z.object({ version: configurationVersionSchema, validation: configurationValidationSchema }).strict(),
  impact: z.object({ preview: configurationImpactSchema }).strict(),
  apply: z.object({ version: configurationVersionSchema, applied: z.literal(true), detail: z.string().max(2000) }).strict(),
  observe: z.object({ version: configurationVersionSchema, observation: configurationObservationSchema }).strict(),
  audit: z.object({ events: z.array(configurationAuditSchema).max(200), truncated: z.boolean() }).strict(),
} as const;
export type ConfigurationVersion = z.infer<typeof configurationVersionSchema>;
export type ConfigurationAudit = z.infer<typeof configurationAuditSchema>;
export type ConfigurationScope = { tenantId: string; workspaceId: string; principalId: string };
export type ConfigurationReplyKind = keyof typeof configurationLifecycleDataSchemas;
export function parseConfigurationLifecycleReply<K extends ConfigurationReplyKind>(
  value: unknown, expected: ConfigurationScope, kind: K,
): z.infer<(typeof configurationLifecycleDataSchemas)[K]> | null {
  const envelope = z.object({ format: z.literal("configuration-lifecycle.v1"),
    scope: z.object({ tenantId: identifier, workspaceId: identifier, principalId: identifier }).strict(),
    asOf: instant, data: z.unknown() }).strict().safeParse(value);
  if (!envelope.success || Object.entries(expected).some(([key, item]) => envelope.data.scope[key as keyof ConfigurationScope] !== item)) return null;
  const parsed = configurationLifecycleDataSchemas[kind].safeParse(envelope.data.data);
  if (!parsed.success) return null;
  const data = parsed.data;
  const versions = "versions" in data ? data.versions : "version" in data && data.version ? [data.version] : [];
  if (versions.some(version => version.tenantId !== expected.tenantId || version.workspaceId !== expected.workspaceId)) return null;
  if ("events" in data && data.events.some(event => event.tenantId !== expected.tenantId || event.workspaceId !== expected.workspaceId)) return null;
  if ("versions" in data && (new Set(data.versions.map(version => version.id)).size !== data.versions.length ||
    new Set(data.versions.map(version => version.version)).size !== data.versions.length ||
    data.versions.filter(version => version.status === "active" || version.status === "observed").some(version => version.id !== data.activeVersionId))) return null;
  if ((kind === "apply" || kind === "active" || kind === "observe") && "version" in data && data.version &&
    !["active", "observed"].includes(data.version.status)) return null;
  if ("validation" in data) {
    const validation = configurationValidationSchema.safeParse(data.validation);
    if (!validation.success || !("version" in data) || !data.version ||
      JSON.stringify(validation.data) !== JSON.stringify(data.version.validation) ||
      data.version.status !== (validation.data.valid ? "validated" : "rejected")) return null;
  }
  if ("observation" in data) {
    const observation = configurationObservationSchema.safeParse(data.observation);
    if (!observation.success || !("version" in data) || !data.version ||
      JSON.stringify(observation.data) !== JSON.stringify(data.version.observation) ||
      data.version.status !== (observation.data.state === "verified" ? "observed" : "active")) return null;
  }
  return data as z.infer<(typeof configurationLifecycleDataSchemas)[K]>;
}
