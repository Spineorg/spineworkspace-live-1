/**
 * Spine Network — existing 29-tool public MCP semantic contract
 *
 * These are the CURRENTLY ratified public tools exposed through the one
 * Spine Network MCP/Plugin entry. Adding safe Bridge/orchestration wrappers
 * requires another architecture review and public-surface parity check.
 *
 * Authority: ADR-2026-10-10-01 (Spine Network unified public entry)
 *            + ADR-2026-09-27-02 (29 public semantic tools)
 *
 * The broader internal MCP Pool and provider capability tools are NOT public
 * and must NOT appear in any external manifest or marketplace listing.
 */

export const IW_SPINE_TOOL_NAMES = [
  "get_my_continuity",
  "get_active_context",
  "get_my_focus",
  "get_context",
  "get_changes",
  "get_related",
  "get_history",
  "get_commitments",
  "get_decisions",
  "get_permitted_memory",
  "get_relevant_knowledge",
  "ask_twin",
  "assign_twin",
  "get_prepared_work",
  "get_available_actions",
  "prepare_action",
  "get_action_plan",
  "approve_action",
  "store_in_spine",
  // Business Context tools (Phase 11)
  "get_goals",
  "get_kpis",
  "get_signals",
  "get_work",
  "get_evidence",
  // Context depth and impact analysis (ADR-2026-09-27-02)
  "get_business_context",
  "get_context_continuity",
  "get_entity_detail",
  "get_change_impact",
  "get_impact_summary",
] as const satisfies readonly string[];

/**
 * Exhaustive union of the 29 public Spine Network Tool names.
 * Use this type to prevent accidental tool-name drift across packages.
 */
export type IwSpineToolName = (typeof IW_SPINE_TOOL_NAMES)[number];

/**
 * Assert at compile time that the list has exactly 29 entries.
 * A TypeScript tuple length check: if this line errors, the list is wrong.
 */
type _Assert29 = (typeof IW_SPINE_TOOL_NAMES)["length"] extends 29 ? true : never;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _check: _Assert29 = true;

/**
 * Minimal MCP tool descriptor used in the public manifest.
 */
export interface SpineToolDescriptor {
  name: IwSpineToolName;
  description: string;
  /**
   * Whether the tool requires an explicit human approval token before
   * Hermes may execute. Approval tools require it; read tools do not.
   */
  requiresApproval: boolean;
}

/**
 * The currently ratified public Spine Network Tools manifest.
 *
 * Description strings are public-facing and appear in marketplace listings.
 * Tool descriptions must be accurate, terse, and free of internal topology.
 */
export const IW_SPINE_TOOLS: readonly SpineToolDescriptor[] = [
  {
    name: "get_my_continuity",
    description:
      "Return the user's active continuity state: current focus, open items, and recent context.",
    requiresApproval: false,
  },
  {
    name: "get_active_context",
    description:
      "Return the active Spine context for the current session: entities, relationships, and freshness.",
    requiresApproval: false,
  },
  {
    name: "get_my_focus",
    description: "Return the user's current focus entity, objective, and linked work items.",
    requiresApproval: false,
  },
  {
    name: "get_context",
    description:
      "Return Spine context for a named entity or topic, including relationships and evidence.",
    requiresApproval: false,
  },
  {
    name: "get_changes",
    description: "Return recent changes and signals for the named entity or connected scope.",
    requiresApproval: false,
  },
  {
    name: "get_related",
    description: "Return governed relationships and linked entities for a given subject.",
    requiresApproval: false,
  },
  {
    name: "get_history",
    description: "Return the governed activity and decision history for an entity.",
    requiresApproval: false,
  },
  {
    name: "get_commitments",
    description: "Return open commitments and obligations linked to the current context.",
    requiresApproval: false,
  },
  {
    name: "get_decisions",
    description: "Return governed decisions recorded in the Spine for the current context.",
    requiresApproval: false,
  },
  {
    name: "get_permitted_memory",
    description: "Return memory records the requesting user is permitted to read.",
    requiresApproval: false,
  },
  {
    name: "get_relevant_knowledge",
    description: "Return semantically relevant knowledge for the current context from the Spine.",
    requiresApproval: false,
  },
  {
    name: "ask_twin",
    description:
      "Ask the Silent Twin a question grounded in permitted Spine context. Twin responds; no action is taken.",
    requiresApproval: false,
  },
  {
    name: "assign_twin",
    description:
      "Assign the Silent Twin a background task grounded in Spine context. Returns a proposal for human review.",
    requiresApproval: false,
  },
  {
    name: "get_prepared_work",
    description: "Return the Twin's prepared work and proposals pending human review.",
    requiresApproval: false,
  },
  {
    name: "get_available_actions",
    description:
      "Return the capability actions available for the current context, scoped to the user role and governance policy.",
    requiresApproval: false,
  },
  {
    name: "prepare_action",
    description:
      "Prepare an immutable execution plan for a named capability action. Returns the plan for human review; does not execute.",
    requiresApproval: false,
  },
  {
    name: "get_action_plan",
    description: "Retrieve a previously prepared execution plan by plan ID.",
    requiresApproval: false,
  },
  {
    name: "approve_action",
    description:
      "Submit explicit human approval for a prepared execution plan. Governance mints a scoped approval token; Hermes executes.",
    requiresApproval: true,
  },
  {
    name: "store_in_spine",
    description:
      "Propose a memory, knowledge, or decision record for governed promotion into the Spine. Requires Triage review.",
    requiresApproval: true,
  },
  // Business Context tools (Phase 11)
  {
    name: "get_goals",
    description:
      "Return the organization's current goals, objectives, and priorities from the Business Context Spine.",
    requiresApproval: false,
  },
  {
    name: "get_kpis",
    description:
      "Return current KPIs, targets, and business impact metrics from the Business Context Spine.",
    requiresApproval: false,
  },
  {
    name: "get_signals",
    description:
      "Return active signals, risks, and deviations requiring attention from the Business Context Spine.",
    requiresApproval: false,
  },
  {
    name: "get_work",
    description:
      "Return Work items — the primary coordination unit — from the Business Context Spine.",
    requiresApproval: false,
  },
  {
    name: "get_evidence",
    description:
      "Return evidence and verification records supporting the current Business Context.",
    requiresApproval: false,
  },
  {
    name: "get_business_context",
    description: "Return the governed business context bundle for the actor's work and organizational scope.",
    requiresApproval: false,
  },
  {
    name: "get_context_continuity",
    description: "Return original context, material changes and salience for the actor's authorized work.",
    requiresApproval: false,
  },
  {
    name: "get_entity_detail",
    description: "Return canonical entity details, permitted relationships and provenance.",
    requiresApproval: false,
  },
  {
    name: "get_change_impact",
    description: "Return the evidence-backed impact assessment for an entity or change.",
    requiresApproval: false,
  },
  {
    name: "get_impact_summary",
    description: "Return a ranked summary of the material impacts on authorized goals, KPIs and work.",
    requiresApproval: false,
  },
] as const;
