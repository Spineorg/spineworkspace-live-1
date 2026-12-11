import type { KPIDefinition } from "../types";

export const accountSuccessKPIs: KPIDefinition[] = [
  {
    id: "net-retention",
    label: "Net Revenue Retention",
    unit: "percentage",
    source: "account.arr.current / account.arr.previous",
    trendDirection: "up_is_good",
    thresholds: { warning: 100, critical: 90 },
  },
  {
    id: "gross-retention",
    label: "Gross Revenue Retention",
    unit: "percentage",
    source: "account.arr.retained / account.arr.previous",
    trendDirection: "up_is_good",
    thresholds: { warning: 95, critical: 85 },
  },
  {
    id: "health-score-avg",
    label: "Avg Health Score",
    unit: "ratio",
    format: "out_of_100",
    source: "avg(account.healthScore)",
    trendDirection: "up_is_good",
    thresholds: { warning: 60, critical: 40 },
  },
  {
    id: "time-to-value",
    label: "Time to Value",
    unit: "duration",
    format: "days",
    source: "avg(account.firstValueDate - account.onboardDate)",
    trendDirection: "down_is_good",
  },
  {
    id: "renewal-rate",
    label: "Renewal Rate",
    unit: "percentage",
    source: "renewal.renewed / (renewal.renewed + renewal.churned)",
    trendDirection: "up_is_good",
    thresholds: { warning: 85, critical: 75 },
  },
  {
    id: "expansion-revenue",
    label: "Expansion Revenue",
    unit: "currency",
    source: "sum(account.expansion) WHERE period = current_quarter",
    trendDirection: "up_is_good",
  },
];
