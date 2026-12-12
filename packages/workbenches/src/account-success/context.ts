import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const accountSuccessTwins: TwinProfile[] = [
  {
    id: "account-success-twin",
    label: "Account Success Twin",
    description:
      "Health scoring, renewal risk analysis, engagement recommendations, and QBR preparation.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["cs.account.review", "cs.risk.assess", "cs.health.analyze"],
  },
];

export const accountSuccessWorkflows: WorkflowDefinition[] = [
  {
    id: "renewal-risk-escalation",
    label: "Renewal Risk Escalation",
    description: "Escalates at-risk renewals within 90 days to CS leadership.",
    trigger: "signal",
    capabilityRef: "cs.escalation.create",
    governancePolicy: "approval_required",
  },
  {
    id: "health-alert-triage",
    label: "Health Alert Triage",
    description: "Triages health score drops and assigns investigation.",
    trigger: "signal",
    capabilityRef: "cs.account.review",
    governancePolicy: "allowed",
  },
  {
    id: "onboarding-milestone",
    label: "Onboarding Milestone Check",
    description: "Monitors onboarding progress and flags delays.",
    trigger: "event",
    capabilityRef: "cs.engagement.log",
    governancePolicy: "allowed",
  },
];

export const accountSuccessRoles: RoleBinding[] = [
  {
    roleId: "csm",
    label: "Customer Success Manager",
    permissions: [
      "cs.account.review",
      "cs.renewal.manage",
      "cs.success-plan.create",
      "cs.engagement.log",
      "cs.risk.assess",
      "cs.health.analyze",
    ],
    defaultViews: ["dashboard", "accounts", "renewals", "success-plans", "engagement-log"],
  },
  {
    roleId: "cs-leader",
    label: "CS Leader",
    permissions: [
      "cs.account.review",
      "cs.renewal.manage",
      "cs.success-plan.create",
      "cs.engagement.log",
      "cs.risk.assess",
      "cs.health.analyze",
      "cs.escalation.create",
    ],
    defaultViews: ["dashboard", "at-risk", "renewals", "insights", "company-growth"],
  },
];
