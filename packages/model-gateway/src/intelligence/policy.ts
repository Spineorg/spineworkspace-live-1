import type {
  EvidenceAnchor,
  IntelligenceActor,
  Proposal,
  ProposalDisposition,
  TwinAnswer,
} from "./contract";

/**
 * Run policy: what an AI-bound run may do. The runtime never executes
 * anything. A model can only describe proposals; write proposals are queued for
 * human approval and destructive ones are rejected and recorded.
 */

const BLOCKED_PROFILES = new Set(["guest"]);

export type PolicyDecision =
  | { allowed: true }
  | { allowed: false; reason: "authorization_denied"; message: string };

export function authorizeRun(actor: IntelligenceActor): PolicyDecision {
  if (!actor.principalId || !actor.tenantId) {
    return {
      allowed: false,
      reason: "authorization_denied",
      message: "Run requires a verified principal and tenant.",
    };
  }
  if (BLOCKED_PROFILES.has(actor.profile)) {
    return {
      allowed: false,
      reason: "authorization_denied",
      message: `Profile "${actor.profile}" cannot run Twin intelligence.`,
    };
  }
  return { allowed: true };
}

const DESTRUCTIVE_CAPABILITY = /(delete|drop|remove|destroy|purge|revoke|truncate|wipe|terminate|cancel_subscription)/i;

export function dispositionFor(proposal: Proposal): ProposalDisposition {
  // The model's own `effect` label is never trusted to downgrade risk.
  if (proposal.effect === "destructive" || DESTRUCTIVE_CAPABILITY.test(proposal.capability)) {
    return {
      proposal: { ...proposal, effect: "destructive" },
      disposition: "rejected_destructive",
      note: "Destructive actions are never taken by an AI-bound run.",
    };
  }
  if (proposal.effect === "write") {
    return {
      proposal,
      disposition: "queued_for_approval",
      note: "Write proposals require governed human approval before any execution.",
    };
  }
  return {
    proposal,
    disposition: "read_only_suggestion",
    note: "Read-only suggestion; nothing was executed.",
  };
}

export type GroundingResult = { ok: true } | { ok: false; message: string };

const NUMBER_PATTERN = /\d[\d,]*(?:\.\d+)?/g;

function numbersIn(text: string): string[] {
  return (text.match(NUMBER_PATTERN) ?? []).map((n) => n.replace(/,/g, ""));
}

/**
 * Anti-hallucination guard. Every claim must cite supplied evidence, and any
 * number a claim states must appear in the evidence it cites.
 */
export function verifyGrounding(answer: TwinAnswer, anchors: EvidenceAnchor[]): GroundingResult {
  const byId = new Map(anchors.map((a) => [a.id, a]));

  if (answer.status === "answered" && answer.claims.length === 0) {
    return { ok: false, message: "An answered reply must contain at least one cited claim." };
  }

  for (const claim of answer.claims) {
    const cited: EvidenceAnchor[] = [];
    for (const id of claim.evidenceIds) {
      const anchor = byId.get(id);
      if (!anchor) {
        return { ok: false, message: `Claim cites unknown evidence "${id}".` };
      }
      cited.push(anchor);
    }
    const citedNumbers = new Set(cited.flatMap((a) => numbersIn(`${a.label} ${a.text}`)));
    for (const n of numbersIn(claim.text)) {
      if (!citedNumbers.has(n)) {
        return { ok: false, message: `Claim states "${n}" which is not in the evidence it cites.` };
      }
    }
  }
  return { ok: true };
}
