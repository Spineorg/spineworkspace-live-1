import type { SignalDefinition } from "../types";

export const technicalAccountSuccessSignals: SignalDefinition[] = [
  {
    id: "api-degradation",
    label: "API Degradation",
    severity: "critical",
    source: "api.errorRate > 5% OR api.latency > api.p99 * 2",
    description: "API performance degradation detected.",
    autoTriage: true,
  },
  {
    id: "implementation-blocked",
    label: "Implementation Blocked",
    severity: "high",
    source: "implementation.health = blocked AND implementation.daysSinceUpdate > 5",
    description: "Implementation project blocked for 5+ days.",
    autoTriage: true,
  },
];
