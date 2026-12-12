import type { SignalDefinition } from "../types";

export const productSignals: SignalDefinition[] = [
  {
    id: "adoption-drop",
    label: "Adoption Drop",
    severity: "high",
    source: "user.active.delta < -10%",
    description: "User adoption dropped significantly.",
    autoTriage: true,
  },
  {
    id: "feedback-surge",
    label: "Feedback Surge",
    severity: "medium",
    source: "feedback.daily > feedback.avg_daily * 3",
    description: "Unusual spike in user feedback.",
  },
];
