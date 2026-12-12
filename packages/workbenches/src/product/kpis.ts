import type { KPIDefinition } from "../types";

export const productKPIs: KPIDefinition[] = [
  {
    id: "feature-velocity",
    label: "Feature Velocity",
    unit: "count",
    source: "count(feature) WHERE feature.status = shipped AND period = current_quarter",
    trendDirection: "up_is_good",
  },
  {
    id: "user-adoption",
    label: "User Adoption",
    unit: "percentage",
    source: "user.active / user.total",
    trendDirection: "up_is_good",
  },
  {
    id: "feedback-backlog",
    label: "Feedback Backlog",
    unit: "count",
    source: "count(feedback) WHERE feedback.status IN (new, triaged)",
    trendDirection: "down_is_good",
  },
];
