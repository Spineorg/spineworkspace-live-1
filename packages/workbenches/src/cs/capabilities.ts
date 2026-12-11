import type { CapabilityRef } from "../types";

export const csCapabilities: CapabilityRef[] = [
  {
    id: "cs.portfolio.review",
    label: "Portfolio Review",
    description: "Review customer portfolio health.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "cs.engagement.log",
    label: "Log Engagement",
    description: "Record a customer touchpoint.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "crm.activity.create",
  },
];
