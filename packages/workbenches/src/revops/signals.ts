import type { SignalDefinition } from "../types";

export const revopsSignals: SignalDefinition[] = [
  {
    id: "coverage-gap",
    label: "Coverage Gap",
    severity: "high",
    source: "pipeline.total < quota.target * 2.5",
    description: "Pipeline coverage below 2.5x quota.",
    autoTriage: true,
  },
  {
    id: "forecast-miss",
    label: "Forecast Miss Risk",
    severity: "critical",
    source: "forecast.commit < quota.target * 0.8",
    description: "Committed forecast below 80% of quota.",
    autoTriage: true,
  },
  {
    id: "territory-imbalance",
    label: "Territory Imbalance",
    severity: "medium",
    source: "territory.pipeline.stddev > territory.pipeline.mean * 0.5",
    description: "Significant pipeline imbalance across territories.",
  },
];
