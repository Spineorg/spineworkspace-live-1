import type { KPIDefinition } from "../types";

export const knowledgeManagementKPIs: KPIDefinition[] = [
  {
    id: "knowledge-coverage",
    label: "Knowledge Coverage",
    unit: "percentage",
    source: "topic.documented / topic.total",
    trendDirection: "up_is_good",
  },
  {
    id: "article-freshness",
    label: "Article Freshness",
    unit: "percentage",
    source: "article.updatedWithin90Days / article.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 70, critical: 50 },
  },
  {
    id: "search-success",
    label: "Search Success Rate",
    unit: "percentage",
    source: "search.successful / search.total",
    trendDirection: "up_is_good",
  },
];
