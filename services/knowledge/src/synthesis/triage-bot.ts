/**
 * @deprecated Stub triage module. Do not use as a boundary.
 *
 * This file still references retired CouchDB-backed conversation ingestion.
 * The live Triage responsibilities are owned by:
 *   - `services/knowledge/src/triage-bot.ts` for triage classification
 *   - `services/pipeline/src/memory-promoter.ts` for promotion governance
 *
 * Retained only because other synthesis files import its types. Prefer moving
 * those types into a live package and deleting this module.
 */

export type KnowledgeDomain =
  | "executive"
  | "product"
  | "engineering"
  | "design"
  | "ai-operations"
  | "business-operations"
  | "sales"
  | "marketing"
  | "customer-success"
  | "finance"
  | "research-and-continuity"
  | "infrastructure-and-security";

export interface Extraction {
  type: string;
  content: string;
  category: string;
  confidence: number;
  priority: "low" | "medium" | "high";
  sourceEvents: string[];
  entityRefs?: string[];
}

export interface TriageClassification {
  classificationId: string;
  sessionId: string;
  tenantId: string;
  suggestedDomain: KnowledgeDomain;
  reasoning: string;
  requiresHitl: boolean;
  extractions: Extraction[];
  createdAt: string;
  outcome: string;
  confidence: number;
}
