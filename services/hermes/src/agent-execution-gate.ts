/**
 * Agent dispatch gate. Human-approved commands that do not name an agent
 * keep the existing Governance path. An agent actor, or any command that
 * carries a Spine Agent contract, is refused unless that contract is active
 * for this tenant, this agent, and this capability.
 */

import { evaluateAgentContract, type AgentContractDenial } from "@spineworkspace/types/agent-contract";

export function agentExecutionDecision(command: {
  actorType?: "human" | "agent" | "system";
  actorId: string;
  tenantId: string;
  capabilityId: string;
  agentContract?: unknown;
}): { ok: true } | { ok: false; reason: AgentContractDenial } {
  if (command.actorType !== "agent" && command.agentContract === undefined) {
    return { ok: true };
  }
  const decision = evaluateAgentContract({
    contract: command.agentContract,
    tenantId: command.tenantId,
    agentId: command.actorId,
    capabilityId: command.capabilityId,
  });
  if (!decision.allowed) return { ok: false, reason: decision.reason };
  return { ok: true };
}
