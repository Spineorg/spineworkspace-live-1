import type { KPIDefinition } from "../types";

export const engineeringKPIs: KPIDefinition[] = [
  {
    id: "sprint-velocity",
    label: "Sprint Velocity",
    unit: "count",
    source: "sum(task.storyPoints) WHERE task.status = done AND sprint = current",
    trendDirection: "up_is_good",
  },
  {
    id: "bug-count",
    label: "Open Bugs",
    unit: "count",
    source: "count(bug) WHERE bug.status NOT IN (resolved, closed)",
    trendDirection: "down_is_good",
  },
  {
    id: "deploy-frequency",
    label: "Deploy Frequency",
    unit: "count",
    format: "per_week",
    source: "count(deployment) WHERE period = current_week",
    trendDirection: "up_is_good",
  },
  {
    id: "mttr",
    label: "MTTR",
    unit: "duration",
    format: "hours",
    source: "avg(incident.resolvedAt - incident.triggeredAt)",
    trendDirection: "down_is_good",
  },
  {
    id: "change-failure-rate",
    label: "Change Failure Rate",
    unit: "percentage",
    source: "deployment.failed / deployment.total",
    trendDirection: "down_is_good",
    thresholds: { warning: 15, critical: 25 },
  },
];
