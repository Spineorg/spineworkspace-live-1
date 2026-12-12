import type { CapabilityRef } from "../types";

export const operationsCapabilities: CapabilityRef[] = [
  {
    id: "ops.workflow.create",
    label: "Create Workflow",
    description: "Create a new operational workflow.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "automation.workflow.create",
  },
  {
    id: "ops.process.optimize",
    label: "Optimize Process",
    description: "AI-assisted process optimization recommendations.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
