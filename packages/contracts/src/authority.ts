/**
 * Canonical Authority Doctrine — SpineWorkspace Platform
 *
 * This is the supreme architectural principle that governs all AI-human interaction,
 * all capability execution, all data promotion, and all system behavior.
 *
 * Version: 1.0.0
 * Status: CANONICAL — supersedes all other architectural rules
 */

export const CANONICAL_AUTHORITY_DOCTRINE = `
# Canonical Authority Doctrine

> **AI proposes. Human decides. The platform executes only after human approval.**

## Final Control Chain

\`\`\`text
AI / Twin / Co-worker
  → observes
  → gathers context
  → reasons
  → prepares
  → proposes

Human
  → reviews
  → decides
  → approves, rejects, modifies, or chooses another path

Governance
  → records authority and decision

Hermes / Orchestrator
  → executes only the approved instruction

Triage
  → receives the outcome
  → verifies and stages it

Human / governed verification
  → approves canonical promotion

Fortress Spine
  → stores the verified organizational truth
\`\`\`

## What AI Can Do Before Approval (Preparation & Orientation)

The Twin and other agents may:
- Read authorized context
- Gather information
- Search records and documents
- Classify incoming material
- Link related information
- Summarize
- Analyze
- Identify risks
- Create drafts
- Prepare plans
- Compare alternatives
- Simulate outcomes
- Recommend actions
- Request additional information
- Monitor already-approved work

These are preparation and orientation activities. They do not create final authority.

## What Always Requires Human Approval

Human approval is required before:
- Sending external communication
- Creating, changing, deleting, or archiving canonical records
- Promoting information into the Fortress Spine
- Promoting memory into institutional memory
- Changing permissions or security settings
- Invoking a consequential capability
- Modifying an external system
- Spending money or changing billing
- Deploying or rolling back software
- Committing contractual, financial, legal, or organizational decisions
- Assigning authority to another agent or system
- Closing an incident, workflow, or reconciliation as complete

\`\`\`text
Proposal ≠ approval
Execution started ≠ accepted outcome
Provider response ≠ verified truth
\`\`\`

## Triage Boundary

The Triage Hub can:
- Receive
- Validate
- Classify
- Redact
- Deduplicate
- Link
- Quarantine
- Stage information

It CANNOT independently decide that unverified material becomes organizational truth.

\`\`\`text
Incoming information
  → Triage staging
  → AI recommendation
  → Human review
  → Accept / reject / modify
  → Governed promotion
  → Fortress Spine
\`\`\`

So Triage decides **where a candidate should go for review**, not whether it becomes final truth by itself.

## Twin and Co-worker Boundary

\`\`\`text
Twin        = understands context
Co-worker   = performs preparation and bounded delegated work
Human       = owns decisions and authority
\`\`\`

The Co-worker can say:
> "I found the relevant information, prepared the update, and recommend this action."

It cannot say:
> "I approved my recommendation and executed it."

## Approval States (Explicit Lifecycle)

Every proposed action moves through an explicit lifecycle:

\`\`\`text
Draft
  → Proposed
  → Awaiting Human Review
  → Approved / Rejected / Modified / Deferred
  → Executing
  → Outcome Received
  → Verification Required
  → Verified
  → Reconciled
  → Closed
\`\`\`

The user must be able to see:
- What the AI proposes
- Why it proposes it
- Which records and evidence support it
- Which tools will be used
- What data will change
- What risk exists
- Whether the action is reversible
- What happened after execution

## Governing Architecture

\`\`\`text
External ecosystem
  → Triage Hub
  → Spine Access Plane
  → Twin / Co-worker
  → Proposal
  → Human decision
  → Governance
  → Capability Fabric
  → Hermes
  → Tool / Agent / Software
  → Outcome
  → Triage
  → Verification
  → Human-approved promotion
  → Fortress Spine
\`\`\`

## Canonical Product Principle

> **Nothing consequential is executed, promoted, or accepted as organizational truth solely because AI recommended it.**

## Strongest Product Language

> **AI does the heavy lifting. Humans retain the authority.**
> **Your Twin prepares the work. You decide what becomes real.**
> **Every agent can propose. Only a human can approve.**
`;

export type ApprovalState =
  | "draft"
  | "proposed"
  | "awaiting_human_review"
  | "approved"
  | "rejected"
  | "modified"
  | "deferred"
  | "executing"
  | "outcome_received"
  | "verification_required"
  | "verified"
  | "reconciled"
  | "closed";

export interface AuthorityDecision {
  decisionId: string;
  proposalId: string;
  decidedBy: string; // human user ID
  decision: "approved" | "rejected" | "modified" | "deferred";
  rationale?: string;
  modifiedProposal?: unknown;
  decidedAt: string;
  governanceRecordId?: string;
}

export interface ProposalLifecycle {
  proposalId: string;
  currentState: ApprovalState;
  createdAt: string;
  updatedAt: string;
  proposedBy: "twin" | "agent" | "human" | "system";
  supportingEvidence: string[];
  affectedRecords: string[];
  toolsToBeUsed: string[];
  riskAssessment: "low" | "medium" | "high" | "critical";
  reversible: boolean;
  executionResult?: unknown;
  verificationStatus?: "pending" | "verified" | "failed";
  verificationEvidence?: string[];
}
