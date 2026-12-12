/** Work role is a presentation choice within verified membership permissions. */
export const WORK_ROLE_OPTIONS = [
  { role: "founder", label: "Founder / Executive", projectionId: "founderops", homeView: "company-overview" },
  { role: "sales-rep", label: "Sales Representative", projectionId: "sales", homeView: "dashboard" },
  { role: "sales-manager", label: "Sales Manager", projectionId: "sales", homeView: "dashboard" },
  { role: "revops", label: "Revenue Operations", projectionId: "revops", homeView: "dashboard" },
  // These domain-specific profiles require an existing membership grant.
  { role: "tam", label: "Technical Account Success", projectionId: "technical-account-success", homeView: "dashboard", requiresDomainGrant: true },
  { role: "content", label: "Content", projectionId: "content", homeView: "dashboard", requiresDomainGrant: true },
  { role: "service", label: "Services", projectionId: "service", homeView: "dashboard", requiresDomainGrant: true },
  { role: "ops", label: "Ops", projectionId: "ops", homeView: "dashboard", requiresDomainGrant: true },
  { role: "cs-manager", label: "Customer Success", projectionId: "account-success", homeView: "dashboard" },
  { role: "support", label: "Customer Support", projectionId: "support", homeView: "dashboard" },
  { role: "marketing", label: "Marketing & Growth", projectionId: "marketing", homeView: "dashboard" },
  { role: "finance", label: "Finance & Accounting", projectionId: "finance", homeView: "dashboard" },
  { role: "operations", label: "Business Operations", projectionId: "operations", homeView: "dashboard" },
  { role: "product", label: "Product Management", projectionId: "product", homeView: "dashboard" },
  { role: "engineering", label: "Engineering / DevOps", projectionId: "productengineering", homeView: "dashboard" },
  { role: "hr", label: "People / HR", projectionId: "humanresources", homeView: "dashboard" },
  { role: "legal", label: "Legal & Compliance", projectionId: "legal", homeView: "dashboard" },
  { role: "personal", label: "Personal Work", projectionId: "personal", homeView: "notes" },
] as const;

export type WorkRole = (typeof WORK_ROLE_OPTIONS)[number]["role"];

/** Responsibilities inside Account Success. They narrow the first projection; they do not grant authority. */
export const ACCOUNT_SUCCESS_RESPONSIBILITIES = [
  { id: "csm", label: "Customer Success Manager", workRole: "cs-manager", projectionId: "account-success" },
  { id: "cs_leader", label: "CS Leader", workRole: "cs-manager", projectionId: "account-success" },
  { id: "head_of_customer_success", label: "Head of Customer Success", workRole: "cs-manager", projectionId: "account-success" },
  { id: "executive_sponsor", label: "Executive Sponsor", workRole: "cs-manager", projectionId: "account-success" },
  { id: "renewal_manager", label: "Renewal Manager", workRole: "cs-manager", projectionId: "account-success" },
  { id: "cs_operations", label: "CS Operations", workRole: "cs-manager", projectionId: "account-success" },
  { id: "tam", label: "TAM", workRole: "tam", projectionId: "technical-account-success" },
  { id: "tam_leader", label: "TAM Leader", workRole: "tam", projectionId: "technical-account-success" },
] as const;

export type AccountSuccessResponsibilityId = (typeof ACCOUNT_SUCCESS_RESPONSIBILITIES)[number]["id"];

export const ROLE_PROJECTION_QUESTIONS = [
  "What can I see?",
  "What work belongs to me?",
  "What can I do?",
  "What requires approval?",
] as const;

export function accountSuccessResponsibility(value: unknown) {
  return typeof value === "string"
    ? ACCOUNT_SUCCESS_RESPONSIBILITIES.find((item) => item.id === value) ?? null
    : null;
}

export function isAccountSuccessProjection(projectionId: string): boolean {
  return projectionId === "account-success" || projectionId === "technical-account-success";
}

export interface WorkProfile {
  role: WorkRole;
  projectionId: string;
  industry?: string;
  organization?: string;
  responsibility?: AccountSuccessResponsibilityId;
}

export function workRoleOption(value: unknown) {
  return typeof value === "string" ? WORK_ROLE_OPTIONS.find((option) => option.role === value) ?? null : null;
}

export function workProfileFromMetadata(value: unknown): WorkProfile | null {
  let metadata = value;
  if (typeof metadata === "string") {
    try { metadata = JSON.parse(metadata); } catch { return null; }
  }
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const profile = (metadata as { work_profile?: unknown }).work_profile;
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
  const option = workRoleOption((profile as { role?: unknown }).role);
  // The projection is derived from the role registry, never from a posted id.
  if (!option) return null;
  const context = profile as { industry?: unknown; organization?: unknown; responsibility?: unknown };
  const responsibility = accountSuccessResponsibility(context.responsibility);
  return { role: option.role, projectionId: option.projectionId,
    ...(typeof context.industry === "string" && context.industry.trim() ? { industry: context.industry } : {}),
    ...(typeof context.organization === "string" && context.organization.trim() ? { organization: context.organization } : {}),
    ...(responsibility && responsibility.workRole === option.role ? { responsibility: responsibility.id } : {}),
  };
}

/** Org Spine lenses. Personal is a separate spine and stays out of this list. */
export const ORG_SPINE_DOMAINS: readonly { id: string; label: string; homeView: string }[] = [
  { id: "founderops", label: "Founder", homeView: "company-overview" },
  { id: "founder", label: "Founder", homeView: "company-overview" },
  { id: "account-success", label: "Customer Success", homeView: "dashboard" },
  { id: "sales", label: "Sales", homeView: "dashboard" },
  { id: "support", label: "Support", homeView: "dashboard" },
  { id: "service", label: "Services", homeView: "dashboard" },
  { id: "marketing", label: "Marketing", homeView: "dashboard" },
  { id: "content", label: "Content", homeView: "dashboard" },
  { id: "campaigns", label: "Campaigns", homeView: "dashboard" },
  { id: "operations", label: "Business Operations", homeView: "dashboard" },
  { id: "businessops", label: "Business Operations", homeView: "dashboard" },
  { id: "ops", label: "Operations", homeView: "dashboard" },
  { id: "productengineering", label: "Product & Engineering", homeView: "dashboard" },
  { id: "engineering", label: "Engineering", homeView: "dashboard" },
  { id: "product", label: "Product", homeView: "dashboard" },
  { id: "humanresources", label: "Human Resources", homeView: "dashboard" },
  { id: "finance", label: "Finance", homeView: "dashboard" },
  { id: "revops", label: "Revenue", homeView: "dashboard" },
  { id: "legal", label: "Legal", homeView: "dashboard" },
];

/** Domains this account may open, in catalog order. Personal is omitted. */
export function orgSpineNav(domainIds: readonly string[]): { id: string; label: string; href: string }[] {
  const granted = new Set(domainIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
  const used = new Set<string>();
  return ORG_SPINE_DOMAINS.flatMap((domain) => {
    if (!granted.has(domain.id) || used.has(domain.label)) return [];
    used.add(domain.label);
    return [{ id: domain.id, label: domain.label, href: `/workspace/work/${domain.id}/${domain.homeView}` }];
  });
}

export function workProfileHomePath(profile: WorkProfile): string {
  const option = workRoleOption(profile.role);
  if (option?.projectionId === "personal") return "/workspace/personal/notes";
  return option ? `/workspace/work/${option.projectionId}/${option.homeView}` : "/workspace/my-work";
}

/** Reject paths that a browser would normalize outside the requested workspace route. */
export function safeWorkspacePath(requested?: string | null): string | null {
  if (!requested || requested.includes("\\")) return null;
  const path = requested.split(/[?#]/, 1)[0];
  if (path !== "/workspace" && !path.startsWith("/workspace/")) return null;
  if (/%2f|%5c/i.test(path)) return null;
  try {
    const url = new URL(requested, "https://workspace-entry.invalid");
    return url.origin === "https://workspace-entry.invalid" && url.pathname === path ? requested : null;
  } catch { return null; }
}

/** Preserve workspace intent only when it belongs to the chosen work role or shared shell. */
export function workProfileEntryPath(profile: WorkProfile, requested?: string | null): string {
  const home = workProfileHomePath(profile);
  requested = safeWorkspacePath(requested);
  if (!requested) return home;
  const path = requested.split(/[?#]/, 1)[0];
  if (path.startsWith("/workspace/work/")) {
    const domain = path.split("/")[3];
    return domain === profile.projectionId || domain === "personal" ? requested : home;
  }
  return requested;
}
