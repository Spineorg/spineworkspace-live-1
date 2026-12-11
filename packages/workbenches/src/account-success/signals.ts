import type { SignalDefinition } from "../types";

export const accountSuccessSignals: SignalDefinition[] = [
  {
    id: "health-drop",
    label: "Health Score Drop",
    severity: "high",
    source: "account.healthScore.delta < -15 AND account.healthScore < 60",
    description: "Account health dropped significantly.",
    autoTriage: true,
  },
  {
    id: "renewal-at-risk",
    label: "Renewal at Risk",
    severity: "critical",
    source: "renewal.date WITHIN 90 days AND account.healthScore < 50",
    description: "Upcoming renewal with low health score.",
    autoTriage: true,
  },
  {
    id: "champion-departure",
    label: "Champion Departure",
    severity: "critical",
    source: "contact.role = champion AND contact.status = departed",
    description: "Key champion has left the account.",
    autoTriage: true,
  },
  {
    id: "low-engagement",
    label: "Low Engagement",
    severity: "medium",
    source: "account.loginDays < 3 IN last_30_days",
    description: "Account showing low product engagement.",
  },
  {
    id: "expansion-opportunity",
    label: "Expansion Opportunity",
    severity: "info",
    source: "account.usage > 80% AND account.healthScore > 75",
    description: "High-usage healthy account ripe for expansion.",
  },
];
