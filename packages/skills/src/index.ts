/**
 * @spineworkspace/skills
 *
 * SpineWorkspace agent skills — governed access to Spine, OODA, MCP, Auth, Projections, Canvas.
 *
 * Each skill defines:
 * - Operations (read, write, blocked)
 * - Governance rules
 * - MCP dependencies
 * - Silence model
 * - Key invariants
 *
 * Skills are bundled into packs for agent configuration:
 * - core: spine-schema, ooda, projection-surface, agent-roles, hermes-twin-runtime
 * - auth: one-auth, host-connectors
 * - mcp: mcp-pool
 * - canvas: jsonb-canvas, projection-surface
 * - full: all skills
 */

export const SKILLS = {
  "spine-schema": {
    id: "spine-schema",
    version: "1.0.0",
    pack: "core",
    description: "Governed read/write access to Spine schema, memory, and entity truth",
  },
  ooda: {
    id: "ooda",
    version: "1.0.0",
    pack: "core",
    description: "Four-Button action grammar — Observe, Orient, Decide, Act",
  },
  "mcp-pool": {
    id: "mcp-pool",
    version: "1.0.0",
    pack: "mcp",
    description: "Internal capability registry and routing between MCP services",
  },
  "one-auth": {
    id: "one-auth",
    version: "1.0.0",
    pack: "auth",
    description: "Single ecosystem entry — host-controlled identity and connector authorization",
  },
  "host-connectors": {
    id: "host-connectors",
    version: "1.0.0",
    pack: "auth",
    description: "Connector projections from host — once connected, available everywhere",
  },
  "projection-surface": {
    id: "projection-surface",
    version: "1.0.0",
    pack: "core",
    description: "How surfaces are projected from Spine truth — SharedWorkbench is the sole output",
  },
  "jsonb-canvas": {
    id: "jsonb-canvas",
    version: "1.0.0",
    pack: "canvas",
    description: "Canvas rendering of JSONB-defined block vocabulary",
  },
  "agent-roles": {
    id: "agent-roles",
    version: "1.0.0",
    pack: "core",
    description: "Well-defined roles and responsibilities for all SpineWorkspace agents",
  },
  "hermes-twin-runtime": {
    id: "hermes-twin-runtime",
    version: "1.0.0",
    pack: "core",
    description:
      "Configure Hermes Agent as the sole Twin runtime while preserving IW continuity, capability, auth, governance, and reconciliation boundaries",
  },
  "capability-fabric-lifecycle": {
    id: "capability-fabric-lifecycle",
    version: "1.0.0",
    pack: "mcp",
    description:
      "Unified lifecycle across Providers, Apps, Tools, Plugins, and MCPs — discover, normalize, govern, and bind without carrying raw credentials",
  },
  "governed-workflow-automation": {
    id: "governed-workflow-automation",
    version: "1.0.0",
    pack: "core",
    description:
      "Event- and schedule-driven workflow orchestration across Webhooks, Hooks, Schedules, Workflows, and Automations with work_id and Govern -> Hermes routing",
  },
  "cognitive-model-routing": {
    id: "cognitive-model-routing",
    version: "1.0.0",
    pack: "core",
    description:
      "Multi-provider cognitive model routing with pre-inference redaction, token budget enforcement, and learned tier preferences",
  },
} as const;

export const PACKS = {
  core: {
    name: "@spineworkspace/skill-pack-core",
    skills: [
      "spine-schema",
      "ooda",
      "projection-surface",
      "agent-roles",
      "hermes-twin-runtime",
      "governed-workflow-automation",
      "cognitive-model-routing",
    ],
  },
  auth: {
    name: "@spineworkspace/skill-pack-auth",
    skills: ["one-auth", "host-connectors"],
  },
  mcp: {
    name: "@spineworkspace/skill-pack-mcp",
    skills: ["mcp-pool", "capability-fabric-lifecycle"],
  },
  canvas: {
    name: "@spineworkspace/skill-pack-canvas",
    skills: ["jsonb-canvas", "projection-surface"],
  },
  full: {
    name: "@spineworkspace/skill-pack-full",
    skills: [
      "spine-schema",
      "ooda",
      "mcp-pool",
      "one-auth",
      "host-connectors",
      "projection-surface",
      "jsonb-canvas",
      "agent-roles",
      "hermes-twin-runtime",
      "capability-fabric-lifecycle",
      "governed-workflow-automation",
      "cognitive-model-routing",
    ],
  },
} as const;

export type SkillId = keyof typeof SKILLS;
export type PackId = keyof typeof PACKS;

export function getSkill(id: SkillId) {
  return SKILLS[id];
}

export function getPack(id: PackId) {
  return PACKS[id];
}

export function getPackSkills(packId: PackId): SkillId[] {
  return [...PACKS[packId].skills];
}

export function getSkillPacks(skillId: SkillId): PackId[] {
  return (Object.entries(PACKS) as [PackId, (typeof PACKS)[PackId]][])
    .filter(([, pack]) => pack.skills.includes(skillId))
    .map(([id]) => id);
}

/**
 * Task-specific workflow recipes composed from the canonical product skills
 * and coordinated through the shared SpineAgentWork contract.
 */
export interface WorkflowRecipe {
  id: WorkflowRecipeId;
  agentRole: string;
  skills: readonly SkillId[];
  inputContract: readonly string[];
  permittedTools: readonly string[];
  expectedEvidence: readonly string[];
  outputArtifactType:
    | "schema_proposal"
    | "mapping_proposal"
    | "document_revision"
    | "intervention_plan"
    | "risk_assessment"
    | "receipt_record";
  handoffConditions: readonly string[];
}

export const WORKFLOW_RECIPES = {
  "discovery.runtime-inventory": {
    id: "discovery.runtime-inventory",
    agentRole: "discovery",
    skills: [
      "capability-fabric-lifecycle",
      "host-connectors",
      "one-auth",
      "mcp-pool",
      "hermes-twin-runtime",
    ],
    inputContract: ["tenantId", "userId", "hostEstateReport"],
    permittedTools: [
      "report_connected_connectors",
      "discover_capabilities",
      "discover_connectors",
    ],
    expectedEvidence: ["host_estate_reports", "tenant_integrations", "spine_entities"],
    outputArtifactType: "mapping_proposal",
    handoffConditions: [
      "verified_tenant_authority",
      "zero_credential_leakage",
      "schema_agent_notified_on_new_provider",
    ],
  },
  "schema.semantic-drift-review": {
    id: "schema.semantic-drift-review",
    agentRole: "schema",
    skills: ["spine-schema", "agent-roles", "projection-surface"],
    inputContract: ["tenantId", "entityType", "candidateSchema"],
    permittedTools: ["schemas.list", "schemas.diff", "schemas.register", "schemas.normalize"],
    expectedEvidence: ["schema_registrations", "tenant_spine_config"],
    outputArtifactType: "schema_proposal",
    handoffConditions: [
      "compatibility_analyzed",
      "no_unapproved_production_migration",
      "context_assembly_notified",
    ],
  },
  "coworker.context-gathering": {
    id: "coworker.context-gathering",
    agentRole: "coworker",
    skills: ["host-connectors", "spine-schema", "ooda", "agent-roles"],
    inputContract: ["tenantId", "workId", "authorizedSources"],
    permittedTools: [
      "collaboration.get",
      "collaboration.list",
      "collaboration.create",
      "collaboration.update",
      "spine.entity.get",
      "spine.entity.list",
    ],
    expectedEvidence: ["collaborations", "org_memory_staging", "context_assembly_trace"],
    outputArtifactType: "document_revision",
    handoffConditions: [
      "provenance_attached",
      "triage_scored_before_promotion",
      "cross_domain_conflicts_flagged",
      "twin_brief_ready",
    ],
  },
  "autotuner.outcome-evaluation": {
    id: "autotuner.outcome-evaluation",
    agentRole: "autotuner",
    skills: ["agent-roles", "hermes-twin-runtime", "ooda", "cognitive-model-routing"],
    inputContract: ["tenantId", "userId", "target", "feedback", "outcomeReceipt"],
    permittedTools: ["twin.profile.read", "twin.profile.update", "twin.outcomes.read"],
    expectedEvidence: ["tuning_runs", "learned_profile_version"],
    outputArtifactType: "intervention_plan",
    handoffConditions: [
      "measured_before_after_baseline",
      "rollback_version_recorded",
      "twin_approval_required_before_promotion",
    ],
  },
  "hermes.verified-handoff": {
    id: "hermes.verified-handoff",
    agentRole: "hermes_runtime",
    skills: ["hermes-twin-runtime", "mcp-pool", "spine-schema"],
    inputContract: ["workId", "taskId", "proposalId", "approvalToken", "capabilityId"],
    permittedTools: ["prepare_action_proposal", "approve_action_proposal", "execute_approved_action"],
    expectedEvidence: [
      "governance_decisions",
      "execution_plans",
      "provider_readback",
      "continuity_run_stage",
    ],
    outputArtifactType: "receipt_record",
    handoffConditions: [
      "ack_distinct_from_completed",
      "independent_provider_readback_verified",
      "canonical_refresh_via_pipeline_only",
    ],
  },
  "domain.goal-impact-analysis": {
    id: "domain.goal-impact-analysis",
    agentRole: "role-based",
    skills: ["projection-surface", "spine-schema", "ooda", "agent-roles"],
    inputContract: ["tenantId", "domainId", "accountId", "goalIds", "kpiSnapshots"],
    permittedTools: ["spine.entity.get", "spine.entity.list", "signal.list", "proposal.list"],
    expectedEvidence: ["kpi_signal_links", "signal_records", "work_records"],
    outputArtifactType: "risk_assessment",
    handoffConditions: [
      "grounded_in_canonical_account_anchor",
      "cross_domain_conflicts_evaluated",
      "handed_to_twin_via_spine_agent_work",
    ],
  },
  "capability.fabric-lifecycle": {
    id: "capability.fabric-lifecycle",
    agentRole: "discovery",
    skills: ["capability-fabric-lifecycle", "host-connectors", "mcp-pool", "one-auth"],
    inputContract: ["tenantId", "workspaceId", "hostAssets", "capabilityRoutes"],
    permittedTools: [
      "connectors.install",
      "connectors.configure",
      "webhooks.register",
      "schemas.register",
      "schemas.normalize",
    ],
    expectedEvidence: [
      "host_environment_inventory",
      "capability_route_descriptors",
      "connection_bindings",
    ],
    outputArtifactType: "mapping_proposal",
    handoffConditions: [
      "discovery_distinct_from_eligibility",
      "zero_credential_storage_in_spine",
      "confirmed_health_and_authority_before_route_activation",
    ],
  },
  "workflow.governed-automation": {
    id: "workflow.governed-automation",
    agentRole: "hermes_runtime",
    skills: ["governed-workflow-automation", "hermes-twin-runtime", "ooda", "spine-schema"],
    inputContract: ["tenantId", "workId", "triggerType", "scheduleOrEvent", "capabilityId"],
    permittedTools: [
      "tasks.schedule",
      "tasks.run",
      "prepare_action_proposal",
      "execute_approved_action",
    ],
    expectedEvidence: ["scheduled_tasks", "task_execution_log", "governance_decisions"],
    outputArtifactType: "intervention_plan",
    handoffConditions: [
      "durable_alarm_queue_ordered_by_next_run_at",
      "work_id_attached_to_every_scheduled_dispatch",
      "mutating_capabilities_routed_via_govern_prepare",
    ],
  },
  "model.cognitive-routing": {
    id: "model.cognitive-routing",
    agentRole: "autotuner",
    skills: ["cognitive-model-routing", "agent-roles", "hermes-twin-runtime"],
    inputContract: ["tenantId", "taskComplexity", "activeContextBundle", "learnedProfile"],
    permittedTools: ["ai.generate", "twin.profile.read"],
    expectedEvidence: ["redaction_receipt", "context_budget_allocation", "model_route_trace"],
    outputArtifactType: "receipt_record",
    handoffConditions: [
      "pre_inference_redaction_completed",
      "typed_context_budget_enforced",
      "fail_closed_activation_required_when_unbound",
    ],
  },
} as const satisfies Record<string, WorkflowRecipe>;

export type WorkflowRecipeId =
  | "discovery.runtime-inventory"
  | "schema.semantic-drift-review"
  | "coworker.context-gathering"
  | "autotuner.outcome-evaluation"
  | "hermes.verified-handoff"
  | "domain.goal-impact-analysis"
  | "capability.fabric-lifecycle"
  | "workflow.governed-automation"
  | "model.cognitive-routing";

export function getWorkflowRecipe(id: WorkflowRecipeId): WorkflowRecipe {
  return WORKFLOW_RECIPES[id];
}
