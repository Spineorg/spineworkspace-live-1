import type { KPIDefinition } from "../types";

export const technicalAccountSuccessKPIs: KPIDefinition[] = [
  {
    id: "technical-health-score",
    label: "Technical Health Score",
    unit: "ratio",
    format: "out_of_100",
    source: "avg(account.technicalHealth)",
    trendDirection: "up_is_good",
  },
  {
    id: "api-uptime",
    label: "API Uptime",
    unit: "percentage",
    source: "api.uptime / api.totalTime",
    trendDirection: "up_is_good",
    thresholds: { warning: 99.5, critical: 99 },
  },
  {
    id: "implementation-velocity",
    label: "Implementation Velocity",
    unit: "count",
    source:
      "count(implementation) WHERE implementation.phase = deploy AND period = current_quarter",
    trendDirection: "up_is_good",
  },
];
