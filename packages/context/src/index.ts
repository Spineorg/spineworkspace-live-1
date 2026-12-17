/**
 * @spineworkspace/context
 * Canonical context contracts — Business Context and Continuity.
 * Spine Fabric holds context sequences (why/when/evolved), not raw tool dumps.
 * LLMs reason over ActiveContextBundle (Gateway-assembled, evidence-bound) — never direct DB.
 * Twin is proactive via Spine memory; MCP Pool + Spine MCP + ADK orchestrator enable
 * tool-to-tool and agent-to-agent continuity via Spine as connecting layer.
 * See context-contracts/active-context.ts for ActiveContextBundle contract.
 */

export interface ContextFrame {
  tenantId: string;
  workspaceId: string;
  roleId: string;
  domain: string;
  entityId?: string;
  timestamp: string;
}

// Re-export canonical bundle for convenience
export type { ActiveContextBundle } from "@spineworkspace/context-contracts";

// Retrieval quality: entity mappings, lineage, coverage, freshness, field and
// metric availability, and open source conflicts for a retrieved bundle.
export {
  evaluateContextQuality,
  type ContextQualityState,
  type ContextMappingState,
  type ContextEntityQualityInput,
  type ContextMetricQualityInput,
  type ContextQualityInput,
  type ContextEntityQuality,
  type ContextCoverage,
  type ContextMetricQuality,
  type ContextQualityReport,
} from "./context-quality";
