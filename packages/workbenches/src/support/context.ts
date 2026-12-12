import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const supportTwins: TwinProfile[] = [
  {
    id: "support-twin",
    label: "Support Twin",
    description:
      "Response drafting, ticket categorization, knowledge base recommendations, and escalation analysis.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["support.response.draft", "support.knowledge.search"],
  },
];

export const supportWorkflows: WorkflowDefinition[] = [
  {
    id: "sla-escalation",
    label: "SLA Escalation",
    description: "Escalates tickets approaching SLA breach.",
    trigger: "signal",
    capabilityRef: "support.ticket.escalate",
    governancePolicy: "allowed",
  },
  {
    id: "auto-categorize",
    label: "Auto-Categorize",
    description: "Automatically categorizes and routes incoming tickets.",
    trigger: "event",
    capabilityRef: "support.ticket.create",
    governancePolicy: "allowed",
  },
];

export const supportRoles: RoleBinding[] = [
  {
    roleId: "support-agent",
    label: "Support Agent",
    permissions: [
      "support.ticket.create",
      "support.ticket.respond",
      "support.response.draft",
      "support.knowledge.search",
    ],
    defaultViews: ["dashboard", "tickets", "knowledge", "satisfaction"],
  },
  {
    roleId: "support-lead",
    label: "Support Lead",
    permissions: [
      "support.ticket.create",
      "support.ticket.respond",
      "support.ticket.escalate",
      "support.response.draft",
      "support.knowledge.search",
    ],
    defaultViews: ["dashboard", "tickets", "escalations", "sla", "analytics"],
  },
];
