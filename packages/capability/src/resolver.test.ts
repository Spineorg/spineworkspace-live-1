/**
 * Capability Resolver — precedence and authorization tests.
 *
 * These tests prove the architectural invariant:
 *   Host > Managed > IW-native > Unresolved
 *
 * And the critical authorization rule:
 *   Every authorization failure is TERMINAL — no fallthrough to another provider.
 */

import { describe, expect, it, vi } from "vitest";
import type { ExecutionBindingAuthority } from "./binding-authority";
import type {
  ActorContext,
  CapabilityIntent,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import {
  PERMISSIVE_AUTH,
  denyForSource,
  resolveCapability,
  type CapabilitySource,
  type CapabilitySourceProvider,
  type ResolveCapabilityInput,
  type SourceDiscovery,
} from "./resolver";

const SEMANTIC_CRM_UPDATE: SemanticCapability = {
  id: "sem_crm_account_update",
  domain: "crm",
  name: "account.update",
  description: "Update an account record",
  inputSchema: { type: "object" },
};

function makeTool(id: string, provider: string): ToolCapability {
  return {
    id,
    capabilityId: "sem_crm_account_update",
    provider,
    version: "1",
    connectionType: "native_oauth",
    operation: "update",
    inputSchema: { type: "object" },
    riskClass: "medium",
    reversibility: "compensatable",
    effectSignature: {
      kind: "entity_mutation",
      operation: "update",
      targetType: "account",
    },
    scopes: ["crm:write"],
    enabled: true,
  };
}

function makeBindingAuthority(
  source: CapabilitySource,
  connectionId: string
): ExecutionBindingAuthority {
  if (source === "host") {
    return {
      kind: "host_binding",
      id: connectionId,
      tenantId: "tenant_001",
      workspaceId: "ws_001",
      grantedScopes: ["crm:write"],
      authorizationStatus: "active",
      health: "healthy",
    };
  }
  return {
    kind: "operational_connection",
    id: connectionId,
    tenantId: "tenant_001",
    workspaceId: "ws_001",
    grantedScopes: ["crm:write"],
    status: "healthy",
  };
}

function makeDiscovery(source: CapabilitySource, provider: string): SourceDiscovery {
  const connectionId = `conn_${source}_${provider}`;
  return {
    source,
    provider,
    semanticCapability: SEMANTIC_CRM_UPDATE,
    toolCapability: makeTool(`tool_${source}_${provider}`, provider),
    connectionId,
    scopes: ["crm:write"],
    bindingAuthority: makeBindingAuthority(source, connectionId),
    transport: source === "host" ? "host_api" : "mcp",
    handlerRef: `handler_${source}_${provider}`,
  };
}

const ACTOR: ActorContext = {
  actorId: "actor_001",
  actorType: "human",
  tenantId: "tenant_001",
  workspaceId: "ws_001",
  roles: ["sales_manager"],
  permissions: ["crm:write"],
};

const INTENT: CapabilityIntent = {
  capabilityId: "crm.account.update",
  input: { accountId: "acc_123", name: "Acme Corp" },
};

const CONTEXT: ResolveCapabilityInput["context"] = {
  correlationId: "corr_001",
  origin: "workbench",
};

function makeInput(overrides?: Partial<ResolveCapabilityInput>): ResolveCapabilityInput {
  return {
    tenantId: "tenant_001",
    workspaceId: "ws_001",
    actor: ACTOR,
    intent: INTENT,
    context: CONTEXT,
    ...overrides,
  };
}

function makeProvider(
  source: CapabilitySource,
  discoveries: SourceDiscovery[],
  priority: number = source === "host" ? 1 : source === "managed" ? 2 : 3
): CapabilitySourceProvider {
  return {
    source,
    priority,
    async discover() {
      return { discoveries, capabilityFound: discoveries.length > 0 };
    },
  };
}

function emptyProvider(source: CapabilitySource): CapabilitySourceProvider {
  return {
    source,
    priority: source === "host" ? 1 : source === "managed" ? 2 : 3,
    async discover() {
      return { discoveries: [], capabilityFound: false };
    },
  };
}

describe("CapabilityResolver", () => {
  describe("precedence", () => {
    it("selects host when available", async () => {
      const hostDiscovery = makeDiscovery("host", "salesforce");
      const managedDiscovery = makeDiscovery("managed", "pipedream");
      const nativeDiscovery = makeDiscovery("iw-native", "hubspot");

      const result = await resolveCapability(
        {
          providers: [
            makeProvider("iw-native", [nativeDiscovery]),
            makeProvider("host", [hostDiscovery]),
            makeProvider("managed", [managedDiscovery]),
          ],
          authorizationChecker: PERMISSIVE_AUTH,
        },
        makeInput()
      );

      expect(result).toHaveProperty("resolved");
      if (!("resolved" in result) || !result.resolved) throw new Error("Expected resolution");
      expect(result.source).toBe("host");
      expect(result.provider).toBe("salesforce");
      expect(result.provenance.source).toBe("host");
      expect(result.authority.binding.kind).toBe("host_binding");
    });

    it("selects managed when host unavailable", async () => {
      const managedDiscovery = makeDiscovery("managed", "pipedream");
      const nativeDiscovery = makeDiscovery("iw-native", "hubspot");

      const result = await resolveCapability(
        {
          providers: [
            emptyProvider("host"),
            makeProvider("managed", [managedDiscovery]),
            makeProvider("iw-native", [nativeDiscovery]),
          ],
          authorizationChecker: PERMISSIVE_AUTH,
        },
        makeInput()
      );

      if (!("resolved" in result) || !result.resolved) throw new Error("Expected resolution");
      expect(result.source).toBe("managed");
      expect(result.provider).toBe("pipedream");
      expect(result.authority.binding.kind).toBe("operational_connection");
    });

    it("selects iw-native when host and managed unavailable", async () => {
      const nativeDiscovery = makeDiscovery("iw-native", "hubspot");

      const result = await resolveCapability(
        {
          providers: [
            emptyProvider("host"),
            emptyProvider("managed"),
            makeProvider("iw-native", [nativeDiscovery]),
          ],
          authorizationChecker: PERMISSIVE_AUTH,
        },
        makeInput()
      );

      if (!("resolved" in result) || !result.resolved) throw new Error("Expected resolution");
      expect(result.source).toBe("iw-native");
      expect(result.provider).toBe("hubspot");
    });

    it("returns unresolved when no source has capability", async () => {
      const result = await resolveCapability(
        {
          providers: [emptyProvider("host"), emptyProvider("managed"), emptyProvider("iw-native")],
          authorizationChecker: PERMISSIVE_AUTH,
        },
        makeInput()
      );

      expect("resolved" in result && result.resolved).toBe(false);
      if ("reason" in result) expect(result.reason).toBe("no_capability_found");
    });

    it("rejects a source adapter that crosses tenant scope", async () => {
      const discovery = makeDiscovery("managed", "pipedream");
      const crossTenant: SourceDiscovery = {
        ...discovery,
        bindingAuthority: { ...discovery.bindingAuthority, tenantId: "tenant_other" },
      };

      const result = await resolveCapability(
        {
          providers: [makeProvider("managed", [crossTenant])],
          authorizationChecker: PERMISSIVE_AUTH,
        },
        makeInput()
      );

      expect(result).toMatchObject({
        resolved: false,
        reason: "connection_unavailable",
        source: "managed",
      });
    });
  });

  describe("authorization", () => {
    for (const source of ["host", "spine-canonical", "managed", "iw-native", "spine-cache"] as const) {
      it(`${source} denial stops before discovering or authorizing another provider`, async () => {
        const denied = makeDiscovery(source, "denied-provider");
        const fallbackSource = source === "host" || source === "spine-canonical" ? "managed"
          : source === "managed" ? "iw-native" : "spine-cache";
        const fallback = makeProvider(fallbackSource, [makeDiscovery(fallbackSource, "other-provider")]);
        const discoverFallback = vi.spyOn(fallback, "discover");
        const check = vi.fn(denyForSource(source).check);
        const input = makeInput();

        const result = await resolveCapability({
          providers: [makeProvider(source, [denied]), fallback],
          authorizationChecker: { check },
        }, input);

        expect(result).toMatchObject({
          resolved: false,
          reason: "authorization_denied",
          source,
          terminalState: "unavailable",
        });
        expect(check).toHaveBeenCalledExactlyOnceWith(input.actor, denied, input);
        expect(discoverFallback).not.toHaveBeenCalled();
      });
    }

    it("same CapabilityIntent produces transport-independent governance contract", async () => {
      const hostDiscovery = makeDiscovery("host", "salesforce");
      const managedDiscovery = makeDiscovery("managed", "pipedream");

      const hostResult = await resolveCapability(
        {
          providers: [makeProvider("host", [hostDiscovery])],
          authorizationChecker: PERMISSIVE_AUTH,
        },
        makeInput()
      );
      const managedResult = await resolveCapability(
        {
          providers: [emptyProvider("host"), makeProvider("managed", [managedDiscovery])],
          authorizationChecker: PERMISSIVE_AUTH,
        },
        makeInput()
      );

      if (
        !("resolved" in hostResult) ||
        !hostResult.resolved ||
        !("resolved" in managedResult) ||
        !managedResult.resolved
      ) {
        throw new Error("Expected successful resolutions");
      }

      expect(hostResult.resolved.semanticCapability.id).toBe(
        managedResult.resolved.semanticCapability.id
      );
      expect(hostResult.resolved.semanticCapability.domain).toBe(
        managedResult.resolved.semanticCapability.domain
      );
      expect(hostResult.execution.transport).not.toBe(managedResult.execution.transport);
      expect(hostResult.resolved.toolCapability.riskClass).toBe(
        managedResult.resolved.toolCapability.riskClass
      );
      expect(hostResult.resolved.toolCapability.reversibility).toBe(
        managedResult.resolved.toolCapability.reversibility
      );
    });

    it("a missing managed route still falls through to an authorized native route", async () => {
      const managed = emptyProvider("managed");
      const discoverManaged = vi.spyOn(managed, "discover");
      const native = makeDiscovery("iw-native", "hubspot");
      const check = vi.fn(PERMISSIVE_AUTH.check);
      const input = makeInput();

      const result = await resolveCapability({
        providers: [managed, makeProvider("iw-native", [native])],
        authorizationChecker: { check },
      }, input);

      expect(result).toMatchObject({ source: "iw-native", provider: "hubspot" });
      expect(discoverManaged).toHaveBeenCalledExactlyOnceWith(input);
      expect(check).toHaveBeenCalledExactlyOnceWith(input.actor, native, input);
    });
  });
});
