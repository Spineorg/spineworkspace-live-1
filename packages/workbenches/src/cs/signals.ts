import type { SignalDefinition } from "../types";

export const csSignals: SignalDefinition[] = [
  {
    id: "cs-health-drop",
    label: "Health Score Drop",
    severity: "high",
    source: "account.healthScore.delta < -15",
    description: "Account health dropped significantly.",
    autoTriage: true,
  },
  {
    id: "cs-churn-risk",
    label: "Churn Risk",
    severity: "critical",
    source: "account.healthScore < 30 AND renewal.date WITHIN 60 days",
    description: "High churn risk with upcoming renewal.",
    autoTriage: true,
  },
];
