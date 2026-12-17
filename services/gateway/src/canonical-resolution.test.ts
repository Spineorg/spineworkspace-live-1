/**
 * Canonical resolution seam — the ONE fabric the workbench, handoff and twin
 * surfaces resolve through. These cases pin the boundary semantics:
 * confirmed nango rows resolve managed, `managed:` rows resolve host,
 * unconfirmed/revoked projections veto, undeployed capabilities answer
 * unavailable, and manifest capabilityIds gate host lanes.
 */

import { describe, expect, it, vi } from "vitest";
import {
  gatewayResolutionBoundary,
  resolveGatewayCapability,
  type GatewayCapabilitySurface,
  type TenantIntegrationRow,
} from "./canonical-resolution";

const SURFACE: readonly GatewayCapabilitySurface[] = [
  {
    capabilityId: "salesforce.account.update",
    provider: "salesforce",
    adapter: "nango",
    risk: "high",
    providerConfigKeys: ["salesforce"],
  },
  {
    capabilityId: "gmail.message.send",
    provider: "gmail",
    adapter: "nango",
    risk: "high",
    providerConfigKeys: ["gmail", "google-mail"],
  },
  {
    capabilityId: "repo.read",
    provider: "github",
    adapter: "managed",
    risk: "read",
    providerConfigKeys: ["github"],
  },
  {
    capabilityId: "action.execute",
    provider: "devin",
    adapter: "managed",
    risk: "medium",
    providerConfigKeys: ["devin"],
  },
];

function dbWith(rows: TenantIntegrationRow[]) {
  return {
    prepare: vi.fn(() => ({
      bind: () => ({
        all: async <T = Record<string, unknown>>() => ({
          results: rows as unknown as T[],
        }),
        first: async <T = Record<string, unknown>>() => null as T | null,
        run: async () => ({}),
      }),
    })),
  };
}

const actor = { actorId: "u1", tenantId: "t1", roles: ["member"] };

const nangoRow: TenantIntegrationRow = {
  provider_config_key: "salesforce",
  nango_connection_id: "conn-sf-1",
  status: "active",
  metadata: "{}",
};

const managedGitHubRow: TenantIntegrationRow = {
  provider_config_key: "github",
  nango_connection_id: "managed:github:NirmalPrinceJ",
  status: "active",
  metadata: JSON.stringify({ host: "devin" }),
};

const manifestBindings = [
  { providerConfigKey: "salesforce", capabilityId: "salesforce.account.update", adapter: "nango" as const },
  { providerConfigKey: "github", capabilityId: "repo.read", adapter: "managed" as const },
];

describe("resolveGatewayCapability", () => {
  it("resolves a confirmed nango connection through the managed lane", async () => {
    const result = await resolveGatewayCapability({
      db: dbWith([nangoRow]),
      actor,
      capabilityId: "salesforce.account.update",
      surface: SURFACE,
      manifestBindings,
    });
    expect(result.resolved).toBeTruthy();
    expect(result.terminalState).toBe("resolved_managed");
    if (result.resolved) {
      expect(result.resolved.connectionId).toBe("conn-sf-1");
    }
  });

  it("resolves a managed: row through the host lane with the binding ref", async () => {
    const result = await resolveGatewayCapability({
      db: dbWith([managedGitHubRow]),
      actor,
      capabilityId: "repo.read",
      surface: SURFACE,
      manifestBindings,
    });
    expect(result.resolved).toBeTruthy();
    expect(result.terminalState).toBe("resolved_host");
    if (result.resolved) {
      expect(result.resolved.connectionId).toBe("managed:github:NirmalPrinceJ");
      expect(result.authority.binding.kind).toBe("host_binding");
    }
  });

  it("answers activation_required for a deployed capability with no connection", async () => {
    const result = await resolveGatewayCapability({
      db: dbWith([]),
      actor,
      capabilityId: "salesforce.account.update",
      surface: SURFACE,
      manifestBindings,
    });
    expect(result.resolved).toBe(false);
    expect(result.terminalState).toBe("activation_required");
  });

  it("answers unavailable for a capability outside the deployment surface", async () => {
    const result = await resolveGatewayCapability({
      db: dbWith([nangoRow]),
      actor,
      capabilityId: "repo.delete",
      surface: SURFACE,
      manifestBindings,
    });
    expect(result.resolved).toBe(false);
    expect(result.terminalState).toBe("unavailable");
  });

  it("vetoes a revoked nango connection rather than resolving it", async () => {
    const result = await resolveGatewayCapability({
      db: dbWith([{ ...nangoRow, status: "revoked" }]),
      actor,
      capabilityId: "salesforce.account.update",
      surface: SURFACE,
      manifestBindings,
    });
    expect(result.resolved).toBe(false);
    expect(result.terminalState).toBe("unavailable");
  });

  it("vetoes a pending projection as unconfirmed, not resolved", async () => {
    const result = await resolveGatewayCapability({
      db: dbWith([{ ...nangoRow, status: "pending" }]),
      actor,
      capabilityId: "salesforce.account.update",
      surface: SURFACE,
      manifestBindings,
    });
    expect(result.resolved).toBe(false);
    expect(result.terminalState).toBe("activation_required");
  });

  it("matches aliased provider config keys (google-mail → gmail)", async () => {
    const result = await resolveGatewayCapability({
      db: dbWith([
        {
          provider_config_key: "google-mail",
          nango_connection_id: "conn-gmail-1",
          status: "connected",
          metadata: "{}",
        },
      ]),
      actor,
      capabilityId: "gmail.message.send",
      surface: SURFACE,
      manifestBindings: [
        { providerConfigKey: "google-mail", capabilityId: "gmail.message.send", adapter: "nango" },
      ],
    });
    expect(result.resolved).toBeTruthy();
    expect(result.terminalState).toBe("resolved_managed");
  });

  it("vetoes a host lane when the manifest does not project the capability", async () => {
    // The github managed row is active, but the manifest only projects
    // repo.read — a different managed capability must not ride that binding.
    const result = await resolveGatewayCapability({
      db: dbWith([managedGitHubRow]),
      actor,
      capabilityId: "repo.read",
      surface: [
        ...SURFACE,
        {
          capabilityId: "repo.admin",
          provider: "github",
          adapter: "managed",
          risk: "medium",
          providerConfigKeys: ["github"],
        },
      ],
      manifestBindings,
    });
    expect(result.resolved).toBeTruthy(); // repo.read is projected

    const gated = await resolveGatewayCapability({
      db: dbWith([managedGitHubRow]),
      actor,
      capabilityId: "repo.admin",
      surface: [
        ...SURFACE,
        {
          capabilityId: "repo.admin",
          provider: "github",
          adapter: "managed",
          risk: "medium",
          providerConfigKeys: ["github"],
        },
      ],
      manifestBindings,
    });
    expect(gated.resolved).toBe(false); // not projected → boundary veto
  });
});

describe("gatewayResolutionBoundary", () => {
  it("projects manifest capabilityIds per provider key and lane lists", () => {
    const boundary = gatewayResolutionBoundary({
      rows: [nangoRow, managedGitHubRow],
      manifestBindings,
    });
    const github = boundary.connectorProjections.find(
      (p) => p.providerConfigKey === "github"
    );
    expect(github?.capabilityIds).toEqual(["repo.read"]);
    expect(boundary.confirmedConnections).toHaveLength(2);
    expect(boundary.hostCapabilities).toEqual(["repo.read"]);
    expect(boundary.managedCapabilities).toEqual(["salesforce.account.update"]);
    expect(boundary.activationState?.resolutionPlane).toBe("activated_manifest");
  });
});
