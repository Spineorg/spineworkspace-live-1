/**
 * The agents the intelligence runtime registers. These are definitions the runtime publishes for
 * discovery; they are not live instances, runs or health.
 */
export const AGENT_GARDEN_REGISTRY = [
  {
    id: "orchestrator",
    name: "Agent Orchestrator",
    type: "system",
    description: "Analyzes tasks and routes them to specialized agents.",
    inputs: ["objective", "context"],
  },
  {
    id: "research",
    name: "Research Agent",
    type: "general",
    description: "Gathers information from knowledge base, CRM, and external sources.",
    inputs: ["objective"],
  },
  {
    id: "analyst",
    name: "Data Analyst Agent",
    type: "general",
    description:
      "Analyzes quantitative and qualitative data to identify patterns and calculate metrics.",
    inputs: ["objective", "context"],
  },
  {
    id: "writer",
    name: "Content Writer Agent",
    type: "general",
    description: "Creates professional emails, playbooks, and communications.",
    inputs: ["objective", "audience", "format"],
  },
  {
    id: "planner",
    name: "Strategic Planner Agent",
    type: "general",
    description: "Creates actionable step-by-step plans and workflows.",
    inputs: ["objective", "context"],
  },
  {
    id: "executor",
    name: "Execution Agent",
    type: "system",
    description: "Translates plans into API calls and CRM updates. Generates HITL proposals.",
    inputs: ["action"],
  },
  {
    id: "lead_qualification",
    name: "Lead Qualification Agent",
    type: "specialized",
    description: "Scores incoming leads, determines tier (HOT/WARM/COLD), and routes to CRM.",
    inputs: ["payload"],
  },
  {
    id: "csm_orchestrator",
    name: "CSM Orchestrator",
    type: "meta",
    description:
      "Aggregates health data to prioritize daily Customer Success workloads and identify revenue risks.",
    inputs: ["health_data"],
  },
];
