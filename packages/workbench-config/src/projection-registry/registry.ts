import type { CanvasBlockDefinition, ProjectionId, ProjectionManifest, ViewManifest } from "./types";
import { HOST_TO_PROJECTION } from "./hosts";
import { workbookViewsForProjection, type WorkbookViewDefinition } from "../index";
import { completeProjectionManifest } from "./complete-manifest";
import { founder as founderBase } from "./work/founder";
import { founderops as founderopsBase } from "./work/founderops";
import { sales as salesBase } from "./work/sales";
import { accountSuccess as accountSuccessBase } from "./work/account-success";
import { technicalAccountSuccess as technicalAccountSuccessBase } from "./work/technical-account-success";
import { businessops as businessopsBase } from "./work/businessops";
import { finance as financeBase } from "./work/finance";
import { revops as revopsBase } from "./work/revops";
import { marketing as marketingBase } from "./work/marketing";
import { content as contentBase } from "./work/content";
import { service as serviceBase } from "./work/service";
import { product as productBase } from "./work/product";
import { productengineering as productengineeringBase } from "./work/productengineering";
import { personal as personalBase } from "./work/personal";
import { humanresources as humanresourcesBase } from "./work/humanresources";
import { legal as legalBase } from "./work/legal";
import { support as supportBase } from "./work/support";
import { ops as opsBase } from "./work/ops";
import { operations as operationsBase } from "./work/operations";
import { brandstore as brandstoreBase } from "./work/brandstore";
import { orgmemory as orgmemoryBase } from "./work/orgmemory";
import { businessIntelligence as businessIntelligenceBase } from "./work/business-intelligence";
import { bookOfRecords as bookOfRecordsBase } from "./work/book-of-records";
import { campaigns as campaignsBase } from "./work/campaigns";
import { knowledgeManagement as knowledgeManagementBase } from "./work/knowledge-management";

const founder = completeProjectionManifest(founderBase);
const founderops = completeProjectionManifest(founderopsBase);
const sales = completeProjectionManifest(salesBase);
const accountSuccess = completeProjectionManifest(accountSuccessBase);
const technicalAccountSuccess = completeProjectionManifest(technicalAccountSuccessBase);
const businessops = completeProjectionManifest(businessopsBase);
const operations = completeProjectionManifest(operationsBase);
const finance = completeProjectionManifest(financeBase);
const revops = completeProjectionManifest(revopsBase);
const marketing = completeProjectionManifest(marketingBase);
const content = completeProjectionManifest(contentBase);
const service = completeProjectionManifest(serviceBase);
const product = completeProjectionManifest(productBase);
const productengineering = completeProjectionManifest(productengineeringBase);
const personal = completeProjectionManifest(personalBase);
const humanresources = completeProjectionManifest(humanresourcesBase);
const legal = completeProjectionManifest(legalBase);
const support = completeProjectionManifest(supportBase);
const ops = completeProjectionManifest(opsBase);
const brandstore = completeProjectionManifest(brandstoreBase);
const orgmemory = completeProjectionManifest(orgmemoryBase);
const businessIntelligence = completeProjectionManifest(businessIntelligenceBase);
const bookOfRecords = completeProjectionManifest(bookOfRecordsBase);
const campaigns = completeProjectionManifest(campaignsBase);
const knowledgeManagement = completeProjectionManifest(knowledgeManagementBase);

const CANONICAL_PROJECTIONS: ProjectionManifest[] = [
  founder,
  sales,
  accountSuccess,
  technicalAccountSuccess,
  operations,
  finance,
  revops,
  marketing,
  content,
  service,
  productengineering,
  personal,
  humanresources,
  legal,
  support,
  ops,
  brandstore,
  orgmemory,
];

export const PROJECTION_REGISTRY: Partial<Record<ProjectionId, ProjectionManifest>> = {
  founder,
  founderops,
  sales,
  "account-success": accountSuccess,
  cs: accountSuccess,
  "technical-account-success": technicalAccountSuccess,
  operations,
  businessops,
  finance,
  revops,
  marketing,
  content,
  service,
  product,
  productengineering,
  engineering: productengineering,
  personal,
  humanresources,
  legal,
  support,
  ops,
  brandstore,
  orgmemory,
  "business-intelligence": businessIntelligence,
  "book-of-records": bookOfRecords,
  campaigns,
  "knowledge-management": knowledgeManagement,
};

export function getProjection(id: ProjectionId): ProjectionManifest {
  const manifest = PROJECTION_REGISTRY[id];
  if (!manifest) throw new Error(`Unknown projection: ${id}`);
  return manifest;
}

export function getProjectionOrNull(id: string): ProjectionManifest | null {
  return (PROJECTION_REGISTRY as Record<string, ProjectionManifest>)[id] ?? null;
}

export function getViewByPath(projectionId: ProjectionId, viewPath: string): ViewManifest | null {
  const manifest = PROJECTION_REGISTRY[projectionId];
  if (!manifest) return null;
  return manifest.views.find((v) => v.path === viewPath) ?? null;
}

export function getViewCanvasBlocks(
  projectionId: string,
  view: { id: string; path: string }
): CanvasBlockDefinition[] | undefined {
  const manifest = getProjectionOrNull(projectionId);
  return manifest?.views.find((candidate) => candidate.id === view.id || candidate.path === view.path)
    ?.canvas;
}

export function getAllProjectionIds(): ProjectionId[] {
  return CANONICAL_PROJECTIONS.map((p) => p.id);
}

/**
 * Resolve a route segment to a projectionId — the same namespace as
 * HOST_TO_PROJECTION (subdomain label == projectionId), plus every registered
 * manifest id so the path form accepts projections with no subdomain alias.
 * Used to parse /workspace/work/{projectionId}/{viewPath}.
 */
export function resolveProjectionLabel(segment: string): ProjectionId | null {
  const normalized = segment.toLowerCase();
  const mapped = HOST_TO_PROJECTION[normalized];
  if (mapped) return mapped;
  return getProjectionOrNull(normalized)?.id ?? null;
}

/** Home view path of a projection — its canonical bare-label landing view. */
export function projectionHomeViewPath(projectionId: ProjectionId): string {
  const manifest = getProjectionOrNull(projectionId);
  return manifest?.homeView ?? manifest?.views[0]?.path ?? "dashboard";
}

/**
 * Catalog reconciliation is deliberately separate from Gateway activation.
 * An Excel view may be declared here without a rendered component or
 * One Auth projection grant. Do not use this list as an authorization source.
 */
export interface WorkbookViewRegistryStatus {
  readonly catalogView: WorkbookViewDefinition;
  readonly manifestViewId: string | null;
  readonly status: "shared-shell" | "manifest-declared" | "catalog-only" | "blocked";
}

export function getWorkbookViewRegistryStatus(projectionId: string): WorkbookViewRegistryStatus[] {
  const registered = getProjectionOrNull(projectionId);
  return workbookViewsForProjection(projectionId).map((catalogView) => {
    if (catalogView.state === "shared")
      return { catalogView, manifestViewId: null, status: "shared-shell" };
    if (catalogView.classification === "blocked")
      return { catalogView, manifestViewId: null, status: "blocked" };
    const manifestView = registered?.views.find(
      (view) => view.path === catalogView.slug || view.label.toLowerCase() === catalogView.label.toLowerCase()
    );
    return {
      catalogView,
      manifestViewId: manifestView?.id ?? null,
      status: manifestView ? "manifest-declared" : "catalog-only",
    };
  });
}

export function getAllProjections(): ProjectionManifest[] {
  return CANONICAL_PROJECTIONS;
}

export {
  type CanvasBlockDefinition,
  type ProjectionId,
  type ProjectionManifest,
  type ViewManifest,
} from "./types";
export { resolveProjectionFromHost, isReservedHost, HOST_TO_PROJECTION } from "./hosts";
