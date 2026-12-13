import { readFileSync } from "node:fs";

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
};

type DecisionRegister = {
  version: string;
  description: string;
  decisions: ArchitectureDecision[];
};

export function getArchitectureDecisions(): DecisionRegister & { evidence: "repository_declared" } {
  const register = JSON.parse(
    readFileSync(new URL("../../../../config/architecture/decision-register.json", import.meta.url), "utf8"),
  ) as DecisionRegister;
  if (!Array.isArray(register.decisions) || register.decisions.length < 10) {
    throw new Error("architecture_decision_register_incomplete");
  }
  const ids = new Set<string>();
  for (const decision of register.decisions) {
    if (!decision.id || !decision.title || !decision.decision || !decision.date || !decision.status) {
      throw new Error("architecture_decision_invalid");
    }
    if (ids.has(decision.id)) throw new Error("architecture_decision_duplicate");
    ids.add(decision.id);
    if (!Array.isArray(decision.evidence) || decision.evidence.length === 0 || !Array.isArray(decision.invariants)) {
      throw new Error("architecture_decision_evidence_missing");
    }
  }
  return { ...register, evidence: "repository_declared" };
}
