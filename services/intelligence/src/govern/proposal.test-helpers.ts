import type { Proposal } from "@spineworkspace/types";

export const createTestProposal = (overrides: Partial<Proposal> = {}): Proposal => ({
  id: "proposal-001",
  tenant_id: "tenant-001",
  status: "pending_review",
  governance_level: "manual",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  originating_entity_id: "account-001",
  originating_entity_type: "account",
  originating_signal: {
    signal_id: "signal-001",
    signal_category: "churn_risk",
    signal_confidence: 0.9,
    signal_severity: "high",
    key_indicators: [{ name: "nps", value: 12, trend: "down" }],
    reasoning: "Account has low NPS and high churn probability.",
  },
  lineage_id: "lineage-001",
  action_type: "create_task",
  action_target: {
    entity_id: "task-001",
    entity_type: "task",
  },
  action_parameters: {
    priority: "high",
    due_date: "2026-06-15",
  },
  action_description:
    "Proactively send comprehensive onboarding guidelines, platform usage setup instructions, and best practice documentation email to the primary stakeholder to drive adoption.",
  confidence: 0.92,
  reasoning_summary:
    "High confidence signal derived from platform usage data indicating that the customer has reached their key milestone and is highly interested in further technical optimization and advanced setup configurations.",
  evidence_count: 5,
  ops_priority: "high",
  ops_surface: "queue",
  ...overrides,
});
