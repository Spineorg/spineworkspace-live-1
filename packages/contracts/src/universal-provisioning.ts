import { z } from "zod";

/** Resource definitions are global; bindings and runtime evidence are scoped. */
export const provisioningResourceKinds = [
  "connector",
  "plugin",
  "mcp",
  "tool",
  "infrastructure",
  "application",
  "model",
  "agent",
] as const;
export const provisioningResourceKindSchema = z.enum(provisioningResourceKinds);
export type ProvisioningResourceKind = z.infer<typeof provisioningResourceKindSchema>;

export const provisioningScopeKinds = [
  "platform",
  "environment",
  "tenant",
  "workspace",
  "user",
  "organization",
  "role",
] as const;
export const provisioningScopeKindSchema = z.enum(provisioningScopeKinds);
export type ProvisioningScopeKind = z.infer<typeof provisioningScopeKindSchema>;

export const provisioningOperations = [
  "register",
  "inspect",
  "configure",
  "authorize",
  "test",
  "activate",
  "verify",
  "suspend",
  "revoke",
] as const;
export const provisioningOperationSchema = z.enum(provisioningOperations);
export type ProvisioningOperation = z.infer<typeof provisioningOperationSchema>;

export const provisioningOwnerKinds = [
  "gateway_activation",
  "marketplace_installation",
  "mcp_inventory",
  "capability_fabric",
  "model_gateway",
  "agent_runtime",
  "deployment_pipeline",
] as const;
export const provisioningOwnerKindSchema = z.enum(provisioningOwnerKinds);
export type ProvisioningOwnerKind = z.infer<typeof provisioningOwnerKindSchema>;

const text = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((value) =>
    Array.from(value).every((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
  );
const instant = z.string().datetime({ offset: true });
const reference = z.string().trim().min(1).max(500);
const idempotencyKey = z.string().uuid();

/**
 * A global catalog definition. It declares routing requirements but grants no
 * tenant, workspace, user, host, model, tool, agent, or infrastructure access.
 */
export const provisioningResourceDefinitionSchema = z
  .object({
    version: z.literal("provisioning-resource.v1"),
    resourceId: text,
    kind: provisioningResourceKindSchema,
    provisioner: provisioningOwnerKindSchema,
    supportedScopes: z.array(provisioningScopeKindSchema).min(1).max(7),
    requiredCapabilities: z.array(text).max(100),
    dependencies: z.array(text).max(100),
    configurationSchemaRef: reference.nullable(),
  })
  .strict()
  .superRefine((definition, context) => {
    if (new Set(definition.supportedScopes).size !== definition.supportedScopes.length) {
      context.addIssue({ code: "custom", message: "duplicate_supported_scope" });
    }
    if (definition.kind === "infrastructure") {
      if (definition.provisioner !== "deployment_pipeline") {
        context.addIssue({
          code: "custom",
          message: "infrastructure_requires_deployment_pipeline",
        });
      }
      if (
        definition.supportedScopes.some((scope) => !["platform", "environment"].includes(scope))
      ) {
        context.addIssue({ code: "custom", message: "infrastructure_scope_invalid" });
      }
    } else if (definition.provisioner === "deployment_pipeline") {
      context.addIssue({
        code: "custom",
        message: "deployment_pipeline_reserved_for_infrastructure",
      });
    }
  });
export type ProvisioningResourceDefinition = z.infer<typeof provisioningResourceDefinitionSchema>;

/** Server-resolved scope. Client commands never carry these authority fields. */
export const provisioningAuthorityScopeSchema = z
  .object({
    scope: provisioningScopeKindSchema,
    targetId: text,
    tenantId: text.nullable(),
    workspaceId: text.nullable(),
    principalId: text,
    environmentId: text.nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    const needsTenant = ["tenant", "workspace", "user", "organization", "role"].includes(
      value.scope
    );
    const needsWorkspace = ["workspace", "user"].includes(value.scope);
    const needsEnvironment = value.scope === "environment";
    if (needsTenant !== Boolean(value.tenantId)) {
      context.addIssue({ code: "custom", message: "tenant_scope_mismatch" });
    }
    if (needsWorkspace !== Boolean(value.workspaceId)) {
      context.addIssue({ code: "custom", message: "workspace_scope_mismatch" });
    }
    if (needsEnvironment !== Boolean(value.environmentId)) {
      context.addIssue({ code: "custom", message: "environment_scope_mismatch" });
    }
  });
export type ProvisioningAuthorityScope = z.infer<typeof provisioningAuthorityScopeSchema>;

/**
 * User-facing command. Identity and target IDs are deliberately absent; a BFF
 * or Gateway resolves them from the authenticated session and current scope.
 */
export const provisioningCommandSchema = z
  .object({
    version: z.literal("provisioning-command.v1"),
    resourceId: text,
    operation: provisioningOperationSchema,
    targetScope: provisioningScopeKindSchema,
    configurationRef: reference.nullable(),
    idempotencyKey,
    expectedBindingVersion: z.number().int().positive().nullable(),
  })
  .strict();
export type ProvisioningCommand = z.infer<typeof provisioningCommandSchema>;

/** Internal command after One Access and Gateway resolve and authorize scope. */
export const authorizedProvisioningCommandSchema = provisioningCommandSchema
  .extend({ authority: provisioningAuthorityScopeSchema })
  .strict()
  .refine((command) => command.targetScope === command.authority.scope, {
    message: "authorized_scope_mismatch",
  });
export type AuthorizedProvisioningCommand = z.infer<typeof authorizedProvisioningCommandSchema>;

export const provisioningFactStates = [
  "not_reported",
  "pending",
  "confirmed",
  "denied",
  "unavailable",
  "stale",
  "failed",
  "revoked",
] as const;
export const provisioningFactStateSchema = z.enum(provisioningFactStates);
export type ProvisioningFactState = z.infer<typeof provisioningFactStateSchema>;

export const provisioningLifecycleDimensions = [
  "registered",
  "configured",
  "authorized",
  "connected",
  "healthy",
  "executable",
  "verified",
] as const;
export const provisioningLifecycleDimensionSchema = z.enum(provisioningLifecycleDimensions);
export type ProvisioningLifecycleDimension = z.infer<typeof provisioningLifecycleDimensionSchema>;

export const provisioningLifecycleFactSchema = z
  .object({
    dimension: provisioningLifecycleDimensionSchema,
    state: provisioningFactStateSchema,
    source: reference.nullable(),
    observedAt: instant.nullable(),
    reason: text.nullable(),
  })
  .strict()
  .superRefine((fact, context) => {
    if (fact.state === "confirmed" && (!fact.source || !fact.observedAt)) {
      context.addIssue({ code: "custom", message: "confirmed_fact_requires_evidence" });
    }
    if (["denied", "unavailable", "failed", "revoked"].includes(fact.state) && !fact.reason) {
      context.addIssue({ code: "custom", message: "terminal_fact_requires_reason" });
    }
  });
export type ProvisioningLifecycleFact = z.infer<typeof provisioningLifecycleFactSchema>;

export const provisioningWorkflowStates = [
  "initiated",
  "awaiting_configuration",
  "awaiting_authorization",
  "authorized",
  "activating",
  "active",
  "suspended",
  "revoked",
  "failed",
] as const;
export const provisioningWorkflowStateSchema = z.enum(provisioningWorkflowStates);
export type ProvisioningWorkflowState = z.infer<typeof provisioningWorkflowStateSchema>;

/**
 * Aggregated read model only. `workflowState` is orchestration state and does
 * not upgrade any lifecycle fact. Each fact retains its own owner evidence.
 */
export const provisioningBindingProjectionSchema = z
  .object({
    version: z.literal("provisioning-binding.v1"),
    bindingId: text,
    bindingVersion: z.number().int().positive(),
    resourceId: text,
    resourceKind: provisioningResourceKindSchema,
    provisioner: provisioningOwnerKindSchema,
    authority: provisioningAuthorityScopeSchema,
    workflowState: provisioningWorkflowStateSchema,
    facts: z.array(provisioningLifecycleFactSchema).max(7),
    auditReference: reference,
    updatedAt: instant,
  })
  .strict()
  .superRefine((binding, context) => {
    const dimensions = binding.facts.map((fact) => fact.dimension);
    if (new Set(dimensions).size !== dimensions.length) {
      context.addIssue({ code: "custom", message: "duplicate_lifecycle_dimension" });
    }
    if (
      binding.resourceKind === "infrastructure" &&
      binding.provisioner !== "deployment_pipeline"
    ) {
      context.addIssue({ code: "custom", message: "infrastructure_requires_deployment_pipeline" });
    }
  });
export type ProvisioningBindingProjection = z.infer<typeof provisioningBindingProjectionSchema>;

function sameAuthorityScope(
  left: ProvisioningAuthorityScope,
  right: ProvisioningAuthorityScope
): boolean {
  return (
    left.scope === right.scope &&
    left.targetId === right.targetId &&
    left.tenantId === right.tenantId &&
    left.workspaceId === right.workspaceId &&
    left.principalId === right.principalId &&
    left.environmentId === right.environmentId
  );
}

/** Fail closed when an otherwise valid projection belongs to another scope. */
export function parseProvisioningBindingProjection(
  input: unknown,
  expected: ProvisioningAuthorityScope
): ProvisioningBindingProjection | null {
  const expectedScope = provisioningAuthorityScopeSchema.safeParse(expected);
  const result = provisioningBindingProjectionSchema.safeParse(input);
  return expectedScope.success &&
    result.success &&
    sameAuthorityScope(result.data.authority, expectedScope.data)
    ? result.data
    : null;
}
