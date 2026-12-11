/**
 * Reviewed first-wave Excel view activations.
 *
 * Every entry below is a domain-specific, source-backed read projection.
 * Only explicitly enumerated source IDs may be composed into the live
 * projection registry. All other 223 proposed catalog candidates remain
 * catalog-only until their entity contract, runtime, and Gateway policy exist.
 *
 * These views render through DomainViewShell -> CanonicalOperationalView using
 * the authorized Spine Fabric entity payload. No fake metrics, seeded records,
 * provider-specific operations, or client-supplied tenant grants.
 */
import { WORKBOOK_DOMAIN_PROJECTIONS, workbookViewBySourceId } from "../index";
import type { ProjectionId, ViewKind, ViewManifest } from "./types";

interface RuntimeContract {
  readonly sourceId: string;
  readonly projectionId: ProjectionId;
  /** Canonical Spine entity type; never a provider API or object name. */
  readonly entity: string;
  readonly kind: ViewKind;
  readonly icon: string;
  readonly description: string;
}

export const WORKBOOK_RUNTIME_CONTRACTS: readonly RuntimeContract[] = [
  {
    sourceId: "PV-EXECUTIVE-003", projectionId: "founder",
    entity: "strategic_objective", kind: "table", icon: "Target",
    description: "Authorized company goals and OKRs with canonical objectives, ownership and continuity.",
  },
  {
    sourceId: "PV-SALES-001", projectionId: "sales",
    entity: "lead", kind: "table", icon: "UserCheck",
    description: "Qualification-ready lead records and their Spine source evidence; no CRM dependency.",
  },
  {
    sourceId: "PV-REVOPS-014", projectionId: "revops",
    entity: "handoff", kind: "board", icon: "ArrowLeftRight",
    description: "Revenue handoffs projected from canonical owner and handoff state.",
  },
  {
    sourceId: "PV-CUSTOMER_SUCCESS-001", projectionId: "account-success",
    entity: "success_plan", kind: "board", icon: "Rocket",
    description: "Customer onboarding milestones and accountable success plans from Spine.",
  },
  {
    sourceId: "PV-SUPPORT-003", projectionId: "support",
    entity: "ticket", kind: "table", icon: "Ticket",
    description: "Canonical support cases, assigned ownership, severity and linked evidence.",
  },
  {
    sourceId: "PV-MARKETING-005", projectionId: "marketing",
    entity: "lead", kind: "table", icon: "Gauge",
    description: "Authorized marketing leads and recorded qualification scores where present.",
  },
  {
    sourceId: "PV-FINANCE-004", projectionId: "finance",
    entity: "invoice", kind: "table", icon: "ReceiptText",
    description: "Accounts receivable from canonical invoice state and source lineage.",
  },
  {
    sourceId: "PV-OPERATIONS-006", projectionId: "operations",
    entity: "resource", kind: "table", icon: "UsersRound",
    description: "Capacity planning grounded in authorized operational resource records.",
  },
  {
    sourceId: "PV-ENGINEERING-003", projectionId: "productengineering",
    entity: "bug", kind: "board", icon: "ListTodo",
    description: "Technical debt and tracked engineering work, with ownership and change history.",
  },
  {
    sourceId: "PV-PEOPLE-002", projectionId: "humanresources",
    entity: "employee", kind: "table", icon: "Users",
    description: "Restricted people directory using existing role- and field-authorized employee records.",
  },
  {
    sourceId: "PV-LEGAL-003", projectionId: "legal",
    entity: "contract", kind: "table", icon: "FileText",
    description: "Contract repository projected from authorized legal contract records.",
  },
] as const;

export function workbookRuntimeViewsForProjection(projectionId: string): ViewManifest[] {
  return WORKBOOK_RUNTIME_CONTRACTS.filter((contract) => contract.projectionId === projectionId)
    .map((contract) => {
      const workbook = workbookViewBySourceId(contract.sourceId);
      if (!workbook || workbook.state !== "proposed" || workbook.classification === "blocked" ||
          WORKBOOK_DOMAIN_PROJECTIONS[workbook.domainId] !== contract.projectionId) {
        throw new Error(`Unreviewed or blocked workbook activation: ${contract.sourceId}`);
      }
      return {
        id: workbook.slug,
        label: workbook.label,
        path: workbook.slug,
        icon: contract.icon,
        kind: contract.kind,
        entity: contract.entity,
        group: "Work",
        description: contract.description,
        workbookSourceId: contract.sourceId,
        source: {
          donorId: "spineworkspace-live",
          repo: "SpineInnovTech/spineworkspace-live",
          sourcePath: "tools/workbench-integration/catalog.json",
          sourceView: contract.sourceId,
          mode: "derived",
        },
      };
    });
}

export function hasWorkbookRuntimeView(projectionId: string, viewId: string): boolean {
  return WORKBOOK_RUNTIME_CONTRACTS.some((contract) => {
    if (contract.projectionId !== projectionId) return false;
    const view = workbookViewBySourceId(contract.sourceId);
    return view?.slug === viewId;
  });
}
