import type { CapabilityRef } from "../types";

export const accountSuccessCapabilities: CapabilityRef[] = [
  {
    id: "cs.account.review",
    label: "Account Review",
    description: "Conduct a structured account health review.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "cs.renewal.manage",
    label: "Manage Renewal",
    description: "Update renewal status and forecast.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "crm.renewal.update",
  },
  {
    id: "cs.success-plan.create",
    label: "Create Success Plan",
    description: "Create a new customer success plan.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "crm.success-plan.create",
  },
  {
    id: "cs.engagement.log",
    label: "Log Engagement",
    description: "Record a customer engagement touchpoint.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "crm.activity.create",
  },
  {
    id: "cs.risk.assess",
    label: "Risk Assessment",
    description: "AI-assisted account risk analysis.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "cs.health.analyze",
    label: "Health Analysis",
    description: "Analyze account health trends and drivers.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "cs.escalation.create",
    label: "Create Escalation",
    description: "Escalate an account issue to management.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "crm.escalation.create",
  },
];
