import { describe, expect, it } from "vitest";

import {
  adaptProjectionManifest,
  adaptRegistryProjection,
  createExplicitProjectionPolicyOverlay,
  matchesTrustedDepartment,
  parseProjectionAuthorityGrant,
  resolveAuthenticatedProjectionContext,
  routeProjectionRequest,
  type AuthenticatedProjectionContext,
  type ProjectionPolicyOverlay,
} from "./projections";
import { EXPLICIT_VIEW_POLICY_REFERENCES, EXPLICIT_WORKBOOK_VIEW_POLICY_REFERENCES } from "./projection-view-policy";
import { WORKBOOK_RUNTIME_CONTRACTS, workbookRuntimeViewsForProjection } from "@spineworkspace/workbench-config/projection-registry/workbook-runtime-views";
import { internalOnlyProjectionIds } from "@spineworkspace/workbench-config";
import type { Env } from "./index";
import {
  HOST_TO_PROJECTION,
  PROJECTION_REGISTRY,
  getProjection,
} from "@spineworkspace/workbench-config/projection-registry/registry";

const trusted: AuthenticatedProjectionContext = {
  tenantId: "tenant-real",
  workspaceId: "workspace-real",
  principalId: "principal-real",
  hostname: "sales.spineworkspace.com",
  roleIds: ["sales"],
  departmentIds: ["sales"],
  industryId: null,
  policySnapshotId: "policy-real",
  permissions: [
    "common:read",
    "work:read",
    "context:read",
    "platform:integrations:read",
    "twin:ask",
  ],
  entitlements: ["sales-workbench"],
  effectiveCapabilities: ["sales.*", "analytics.pipeline-velocity", "twin.ask"],
  fieldPolicy: { allowedFieldIds: ["*"], deniedFieldIds: [] },
  contextLimits: {
    maxEntities: 100,
    maxRelationships: 500,
    relationshipDepth: 2,
    maxFields: 50,
    maxContextBytes: 131_072,
  },
  interaction: {
    materialSignal: false,
    pendingProposalId: null,
    canApprovePendingProposal: false,
  },
  executableBindings: [],
};

const env = {} as Env;
/** Internal-only domains (brandstore, orgmemory) resolve only for configured internal-company tenants. */
const INTERNAL_ONLY = new Set(internalOnlyProjectionIds());
function envFor(projectionId: string, base: Env = env): Env {
  return INTERNAL_ONLY.has(projectionId)
    ? ({ ...base, INTERNAL_COMPANY_TENANT_IDS: "tenant-real" } as Env)
    : base;
}

function spineReadTracker(): { env: Env; reads: () => number } {
  let count = 0;
  const empty = { results: [] as unknown[] };
  return {
    env: {
      DB: {
        prepare() {
          count += 1;
          return {
            all: async () => empty,
            first: async () => null,
            bind() {
              return { all: async () => empty, first: async () => null };
            },
          };
        },
      },
    } as unknown as Env,
    reads: () => count,
  };
}

describe("Gateway projection profile boundary", () => {
  it.each(Object.entries(HOST_TO_PROJECTION))(
    "adapts the real %s host registry and policy overlay",
    async (subdomain, projectionId) => {
      const manifest = getProjection(projectionId);
      const view = manifest.views[0];
      const response = await routeProjectionRequest(
        new Request(
          `https://gateway.spineworkspace.com/api/v1/projections/profile?view=${view.path}`
        ),
        envFor(projectionId),
        {
          ...trusted,
          hostname: `${subdomain}.spineworkspace.com`,
          roleIds: manifest.roleRules.length ? [...manifest.roleRules] : [projectionId],
          departmentIds: [projectionId],
          entitlements: [`${projectionId}-workbench`],
          effectiveCapabilities: ["*"],
        }
      );
      const payload = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(200);
      expect(payload.profile).toMatchObject({ status: "configured", projectionId });
    }
  );

  it("builds the profile from authenticated context and ignores browser authority overrides", async () => {
    const url = new URL("https://gateway.spineworkspace.com/api/v1/projections/profile");
    url.searchParams.set("view", "pipeline");
    url.searchParams.set("tenantId", "tenant-attacker");
    url.searchParams.set("workspaceId", "workspace-attacker");
    url.searchParams.set("principalId", "principal-attacker");
    url.searchParams.set("hostname", "founder.spineworkspace.com");
    url.searchParams.set("roleIds", "founder,owner");
    url.searchParams.set("departmentIds", "founder");
    url.searchParams.set("industryId", "attacker");
    url.searchParams.set("policySnapshotId", "policy-attacker");
    url.searchParams.set("permissions", "*");
    url.searchParams.set("entitlements", "*");
    url.searchParams.set("effectiveCapabilities", "billing.admin");

    const response = await routeProjectionRequest(new Request(url), env, trusted);
    const payload = (await response.json()) as Record<string, any>;

    expect(response.status).toBe(200);
    expect(payload.profile).toMatchObject({
      status: "configured",
      projectionId: "sales",
      dimensions: {
        tenantId: "tenant-real",
        workspaceId: "workspace-real",
        principalId: "principal-real",
        hostname: "sales.spineworkspace.com",
        roleIds: ["sales"],
        departmentIds: ["sales"],
        industryId: null,
        policySnapshotId: "policy-real",
      },
      selectedView: { path: "pipeline" },
    });
    expect(payload.profile.capabilities).not.toContain("billing.admin");
    expect(
      payload.profile.navigation.platform.every((item: any) =>
        item.href.startsWith("/platform/")
      )
    ).toBe(true);
  });

  it("takes active entity/work selection only from authenticated server context", async () => {
    const url = new URL("https://gateway.spineworkspace.com/api/v1/projections/profile");
    url.searchParams.set("view", "pipeline");
    url.searchParams.set("activeEntityId", "entity-attacker");
    url.searchParams.set("activeWorkId", "work-attacker");

    const response = await routeProjectionRequest(new Request(url), env, trusted);
    const payload = (await response.json()) as Record<string, any>;

    expect(payload.profile.dimensions.activeEntityId).toBeNull();
    expect(payload.profile.dimensions.activeWorkId).toBeNull();
  });

  it("requires an authenticated projection context instead of trusting request headers", async () => {
    const request = new Request(
      "https://gateway.spineworkspace.com/api/v1/projections/profile?view=pipeline",
      {
        headers: {
          "x-tenant-id": "tenant-attacker",
          "x-user-id": "principal-attacker",
          "x-user-role": "owner",
          "x-forwarded-host": "founder.spineworkspace.com",
        },
      }
    );

    const response = await routeProjectionRequest(request, env);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "AUTHENTICATED_CONTEXT_REQUIRED" });
  });

  it("fails closed for an authenticated but unknown hostname", async () => {
    const response = await routeProjectionRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/projections/profile?view=dashboard"),
      env,
      { ...trusted, hostname: "unknown.spineworkspace.com" }
    );

    // Unknown spineworkspace host = request for an unknown domain ⇒ bare 403.
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "DOMAIN_NOT_PERMITTED" });
  });

  it("an unconfigured non-spineworkspace audience host still fails closed as unconfigured", async () => {
    const response = await routeProjectionRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/projections/profile?view=dashboard"),
      env,
      { ...trusted, hostname: "localhost" }
    );
    const payload = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(404);
    expect(payload.profile).toMatchObject({ status: "unconfigured", projectionId: null, selectedView: null });
  });

  it("rejects unknown-host composition before any Spine read", async () => {
    const tracker = spineReadTracker();
    const response = await routeProjectionRequest(
      new Request(
        "https://gateway.spineworkspace.com/api/v1/projections/compose/sales?view=pipeline"
      ),
      tracker.env,
      { ...trusted, hostname: "unknown.spineworkspace.com" }
    );

    expect(response.status).toBe(403);
    expect(tracker.reads()).toBe(0);
  });

  it("rejects invalid-view composition before any Spine read", async () => {
    const tracker = spineReadTracker();
    const response = await routeProjectionRequest(
      new Request(
        "https://gateway.spineworkspace.com/api/v1/projections/compose/sales?view=not-a-real-view"
      ),
      tracker.env,
      trusted
    );

    expect(response.status).toBe(400);
    expect(tracker.reads()).toBe(0);
  });

  it("rejects forbidden-view composition before any Spine read", async () => {
    const tracker = spineReadTracker();
    const response = await routeProjectionRequest(
      new Request(
        "https://gateway.spineworkspace.com/api/v1/projections/compose/sales?view=pipeline"
      ),
      tracker.env,
      { ...trusted, roleIds: ["support"] }
    );

    expect(response.status).toBe(403);
    expect(tracker.reads()).toBe(0);
  });

  it("rejects unconfigured governance composition before any Spine read", async () => {
    const tracker = spineReadTracker();
    const response = await routeProjectionRequest(
      new Request(
        "https://gateway.spineworkspace.com/api/v1/projections/governance/board?view=pipeline"
      ),
      tracker.env,
      { ...trusted, hostname: "unknown.spineworkspace.com" }
    );

    expect(response.status).toBe(403);
    expect(tracker.reads()).toBe(0);
  });

  it("returns a typed response and no partial data when the serialized envelope cannot fit", async () => {
    const response = await routeProjectionRequest(
      new Request(
        "https://gateway.spineworkspace.com/api/v1/projections/compose/sales?view=pipeline"
      ),
      spineReadTracker().env,
      { ...trusted, contextLimits: { ...trusted.contextLimits, maxContextBytes: 0 } }
    );
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "PROJECTION_CONTEXT_BUDGET_EXCEEDED" });
  });
});

describe("trusted projection authority boundary", () => {
  const identity = {
    tenantId: "tenant-real",
    workspaceId: "workspace-real",
    principalId: "principal-real",
  };
  const authority = {
    roleIds: trusted.roleIds,
    departmentIds: trusted.departmentIds,
    industryId: trusted.industryId,
    policySnapshotId: trusted.policySnapshotId,
    activeEntityId: null,
    activeWorkId: null,
    permissions: trusted.permissions,
    entitlements: trusted.entitlements,
    effectiveCapabilities: trusted.effectiveCapabilities,
    fieldPolicy: trusted.fieldPolicy,
    contextLimits: trusted.contextLimits,
    interaction: trusted.interaction,
    executableBindings: trusted.executableBindings,
  };

  it("fails unavailable when either required authoritative provider is unavailable", async () => {
    const unavailableAuthority = await resolveAuthenticatedProjectionContext(identity, "", {
      authority: { resolve: async () => null },
      audience: { resolve: async () => ({ hostname: "sales.spineworkspace.com" }) },
    });
    const unavailableAudience = await resolveAuthenticatedProjectionContext(identity, "", {
      authority: { resolve: async () => authority },
      audience: { resolve: async () => null },
    });

    expect(unavailableAuthority).toEqual({ status: "unavailable" });
    expect(unavailableAudience).toEqual({ status: "unavailable" });
  });

  it("uses the session-bound audience and treats Origin only as a consistency check", async () => {
    const ports = {
      authority: { resolve: async () => authority },
      audience: { resolve: async () => ({ hostname: "sales.spineworkspace.com" }) },
    };

    await expect(
      resolveAuthenticatedProjectionContext(identity, "https://founder.spineworkspace.com", ports)
    ).resolves.toEqual({ status: "forbidden" });
    await expect(
      resolveAuthenticatedProjectionContext(identity, "https://sales.spineworkspace.com", ports)
    ).resolves.toMatchObject({ status: "ok", context: { hostname: "sales.spineworkspace.com" } });
  });

  it.each([
    ["missing nested field policy", { ...authority, fieldPolicy: {} }],
    [
      "non-finite context limit",
      { ...authority, contextLimits: { ...authority.contextLimits, maxFields: Number.NaN } },
    ],
    [
      "out-of-range context limit",
      { ...authority, contextLimits: { ...authority.contextLimits, maxEntities: 101 } },
    ],
    [
      "malformed interaction",
      {
        ...authority,
        interaction: {
          materialSignal: "yes",
          pendingProposalId: null,
          canApprovePendingProposal: false,
        },
      },
    ],
    ["extra authority property", { ...authority, unexpectedGrant: true }],
  ])("rejects %s instead of fabricating authority", (_label, candidate) => {
    expect(parseProjectionAuthorityGrant(candidate)).toBeNull();
  });

  it("projects a valid authority payload onto the exact allowlisted shape", () => {
    expect(parseProjectionAuthorityGrant(authority)).toEqual(authority);
  });

  describe("oneAccess resolution boundary", () => {
    const projection = {
      providerConfigKey: "github",
      connectionReference: "managed:github:spineworkspace",
      status: "active",
      host: "devin",
      scopes: ["repo:read"],
      capabilityIds: ["repo.read", "repo.pr.read"],
      updatedAt: "2026-09-18T00:00:00.000Z",
    };
    const oneAccess = {
      confirmedConnections: [projection],
      connectorProjections: [projection, { ...projection, providerConfigKey: "jira", status: "revoked", capabilityIds: [] }],
      hostCapabilities: ["repo.read", "repo.pr.read"],
      managedCapabilities: ["jira.issue.create"],
      spineCapabilities: ["sales.*", "twin.*"],
      activationState: {
        resolutionPlane: "activated_manifest",
        manifestVersion: "v-test",
        source: "bootstrap",
        activatedAt: "2026-09-18T00:00:00.000Z",
        activatedBindingCount: 3,
        confirmedConnectionCount: 1,
      },
    };

    it("passes a well-formed oneAccess facet through untouched", () => {
      const grant = { ...authority, oneAccess };
      expect(parseProjectionAuthorityGrant(grant)).toEqual(grant);
    });

    it("parses a grant without oneAccess for backward compatibility", () => {
      const parsed = parseProjectionAuthorityGrant(authority);
      expect(parsed).not.toBeNull();
      expect(parsed?.oneAccess).toBeUndefined();
    });

    it.each([
      ["non-object facet", { ...authority, oneAccess: "unavailable" }],
      ["undefined activation state", { ...authority, oneAccess: { ...oneAccess, activationState: undefined } }],
      [
        "extra projection key",
        {
          ...authority,
          oneAccess: {
            ...oneAccess,
            connectorProjections: [{ ...projection, credential: "secret" }],
          },
        },
      ],
      [
        "unknown resolution plane",
        {
          ...authority,
          oneAccess: {
            ...oneAccess,
            activationState: { ...oneAccess.activationState, resolutionPlane: "guessed" },
          },
        },
      ],
      [
        "non-integer binding count",
        {
          ...authority,
          oneAccess: {
            ...oneAccess,
            activationState: { ...oneAccess.activationState, activatedBindingCount: 1.5 },
          },
        },
      ],
      [
        "non-array capability list",
        {
          ...authority,
          oneAccess: { ...oneAccess, hostCapabilities: "repo.read" },
        },
      ],
    ])("rejects %s instead of fabricating the boundary", (_label, candidate) => {
      expect(parseProjectionAuthorityGrant(candidate)).toBeNull();
    });
  });

  it.each(["tenantId", "workspaceId", "principalId", "hostname"])(
    "does not let authority override trusted %s",
    async (key) => {
      const result = await resolveAuthenticatedProjectionContext(identity, "", {
        authority: { resolve: async () => ({ ...authority, [key]: "attacker" }) as any },
        audience: { resolve: async () => ({ hostname: "sales.spineworkspace.com" }) },
      });
      expect(result).toMatchObject({
        status: "ok",
        context: { ...identity, hostname: "sales.spineworkspace.com" },
      });
    }
  );

  it("fails closed when a live view lacks required server policy metadata", () => {
    const manifest = {
      id: "sales",
      name: "Sales",
      description: "Sales",
      views: [
        {
          id: "pipeline",
          label: "Pipeline",
          path: "pipeline",
          kind: "board",
          entity: "deal",
          description: "Deals",
        },
      ],
      skills: [],
      agents: [],
      workflows: [],
      capabilityRefs: [],
      roleRules: ["sales"],
      industryRules: [],
    } as any;
    const missing: ProjectionPolicyOverlay = { views: {} };

    expect(adaptProjectionManifest(manifest, missing)).toBeNull();
  });

  it("requires exact two-way coverage between the real registry and explicit production policy", () => {
    expect(
      adaptRegistryProjection("sales", PROJECTION_REGISTRY, EXPLICIT_VIEW_POLICY_REFERENCES)
    ).not.toBeNull();

    const missing = {
      ...EXPLICIT_VIEW_POLICY_REFERENCES,
      sales: Object.fromEntries(
        Object.entries(EXPLICIT_VIEW_POLICY_REFERENCES.sales).filter(([id]) => id !== "pipeline")
      ),
    };
    const extra = {
      ...EXPLICIT_VIEW_POLICY_REFERENCES,
      sales: {
        ...EXPLICIT_VIEW_POLICY_REFERENCES.sales,
        "not-in-registry": "context_free" as const,
      },
    };

    expect(adaptRegistryProjection("sales", PROJECTION_REGISTRY, missing)).toBeNull();
    expect(adaptRegistryProjection("sales", PROJECTION_REGISTRY, extra)).toBeNull();
  });

  it("rejects malformed authority-bearing production policy metadata", () => {
    const manifest = getProjection("sales");
    const overlay = createExplicitProjectionPolicyOverlay(manifest);
    const malformed = {
      ...overlay,
      views: {
        ...overlay.views,
        pipeline: { ...overlay.views.pipeline, requiredCapabilities: [] },
      },
    };
    expect(adaptProjectionManifest(manifest, malformed)).toBeNull();
  });

  it("uses explicit restrictive policy references for dashboard, record, execution, and governance views", () => {
    const sales = createExplicitProjectionPolicyOverlay(getProjection("sales"));
    const orgmemory = createExplicitProjectionPolicyOverlay(getProjection("orgmemory"));
    const brandstore = createExplicitProjectionPolicyOverlay(getProjection("brandstore"));
    expect(sales.views.dashboard.contextRequirement).toBe("none");
    expect(sales.views["client-detail"].contextRequirement).toBe("active_entity");
    expect(brandstore.views["design-system"].contextRequirement).toBe("active_work");
    expect(orgmemory.views.governance.requiredPermissions).toContain("platform:governance:read");
  });

  it.each([
    ["context-free dashboard", "sales", "dashboard", "active_entity"],
    ["entity detail", "sales", "client-detail", "context_free"],
    ["execution canvas", "brandstore", "design-system", "context_free"],
    ["governance surface", "orgmemory", "governance", "context_free"],
    ["malformed", "sales", "pipeline", "wildcard"],
  ] as const)(
    "rejects a semantically inconsistent %s policy reference",
    (_label, projectionId, viewId, reference) => {
      const policyMap = EXPLICIT_VIEW_POLICY_REFERENCES as Record<string, Record<string, string>>;
      const inconsistent = {
        ...EXPLICIT_VIEW_POLICY_REFERENCES,
        [projectionId]: {
          ...policyMap[projectionId],
          [viewId]: reference,
        },
      };

      expect(
        adaptRegistryProjection(projectionId, PROJECTION_REGISTRY, inconsistent as any)
      ).toBeNull();
    }
  );
});

describe("department authorize aliases", () => {
  it.each([
    ["account-success", ["cs"], true],
    ["cs", ["account-success"], true],
    ["content", ["marketing"], true],
    ["marketing", ["content"], true],
    ["productengineering", ["engineering"], true],
    ["engineering", ["productengineering"], true],
    ["founderops", ["founder"], true],
    ["support", ["service"], true],
    ["operations", ["businessops"], true],
    ["campaigns", ["marketing"], true],
    ["finance", ["finance"], true],
    ["revops", ["revops"], true],
    ["sales", ["marketing"], false],
    ["content", ["sales"], false],
    ["book-of-records", ["admin"], false],
  ] as const)(
    "matchesTrustedDepartment(%s, %j) → %s",
    (requested, trusted, expected) => {
      expect(matchesTrustedDepartment(requested, trusted)).toBe(expected);
    }
  );
});

describe("estate projection compose/authorize", () => {
  // Full Work estate certify: canonical label + known department aliases.
  // Hostname selects projection; department path is the authorize gate only.
  const estate = [
    ["sales", "sales", "pipeline"],
    ["account-success", "account-success", "dashboard"],
    ["account-success", "cs", "dashboard"],
    ["content", "content", "dashboard"],
    ["content", "marketing", "dashboard"],
    ["technical-account-success", "technical-account-success", "dashboard"],
    ["book-of-records", "book-of-records", "dashboard"],
    ["marketing", "marketing", "dashboard"],
    ["marketing", "content", "dashboard"],
    ["finance", "finance", "dashboard"],
    ["revops", "revops", "dashboard"],
    ["support", "support", "dashboard"],
    ["support", "service", "dashboard"],
    ["operations", "operations", "dashboard"],
    ["operations", "businessops", "dashboard"],
    ["ops", "ops", "dashboard"],
    ["product", "product", "dashboard"],
    ["productengineering", "productengineering", "dashboard"],
    ["productengineering", "engineering", "dashboard"],
    ["humanresources", "humanresources", "dashboard"],
    ["legal", "legal", "dashboard"],
    ["personal", "personal", "dashboard"],
    ["founder", "founder", "company-overview"],
    ["founderops", "founderops", "company-overview"],
    ["founderops", "founder", "company-overview"],
    ["campaigns", "campaigns", "dashboard"],
    ["campaigns", "marketing", "dashboard"],
    ["knowledge-management", "knowledge-management", "dashboard"],
    ["business-intelligence", "business-intelligence", "dashboard"],
    ["brandstore", "brandstore", "dashboard"],
  ] as const;

  it.each(estate)(
    "composes %s when trusted department is %s (view=%s)",
    async (projectionId, trustedDepartment, viewPath) => {
      const manifest = getProjection(projectionId);
      const tracker = spineReadTracker();
      const response = await routeProjectionRequest(
        new Request(
          `https://gateway.spineworkspace.com/api/v1/projections/compose/${trustedDepartment}?view=${viewPath}`
        ),
        envFor(projectionId, tracker.env),
        {
          ...trusted,
          hostname: `${projectionId}.spineworkspace.com`,
          roleIds: manifest.roleRules.length ? [...manifest.roleRules] : [projectionId],
          departmentIds: [trustedDepartment],
          entitlements: [`${projectionId}-workbench`],
          effectiveCapabilities: ["*"],
        }
      );
      const payload = (await response.json()) as Record<string, any>;

      expect(response.status).toBe(200);
      expect(payload.workbench?.profile?.projectionId ?? payload.profile?.projectionId).toBe(
        projectionId
      );
    }
  );

  it("rejects compose when trusted department is outside the alias set", async () => {
    const response = await routeProjectionRequest(
      new Request(
        "https://gateway.spineworkspace.com/api/v1/projections/compose/content?view=dashboard"
      ),
      spineReadTracker().env,
      {
        ...trusted,
        hostname: "content.spineworkspace.com",
        roleIds: ["content"],
        departmentIds: ["sales"],
        entitlements: ["content-workbench"],
        effectiveCapabilities: ["*"],
      }
    );
    expect(response.status).toBe(403);
    // The content host is a domain request; One Access grants only sales.
    await expect(response.json()).resolves.toEqual({ error: "DOMAIN_NOT_PERMITTED" });
  });

  it("still rejects a compose path outside the grants when no domain is requested", async () => {
    const response = await routeProjectionRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/projections/compose/content?view=dashboard"),
      spineReadTracker().env,
      { ...trusted, hostname: "app.spineworkspace.com", departmentIds: ["sales"] }
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "DEPARTMENT_NOT_PERMITTED" });
  });

  it.each([
    "content",
    "productengineering",
    "humanresources",
    "legal",
    "personal",
    "founderops",
  ] as const)("adapts registry projection %s without explicit policy gate", (projectionId) => {
    expect(adaptRegistryProjection(projectionId, PROJECTION_REGISTRY)).not.toBeNull();
  });
});

describe("domain resolution = projection request (One Access decides)", () => {
  const owner: AuthenticatedProjectionContext = {
    ...trusted,
    hostname: "app.spineworkspace.com",
    roleIds: ["owner"],
    departmentIds: ["account-success", "sales", "personal"],
    entitlements: ["account-success-workbench", "sales-workbench", "personal-workbench"],
    effectiveCapabilities: ["*"],
  };
  const profileUrl = (query: string) => `https://gateway.spineworkspace.com/api/v1/projections/profile?${query}`;
  const CONTEXT_KEYS = ["profile", "dimensions", "workbench_state", "next_actions", "workbench", "empty_state"];

  async function expectDenied(response: Response) {
    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({ error: "DOMAIN_NOT_PERMITTED" });
    for (const key of CONTEXT_KEYS) expect(body).not.toHaveProperty(key);
  }

  it("a granted domain resolves with the composed Work menu", async () => {
    const response = await routeProjectionRequest(
      new Request(profileUrl("view=dashboard&projection=account-success")),
      spineReadTracker().env,
      owner
    );
    const payload = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    expect(payload.profile.projectionId).toBe("account-success");
    expect(payload.profile.workMenu.packages).toContain("account-success");
  });

  it("an alias of a granted domain resolves (cs → account-success)", async () => {
    const response = await routeProjectionRequest(
      new Request(profileUrl("view=dashboard&projection=cs")),
      spineReadTracker().env,
      owner
    );
    expect(response.status).toBe(200);
  });

  it.each([
    ["projection param", profileUrl("view=dashboard&projection=technical-account-success"), {}],
    ["domain param", profileUrl("view=dashboard&domain=legal"), {}],
    ["x-spine-domain header", profileUrl("view=dashboard"), { "x-spine-domain": "finance" }],
    ["web host hint", profileUrl("view=dashboard"), { "x-iw-projection-hint": "humanresources" }],
    ["unknown domain (existence is not revealed)", profileUrl("view=dashboard&projection=nonexistent-domain"), {}],
  ])("denies an ungranted domain via %s with a bare 403", async (_label, url, headers) => {
    const tracker = spineReadTracker();
    const response = await routeProjectionRequest(new Request(url, { headers }), tracker.env, owner);
    await expectDenied(response);
    expect(tracker.reads()).toBe(0);
  });

  it("denies a host-requested domain the session lacks (subdomain never grants authority)", async () => {
    const response = await routeProjectionRequest(
      new Request(profileUrl("view=dashboard")),
      spineReadTracker().env,
      { ...owner, hostname: "technical-account-success.spineworkspace.com" }
    );
    await expectDenied(response);
  });

  it("denies every projection path, not only /profile", async () => {
    for (const path of ["/compose/account-success", "/morning-context", "/inbox", "/entity360/acct-1", "/governance/board"]) {
      const response = await routeProjectionRequest(
        new Request(`https://gateway.spineworkspace.com/api/v1/projections${path}?view=dashboard&projection=legal`),
        spineReadTracker().env,
        owner
      );
      await expectDenied(response);
    }
  });

  it("a requested domain cannot widen grants: role/department claims in the request are ignored", async () => {
    const response = await routeProjectionRequest(
      new Request(profileUrl("view=dashboard&projection=legal&departmentIds=legal&roleIds=owner"), {
        headers: { "x-user-role": "owner", "x-department-ids": "legal" },
      }),
      spineReadTracker().env,
      owner
    );
    await expectDenied(response);
  });
});

describe("internal-company domains never resolve for customer tenants", () => {
  const customer: AuthenticatedProjectionContext = {
    ...trusted,
    hostname: "app.spineworkspace.com",
    roleIds: ["owner"],
    // Even an (erroneous) grant for the internal domain must not open it.
    departmentIds: ["account-success", "brandstore", "orgmemory"],
    entitlements: ["brandstore-workbench", "orgmemory-workbench"],
    effectiveCapabilities: ["*"],
  };
  const url = (q: string) => `https://gateway.spineworkspace.com/api/v1/projections/profile?view=dashboard&${q}`;

  it.each(["projection=brandstore", "projection=orgmemory", "domain=docs", "domain=admin", "domain=blog", "domain=portfolio", "domain=changelog"])(
    "customer tenant + %s ⇒ bare 403",
    async (q) => {
      const tracker = spineReadTracker();
      const response = await routeProjectionRequest(new Request(url(q)), tracker.env, customer);
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({ error: "DOMAIN_NOT_PERMITTED" });
      expect(tracker.reads()).toBe(0);
    }
  );

  it("customer tenant on the brandstore host ⇒ 403", async () => {
    const response = await routeProjectionRequest(new Request(url("")), env, {
      ...customer,
      hostname: "brandstore.spineworkspace.com",
    });
    expect(response.status).toBe(403);
  });

  it("a configured internal-company tenant with the grant resolves brandstore (One Access still decides)", async () => {
    const internal = { ...env, INTERNAL_COMPANY_TENANT_IDS: "other-tenant, tenant-real" } as Env;
    const ok = await routeProjectionRequest(new Request(url("projection=brandstore")), internal, customer);
    expect(ok.status).toBe(200);
    const noGrant = await routeProjectionRequest(new Request(url("projection=brandstore")), internal, {
      ...customer,
      departmentIds: ["account-success"],
    });
    expect(noGrant.status).toBe(403);
  });

  it("common surfaces requested as a projection are denied; on the host they request nothing", async () => {
    const denied = await routeProjectionRequest(new Request(url("domain=auth")), env, customer);
    expect(denied.status).toBe(403);
    const hostOnly = await routeProjectionRequest(new Request(url("")), env, {
      ...customer,
      hostname: "onboarding.spineworkspace.com",
    });
    expect(hostOnly.status).not.toBe(403);
  });
});


describe("reviewed workbook view policies", () => {
  it("has exact explicit, authorized semantics for every activated workbook view", () => {
    for (const contract of WORKBOOK_RUNTIME_CONTRACTS) {
      const manifest = getProjection(contract.projectionId);
      const view = workbookRuntimeViewsForProjection(contract.projectionId).find(
        (v) => v.workbookSourceId === contract.sourceId
      )!;
      const policy = EXPLICIT_WORKBOOK_VIEW_POLICY_REFERENCES[contract.projectionId]?.[view.id];
      expect(policy, contract.sourceId).toMatch(/^(context_free|active_entity|active_work|elevated)$/);
      const overlay = createExplicitProjectionPolicyOverlay(manifest);
      expect(overlay.views[view.id].requiredPermissions).toContain("work:read");
      expect(overlay.views[view.id].contextRequirement).toBe(
        policy === "active_entity" ? "active_entity" : policy === "active_work" ? "active_work" : "none"
      );
      expect(adaptRegistryProjection(
        contract.projectionId,
        { [contract.projectionId]: manifest },
        EXPLICIT_VIEW_POLICY_REFERENCES
      )).not.toBeNull();
    }
  });

  it("rejects a workbook candidate lacking explicit Gateway policy even without a legacy policy ledger", () => {
    const manifest = getProjection("revops");
    const baseline = manifest.views.find((view) => view.workbookSourceId === "PV-REVOPS-014")!;
    const tampered = {
      ...manifest,
      views: [
        ...manifest.views,
        { ...baseline, id: "unreviewed-new-view", path: "unreviewed-new-view", workbookSourceId: "PV-FAKE-001" },
      ],
    };
    expect(adaptRegistryProjection("revops", { revops: tampered })).toBeNull();
  });
});

describe("domain-specific role control projection", () => {
  it("scopes contributor preparation to its exact domain and ignores forged client permission markers", async () => {
    const authority = { ...trusted, roleIds: ["owner"], departmentIds: ["sales", "finance"], entitlements: ["sales-workbench", "finance-workbench"], effectiveCapabilities: ["*"], permissions: ["work:read", "domain-role:sales:viewer", "domain-role:finance:contributor"] };
    const viewer = await routeProjectionRequest(new Request("https://gateway/api/v1/projections/profile?projection=sales&view=dashboard&permissions=domain-role:sales:contributor"), env, authority);
    expect(viewer.status).toBe(200);
    const viewerBody = await viewer.json() as { profile: { interactionPolicy: { controls: { id: string }[] } } };
    expect(viewerBody.profile.interactionPolicy.controls).toEqual([]);
    const contributor = await routeProjectionRequest(new Request("https://gateway/api/v1/projections/profile?projection=finance&view=dashboard"), env, authority);
    expect(contributor.status).toBe(200);
    const contributorBody = await contributor.json() as { profile: { interactionPolicy: { controls: { id: string }[] } } };
    expect(contributorBody.profile.interactionPolicy.controls.map((control) => control.id)).toEqual(expect.arrayContaining(["store-in-spine", "ask-twin", "assign-twin"]));
    expect(contributorBody.profile.interactionPolicy.controls.map((control) => control.id)).not.toContain("approve-twin-action");
  });
});

it("refuses contradictory composition path and explicit projection before binding another domain's permissions", async () => {
  const authority = { ...trusted, roleIds: ["owner"], departmentIds: ["sales", "finance"], entitlements: ["sales-workbench", "finance-workbench"], effectiveCapabilities: ["*"], permissions: ["work:read", "domain-role:sales:viewer", "domain-role:finance:contributor"] };
  for (const url of ["https://gateway/api/v1/projections/compose/sales?projection=finance", "https://gateway/api/v1/projections/department/sales?domain=finance"]) {
    const response = await routeProjectionRequest(new Request(url), env, authority);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "DOMAIN_CONTEXT_CHANGED" });
  }
});
