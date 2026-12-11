import type { SignalDefinition } from "../types";

export const founderSignals: SignalDefinition[] = [
  {
    id: "runway-alert",
    label: "Runway Alert",
    severity: "critical",
    source: "cash.runway < 6 months",
    description: "Less than 6 months of runway remaining.",
    autoTriage: true,
  },
  {
    id: "key-metric-miss",
    label: "Key Metric Miss",
    severity: "high",
    source: "metric.actual < metric.target * 0.7",
    description: "Key company metric significantly below target.",
    autoTriage: true,
  },
];
