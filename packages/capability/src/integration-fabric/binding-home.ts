import type {
  ApprovedEnvironment,
  BindingAccountCustody,
  SingleHomeBindingHealth,
  SingleHomeConnectionBinding,
} from "./contracts";

export interface BindingQuery {
  readonly tenantId: string;
  readonly workspaceId?: string;
  readonly environment?: ApprovedEnvironment;
  readonly providerId?: string;
  readonly accountCustody?: BindingAccountCustody;
}

export interface RevokeBindingInput {
  readonly bindingId: string;
  readonly tenantId: string;
  readonly actorId: string;
  readonly reason: string;
  readonly now?: Date;
}

export interface BindingAccessCheck {
  readonly usable: boolean;
  readonly reason:
    | "ok"
    | "binding_missing"
    | "cross_tenant_denied"
    | "binding_revoked"
    | "binding_expired"
    | "binding_unhealthy";
  readonly binding?: SingleHomeConnectionBinding;
}

/**
 * Single authoritative home for ConnectionBindings (ADR-2026-12-18-02 D-02).
 *
 * Every authorization, proof gate, TenantMcpPool route, and revocation-gated
 * entity read checks this single authority — never a mirrored D1/KV copy.
 */
export interface ConnectionBindingHome {
  getBinding(bindingId: string): SingleHomeConnectionBinding | undefined;
  listBindings(query: BindingQuery): readonly SingleHomeConnectionBinding[];
  findCompatibleAuthorizedBinding(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly environment: ApprovedEnvironment;
    readonly providerId: string;
    readonly requiredScopes: readonly string[];
    readonly accountCustody?: BindingAccountCustody;
  }): {
    readonly binding?: SingleHomeConnectionBinding;
    readonly missingScopes: readonly string[];
  };
  checkBindingUsable(input: {
    readonly bindingId: string;
    readonly tenantId: string;
  }): BindingAccessCheck;
  upsertBinding(binding: SingleHomeConnectionBinding): SingleHomeConnectionBinding;
  updateHealth(input: {
    readonly bindingId: string;
    readonly tenantId: string;
    readonly health: SingleHomeBindingHealth;
    readonly now?: Date;
  }): SingleHomeConnectionBinding;
  revokeBinding(input: RevokeBindingInput): SingleHomeConnectionBinding;
}

export class InMemoryConnectionBindingHome implements ConnectionBindingHome {
  private readonly bindings = new Map<string, SingleHomeConnectionBinding>();

  getBinding(bindingId: string): SingleHomeConnectionBinding | undefined {
    const record = this.bindings.get(bindingId);
    return record ? cloneFrozenBinding(record) : undefined;
  }

  listBindings(query: BindingQuery): readonly SingleHomeConnectionBinding[] {
    const results: SingleHomeConnectionBinding[] = [];
    for (const binding of this.bindings.values()) {
      if (binding.tenantId !== query.tenantId) continue;
      if (query.workspaceId && binding.workspaceId !== query.workspaceId) continue;
      if (query.environment && binding.environment !== query.environment) continue;
      if (query.providerId && binding.providerId !== query.providerId) continue;
      if (query.accountCustody && binding.accountCustody !== query.accountCustody) continue;
      results.push(cloneFrozenBinding(binding));
    }
    return Object.freeze(results);
  }

  findCompatibleAuthorizedBinding(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly environment: ApprovedEnvironment;
    readonly providerId: string;
    readonly requiredScopes: readonly string[];
    readonly accountCustody?: BindingAccountCustody;
  }): {
    readonly binding?: SingleHomeConnectionBinding;
    readonly missingScopes: readonly string[];
  } {
    const candidates = this.listBindings({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      environment: input.environment,
      providerId: input.providerId,
      accountCustody: input.accountCustody ?? "spine_held",
    }).filter((b) => b.status === "active" && b.health === "healthy");

    if (candidates.length === 0) {
      return { missingScopes: Object.freeze([...input.requiredScopes]) };
    }

    // Prefer an active binding that satisfies all required scopes.
    for (const candidate of candidates) {
      const granted = new Set(candidate.grantedScopes);
      const missing = input.requiredScopes.filter((scope) => !granted.has(scope));
      if (missing.length === 0) {
        return { binding: candidate, missingScopes: Object.freeze([]) };
      }
    }

    // Otherwise report the smallest missing-scope delta against the best match.
    const best = candidates[0];
    const granted = new Set(best.grantedScopes);
    const missing = input.requiredScopes.filter((scope) => !granted.has(scope));
    return { binding: best, missingScopes: Object.freeze(missing) };
  }

  checkBindingUsable(input: {
    readonly bindingId: string;
    readonly tenantId: string;
  }): BindingAccessCheck {
    const binding = this.bindings.get(input.bindingId);
    if (!binding) {
      return { usable: false, reason: "binding_missing" };
    }
    if (binding.tenantId !== input.tenantId) {
      return { usable: false, reason: "cross_tenant_denied" };
    }
    if (binding.status === "revoked") {
      return { usable: false, reason: "binding_revoked", binding: cloneFrozenBinding(binding) };
    }
    if (binding.status === "expired") {
      return { usable: false, reason: "binding_expired", binding: cloneFrozenBinding(binding) };
    }
    if (binding.status !== "active" || binding.health !== "healthy") {
      return { usable: false, reason: "binding_unhealthy", binding: cloneFrozenBinding(binding) };
    }
    return { usable: true, reason: "ok", binding: cloneFrozenBinding(binding) };
  }

  upsertBinding(binding: SingleHomeConnectionBinding): SingleHomeConnectionBinding {
    const existing = this.bindings.get(binding.id);
    if (existing && existing.tenantId !== binding.tenantId) {
      throw new Error(
        `Cross-tenant binding collision for ${binding.id}: owned by ${existing.tenantId}, attempted by ${binding.tenantId}`
      );
    }
    const frozen = cloneFrozenBinding(binding);
    this.bindings.set(frozen.id, frozen);
    return frozen;
  }

  updateHealth(input: {
    readonly bindingId: string;
    readonly tenantId: string;
    readonly health: SingleHomeBindingHealth;
    readonly now?: Date;
  }): SingleHomeConnectionBinding {
    const existing = this.bindings.get(input.bindingId);
    if (!existing) {
      throw new Error(`Binding not found: ${input.bindingId}`);
    }
    if (existing.tenantId !== input.tenantId) {
      throw new Error(`Cross-tenant health update denied for binding ${input.bindingId}`);
    }
    const updated: SingleHomeConnectionBinding = cloneFrozenBinding({
      ...existing,
      health: input.health,
      updatedAt: (input.now ?? new Date()).toISOString(),
    });
    this.bindings.set(updated.id, updated);
    return updated;
  }

  revokeBinding(input: RevokeBindingInput): SingleHomeConnectionBinding {
    const existing = this.bindings.get(input.bindingId);
    if (!existing) {
      throw new Error(`Binding not found: ${input.bindingId}`);
    }
    if (existing.tenantId !== input.tenantId) {
      throw new Error(`Cross-tenant revocation denied for binding ${input.bindingId}`);
    }
    const at = (input.now ?? new Date()).toISOString();
    const revoked: SingleHomeConnectionBinding = cloneFrozenBinding({
      ...existing,
      status: "revoked",
      revokedAt: at,
      revokedBy: input.actorId,
      revokedReason: input.reason,
      updatedAt: at,
    });
    this.bindings.set(revoked.id, revoked);
    return revoked;
  }
}

function cloneFrozenBinding(binding: SingleHomeConnectionBinding): SingleHomeConnectionBinding {
  return Object.freeze({
    ...binding,
    grantedScopes: Object.freeze([...binding.grantedScopes]),
  });
}
