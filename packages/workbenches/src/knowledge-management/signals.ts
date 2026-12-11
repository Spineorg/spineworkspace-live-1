import type { SignalDefinition } from "../types";

export const knowledgeManagementSignals: SignalDefinition[] = [
  {
    id: "stale-content",
    label: "Stale Content",
    severity: "medium",
    source: "article.lastUpdated > 180 days AND article.status = published",
    description: "Published article not updated in 6+ months.",
  },
  {
    id: "search-failure",
    label: "Search Failure Spike",
    severity: "high",
    source: "search.failRate > 30%",
    description: "High rate of unsuccessful knowledge searches.",
    autoTriage: true,
  },
];
