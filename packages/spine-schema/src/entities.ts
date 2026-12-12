// packages/spine-schema/src/entities.ts — Spine Fabric canonical entities
// Product: Business Context and Continuity. Spine is governed contextual-memory substrate
// (Canonical Fortress DB write/read-protected -> tunnels to Operational DB for AI/agents).
// Loader/Normalizer extracts business context from connected sources (not raw dumps):
//   Flow D (One Auth gate) -> Flow A structured (HubSpot/Sales) / Flow B unstructured (Gmail/Notion/Slack)
//   / Flow C explicitly selected human-AI work -> spine -> projections -> Workbench.
// Humans are core actors; one Workbench without juggling. See domain-workbenches.ts for Workbench mapping.

import type { CanonicalObjectDefinition } from "./object-kind.js";

// Canon 6.1 §C: all40 canonical objects
export type RootConcept =
  | "Organization"
  | "Account"
  | "Person"
  | "Team"
  | "Lead"
  | "Opportunity"
  | "Contract"
  | "Subscription"
  | "Product"
  | "Order"
  | "Invoice"
  | "Ticket"
  | "Meeting"
  | "Task"
  | "Project"
  | "Campaign"
  | "Employee"
  | "Feature"
  | "Bug"
  | "Release"
  | "Knowledge"
  | "KPI"
  | "Signal"
  | "Work"
  | "Decision"
  | "Commitment"
  | "Payment"
  | "Goal"
  | "Repository"
  | "EvidenceRecord"
  | "Policy"
  | "Approval"
  | "ExecutionPlan"
  | "OutcomeEvent"
  | "ContinuityRun"
  | "ConnectionBinding"
  | "Capability"
  | "Workspace"
  | "Asset"
  | "Objective"
  | "Outcome"
  | "Process";

export type EntityPrefix =
  | "org_"
  | "acct_"
  | "usr_"
  | "team_"
  | "lead_"
  | "opp_"
  | "cnt_"
  | "sub_"
  | "prd_"
  | "ord_"
  | "inv_"
  | "tkt_"
  | "mtg_"
  | "tsk_"
  | "prj_"
  | "cmp_"
  | "emp_"
  | "ftr_"
  | "bug_"
  | "rel_"
  | "knw_"
  | "kpi_"
  | "sig_"
  | "wrk_"
  | "dcs_"
  | "cmt_"
  | "pmt_"
  | "goal_"
  | "repo_"
  | "evr_"
  | "pol_"
  | "apr_"
  | "exr_"
  | "oev_"
  | "cur_"
  | "cnb_"
  | "cap_"
  | "wsp_"
  | "ast_"
  | "obj_"
  | "out_"
  | "proc_";

export interface CanonicalEntityDefinition extends CanonicalObjectDefinition {
  kind: "entity";
  prefix: EntityPrefix;
  description: string;
  domain?: string;
  canonical_table?: string;
}

export const ROOT_CONCEPTS: Record<RootConcept, CanonicalEntityDefinition> = {
  Organization: {
    id: "organization",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Organization", "Company"],
    version: 1,
    prefix: "org_",
    description: "Legal entity owning the tenant",
    domain: "Executive",
    canonical_table: "organization",
  },
  Account: {
    id: "account",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Account", "Customer", "Company"],
    version: 1,
    prefix: "acct_",
    description: "Customer or company account",
    domain: "Sales",
    canonical_table: "account",
  },
  Person: {
    id: "person",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Person", "Contact"],
    version: 1,
    prefix: "usr_",
    description: "First-class human",
    domain: "People",
    canonical_table: "person",
  },
  Team: {
    id: "team",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Team"],
    version: 1,
    prefix: "team_",
    description: "Durable grouping of Persons",
    domain: "People",
    canonical_table: "team",
  },
  Lead: {
    id: "lead",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Lead", "Prospect"],
    version: 1,
    prefix: "lead_",
    description: "Qualified sales lead or prospect",
    domain: "Sales",
    canonical_table: "lead",
  },
  Opportunity: {
    id: "opportunity",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Opportunity", "Deal"],
    version: 1,
    prefix: "opp_",
    description: "Commercial opportunity with a durable lifecycle",
    domain: "Sales",
    canonical_table: "opportunity",
  },
  Contract: {
    id: "contract",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Contract", "Agreement"],
    version: 1,
    prefix: "cnt_",
    description: "Binding agreement between parties",
    domain: "Legal",
    canonical_table: "contract",
  },
  Subscription: {
    id: "subscription",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Subscription", "Plan"],
    version: 1,
    prefix: "sub_",
    description: "Recurring service subscription",
    domain: "Finance",
    canonical_table: "subscription",
  },
  Product: {
    id: "product",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Product", "Service", "Item"],
    version: 1,
    prefix: "prd_",
    description: "Product, service, or item offered",
    domain: "Product",
    canonical_table: "product",
  },
  Order: {
    id: "order",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Order", "SalesOrder"],
    version: 1,
    prefix: "ord_",
    description: "Purchase or sales order",
    domain: "Finance",
    canonical_table: "order",
  },
  Invoice: {
    id: "invoice",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Invoice", "Bill"],
    version: 1,
    prefix: "inv_",
    description: "Billing invoice",
    domain: "Finance",
    canonical_table: "invoice",
  },
  Ticket: {
    id: "ticket",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Ticket", "Case", "Incident", "Request"],
    version: 1,
    prefix: "tkt_",
    description: "Support ticket, case, or incident",
    domain: "Support",
    canonical_table: "ticket",
  },
  Meeting: {
    id: "meeting",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Meeting", "Interaction", "Event", "CalendarEvent"],
    version: 1,
    prefix: "mtg_",
    description: "Scheduled meeting or interaction",
    domain: "Sales",
    canonical_table: "interaction",
  },
  Task: {
    id: "task",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Task", "WorkItem", "Todo"],
    version: 1,
    prefix: "tsk_",
    description: "Actionable work item or todo",
    domain: "Operations",
    canonical_table: "task",
  },
  Project: {
    id: "project",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Project"],
    version: 1,
    prefix: "prj_",
    description: "Temporary initiative with timeline",
    domain: "Operations",
    canonical_table: "project",
  },
  Campaign: {
    id: "campaign",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Campaign"],
    version: 1,
    prefix: "cmp_",
    description: "Marketing or outreach campaign",
    domain: "Marketing",
    canonical_table: "campaign",
  },
  Employee: {
    id: "employee",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Employee", "Worker", "User"],
    version: 1,
    prefix: "emp_",
    description: "Worker or team member within an Organization",
    domain: "People",
    canonical_table: "employee",
  },
  Feature: {
    id: "feature",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Feature", "Story", "Epic"],
    version: 1,
    prefix: "ftr_",
    description: "Product capability, story, or epic",
    domain: "Product",
    canonical_table: "feature",
  },
  Bug: {
    id: "bug",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Bug", "Issue", "Defect"],
    version: 1,
    prefix: "bug_",
    description: "Software defect, issue, or engineering bug",
    domain: "Engineering",
    canonical_table: "engineering_issue",
  },
  Release: {
    id: "release",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Release", "Deployment", "Deploy"],
    version: 1,
    prefix: "rel_",
    description: "Software release or deployment",
    domain: "Engineering",
    canonical_table: "release",
  },
  Knowledge: {
    id: "knowledge",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Document", "Page", "Article", "Wiki"],
    version: 1,
    prefix: "knw_",
    description: "Organizational knowledge record",
    domain: "Operations",
    canonical_table: "knowledge_record",
  },
  KPI: {
    id: "kpi",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["KPI", "Metric", "Measure"],
    version: 1,
    prefix: "kpi_",
    description: "Key performance indicator or metric",
    domain: "Executive",
    canonical_table: "kpi",
  },
  Signal: {
    id: "signal",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Signal", "Alert", "Notification"],
    version: 1,
    prefix: "sig_",
    description: "Business signal, alert, or notification",
    domain: "Executive",
    canonical_table: "signal",
  },
  Work: {
    id: "work",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Work", "WorkItem", "Assignment"],
    version: 1,
    prefix: "wrk_",
    description: "Unit of work or assignment",
    domain: "Operations",
    canonical_table: "work",
  },
  Decision: {
    id: "decision",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Decision", "Resolution"],
    version: 1,
    prefix: "dcs_",
    description: "Recorded decision or resolution",
    domain: "Operations",
    canonical_table: "decision",
  },
  Commitment: {
    id: "commitment",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Commitment", "Promise", "Obligation"],
    version: 1,
    prefix: "cmt_",
    description: "Promise, obligation, or commitment",
    domain: "Operations",
    canonical_table: "commitment",
  },
  Payment: {
    id: "payment",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Payment", "Transaction"],
    version: 1,
    prefix: "pmt_",
    description: "Financial payment or transaction",
    domain: "Finance",
    canonical_table: "payment",
  },
  Goal: {
    id: "goal",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Goal", "Target"],
    version: 1,
    prefix: "goal_",
    description: "Strategic goal or target",
    domain: "Executive",
    canonical_table: "goal",
  },
  Repository: {
    id: "repository",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Repository", "Repo"],
    version: 1,
    prefix: "repo_",
    description: "Code repository",
    domain: "Platform",
    canonical_table: "repository",
  },
  EvidenceRecord: {
    id: "evidence_record",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["EvidenceRecord", "Evidence"],
    version: 1,
    prefix: "evr_",
    description: "Verifiable evidence or audit record",
    domain: "Operations",
    canonical_table: "evidence_record",
  },
  Policy: {
    id: "policy",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Policy", "Rule"],
    version: 1,
    prefix: "pol_",
    description: "Organizational policy or governance rule",
    domain: "Operations",
    canonical_table: "policy",
  },
  Approval: {
    id: "approval",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Approval"],
    version: 1,
    prefix: "apr_",
    description: "Approval request or authorization",
    domain: "Operations",
    canonical_table: "approval",
  },
  ExecutionPlan: {
    id: "execution_plan",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["ExecutionPlan", "Runbook"],
    version: 1,
    prefix: "exr_",
    description: "Planned execution or operational runbook",
    domain: "Operations",
    canonical_table: "execution_plan",
  },
  OutcomeEvent: {
    id: "outcome_event",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["OutcomeEvent"],
    version: 1,
    prefix: "oev_",
    description: "Lifecycle event attached to an Outcome",
    domain: "Executive",
    canonical_table: "outcome_event",
  },
  ContinuityRun: {
    id: "continuity_run",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["ContinuityRun", "Continuity"],
    version: 1,
    prefix: "cur_",
    description: "Continuity verification or health-check run",
    domain: "Platform",
    canonical_table: "continuity_run",
  },
  ConnectionBinding: {
    id: "connection_binding",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["ConnectionBinding", "Connection"],
    version: 1,
    prefix: "cnb_",
    description: "Binding to an external system or connector",
    domain: "Platform",
    canonical_table: "connection_binding",
  },
  Capability: {
    id: "capability",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Capability", "Skill"],
    version: 1,
    prefix: "cap_",
    description: "Organizational capability or team skill",
    domain: "Operations",
    canonical_table: "capability",
  },
  Workspace: {
    id: "workspace",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Workspace"],
    version: 1,
    prefix: "wsp_",
    description: "Bounded context inside Organization",
    domain: "Platform",
    canonical_table: "workspace",
  },
  Asset: {
    id: "asset",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Asset"],
    version: 1,
    prefix: "ast_",
    description: "Durable resource",
    domain: "Operations",
    canonical_table: "asset",
  },
  Objective: {
    id: "objective",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Objective"],
    version: 1,
    prefix: "obj_",
    description: "Measurable goal",
    domain: "Executive",
    canonical_table: "objective",
  },
  Outcome: {
    id: "outcome",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Outcome"],
    version: 1,
    prefix: "out_",
    description: "Evidence-verified result",
    domain: "Executive",
    canonical_table: "outcome",
  },
  Process: {
    id: "process",
    kind: "entity",
    hasDurableIdentity: true,
    hasLifecycle: true,
    sourceTypes: ["Process"],
    version: 1,
    prefix: "proc_",
    description: "Repeatable set of capabilities",
    domain: "Operations",
    canonical_table: "process",
  },
};

export type EntityStatus = "draft" | "active" | "archived" | "suppressed";

export interface EntityEnvelope {
  canonical_id: string;
  entity_type: RootConcept;
  tenant_id: string;
  version: number;
  status: EntityStatus;
  scope: Record<string, unknown>;
  data: Record<string, unknown>;
  relationships: RelationshipEdge[];
  metadata: Record<string, unknown>;
  provenance: Record<string, unknown>;
}

export interface RelationshipEdge {
  source_id: string;
  target_id: string;
  relationship_type: string;
  valid_from?: string;
  valid_until?: string;
  metadata?: Record<string, unknown>;
  confidence?: number;
}
