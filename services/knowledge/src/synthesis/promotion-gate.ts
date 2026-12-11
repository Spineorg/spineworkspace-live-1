/**
 * @deprecated Orphaned promotion path. Do not use.
 *
 * The canonical Promotion Gate is `services/pipeline/src/memory-promoter.ts`.
 * Auto-approve into `approved` is prohibited by the canonical doctrine
 * (`packages/contracts/src/authority.ts` / `ARCHITECTURE_LOCK.md`).
 *
 * Retained only as historical reference. Delete after confirming no importers
 * outside `services/knowledge/src/synthesis/`.
 */

export interface PromotionResult {
  approved: boolean;
  approvedBy: string;
  reason: string;
  timestamp: string;
  decision: "auto_approved" | "hitl_required" | "rejected" | "deferred";
  approvedAt?: string;
}
