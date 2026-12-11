/**
 * @spineworkspace/workbenches
 * Canonical domain workbenches export surface.
 * Map of domain subdomains (*.spineworkspace.com) to Workbench projection keys.
 */

export type {
  DomainManifest,
  ViewDefinition,
  EntityDefinition,
  KPIDefinition,
  SignalDefinition,
  CapabilityRef,
  TwinProfile,
  WorkflowDefinition,
  RoleBinding,
  DomainWorkbenchDefinition,
  DomainRegistry,
} from "./types";

export { salesWorkbench } from "./sales/index";
export { accountSuccessWorkbench } from "./account-success/index";
export { csWorkbench } from "./cs/index";
export { revopsWorkbench } from "./revops/index";
export { marketingWorkbench } from "./marketing/index";
export { campaignsWorkbench } from "./campaigns/index";
export { financeWorkbench } from "./finance/index";
export { operationsWorkbench } from "./operations/index";
export { founderWorkbench } from "./founder/index";
export { productWorkbench } from "./product/index";
export { engineeringWorkbench } from "./engineering/index";
export { supportWorkbench } from "./support/index";
export { technicalAccountSuccessWorkbench } from "./technical-account-success/index";
export { businessIntelligenceWorkbench } from "./business-intelligence/index";
export { knowledgeManagementWorkbench } from "./knowledge-management/index";
export { brandstoreWorkbench } from "./brandstore/index";
export { bookOfRecordsWorkbench } from "./book-of-records/index";
export { opsWorkbench } from "./ops/index";
export { peopleWorkbench } from "./people/index";
export { legalWorkbench } from "./legal/index";
export { platformAdministrationWorkbench } from "./platform-administration/index";

export const WORKBENCH_DOMAINS = [
  "founder",
  "sales",
  "account-success",
  "cs",
  "technical-account-success",
  "finance",
  "revops",
  "ops",
  "operations",
  "engineering",
  "product",
  "marketing",
  "business-intelligence",
  "campaigns",
  "knowledge-management",
  "support",
  "brandstore",
  "book-of-records",
  "people",
  "legal",
  "platform-administration",
] as const;

export type WorkbenchDomain = (typeof WORKBENCH_DOMAINS)[number];

export interface DomainWorkbenchSpec {
  domain: WorkbenchDomain;
  title: string;
  subdomain: string;
  marketingUrl: string;
  internal?: boolean;
}

export const DOMAIN_WORKBENCH_MAP: Record<WorkbenchDomain, DomainWorkbenchSpec> = {
  founder: {
    domain: "founder",
    title: "Founder Workbench",
    subdomain: "founder.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/customer-zero",
  },
  sales: {
    domain: "sales",
    title: "Sales Workbench",
    subdomain: "sales.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/revops",
  },
  "account-success": {
    domain: "account-success",
    title: "TAM Workbench",
    subdomain: "account-success.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/customer-success",
  },
  cs: {
    domain: "cs",
    title: "Customer Success Workbench",
    subdomain: "cs.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/customer-success",
  },
  "technical-account-success": {
    domain: "technical-account-success",
    title: "Technical Account Success Workbench",
    subdomain: "technical-account-success.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/customer-success",
  },
  finance: {
    domain: "finance",
    title: "Finance Workbench",
    subdomain: "finance.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/revops",
  },
  revops: {
    domain: "revops",
    title: "RevOps Workbench",
    subdomain: "revops.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/revops",
  },
  ops: {
    domain: "ops",
    title: "Ops Workbench",
    subdomain: "ops.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/operations",
  },
  operations: {
    domain: "operations",
    title: "Operations Workbench",
    subdomain: "operations.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/operations",
  },
  engineering: {
    domain: "engineering",
    title: "Engineering Workbench",
    subdomain: "engineering.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/product-engineering",
  },
  product: {
    domain: "product",
    title: "Product Workbench",
    subdomain: "product.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/product-engineering",
  },
  marketing: {
    domain: "marketing",
    title: "Marketing Workbench",
    subdomain: "marketing.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/revops",
  },
  "business-intelligence": {
    domain: "business-intelligence",
    title: "Business Intelligence Workbench",
    subdomain: "business-intelligence.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/business-ops",
  },
  campaigns: {
    domain: "campaigns",
    title: "Campaigns Workbench",
    subdomain: "campaigns.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/revops",
  },
  "knowledge-management": {
    domain: "knowledge-management",
    title: "Knowledge Management Workbench",
    subdomain: "knowledge-management.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/memory-and-knowledge",
  },
  support: {
    domain: "support",
    title: "Support Workbench",
    subdomain: "support.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/customer-support",
  },
  brandstore: {
    domain: "brandstore",
    title: "BrandStore Workbench",
    subdomain: "brandstore.spineworkspace.com",
    marketingUrl: "",
    internal: true,
  },
  "book-of-records": {
    domain: "book-of-records",
    title: "Org Memory Workbench",
    subdomain: "book-of-records.spineworkspace.com",
    marketingUrl: "",
    internal: true,
  },
  people: {
    domain: "people",
    title: "People & Talent Workbench",
    subdomain: "people.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/people-talent",
  },
  legal: {
    domain: "legal",
    title: "Legal & Compliance Workbench",
    subdomain: "legal.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/solutions/legal-compliance",
  },
  "platform-administration": {
    domain: "platform-administration",
    title: "Platform & Administration Workbench",
    subdomain: "admin-workbench.spineworkspace.com",
    marketingUrl: "https://www.spineworkspace.com/platform",
    internal: true,
  },
};

export const INFRASTRUCTURE_SUBDOMAINS = [
  "auth",
  "connector",
  "platform",
  "mcp",
  "marketplace",
  "admin",
] as const;
