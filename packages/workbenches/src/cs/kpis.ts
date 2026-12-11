import type { KPIDefinition } from "../types";

export const csKPIs: KPIDefinition[] = [
  {
    id: "nrr",
    label: "Net Revenue Retention",
    unit: "percentage",
    source: "account.arr.current / account.arr.previous",
    trendDirection: "up_is_good",
    thresholds: { warning: 100, critical: 90 },
  },
  {
    id: "health-avg",
    label: "Avg Health Score",
    unit: "ratio",
    format: "out_of_100",
    source: "avg(account.healthScore)",
    trendDirection: "up_is_good",
  },
  {
    id: "churn-rate",
    label: "Churn Rate",
    unit: "percentage",
    source: "account.churned / account.total",
    trendDirection: "down_is_good",
    thresholds: { warning: 5, critical: 10 },
  },
];
