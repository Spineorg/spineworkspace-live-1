/**
 * The agent registry exists three times. They are separate D1 tables with
 * different shapes, and nothing reconciles them. This module records what each
 * one is so the console can name its sources instead of showing one total that
 * cannot be defended.
 *
 * Counting convention: none. Only `agent_type` in the pipeline registry is a
 * category column, and it is single-valued, so a multi-category agent cannot be
 * counted unambiguously there. The other two registries carry no category at
 * all. The console therefore shows no fleet total and no per-category total
 * until the owner decides which registry is authoritative and how an agent with
 * several categories is counted.
 */

export interface AgentRegistrySource {
  id: string;
  /** Where the table is created. Every claim here is checkable at this path. */
  provenance: string;
  store: "D1";
  categoryField: string;
  otherClassification: string;
  /** How the console can read this registry today. */
  consoleReadPath: string;
  note?: string;
}

export const AGENT_REGISTRY_SOURCES: readonly AgentRegistrySource[] = [
  {
    id: "spine-bootstrap",
    provenance: "sql-migrations/d1/001_initial_spine.sql",
    store: "D1",
    categoryField: "none",
    otherClassification: "capabilities (JSON), policies (JSON)",
    consoleReadPath: "none",
  },
  {
    id: "pipeline",
    provenance: "services/pipeline/migrations/0003_entity_spine.sql",
    store: "D1",
    categoryField: "agent_type (single-valued)",
    otherClassification: "capabilities, surfaces, skills (JSON)",
    consoleReadPath: "none",
    note: "Created without tenant scoping.",
  },
  {
    id: "mcp-connector",
    provenance:
      "services/mcp-connector/migrations/0003_agent_registry.sql; 0008_agent_registry_tenant_columns.sql",
    store: "D1",
    categoryField: "none",
    otherClassification: "runtime (cloudflare, hostinger, external, local), capabilities",
    consoleReadPath: "none",
    note: "0008 describes itself as a duplicate agent_registry schema (RCC-REPO-01 AC3).",
  },
];

export const AGENT_REGISTRY_COUNT_NOTE =
  "No fleet total is shown. The registries are duplicated and unreconciled, and the only category column is single-valued, so any total would disagree with a per-category breakdown. Which registry is authoritative, and how an agent with several categories is counted, is the owner's decision.";
