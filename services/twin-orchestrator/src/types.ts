export interface Env {
  // Durable Objects
  TWIN_STATE: DurableObjectNamespace;

  // Service Bindings
  GATEWAY?: Fetcher;
  GOVERN?: Fetcher;
  INTELLIGENCE: Fetcher;
  MCP_CONNECTOR: Fetcher;
  PIPELINE: Fetcher;
  CONTINUITY: Fetcher;
  KNOWLEDGE?: Fetcher;
  SERVICE_SECRET?: string;
  GATEWAY_CONNECTOR_AUTH_SECRET?: string | { get(): Promise<string> };
  TWIN_SERVICE_PRINCIPAL_ID?: string;

  // Queues
  PROPOSAL_QUEUE: Queue;
  ACT_QUEUE: Queue;
  COORDINATION_QUEUE?: Queue;
  EXECUTION_QUEUE?: Queue;

  // KV Namespaces
  CACHE: KVNamespace;
  TWIN_KV?: KVNamespace;

  // Vectorize / AI Search for semantic search over memory/knowledge
  VECTORIZE_INDEX?: any;
  AI_SEARCH?: any;

  // D1 Database
  D1: D1Database;

  // AI Bindings
  AI?: Ai;
  AI_GATEWAY?: any;

  // Workflows
  MORNING_BRIEF?: any;
  SIGNAL_WORKFLOW?: any;
  ACT_WORKFLOW?: any;
}

export interface TwinContext {
  timestamp: string;
  assembled?: Record<string, unknown>;
  budgetedContext?: Record<string, unknown>;
  renderedInferenceContext?: string;
  memory: any;
  signals: any[];
  proposals: any[];
  spineChanges: any;
  operationsHealth: any;
  timeTriggers: any[];
  vectorSearch: any[];
  collaborationBrief?: Record<string, unknown>;
}

export interface Reasoning {
  observations: string[];
  risks: string[];
  suggestedActions: ProposedAction[];
  priority: "critical" | "high" | "normal" | "low";
}

export interface ProposedAction {
  id: string;
  type:
    | "memory_update"
    | "signal_review"
    | "objective_check"
    | "governance_action"
    | "act_dispatch";
  target: string;
  reasoning: string;
  impact: string;
  risk: string;
  requiresApproval: boolean;
  suggestedApprover: "founder" | "governance_bot" | "auto";
  workId?: string;
  goalId?: string;
  kpiId?: string;
  capabilityId?: string;
  accountId?: string;
  evidenceRefs?: string[];
  conflictRefs?: string[];
  handlingRecommendation?: string;
}

export interface Proposal {
  id: string;
  action: ProposedAction;
  status: "pending" | "approved" | "rejected" | "executing" | "completed" | "failed";
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
  governPlanId?: string;
  governVerdict?: "allow" | "require_approval" | "deny";
  authority?: "govern";
}

export interface TwinCheckpoint {
  lastObserveRun: string;
  pendingProposals: string[];
  lastMorningBrief: string;
  sessionId: string;
}
