import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const salesTwins: TwinProfile[] = [
  {
    id: "sales-twin",
    label: "Deal Twin",
    description:
      "Pipeline risk scoring, MEDDPICC validation, ghosting alerts, and closing action plans.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["sales.deal-risk.analyze", "sales.pitch.personalize", "sales.forecast.generate"],
  },
  {
    id: "sdr-pipeline-twin",
    label: "SDR Pipeline Twin",
    description:
      "Lead qualification scoring, outbound sequence optimization, and meeting-ready handoff.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["sales.sequence.enroll", "sales.pitch.personalize"],
  },
];

export const salesWorkflows: WorkflowDefinition[] = [
  {
    id: "stalled-deal-escalation",
    label: "Stalled Deal Escalation",
    description: "Escalates deals with no activity for 10+ days to manager.",
    trigger: "signal",
    capabilityRef: "sales.deal.update",
    governancePolicy: "approval_required",
  },
  {
    id: "lead-ingestion-routing",
    label: "Lead Ingestion Routing",
    description: "Routes inbound leads to appropriate rep by territory and score.",
    trigger: "event",
    capabilityRef: "sales.contact.create",
    governancePolicy: "allowed",
  },
  {
    id: "contract-approval",
    label: "Contract Approval",
    description: "Routes deals above threshold for manager or legal approval before close.",
    trigger: "manual",
    capabilityRef: "sales.deal.close",
    governancePolicy: "approval_required",
  },
];

export const salesRoles: RoleBinding[] = [
  {
    roleId: "sales-rep",
    label: "Sales Representative",
    permissions: [
      "sales.deal.create",
      "sales.deal.update",
      "sales.contact.create",
      "sales.activity.log",
      "sales.sequence.enroll",
    ],
    defaultViews: ["pipeline", "deals", "activities", "contacts"],
  },
  {
    roleId: "sales-manager",
    label: "Sales Manager",
    permissions: [
      "sales.deal.create",
      "sales.deal.update",
      "sales.deal.close",
      "sales.contact.create",
      "sales.activity.log",
      "sales.sequence.enroll",
      "sales.forecast.generate",
      "sales.quote.generate",
    ],
    defaultViews: ["dashboard", "pipeline", "forecast", "analytics"],
  },
  {
    roleId: "sdr",
    label: "Sales Development Rep",
    permissions: ["sales.contact.create", "sales.activity.log", "sales.sequence.enroll"],
    defaultViews: ["leads", "sequences", "activities"],
  },
  {
    roleId: "vp-sales",
    label: "VP Sales",
    permissions: [
      "sales.deal.create",
      "sales.deal.update",
      "sales.deal.close",
      "sales.contact.create",
      "sales.activity.log",
      "sales.sequence.enroll",
      "sales.forecast.generate",
      "sales.quote.generate",
      "sales.deal-risk.analyze",
      "sales.pitch.personalize",
    ],
    defaultViews: ["dashboard", "forecast", "analytics", "coaching"],
  },
];
