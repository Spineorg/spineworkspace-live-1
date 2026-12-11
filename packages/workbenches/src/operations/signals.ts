import type { SignalDefinition } from "../types";

export const operationsSignals: SignalDefinition[] = [
  {
    id: "workflow-failure",
    label: "Workflow Failure",
    severity: "high",
    source: "workflow.failureRate > 10%",
    description: "Workflow failure rate above threshold.",
    autoTriage: true,
  },
  {
    id: "process-bottleneck",
    label: "Process Bottleneck",
    severity: "medium",
    source: "process.avgDuration > process.sla * 1.5",
    description: "Process running 50% over SLA.",
  },
];
