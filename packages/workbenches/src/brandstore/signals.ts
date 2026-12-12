import type { SignalDefinition } from "../types";

export const brandstoreSignals: SignalDefinition[] = [
  {
    id: "outdated-asset",
    label: "Outdated Asset",
    severity: "medium",
    source: "asset.lastUpdated > 365 days AND asset.status = published",
    description: "Published brand asset not updated in 1+ year.",
  },
];
