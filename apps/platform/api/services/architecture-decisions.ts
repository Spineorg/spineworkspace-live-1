import { existsSync, readFileSync } from "node:fs";
import { repositoryPath } from "./repository-path";

export type EvidenceValidation = { path: string; exists: boolean; checkedAt: string };

export type ArchitectureDecision = {
  id: string;
  date: string;
  status: "accepted" | "superseded" | "proposed";
  supersededBy?: string;
  amendedBy?: string;
  title: string;
  decision: string;
  evidence: string[];
  invariants: string[];
  implementationStatus?: "declared" | "in_progress" | "verified" | "blocked";
  pendingEvidence?: string[];
  requirementIds?: string[];
  evidenceValidation?: EvidenceValidation[];
};

type DecisionRegister = {
  version: string;
  description: string;
  decisions: ArchitectureDecision[];
};

function evidenceExists(path: string) {
  if (!path || path.startsWith("/") || path.split(/[\\/]/).includes("..")) return false;
  return existsSync(repositoryPath(path));
}

export function validateDecisionEvidence(decision: ArchitectureDecision, checkedAt = new Date().toISOString()): EvidenceValidation[] {
  return decision.evidence.map(path => ({ path, exists: evidenceExists(path), checkedAt }));
}

export function getArchitectureDecisions(): DecisionRegister & { evidence: "repository_declared" } {
  const register = JSON.parse(
    readFileSync(repositoryPath("config/architecture/decision-register.json"), "utf8"),
  ) as DecisionRegister;
  if (!Array.isArray(register.decisions) || register.decisions.length < 10) {
    throw new Error("architecture_decision_register_incomplete");
  }
  const ids = new Set<string>();
  const implementationStates = ["declared", "in_progress", "verified", "blocked"];
  const checkedAt = new Date().toISOString();
  for (const decision of register.decisions) {
    if (!decision.id || !decision.title || !decision.decision || !decision.date || !decision.status) {
      throw new Error("architecture_decision_invalid");
    }
    if (ids.has(decision.id)) throw new Error("architecture_decision_duplicate");
    ids.add(decision.id);
    if (!Array.isArray(decision.evidence) || decision.evidence.length === 0 || !Array.isArray(decision.invariants)) {
      throw new Error("architecture_decision_evidence_missing");
    }
    if (decision.implementationStatus && !implementationStates.includes(decision.implementationStatus)) {
      throw new Error("architecture_decision_status_invalid");
    }
    if (decision.pendingEvidence && (!Array.isArray(decision.pendingEvidence) || decision.pendingEvidence.some(item => typeof item !== "string" || !item.trim()))) {
      throw new Error("architecture_decision_pending_evidence_invalid");
    }
    if (decision.implementationStatus === "in_progress" && !decision.pendingEvidence?.length) {
      throw new Error("architecture_decision_pending_evidence_missing");
    }
    if (decision.requirementIds && (!Array.isArray(decision.requirementIds) || decision.requirementIds.some(id => typeof id !== "string" || !id.trim()))) {
      throw new Error("architecture_decision_requirement_link_invalid");
    }
    decision.evidenceValidation = validateDecisionEvidence(decision, checkedAt);
  }
  return { ...register, evidence: "repository_declared" };
}

export function validateRegisterEvidence() {
  const register = getArchitectureDecisions();
  const checkedAt = new Date().toISOString();
  return {
    checkedAt,
    valid: register.decisions.every(decision => decision.evidenceValidation?.every(item => item.exists)),
    decisions: register.decisions.map(decision => ({ id: decision.id, evidenceValidation: decision.evidenceValidation ?? [] })),
  };
}

export function repositoryEvidenceExists(path: string) {
  return evidenceExists(path);
}
