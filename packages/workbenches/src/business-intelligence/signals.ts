import type { SignalDefinition } from "../types";

export const businessIntelligenceSignals: SignalDefinition[] = [
  {
    id: "data-stale",
    label: "Data Stale",
    severity: "high",
    source: "data-source.lastSync > 24 hours",
    description: "Data source has not synced in 24+ hours.",
    autoTriage: true,
  },
  {
    id: "quality-degradation",
    label: "Quality Degradation",
    severity: "medium",
    source: "data.quality.score < 90",
    description: "Data quality score below threshold.",
  },
];
