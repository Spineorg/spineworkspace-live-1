/**
 * Canonical agent registry published by the intelligence runtime.
 *
 * These are the agent definitions the runtime registers (id, name, type, description, inputs);
 * they are not live agent instances, runs or health. Runtime state stays with the Agent Runtime
 * and execution records.
 */
export const AGENT_REGISTRY_VERSION = "agent-registry.v1" as const;

export interface AgentRegistryEntry {
  id: string;
  name: string;
  type: string;
  description: string;
  inputs: string[];
}

export interface AgentRegistryEvidence {
  version: typeof AGENT_REGISTRY_VERSION;
  observedAt: string;
  agents: AgentRegistryEntry[];
}

const bounded = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

export function parseAgentRegistry(value: unknown): AgentRegistryEvidence | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== AGENT_REGISTRY_VERSION) return null;
  if (!bounded(record.observedAt, 40) || !Number.isFinite(Date.parse(record.observedAt))) return null;
  if (!Array.isArray(record.agents) || record.agents.length === 0 || record.agents.length > 64) return null;
  const agents: AgentRegistryEntry[] = [];
  const ids = new Set<string>();
  for (const raw of record.agents) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const entry = raw as Record<string, unknown>;
    if (!bounded(entry.id, 64) || !/^[a-z0-9][a-z0-9_-]*$/i.test(entry.id) || ids.has(entry.id)) return null;
    if (!bounded(entry.name, 240) || !bounded(entry.type, 40) || !bounded(entry.description, 500)) return null;
    const inputs = Array.isArray(entry.inputs)
      ? entry.inputs.filter((input): input is string => bounded(input, 80))
      : [];
    if (!Array.isArray(entry.inputs) || inputs.length !== entry.inputs.length || inputs.length > 16) return null;
    ids.add(entry.id);
    agents.push({ id: entry.id, name: entry.name, type: entry.type, description: entry.description, inputs });
  }
  return { version: AGENT_REGISTRY_VERSION, observedAt: record.observedAt, agents };
}
