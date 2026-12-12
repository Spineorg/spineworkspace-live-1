/**
 * Application switching across independently deployed applications.
 *
 * The seven shared applications are deployed once each; a domain Workbench links to them rather than embedding
 * fourteen copies. This module decides what a person may switch to, and what a switch is allowed to carry.
 *
 * Two rules are encoded here, both from ADR-2026-12-02-02:
 *
 *   1. A switcher entry exists only when the deployment exists AND the caller is entitled to it (or is an
 *      operator, for the operator-only console). A link that lands on a 403 or a 404 is worse than no link.
 *   2. A switch carries an opaque context reference, never raw identifiers. Tenant, workspace, account and entity
 *      ids are resolved by the Gateway from that reference; a URL parameter is not an authorization.
 *
 * This is a declaration module: it reads no session, calls no service, grants nothing.
 */

export type SharedApplicationId =
  | "human-workbench"
  | "agentic-home"
  | "spine-fabric"
  | "platform-console"
  | "one-auth"
  | "docs"
  | "admin";

export type Audience = "customer" | "public" | "operator";

export interface SharedApplication {
  id: SharedApplicationId;
  label: string;
  host: string;
  audience: Audience;
  /** Entitlement that must be present for a customer to see this entry. */
  entitlement?: string;
  /** Identity hops are not workspace destinations and never appear in the switcher. */
  switchable: boolean;
  /** Deployed once per product domain rather than once per estate; its host is the domain's host. */
  domainDeployed?: boolean;
}

/** The seven shared applications. Hosts are the deployment targets, not routing declarations. */
export const SHARED_APPLICATIONS: readonly SharedApplication[] = [
  { id: "human-workbench", label: "Human Workbench", host: "cs.spineworkspace.com", audience: "customer", switchable: true, domainDeployed: true },
  { id: "agentic-home", label: "AI Workbench", host: "ai.spineworkspace.com", audience: "customer", entitlement: "ai-workbench", switchable: true },
  { id: "spine-fabric", label: "Spine Fabric", host: "fabric.spineworkspace.com", audience: "customer", entitlement: "spine-fabric", switchable: true },
  { id: "platform-console", label: "Platform", host: "platform.spineworkspace.com", audience: "customer", entitlement: "platform-console", switchable: true },
  { id: "one-auth", label: "One Auth", host: "auth.spineworkspace.com", audience: "public", switchable: false },
  { id: "docs", label: "Documentation", host: "docs.spineworkspace.com", audience: "public", switchable: true },
  { id: "admin", label: "Platform Admin", host: "admin.spineworkspace.com", audience: "operator", switchable: true },
];

export interface SwitchRequest {
  /** Application the person is in now; it is listed but not linked. */
  current: SharedApplicationId;
  /** Granted entitlements for the verified tenant. Empty means only the current app and public destinations. */
  entitlements: readonly string[];
  isOperator?: boolean;
}

export interface SwitchTarget {
  id: SharedApplicationId;
  label: string;
  host: string;
  href: string | null;
  current: boolean;
  /** Why the entry is present but unlinked. */
  blockedBy?: "entitlement" | "operator" | "identity";
}

function permitted(app: SharedApplication, request: SwitchRequest): SwitchTarget["blockedBy"] {
  if (!app.switchable) return "identity";
  if (app.id === request.current) return undefined;
  if (app.audience === "operator" && !request.isOperator) return "operator";
  if (app.entitlement && !request.entitlements.includes(app.entitlement)) return "entitlement";
  return undefined;
}

/**
 * The switcher for one person in one domain product. Public destinations are always offered; a customer
 * application is offered only with its entitlement, and the operator console only to an operator.
 */
export function switchTargets(request: SwitchRequest): SwitchTarget[] {
  return SHARED_APPLICATIONS.filter((app) => app.switchable || app.id === request.current).map((app) => {
    const blockedBy = permitted(app, request);
    return {
      id: app.id,
      label: app.label,
      host: app.host,
      href: blockedBy ? null : `https://${app.host}/`,
      current: app.id === request.current,
      ...(blockedBy ? { blockedBy } : {}),
    };
  });
}

const REF = /^ctx_[A-Za-z0-9_-]{8,}$/;

/** A context reference is opaque, single-use and issued by the Gateway. Anything else is a forged context. */
export function assertContextRef(ref: string): string {
  if (!REF.test(ref)) throw new Error("Switch context must be an opaque Gateway-issued reference (ctx_...)");
  return ref;
}

const FORBIDDEN = ["tenantId", "tenant", "workspaceId", "workspace", "accountId", "account", "entityId", "userId", "orgId"];

/**
 * Build the URL for a switch. Only the opaque reference travels; raw identifiers are refused here rather than
 * silently dropped, because a caller that tries to pass them believes they are authorization.
 */
export function buildSwitchUrl(app: SharedApplicationId, context: { ref?: string } = {}): string {
  const target = SHARED_APPLICATIONS.find((entry) => entry.id === app);
  if (!target) throw new Error(`Unknown shared application: ${app}`);
  if (!target.switchable) throw new Error(`${target.label} is an identity hop, not a workspace destination`);
  for (const key of Object.keys(context)) {
    if (FORBIDDEN.includes(key)) throw new Error(`Switch context must not carry ${key}; resolve it from the reference`);
    if (key !== "ref") throw new Error(`Unknown switch parameter: ${key}`);
  }
  if (context.ref === undefined) return `https://${target.host}/`;
  return `https://${target.host}/?ref=${encodeURIComponent(assertContextRef(context.ref))}`;
}

/** Read a switch request from a URL. Context-bearing parameters are rejected, not ignored. */
export function parseSwitchQuery(search: string): { ref?: string } {
  const params = new URLSearchParams(search);
  for (const key of params.keys()) {
    if (FORBIDDEN.includes(key)) throw new Error(`Unapproved switch parameter: ${key}`);
    if (key !== "ref") throw new Error(`Unknown switch parameter: ${key}`);
  }
  const ref = params.get("ref");
  return ref ? { ref: assertContextRef(ref) } : {};
}

/** True when a domain host is a Human Workbench deployment rather than a shared application host. */
export function isDomainWorkbenchHost(host: string, domainHosts: readonly string[]): boolean {
  const bare = host.toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");
  return domainHosts.includes(bare) && !SHARED_APPLICATIONS.some((app) => !app.domainDeployed && app.host === bare);
}
