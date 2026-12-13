import { readFileSync } from "node:fs";
import { repositoryEvidenceExists, type EvidenceValidation } from "./architecture-decisions";
import { repositoryPath } from "./repository-path";

export type FounderRequirement = {
  id: string;
  origin: { instruction: string; date: string; source: string; artifact: string };
  status: "active" | "superseded";
  supersededBy: string | null;
  linkedDecisions: string[];
  implementation: {
    candidates: { path: string; sourceTree: string; rationale: string }[];
    selected: string;
    rationale: string;
    missingFunctionality: string[];
  };
  bindings: { apiRoutes: string[]; uiPages: string[]; services: string[] };
  acceptanceTests: string[];
  runtimeEvidence: { declared: string[]; observed: string[]; pending: string[] };
  evidenceValidation?: EvidenceValidation[];
};

type RequirementRegister = {
  version: string;
  description: string;
  requirements: FounderRequirement[];
};

function validationPaths(requirement: FounderRequirement) {
  return [...new Set([
    requirement.origin.artifact,
    requirement.implementation.selected,
    ...requirement.implementation.candidates.map(candidate => candidate.path),
    ...requirement.bindings.uiPages,
    ...requirement.acceptanceTests,
    ...requirement.runtimeEvidence.declared,
  ])];
}

export function getRequirements(): RequirementRegister & { evidence: "repository_declared" } {
  const register = JSON.parse(
    readFileSync(repositoryPath("config/architecture/requirement-register.json"), "utf8"),
  ) as RequirementRegister;
  if (register.version !== "spine-requirements.v1" || !Array.isArray(register.requirements) || register.requirements.length === 0) {
    throw new Error("requirements_register_invalid");
  }
  const ids = new Set<string>();
  const checkedAt = new Date().toISOString();
  for (const requirement of register.requirements) {
    if (!requirement.id || !requirement.origin?.instruction || !requirement.origin.date || !requirement.origin.source || !requirement.origin.artifact) {
      throw new Error("requirement_origin_invalid");
    }
    if (ids.has(requirement.id)) throw new Error("requirement_duplicate");
    ids.add(requirement.id);
    if (!["active", "superseded"].includes(requirement.status)) throw new Error("requirement_status_invalid");
    if (!Array.isArray(requirement.linkedDecisions) || requirement.linkedDecisions.length === 0) {
      throw new Error("requirement_decision_link_missing");
    }
    if (!requirement.implementation?.selected || !requirement.implementation.rationale || !Array.isArray(requirement.implementation.candidates) || requirement.implementation.candidates.length === 0) {
      throw new Error("requirement_implementation_invalid");
    }
    requirement.evidenceValidation = validationPaths(requirement).map(path => ({ path, exists: repositoryEvidenceExists(path), checkedAt }));
  }
  return { ...register, evidence: "repository_declared" };
}

export function validateRequirements() {
  const register = getRequirements();
  const checkedAt = new Date().toISOString();
  return {
    checkedAt,
    valid: register.requirements.every(requirement => requirement.evidenceValidation?.every(item => item.exists)),
    requirements: register.requirements.map(requirement => ({ id: requirement.id, linkedDecisions: requirement.linkedDecisions, evidenceValidation: requirement.evidenceValidation ?? [] })),
  };
}
