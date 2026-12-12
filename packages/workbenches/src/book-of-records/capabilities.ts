import type { CapabilityRef } from "../types";

export const bookOfRecordsCapabilities: CapabilityRef[] = [
  {
    id: "bor.decision.record",
    label: "Record Decision",
    description: "Record an organizational decision.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "spine.decision.create",
  },
  {
    id: "bor.lineage.trace",
    label: "Trace Lineage",
    description: "AI-assisted entity lineage tracing.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
