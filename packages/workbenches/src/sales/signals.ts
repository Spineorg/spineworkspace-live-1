import type { SignalDefinition } from "../types";

export const salesSignals: SignalDefinition[] = [
  {
    id: "stalled-deal",
    label: "Stalled Deal",
    severity: "high",
    source: "deal.daysSinceLastActivity > 7",
    description: "Deal has had no activity for more than 7 days.",
    autoTriage: true,
  },
  {
    id: "deal-ghosting",
    label: "Contact Ghosting",
    severity: "critical",
    source: "deal.daysSinceLastActivity > 14 AND deal.stage IN (proposal, negotiate)",
    description: "Late-stage deal with no contact response in 14+ days.",
    autoTriage: true,
  },
  {
    id: "closing-this-week",
    label: "Closing This Week",
    severity: "info",
    source: "deal.closeDate WITHIN 7 days AND deal.stage NOT IN (closed-won, closed-lost)",
    description: "Deal expected to close within the next 7 days.",
  },
  {
    id: "low-pipeline-coverage",
    label: "Low Pipeline Coverage",
    severity: "high",
    source: "pipeline.total < target.quota * 3",
    description: "Pipeline coverage below 3x quota threshold.",
    autoTriage: true,
  },
  {
    id: "high-value-deal-at-risk",
    label: "High-Value Deal at Risk",
    severity: "critical",
    source: "deal.amount > 100000 AND deal.probability < 30",
    description: "Large deal with low probability of closing.",
    autoTriage: true,
  },
  {
    id: "sequence-bounce-spike",
    label: "Sequence Bounce Spike",
    severity: "medium",
    source: "sequence.bounceRate > 5%",
    description: "Outbound sequence experiencing elevated bounce rate.",
  },
];
