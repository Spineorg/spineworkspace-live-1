/**
 * Work packages — the adaptive Work group as projection packages
 * (product topology, 2026-10-06).
 *
 *   Work = Base Work + domain package + role/department + industry
 *          + available connectors + tenant config + current Work context
 *
 * Domains are projections over the same shell, not separate products. A
 * package lists the Work items a domain contributes, each bound to a
 * projection-manifest view (`viewId`). Items without a built view are
 * `planned` and render inactive. Items that belong elsewhere in the topology
 * are listed in `RELOCATED_WORK_ITEMS` and never appear in a Work menu; their
 * old routes redirect to the new home.
 *
 * Composition is pure and deterministic (`composeWorkMenu`). Authorization is
 * NOT decided here: callers pass the views the projection resolver already
 * permitted for this principal (`permittedViewIds`). A domain package never
 * widens what One Access granted.
 */

import type { ShellItem, ShellItemStatus } from "./workbench-shell";
import { BASE_WORK_ITEMS } from "./workbench-shell";

export const WORK_PACKAGES_VERSION = "work-packages.v1";

export interface WorkPackageItem {
  id: string;
  label: string;
  /** Projection-manifest view id. Omitted ⇒ not built yet (`planned`). */
  viewId?: string;
  /** Restrict to these roles (any match). Omitted ⇒ every role the view permits. */
  roles?: readonly string[];
  /** Restrict to these departments (any match). */
  departments?: readonly string[];
  /** Needs at least one confirmed connector in one of these categories. */
  requiresConnectorCategories?: readonly string[];
}

export interface WorkPackage {
  id: string;
  title: string;
  /** Canonical projection id this package serves; null for Base. */
  domain: string | null;
  items: readonly WorkPackageItem[];
}

/** Base Work — every workspace, every domain, before any connector. */
export const BASE_WORK_PACKAGE: WorkPackage = {
  id: "base",
  title: "Base Work",
  domain: null,
  items: BASE_WORK_ITEMS.map((item) => ({ id: item.id, label: item.label })),
};

/** Account Success package (account-success.spineworkspace.com). */
export const ACCOUNT_SUCCESS_PACKAGE: WorkPackage = {
  id: "account-success",
  title: "Account Success",
  domain: "account-success",
  items: [
    { id: "cs-today", label: "CS Today", viewId: "cs-today" },
    { id: "customer-onboarding", label: "Customer Onboarding", viewId: "customer-onboarding" },
    { id: "csm-accounts-hub", label: "CSM Accounts Hub", viewId: "csm-accounts-hub" },
    { id: "cs-accounts", label: "CS Accounts", viewId: "cs-accounts-hub" },
    { id: "account-360", label: "Account 360", viewId: "account-360" },
    { id: "cs-account-detail", label: "CS Account Detail", viewId: "cs-account-detail" },
    { id: "account-master", label: "Account Master", viewId: "account-master" },
    { id: "account-health", label: "Account Health", viewId: "account-health" },
    { id: "at-risk", label: "At Risk", viewId: "at-risk" },
    { id: "account-team", label: "Account Team", viewId: "account-team" },
    { id: "cs-contacts", label: "CS Contacts", viewId: "cs-contacts" },
    { id: "cs-meetings", label: "CS Meetings", viewId: "cs-meetings" },
    { id: "engagement-log", label: "Engagement Log", viewId: "engagement-log" },
    { id: "cs-decision-log", label: "CS Decision Log" },
    { id: "success-plans", label: "Success Plans", viewId: "success-plans" },
    { id: "initiatives", label: "Initiatives", viewId: "initiatives" },
    { id: "strategic-objectives", label: "Strategic Objectives", viewId: "strategic-objectives" },
    { id: "stakeholder-outcomes", label: "Stakeholder Outcomes", viewId: "stakeholder-outcomes" },
    { id: "value-streams", label: "Value Streams", viewId: "value-streams" },
    { id: "risk-register", label: "Risk Register", viewId: "risk-register" },
    { id: "business-context", label: "Business Context", viewId: "business-context" },
    { id: "insights", label: "Insights", viewId: "insights" },
    // Work/Founder: company-level growth is a founder/owner lens, not a CSM item.
    { id: "company-growth", label: "Company Growth", viewId: "company-growth", roles: ["owner", "admin"] },
  ],
};

/** Sales package — skeleton (sales.spineworkspace.com). Unbuilt items are planned. */
export const SALES_PACKAGE: WorkPackage = {
  id: "sales",
  title: "Sales",
  domain: "sales",
  items: [
    { id: "sales-today", label: "Sales Today" },
    { id: "leads-and-qualification", label: "Leads & Qualification", viewId: "leads-and-qualification" },
    { id: "pipeline", label: "Pipeline", viewId: "pipeline", requiresConnectorCategories: ["crm"] },
    { id: "accounts", label: "Accounts", viewId: "accounts" },
    { id: "contacts", label: "Contacts", viewId: "contacts" },
    { id: "opportunities", label: "Opportunities", viewId: "opportunities", requiresConnectorCategories: ["crm"] },
    { id: "deals", label: "Deals", viewId: "deals", requiresConnectorCategories: ["crm"] },
    { id: "forecast", label: "Forecast", viewId: "forecast", requiresConnectorCategories: ["crm"] },
    { id: "meetings", label: "Meetings" },
    { id: "activities", label: "Activities", viewId: "activities" },
    { id: "territory", label: "Territory" },
    { id: "account-plans", label: "Account Plans" },
    { id: "stakeholders", label: "Stakeholders" },
    { id: "risks", label: "Risks" },
    { id: "business-context", label: "Business Context" },
  ],
};

export const WORK_PACKAGES: Readonly<Record<string, WorkPackage>> = {
  [ACCOUNT_SUCCESS_PACKAGE.id]: ACCOUNT_SUCCESS_PACKAGE,
  [SALES_PACKAGE.id]: SALES_PACKAGE,
};

/** Domain aliases that share a package (estate aliases). */
const PACKAGE_ALIASES: Readonly<Record<string, string>> = { cs: "account-success" };

export function getWorkPackage(domain: string | null | undefined): WorkPackage | null {
  if (!domain) return null;
  const key = domain.trim().toLowerCase();
  return WORK_PACKAGES[PACKAGE_ALIASES[key] ?? key] ?? null;
}

export type RelocationTarget =
  | { kind: "shell"; group: "my-work" | "platform"; itemId: string; href: string }
  | { kind: "domain"; domain: string; href: string }
  | { kind: "projection"; domain: string; viewId: string; href: string };

export interface RelocatedWorkItem {
  /** Manifest view id(s) that used to sit in a domain Work menu. */
  viewIds: readonly string[];
  label: string;
  to: RelocationTarget;
  note?: string;
}

/** Items that move out of domain Work menus. Old routes redirect to `to.href`. */
export const RELOCATED_WORK_ITEMS: readonly RelocatedWorkItem[] = [
  {
    viewIds: ["capabilities"],
    label: "Capabilities",
    to: { kind: "shell", group: "platform", itemId: "capability-manager", href: "/platform/capability-manager" },
  },
  {
    viewIds: ["platform-health"],
    label: "Platform Health",
    to: { kind: "shell", group: "platform", itemId: "observability", href: "/platform/observability" },
  },
  {
    viewIds: ["task-manager"],
    label: "Task Manager",
    to: { kind: "shell", group: "my-work", itemId: "tasks", href: "/workspace/tasks" },
  },
  {
    viewIds: ["tasks-cards"],
    label: "Tasks Cards",
    to: { kind: "shell", group: "my-work", itemId: "tasks", href: "/workspace/tasks?view=board" },
    note: "A view/template of Tasks (board/cards), not separate navigation",
  },
  {
    viewIds: ["people-team"],
    label: "People Team",
    to: { kind: "domain", domain: "humanresources", href: "/workspace/work/humanresources" },
  },
  {
    viewIds: ["product-client", "product-views"],
    label: "Product Client / Product Views",
    to: { kind: "domain", domain: "productengineering", href: "/workspace/work/productengineering" },
  },
  {
    viewIds: ["api-portfolio"],
    label: "API Portfolio",
    to: { kind: "domain", domain: "technical-account-success", href: "/workspace/work/technical-account-success/api-portfolio" },
    note: "Domain-dependent: Technical Account Success Work; Platform → Integration Manager otherwise",
  },
  {
    viewIds: ["intelligence-center"],
    label: "Intelligence Center",
    to: { kind: "projection", domain: "account-success", viewId: "insights", href: "/workspace/work/account-success/insights" },
    note: "AI/Insights projection, not generic navigation",
  },
];

/** Domains whose own Work keeps a relocated view (e.g. API Portfolio in TAS). */
const RELOCATION_HOME_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  "api-portfolio": ["technical-account-success"],
  // Platform Health is a first-class Accounts Intelligence view on the TAS
  // surface (founder instruction, 2026-10-22); it is not relocated there.
  "platform-health": ["technical-account-success"],
  "people-team": ["humanresources"],
  "product-client": ["productengineering"],
  "product-views": ["productengineering"],
};

/** Where a view moved to, when it no longer belongs in `domain`'s Work menu. */
export function relocationFor(domain: string | null | undefined, viewId: string): RelocatedWorkItem | null {
  const key = viewId.trim().toLowerCase();
  const homes = RELOCATION_HOME_DOMAINS[key];
  if (domain && homes?.includes(domain)) return null;
  return RELOCATED_WORK_ITEMS.find((item) => item.viewIds.includes(key)) ?? null;
}

export interface WorkTenantConfig {
  /** Package item ids (or view ids) the tenant hides from Work. */
  hiddenItemIds?: readonly string[];
}

export interface ComposeWorkMenuInput {
  /** Canonical projection id already authorized for this session (null ⇒ Base only). */
  domain: string | null;
  roleIds: readonly string[];
  departmentIds: readonly string[];
  /**
   * Manifest views the projection resolver permitted for this principal, in
   * manifest order. Package items whose view is not permitted are omitted —
   * composition never widens authority.
   */
  permittedViews: ReadonlyArray<{ id: string; label: string; path: string }>;
  /** Categories of the principal's confirmed connectors (One Access). Unknown ⇒ undefined. */
  connectorCategories?: readonly string[];
  tenantConfig?: WorkTenantConfig | null;
  /** Optional UI check: does the client have a component for this view? */
  isViewRendered?: (viewId: string) => boolean;
}

export type WorkMenuItemStatus = ShellItemStatus | "needs_connector";

export interface WorkMenuItem extends Omit<ShellItem, "status"> {
  status: WorkMenuItemStatus;
  source: "base" | "package" | "projection";
  viewId?: string;
}

export interface ResolvedWorkMenu {
  version: typeof WORK_PACKAGES_VERSION;
  domain: string | null;
  packages: string[];
  items: WorkMenuItem[];
}

function anyMatch(have: readonly string[], want: readonly string[] | undefined): boolean {
  if (!want || want.length === 0) return true;
  const set = new Set(have.map((value) => value.toLowerCase()));
  return want.some((value) => set.has(value.toLowerCase()));
}

/** Compose the Work group for one session: Base + domain package (or projection views) − relocated − hidden. */
export function composeWorkMenu(input: ComposeWorkMenuInput): ResolvedWorkMenu {
  const hidden = new Set((input.tenantConfig?.hiddenItemIds ?? []).map((id) => id.toLowerCase()));
  const domain = input.domain ? input.domain.trim().toLowerCase() : null;
  const items: WorkMenuItem[] = BASE_WORK_ITEMS.map((item) => ({ ...item, source: "base" as const }));
  const packages = [BASE_WORK_PACKAGE.id];
  const permitted = new Map(input.permittedViews.map((view) => [view.id, view]));
  const hrefFor = (path: string) => (domain ? `/workspace/work/${domain}/${path}` : `/workspace/work/${path}`);
  const rendered = (viewId: string) => (input.isViewRendered ? input.isViewRendered(viewId) : true);
  const pkg = getWorkPackage(domain);

  if (pkg && domain) {
    packages.push(pkg.id);
    for (const item of pkg.items) {
      if (hidden.has(item.id) || (item.viewId && hidden.has(item.viewId))) continue;
      if (!anyMatch(input.roleIds, item.roles)) continue;
      if (!anyMatch(input.departmentIds, item.departments)) continue;
      if (!item.viewId) {
        items.push({ id: item.id, label: item.label, href: hrefFor(item.id), status: "planned", source: "package" });
        continue;
      }
      const view = permitted.get(item.viewId);
      if (!view) continue; // not permitted for this principal (or context unmet) — never widened
      const connectorsOk =
        !item.requiresConnectorCategories ||
        input.connectorCategories === undefined ||
        anyMatch(input.connectorCategories, item.requiresConnectorCategories);
      items.push({
        id: item.id,
        label: item.label,
        href: hrefFor(view.path),
        status: !rendered(item.viewId) ? "planned" : connectorsOk ? "available" : "needs_connector",
        source: "package",
        viewId: item.viewId,
      });
    }
  } else if (domain) {
    // No package yet for this domain: the projection's permitted views, minus relocated items.
    for (const view of input.permittedViews) {
      if (hidden.has(view.id) || relocationFor(domain, view.id)) continue;
      if (!rendered(view.id)) continue;
      items.push({
        id: view.id,
        label: view.label,
        href: hrefFor(view.path),
        status: "available",
        source: "projection",
        viewId: view.id,
      });
    }
  }

  return { version: WORK_PACKAGES_VERSION, domain, packages, items };
}

/** Provider → connector category, for deriving `connectorCategories` from One Access connections. */
const PROVIDER_CATEGORIES: Readonly<Record<string, string>> = {
  salesforce: "crm",
  hubspot: "crm",
  pipedrive: "crm",
  "zoho-crm": "crm",
  "dynamics-365": "crm",
  attio: "crm",
  zendesk: "support",
  intercom: "support",
  freshdesk: "support",
  jira: "engineering",
  linear: "engineering",
  github: "engineering",
  gitlab: "engineering",
  stripe: "billing",
  chargebee: "billing",
  slack: "communication",
  "microsoft-teams": "communication",
  "google-mail": "communication",
  gmail: "communication",
  "google-calendar": "productivity",
  notion: "productivity",
  "google-drive": "productivity",
  asana: "project",
  monday: "project",
  bamboohr: "hr",
  workday: "hr",
  quickbooks: "finance",
  xero: "finance",
  gainsight: "crm",
};

export function connectorCategoriesFor(providerConfigKeys: readonly string[]): string[] {
  const out = new Set<string>();
  for (const key of providerConfigKeys) {
    const base = key.trim().toLowerCase();
    const hit = PROVIDER_CATEGORIES[base] ?? PROVIDER_CATEGORIES[base.replace(/[-_](sandbox|dev|test|prod)$/, "")];
    if (hit) out.add(hit);
  }
  return [...out].sort();
}
