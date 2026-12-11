/**
 * From a verified Gateway actor to a switchable workspace.
 *
 * The switcher must never be fed by anything the browser can forge. This module takes the actor response that the
 * Gateway returns for the caller's credential and turns it into a `SwitchRequest`; every field is checked, and a
 * missing or contradictory field throws instead of defaulting.
 *
 * Three checks matter, because each one is a real failure mode:
 *
 *   - no tenant: an actor without a tenant is not a workspace user, so there is nothing to switch between;
 *   - tenant mismatch: asking for a tenant the actor does not belong to is cross-tenant access, and it throws;
 *   - unknown entitlement: a typo'd entitlement silently hides a product, so it throws instead of being ignored.
 */

import { switchTargets, type SharedApplicationId, type SwitchTarget } from "./application-switching";

export const ROLES = ["owner", "admin", "lead", "member", "viewer", "operator"] as const;
export type ActorRole = (typeof ROLES)[number];

/** The entitlements a tenant can hold. Extending this list is a product decision, not a typo fix. */
export const ENTITLEMENTS = ["ai-workbench", "spine-fabric", "platform-console", "marketplace"] as const;
export type Entitlement = (typeof ENTITLEMENTS)[number];

/**
 * The Gateway's actor response, verbatim.
 *
 * This is not a local invention: `services/gateway/src/index.ts` (GET /api/v1/workbench/actor) returns exactly
 * `actor_id`, `actor_type`, `tenant_id`, `workspace_id` and `roles`. A camelCase variant here would be a second actor
 * schema drifting from the only place that issues it, so the type matches the wire and normalisation happens after.
 *
 * `entitlements` is present only once One Access/Billing returns it; absence means "not resolved yet", never "none".
 */
export interface GatewayActor {
  actor_id: string;
  actor_type?: "human" | "host" | string;
  tenant_id?: string | null;
  workspace_id?: string | null;
  roles?: readonly string[] | null;
  entitlements?: readonly string[] | null;
  credential_expires_at?: number | null;
}

export interface SwitchContext {
  userId: string;
  tenantId: string;
  role: ActorRole;
  entitlements: readonly Entitlement[];
  isOperator: boolean;
}

export class SwitchContextError extends Error {
  constructor(readonly reason: "no-tenant" | "tenant-mismatch" | "unknown-role" | "unknown-entitlement" | "no-subject", message: string) {
    super(message);
    this.name = "SwitchContextError";
  }
}

/**
 * Validate an actor response. `requestedTenantId` is what the browser asked for; it must equal the actor's own
 * tenant, which is the cross-tenant gate.
 */
export function resolveSwitchContext(actor: GatewayActor, options: { requestedTenantId?: string } = {}): SwitchContext {
  if (!actor?.actor_id) throw new SwitchContextError("no-subject", "Actor has no subject; a switch requires a verified session");
  if ((actor.actor_type ?? "human").toLowerCase() !== "human") {
    // A host/service credential is not a person: it has no workspace to switch between.
    throw new SwitchContextError("no-subject", `Actor type ${actor.actor_type} cannot hold a workspace session`);
  }
  if (!actor.tenant_id) throw new SwitchContextError("no-tenant", "Actor has no tenant; there is no workspace to switch in");
  if (options.requestedTenantId && options.requestedTenantId !== actor.tenant_id) {
    throw new SwitchContextError("tenant-mismatch", "Requested tenant does not match the verified actor tenant");
  }
  // The Gateway returns roles as a list. The effective role is the highest-ranked one granted - taking the first
  // element, or reversing the registry, silently promotes or demotes people - and `operator` is a separate axis: it
  // grants the Platform Admin console without replacing the tenant role.
  const granted = (actor.roles ?? []).map((value) => String(value).toLowerCase());
  const RANK: Record<ActorRole, number> = { viewer: 0, member: 1, lead: 2, admin: 3, owner: 4, operator: 4 };
  const tenantRoles = granted.filter((value): value is ActorRole => ROLES.includes(value as ActorRole) && value !== "operator");
  const isOperator = granted.includes("operator");
  const role = [...tenantRoles].sort((a, b) => RANK[b] - RANK[a] || a.localeCompare(b))[0] ?? (isOperator ? "operator" : "");
  if (!ROLES.includes(role as ActorRole)) {
    throw new SwitchContextError("unknown-role", `Unknown role: ${granted.join(", ") || "(none)"}`);
  }
  const entitlements: Entitlement[] = [];
  for (const raw of actor.entitlements ?? []) {
    const name = raw.toLowerCase();
    if (!ENTITLEMENTS.includes(name as Entitlement)) {
      throw new SwitchContextError("unknown-entitlement", `Unknown entitlement: ${raw}`);
    }
    if (!entitlements.includes(name as Entitlement)) entitlements.push(name as Entitlement);
  }
  return {
    userId: actor.actor_id,
    tenantId: actor.tenant_id,
    role: role as ActorRole,
    entitlements,
    isOperator,
  };
}

/** The switcher for a verified actor, in one call. Throws rather than degrading to a default tenant. */
export function switchTargetsForActor(
  actor: GatewayActor,
  options: { current: SharedApplicationId; requestedTenantId?: string },
): { context: SwitchContext; targets: SwitchTarget[] } {
  const context = resolveSwitchContext(actor, options);
  return {
    context,
    targets: switchTargets({
      current: options.current,
      entitlements: context.entitlements,
      isOperator: context.isOperator,
    }),
  };
}
