import { z } from "../../../types/src/index";

/**
 * Canonical Human Role Identifiers across all 13 Business Domains.
 * Aligned with UI Doctrine, Domain Workbenches, and Role-to-Twin Provisioning.
 */
export const CanonicalRoleIdSchema = z.enum([
  "founder",
  "customer-success",
  "sales",
  "support",
  "project-management",
  "marketing",
  "business-operations",
  "technology",
  "human-resources",
  "finance",
  "legal",
  "personal",
  "revops",
]);
export type CanonicalRoleId = z.infer<typeof CanonicalRoleIdSchema>;

/**
 * Canonical Dedicated Twin Personas & Domain Specialists.
 * Universal System Agents (7) are provisioned separately; these define dedicated personas.
 */
export const TwinPersonaIdSchema = z.enum([
  "founder-twin",
  "cs-twin",
  "renewal-forecaster",
  "account-success-twin",
  "sales-twin",
  "deal-sentinel",
  "revops-twin",
  "engineering-twin",
  "product-twin",
  "bug-triage",
  "support-twin",
  "marketing-twin",
  "content-twin",
  "finance-twin",
  "operations-twin",
  "hr-twin",
  "legal-twin",
  "personal-twin",
  "business-intelligence-twin",
]);
export type TwinPersonaId = z.infer<typeof TwinPersonaIdSchema>;

/**
 * Approval boundary requirement for workflow DAG steps.
 * Enforces human-in-the-loop sign-off before consequential mutations.
 */
export const ApprovalBoundarySchema = z.enum([
  "human_signoff",
  "peer_review",
  "automated_governance",
  "none",
]);
export type ApprovalBoundary = z.infer<typeof ApprovalBoundarySchema>;

/**
 * Workflow DAG Step Contract.
 */
export const WorkflowDagStepSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  role: z.string().min(1),
  tool: z.string().optional(),
  tools: z.array(z.string()).optional(),
  requiresApproval: z.boolean(),
  approvalBoundary: ApprovalBoundarySchema.optional(),
  dependsOn: z.array(z.string()).optional(),
  status: z
    .enum(["pending", "running", "completed", "failed", "waiting_approval"])
    .optional(),
});
export type WorkflowDagStep = z.infer<typeof WorkflowDagStepSchema>;

/**
 * Workflow DAG Definition Contract.
 */
export const WorkflowDagDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  domain: z.string().min(1),
  description: z.string(),
  trigger: z.string().optional(),
  targetRole: z.union([z.string(), z.array(z.string())]).optional(),
  steps: z.array(WorkflowDagStepSchema),
  estimatedDurationMs: z.number().optional(),
});
export type WorkflowDagDefinition = z.infer<typeof WorkflowDagDefinitionSchema>;

/**
 * Deterministic Role-to-Twin Capability Pairing Contract.
 * Maps a human role to its primary Twin, allowed domain specialists, toolpacks, and workflows.
 */
export const RoleTwinPairingSchema = z.object({
  role: CanonicalRoleIdSchema,
  domain: z.string().min(1),
  primaryTwinId: TwinPersonaIdSchema,
  specialistTwinIds: z.array(TwinPersonaIdSchema),
  authorizedSkillPacks: z.array(z.string()),
  authorizedMcpTools: z.array(z.string()),
  workflows: z.array(WorkflowDagDefinitionSchema),
});
export type RoleTwinPairing = z.infer<typeof RoleTwinPairingSchema>;

/**
 * Authoritative matrix mapping each canonical role to its primary Twin persona and allowed specialists.
 * Enforces zero cross-department leakage.
 */
export const CANONICAL_ROLE_TWIN_MATRIX: Readonly<
  Record<
    CanonicalRoleId,
    {
      readonly domain: string;
      readonly primary: TwinPersonaId;
      readonly specialists: readonly TwinPersonaId[];
    }
  >
> = {
  founder: {
    domain: "founder-ops",
    primary: "founder-twin",
    specialists: ["business-intelligence-twin"],
  },
  "customer-success": {
    domain: "customer-success",
    primary: "cs-twin",
    specialists: ["account-success-twin", "renewal-forecaster"],
  },
  sales: {
    domain: "sales",
    primary: "sales-twin",
    specialists: ["deal-sentinel"],
  },
  revops: {
    domain: "revops",
    primary: "revops-twin",
    specialists: ["business-intelligence-twin"],
  },
  technology: {
    domain: "engineering",
    primary: "engineering-twin",
    specialists: ["product-twin", "bug-triage"],
  },
  support: {
    domain: "support",
    primary: "support-twin",
    specialists: [],
  },
  marketing: {
    domain: "marketing",
    primary: "marketing-twin",
    specialists: ["content-twin"],
  },
  finance: {
    domain: "finance",
    primary: "finance-twin",
    specialists: [],
  },
  "business-operations": {
    domain: "operations",
    primary: "operations-twin",
    specialists: [],
  },
  "human-resources": {
    domain: "human-resources",
    primary: "hr-twin",
    specialists: [],
  },
  legal: {
    domain: "legal",
    primary: "legal-twin",
    specialists: [],
  },
  personal: {
    domain: "personal",
    primary: "personal-twin",
    specialists: [],
  },
  "project-management": {
    domain: "operations",
    primary: "operations-twin",
    specialists: ["engineering-twin"],
  },
};

/**
 * Asserts that a value is a valid RoleTwinPairing.
 * Throws a ZodError if invalid.
 */
export function assertRoleTwinPairing(
  pairing: unknown
): asserts pairing is RoleTwinPairing {
  RoleTwinPairingSchema.parse(pairing);
}

/**
 * Validates whether a specific Twin persona is authorized for a given canonical role.
 * Enforces zero cross-department leakage (e.g. Sales cannot claim renewal-forecaster).
 */
export function isAuthorizedRoleSpecialist(
  role: CanonicalRoleId,
  twinId: TwinPersonaId
): boolean {
  const entry = CANONICAL_ROLE_TWIN_MATRIX[role];
  if (!entry) return false;
  return entry.primary === twinId || entry.specialists.includes(twinId);
}

/**
 * Retrieve the primary Twin persona for a role.
 */
export function getRolePrimaryTwin(role: CanonicalRoleId): TwinPersonaId {
  return CANONICAL_ROLE_TWIN_MATRIX[role].primary;
}

/**
 * Retrieve the allowed specialist Twin personas for a role.
 */
export function getRoleSpecialistTwins(
  role: CanonicalRoleId
): readonly TwinPersonaId[] {
  return CANONICAL_ROLE_TWIN_MATRIX[role].specialists;
}
