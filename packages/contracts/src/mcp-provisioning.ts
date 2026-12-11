import { z } from "zod";

const text = z.string().trim().min(1).max(240);
const reference = z.string().trim().min(1).max(500);
const instant = z.string().datetime({ offset: true });
export const mcpRemoteEndpointSchema = z
  .string()
  .url()
  .max(2048)
  .superRefine((value, context) => {
    const endpoint = new URL(value);
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.hostname === "localhost" ||
      endpoint.hostname.endsWith(".localhost") ||
      endpoint.hostname.endsWith(".local") ||
      endpoint.hostname.endsWith(".internal") ||
      /^[0-9.]+$/.test(endpoint.hostname) ||
      endpoint.hostname.includes(":")
    ) {
      context.addIssue({ code: "custom", message: "unsafe_mcp_endpoint" });
    }
  });

export const mcpBindingSubjects = ["platform", "organization", "user"] as const;
export const mcpBindingSubjectSchema = z.enum(mcpBindingSubjects);
export type McpBindingSubject = z.infer<typeof mcpBindingSubjectSchema>;

export const mcpTransportKinds = ["streamable_http", "sse", "stdio"] as const;
export const mcpTransportKindSchema = z.enum(mcpTransportKinds);
export type McpTransportKind = z.infer<typeof mcpTransportKindSchema>;

export const mcpTrustClassifications = [
  "first_party",
  "verified_publisher",
  "community",
  "unverified",
] as const;
export const mcpTrustClassificationSchema = z.enum(mcpTrustClassifications);

export const mcpRegistryEntrySchema = z
  .object({
    version: z.literal("mcp-registry-entry.v1"),
    resourceId: text,
    serverKey: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/),
    publisherId: text,
    publisherName: text,
    serverName: text,
    releaseVersion: text,
    protocolVersions: z.array(text).min(1).max(20),
    transports: z.array(mcpTransportKindSchema).min(1).max(3),
    canonicalEndpoint: mcpRemoteEndpointSchema.nullable(),
    capabilityManifestRef: reference,
    declaredCapabilities: z.array(text).max(200),
    trust: mcpTrustClassificationSchema,
    provenanceRef: reference,
    supportedBindingSubjects: z.array(mcpBindingSubjectSchema).min(1).max(3),
    registrationStatus: z.enum(["draft", "published", "deprecated", "revoked"]),
    registeredAt: instant,
    updatedAt: instant,
  })
  .strict()
  .superRefine((entry, context) => {
    if (entry.resourceId !== `mcp:${entry.serverKey}`) {
      context.addIssue({ code: "custom", message: "mcp_resource_identity_mismatch" });
    }
    if (new Set(entry.transports).size !== entry.transports.length) {
      context.addIssue({ code: "custom", message: "duplicate_mcp_transport" });
    }
    if (new Set(entry.supportedBindingSubjects).size !== entry.supportedBindingSubjects.length) {
      context.addIssue({ code: "custom", message: "duplicate_mcp_binding_subject" });
    }
    if (entry.transports.some((transport) => transport !== "stdio") && !entry.canonicalEndpoint) {
      context.addIssue({ code: "custom", message: "remote_mcp_endpoint_required" });
    }
  });
export type McpRegistryEntry = z.infer<typeof mcpRegistryEntrySchema>;

export const mcpServerOwnerSchema = z
  .object({
    scope: mcpBindingSubjectSchema,
    targetId: text,
    tenantId: text.nullable(),
    principalId: text,
  })
  .strict()
  .superRefine((owner, context) => {
    if ((owner.scope === "organization" || owner.scope === "user") !== Boolean(owner.tenantId)) {
      context.addIssue({ code: "custom", message: "mcp_owner_tenant_mismatch" });
    }
  });
export type McpServerOwner = z.infer<typeof mcpServerOwnerSchema>;

export const mcpServerInstanceSchema = z
  .object({
    version: z.literal("mcp-server-instance.v1"),
    instanceId: text,
    registryResourceId: text.nullable(),
    owner: mcpServerOwnerSchema,
    transport: mcpTransportKindSchema,
    endpoint: mcpRemoteEndpointSchema.nullable(),
    configurationRef: reference,
    credentialReference: reference.nullable(),
    authorizationState: z.enum(["pending", "authorized", "expired", "revoked"]),
    lifecycleState: z.enum(["configured", "testing", "active", "suspended", "revoked", "failed"]),
    instanceVersion: z.number().int().positive(),
    auditReference: reference,
    updatedAt: instant,
  })
  .strict()
  .superRefine((instance, context) => {
    if (instance.transport !== "stdio" && !instance.endpoint) {
      context.addIssue({ code: "custom", message: "remote_mcp_endpoint_required" });
    }
    if (instance.lifecycleState === "active" && instance.authorizationState !== "authorized") {
      context.addIssue({ code: "custom", message: "active_mcp_requires_authorization" });
    }
  });
export type McpServerInstance = z.infer<typeof mcpServerInstanceSchema>;

export const mcpWorkspaceGrantSchema = z
  .object({
    version: z.literal("mcp-workspace-grant.v1"),
    grantId: text,
    tenantId: text,
    workspaceId: text,
    instanceId: text,
    state: z.enum(["pending", "active", "suspended", "revoked"]),
    allowedTools: z.array(text).max(200),
    policyReference: reference,
    grantVersion: z.number().int().positive(),
    approvedBy: text.nullable(),
    evidenceReference: reference.nullable(),
    updatedAt: instant,
  })
  .strict()
  .superRefine((grant, context) => {
    if (grant.state === "active" && (!grant.approvedBy || !grant.evidenceReference)) {
      context.addIssue({ code: "custom", message: "active_mcp_grant_requires_evidence" });
    }
  });
export type McpWorkspaceGrant = z.infer<typeof mcpWorkspaceGrantSchema>;

const discoveredCapability = z
  .object({
    name: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/),
    schemaHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const discoveredResource = z
  .object({
    uri: z.string().trim().min(1).max(2048),
    metadataHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export const mcpDiscoveryEvidenceSchema = z
  .object({
    version: z.literal("mcp-discovery-evidence.v1"),
    instanceId: text,
    protocolVersion: text,
    tools: z.array(discoveredCapability).max(200),
    resources: z.array(discoveredResource).max(200),
    prompts: z.array(discoveredCapability).max(200),
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.enum(["pending", "verified", "stale", "failed", "revoked"]),
    source: reference,
    observedAt: instant,
    reason: text.nullable(),
  })
  .strict()
  .superRefine((evidence, context) => {
    if (["failed", "revoked"].includes(evidence.state) && !evidence.reason) {
      context.addIssue({ code: "custom", message: "mcp_discovery_failure_requires_reason" });
    }
  });
export type McpDiscoveryEvidence = z.infer<typeof mcpDiscoveryEvidenceSchema>;

export const mcpPoolEntrySchema = z
  .object({
    instanceId: text,
    grantId: text,
    authorizationState: z.literal("authorized"),
    instanceState: z.literal("active"),
    grantState: z.literal("active"),
    discoveryState: z.literal("verified"),
    tools: z.array(discoveredCapability).min(1).max(200),
    evidenceReferences: z.array(reference).min(2).max(20),
  })
  .strict();

export const mcpPoolProjectionSchema = z
  .object({
    version: z.literal("mcp-pool-projection.v1"),
    tenantId: text,
    workspaceId: text,
    principalId: text,
    entries: z.array(mcpPoolEntrySchema).max(100),
    generatedAt: instant,
  })
  .strict();
export type McpPoolProjection = z.infer<typeof mcpPoolProjectionSchema>;

export const mcpProvisioningReadModelSchema = z
  .object({
    version: z.literal("mcp-provisioning-read-model.v1"),
    instance: mcpServerInstanceSchema,
    workspaceGrant: mcpWorkspaceGrantSchema.nullable(),
    discovery: mcpDiscoveryEvidenceSchema.nullable(),
    poolEntry: mcpPoolEntrySchema.nullable(),
    executionStatus: z.enum([
      "blocked_instance_authorization",
      "blocked_workspace_grant",
      "blocked_discovery_evidence",
      "dynamic_endpoint_adapter_unavailable",
    ]),
  })
  .strict()
  .superRefine((model, context) => {
    if (
      (model.poolEntry === null) !==
      (model.executionStatus !== "dynamic_endpoint_adapter_unavailable")
    ) {
      context.addIssue({ code: "custom", message: "mcp_pool_execution_status_mismatch" });
    }
  });
export type McpProvisioningReadModel = z.infer<typeof mcpProvisioningReadModelSchema>;

export function projectAuthorizedMcpPoolEntry(
  instanceInput: unknown,
  grantInput: unknown,
  discoveryInput: unknown,
  expected: { tenantId: string; workspaceId: string }
): z.infer<typeof mcpPoolEntrySchema> | null {
  const instance = mcpServerInstanceSchema.safeParse(instanceInput);
  const grant = mcpWorkspaceGrantSchema.safeParse(grantInput);
  const discovery = mcpDiscoveryEvidenceSchema.safeParse(discoveryInput);
  if (!instance.success || !grant.success || !discovery.success) return null;
  const ownerMatchesTenant =
    instance.data.owner.scope === "platform"
      ? instance.data.owner.tenantId === null
      : instance.data.owner.tenantId === expected.tenantId;
  if (
    !ownerMatchesTenant ||
    grant.data.tenantId !== expected.tenantId ||
    grant.data.workspaceId !== expected.workspaceId ||
    grant.data.instanceId !== instance.data.instanceId ||
    discovery.data.instanceId !== instance.data.instanceId ||
    instance.data.authorizationState !== "authorized" ||
    instance.data.lifecycleState !== "active" ||
    grant.data.state !== "active" ||
    discovery.data.state !== "verified"
  ) {
    return null;
  }
  const allowed = new Set(grant.data.allowedTools);
  const tools = discovery.data.tools.filter((tool) => allowed.has(tool.name));
  if (!tools.length) return null;
  return mcpPoolEntrySchema.parse({
    instanceId: instance.data.instanceId,
    grantId: grant.data.grantId,
    authorizationState: "authorized",
    instanceState: "active",
    grantState: "active",
    discoveryState: "verified",
    tools,
    evidenceReferences: [
      instance.data.auditReference,
      grant.data.evidenceReference!,
      discovery.data.source,
    ],
  });
}

export const mcpTestDepths = [
  "protocol_discovery",
  "authorized_read_only",
  "governed_action",
] as const;
export const mcpTestDepthSchema = z.enum(mcpTestDepths);

export const mcpProvisioningTestPlanSchema = z
  .object({
    version: z.literal("mcp-provisioning-test.v1"),
    seed: text,
    subject: z.enum(["user", "organization"]),
    subjectId: text,
    registryResourceId: text,
    depth: mcpTestDepthSchema,
    stateChangingApprovalReference: reference.nullable(),
  })
  .strict()
  .superRefine((plan, context) => {
    if (plan.depth === "governed_action" && !plan.stateChangingApprovalReference) {
      context.addIssue({ code: "custom", message: "governed_mcp_test_requires_approval" });
    }
  });
export type McpProvisioningTestPlan = z.infer<typeof mcpProvisioningTestPlanSchema>;

function seededIndex(seed: string, length: number): number {
  if (!seed.trim() || length < 1) throw new Error("mcp_test_inventory_required");
  let hash = 2166136261;
  for (const character of seed) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % length;
}

export function selectMcpProvisioningTest(
  registryInputs: readonly unknown[],
  input: Omit<McpProvisioningTestPlan, "version" | "registryResourceId">
): McpProvisioningTestPlan {
  const registry = registryInputs.map((entry) => mcpRegistryEntrySchema.parse(entry));
  const published = registry.filter((entry) => entry.registrationStatus === "published");
  const selected = published[seededIndex(input.seed, published.length)];
  if (!selected) throw new Error("mcp_test_inventory_required");
  return mcpProvisioningTestPlanSchema.parse({
    version: "mcp-provisioning-test.v1",
    ...input,
    registryResourceId: selected.resourceId,
  });
}
