import type { CapabilityRef } from "../types";

export const businessIntelligenceCapabilities: CapabilityRef[] = [
  {
    id: "bi.report.create",
    label: "Create Report",
    description: "Create a new BI report.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "bi.report.create",
  },
  {
    id: "bi.insight.generate",
    label: "Generate Insight",
    description: "AI-generated data insights and anomaly detection.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
