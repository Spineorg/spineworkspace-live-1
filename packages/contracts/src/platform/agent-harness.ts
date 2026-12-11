/**
 * Spine Network — Agent Harness Contracts & Receipt Specifications
 *
 * Defines the unforgeable proof artifacts, receipts, and verification contracts
 * for the Agent Harness in the Spine Network Multi-Path Execution Model:
 * - OAuth Host-Binding Receipts (ChatGPT, Claude, Cursor)
 * - Capability Discovery Receipts (ratified 29 tools + candidate RAG tools)
 * - Action Receipts with cryptographic hash chaining (prevHash, responseHash)
 * - Policy Decision Receipts (Spine Govern)
 * - Provider Receipts (Host-mediated writes vs Spine-managed execution)
 * - Cross-Host Continuity Evidence (session linking without credential sharing)
 * - Negative Security Receipts (401 invalid token, 403 forbidden action)
 */

export type HarnessDecision = "allow" | "deny" | "escalate";

/**
 * Standard Action Receipt captured by the Spine Egress Proxy.
 * Chained to previous receipts via priorReceiptHash.
 */
export interface ActionReceipt {
  receiptId: string;
  agent: string;
  action: string;
  args: Record<string, unknown>;
  decision: HarnessDecision;
  policyId: string;
  policyVersion: string;
  destination?: string;
  responseHash: string;
  priorReceiptHash?: string;
  hash: string;
  timestamp: string;
  signature: string;
}

/**
 * Policy Decision Receipt recording an evaluation by Spine Govern.
 */
export interface PolicyDecisionReceipt {
  receiptId: string;
  traceId: string;
  policyId: string;
  policyVersion: string;
  decision: HarnessDecision;
  rulesMatched: readonly string[];
  timestamp: string;
  signature: string;
}

/**
 * Provider Receipt produced when an action executes against an external provider
 * (e.g. Salesforce, GitHub, Slack) via host-mediated or Spine-managed routes.
 */
export interface ProviderReceipt {
  receiptId: string;
  agent: string;
  tool: string;
  args: Record<string, unknown>;
  responseHash: string;
  decision: HarnessDecision;
  policyId: string;
  policyVersion: string;
  priorReceiptHash?: string;
  timestamp: string;
  signature: string;
  providerStatus?: number;
}

/**
 * Capability Discovery Receipt validating the MCP handshake tool surface.
 */
export interface DiscoveryReceipt {
  receiptId: string;
  hostBindingId: string;
  toolsList: readonly string[];
  toolCount: number;
  timestamp: string;
  signature: string;
}

/**
 * Host OAuth Binding Receipt recording successful PKCE S256 verification.
 */
export interface OAuthBindingReceipt {
  receiptId: string;
  traceId: string;
  hostBindingId: string;
  hostType: string;
  tenantId: string;
  subjectId: string;
  scopes: readonly string[];
  timestamp: string;
  signature: string;
}

/**
 * Continuity Evidence ledger linking cross-host handoffs (e.g. ChatGPT -> Claude).
 */
export interface HarnessContinuityEvidence {
  evidenceId: string;
  tenantId: string;
  workspaceId: string;
  originHostBindingId: string;
  destinationHostBindingId: string;
  workItemId: string;
  contextId: string;
  contextVersion: number;
  originTraceId: string;
  resumeTraceId: string;
  policyDecision: {
    action: string;
    decision: "allow" | "deny";
    policyVersion: string;
  };
  continuityState: "resumed" | "failed";
  verifiedAt: string;
  signature: string;
}

/**
 * RAG Ingestion Receipt for ACIE indexing.
 */
export interface RagIngestionReceipt {
  receiptId: string;
  documentId: string;
  contentHash: string;
  state: string;
  timestamp: string;
  signature: string;
}

/**
 * RAG Search Receipt for hybrid retrieval.
 */
export interface RagSearchReceipt {
  receiptId: string;
  query: string;
  hitsCount: number;
  hits: readonly { id: string; title: string; score: number }[];
  timestamp: string;
  signature: string;
}

/**
 * Security Error Receipt generated when unauthorized or malformed requests are blocked.
 */
export interface SecurityErrorReceipt {
  receiptId: string;
  traceId: string;
  errorType: "401" | "403" | "404" | "500";
  reason: string;
  attemptedAction: string;
  timestamp: string;
  signature: string;
}

/**
 * Individual test execution outcome within the Agent Harness.
 */
export interface HarnessTestResult {
  testName: string;
  hostInvolved: string;
  status: "PASS" | "FAIL";
  proofArtifact: Record<string, unknown>;
  evidenceHash: string;
  durationMs: number;
  error?: string;
}

/**
 * Comprehensive Agent Harness Execution Report and audit ledger.
 */
export interface AgentHarnessExecutionReport {
  harnessVersion: string;
  executedAt: string;
  tenantId: string;
  testsTotal: number;
  testsPassed: number;
  testsFailed: number;
  receiptChain: readonly ActionReceipt[];
  testResults: readonly HarnessTestResult[];
  chainDigest: string;
}
