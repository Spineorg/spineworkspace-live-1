import type { KPIDefinition } from "../types";

export const operationsKPIs: KPIDefinition[] = [
  {
    id: "process-efficiency",
    label: "Process Efficiency",
    unit: "percentage",
    source: "process.automated / process.total",
    trendDirection: "up_is_good",
  },
  {
    id: "workflow-success-rate",
    label: "Workflow Success Rate",
    unit: "percentage",
    source: "workflow.successful / workflow.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 90, critical: 75 },
  },
  {
    id: "operational-cost",
    label: "Operational Cost",
    unit: "currency",
    source: "sum(ops.cost) WHERE period = current_month",
    trendDirection: "down_is_good",
  },
];
