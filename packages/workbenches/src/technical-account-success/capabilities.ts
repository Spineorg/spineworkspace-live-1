import type { CapabilityRef } from "../types";

export const technicalAccountSuccessCapabilities: CapabilityRef[] = [
  {
    id: "tas.health.assess",
    label: "Technical Health Assessment",
    description: "Assess technical account health.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "tas.implementation.track",
    label: "Track Implementation",
    description: "Update implementation project status.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "pm.project.update",
  },
  {
    id: "tas.architecture.review",
    label: "Architecture Review",
    description: "AI-assisted architecture review.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
