import type { KPIDefinition } from "../types";

export const revopsKPIs: KPIDefinition[] = [
  {
    id: "pipeline-coverage",
    label: "Pipeline Coverage",
    unit: "ratio",
    source: "pipeline.total / quota.target",
    trendDirection: "up_is_good",
    thresholds: { warning: 3, critical: 2 },
  },
  {
    id: "weighted-pipeline",
    label: "Weighted Pipeline",
    unit: "currency",
    source: "sum(deal.amount * deal.probability)",
    trendDirection: "up_is_good",
  },
  {
    id: "forecast-accuracy",
    label: "Forecast Accuracy",
    unit: "percentage",
    source: "abs(forecast.predicted - actual.closed) / actual.closed",
    trendDirection: "up_is_good",
    thresholds: { warning: 80, critical: 60 },
  },
  {
    id: "avg-sales-cycle",
    label: "Avg Sales Cycle",
    unit: "duration",
    format: "days",
    source: "avg(deal.closedDate - deal.createdDate)",
    trendDirection: "down_is_good",
  },
];
