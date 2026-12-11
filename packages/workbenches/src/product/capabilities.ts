import type { CapabilityRef } from "../types";

export const productCapabilities: CapabilityRef[] = [
  {
    id: "product.roadmap.plan",
    label: "Plan Roadmap",
    description: "AI-assisted roadmap planning and prioritization.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "product.feature.create",
    label: "Create Feature",
    description: "Create a new feature request.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "pm.feature.create",
  },
  {
    id: "product.feedback.analyze",
    label: "Analyze Feedback",
    description: "AI analysis of user feedback trends.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
