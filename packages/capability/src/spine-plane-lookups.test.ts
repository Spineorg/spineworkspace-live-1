import { describe, expect, it } from "vitest";
import { createCanonicalRegistry } from "./catalog";
import {
  D1SpineCacheLookup,
  type D1Like,
  type D1StatementLike,
} from "./d1-stores";
import { CapabilityRegistry, type ConnectionLookup } from "./registry";
import {
  resolveCapability,
  type ResolveCapabilityInput,
} from "./resolver";
import {
  BINDING_AUTHORIZATION,
  ManagedCapabilitySourceProvider,
  RegistrySpineCanonicalLookup,
  SpineCacheSourceProvider,
  SpineCanonicalSourceProvider,
} from "./source-providers";
import type { SemanticCapability } from "./contracts";

// ── D1 stubs for the spine_read_cache anchor (d1/021) ─────────────────────────

class AnchorStatement implements D1StatementLike {
  private bindings: unknown[] = [];
  constructor(private readonly rows: Record<string, unknown>[]) {}
  bind(...values: unknown[]): D1StatementLike {
    this.bindings = values;
    return this;
  }
  async first<T>(): Promise<T | null> {
    const [tenant_id, workspace_id, capability_id] = this.bindings as string[];
    const row = this.rows.find(
      (r) =>
        r.tenant_id === tenant_id &&
        r.workspace_id === workspace_id &&
        r.capability_id === capability_id
    );
    return (row as T) ?? null;
  }
  async all<T>(): Promise<{ results?: T[] }> {
    const [tenant_id, workspace_id] = this.bindings as string[];
    return {
      results: this.rows.filter(
        (r) => r.tenant_id === tenant_id && r.workspace_id === workspace_id
      ) as T[],
    };
  }
  async run() {
    return { success: true };
  }
}

class AnchorDb implements D1Like {
  constructor(private readonly rows: Record<string, unknown>[]) {}
  prepare(): D1StatementLike {
    return new AnchorStatement(this.rows);
  }
}

/** Simulates the edge database before migration 021 is applied. */
class MissingTableDb implements D1Like {
  prepare(): D1StatementLike {
    throw new Error("no such table: spine_read_cache");
  }
}

const baseQuery = {
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  capabilityId: "crm.account.read",
  input: { accountId: "acc_001" },
};

describe("RegistrySpineCanonicalLookup — durable registry is the declaration", () => {
  it("serves a read when the catalog registers a spine-canonical tool for it", async () => {
    const registry = createCanonicalRegistry();
    const lookup = new RegistrySpineCanonicalLookup(registry);
    const descriptor = await lookup.resolveRead(baseQuery);
    expect(descriptor).not.toBeNull();
    expect(descriptor?.handlerRef).toBe("spine:canonical:crm.account.read");
    expect(descriptor?.grantedScopes).toContain("spine:read");
  });

  it("returns null when the capability carries no spine-canonical tool (writes)", async () => {
    const registry = createCanonicalRegistry();
    const lookup = new RegistrySpineCanonicalLookup(registry);
    const descriptor = await lookup.resolveRead({
      ...baseQuery,
      capabilityId: "crm.account.update",
    });
    expect(descriptor).toBeNull();
  });

  it("returns null for a capability with only operational tools", async () => {
    const semantic: SemanticCapability = {
      id: "crm.account.read",
      domain: "crm",
      name: "Read account",
      description: "Read a customer account record",
      inputSchema: { type: "object" },
    };
    const registry = new CapabilityRegistry([semantic], []);
    const lookup = new RegistrySpineCanonicalLookup(registry);
    expect(await lookup.resolveRead(baseQuery)).toBeNull();
  });
});

describe("D1SpineCacheLookup — freshness anchor is explicit evidence", () => {
  const materialized = new Date(Date.now() - 5_000).toISOString();

  it("answers only the stamped (tenant, workspace, capability) anchor row", async () => {
    const db = new AnchorDb([
      {
        tenant_id: "tenant_001",
        workspace_id: "workspace_001",
        capability_id: "crm.account.read",
        materialized_at: materialized,
        complete: 1,
      },
      // Other tenant's anchor must not leak.
      {
        tenant_id: "tenant_other",
        workspace_id: "workspace_001",
        capability_id: "crm.account.read",
        materialized_at: materialized,
        complete: 1,
      },
    ]);
    const lookup = new D1SpineCacheLookup(db);
    const descriptor = await lookup.resolveRead(baseQuery);
    expect(descriptor).toMatchObject({
      handlerRef: "spine:cache:crm.account.read",
      asOf: materialized,
      complete: true,
    });
    const other = await lookup.resolveRead({ ...baseQuery, tenantId: "tenant_none" });
    expect(other).toBeNull();
  });

  it("returns null without a stamped anchor — cached rows alone prove nothing", async () => {
    const lookup = new D1SpineCacheLookup(new AnchorDb([]));
    expect(await lookup.resolveRead(baseQuery)).toBeNull();
  });

  it("returns null when the anchor table does not exist yet (pre-migration)", async () => {
    const lookup = new D1SpineCacheLookup(new MissingTableDb());
    expect(await lookup.resolveRead(baseQuery)).toBeNull();
  });
});

describe("canonical catalog — live resolution through the composed planes", () => {
  const registry = createCanonicalRegistry();
  const input: ResolveCapabilityInput = {
    tenantId: "tenant_001",
    workspaceId: "workspace_001",
    actor: {
      actorId: "actor_001",
      actorType: "human",
      tenantId: "tenant_001",
      workspaceId: "workspace_001",
      roles: ["sales_manager"],
      permissions: ["spine:read", "crm:read"],
    },
    intent: { capabilityId: "crm.account.read", input: { accountId: "acc_001" } },
    context: { correlationId: "corr_001", origin: "workbench" },
  };

  const noConnections: ConnectionLookup = {
    async listConnections() {
      return [];
    },
  };

  it("spine-canonical resolves from the catalog alone — no external binding", async () => {
    const result = await resolveCapability(
      {
        providers: [
          new SpineCanonicalSourceProvider(registry, new RegistrySpineCanonicalLookup(registry)),
          new ManagedCapabilitySourceProvider(registry, noConnections, () => "managed"),
        ],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );
    expect(result.resolved).not.toBe(false);
    expect(result).toMatchObject({
      source: "spine-canonical",
      terminalState: "resolved_spine_canonical",
      provider: "spine",
    });
    if (result.resolved !== false) {
      expect(result.resolved.toolCapability.sourceKind).toBe("spine-canonical");
      expect(result.resolved.toolCapability.route).toBe("spine_plane");
      expect(result.authority.binding.kind).toBe("spine_native");
      expect(result.execution.handlerRef).toBe("spine:canonical:crm.account.read");
    }
  });

  it("cache resolves behind canonical only when the anchor is fresh and complete", async () => {
    const fresh = new Date(Date.now() - 5_000).toISOString();
    const db = new AnchorDb([
      {
        tenant_id: "tenant_001",
        workspace_id: "workspace_001",
        capability_id: "crm.account.read",
        materialized_at: fresh,
        complete: 1,
      },
    ]);
    const providers = [
      new SpineCanonicalSourceProvider(registry, new RegistrySpineCanonicalLookup(registry)),
      new SpineCacheSourceProvider(registry, new D1SpineCacheLookup(db), {
        maxStalenessMs: 60_000,
      }),
    ];
    const canonicalFirst = await resolveCapability(
      { providers, authorizationChecker: BINDING_AUTHORIZATION },
      input
    );
    // Canonical outranks cache even when the anchor is fresh.
    expect(canonicalFirst).toMatchObject({ source: "spine-canonical" });

    // With canonical's lookup unable to serve, the fresh anchor carries the read.
    const cacheOnly = await resolveCapability(
      {
        providers: [
          new SpineCanonicalSourceProvider(registry, {
            async resolveRead() {
              return null;
            },
          }),
          new SpineCacheSourceProvider(registry, new D1SpineCacheLookup(db), {
            maxStalenessMs: 60_000,
          }),
        ],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );
    expect(cacheOnly.resolved).not.toBe(false);
    expect(cacheOnly).toMatchObject({
      source: "spine-cache",
      terminalState: "resolved_cache",
    });
  });

  it("a stale or partial anchor falls to activation_required, never fabricates", async () => {
    const stale = new Date(Date.now() - 3_600_000).toISOString();
    const db = new AnchorDb([
      {
        tenant_id: "tenant_001",
        workspace_id: "workspace_001",
        capability_id: "crm.account.read",
        materialized_at: stale,
        complete: 1,
      },
    ]);
    const result = await resolveCapability(
      {
        providers: [
          new SpineCacheSourceProvider(registry, new D1SpineCacheLookup(db), {
            maxStalenessMs: 60_000,
          }),
        ],
        authorizationChecker: BINDING_AUTHORIZATION,
      },
      input
    );
    expect(result).toMatchObject({
      resolved: false,
      terminalState: "activation_required",
    });
  });
});
