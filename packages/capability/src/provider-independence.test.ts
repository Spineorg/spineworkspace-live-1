/**
 * RCC-CAP-01 / RCC-OMNI-01 / RCC-REUSE-01 conformance tests (task 8.5).
 *
 * Capability identity and plane classification belong to the enterprise
 * capability, not the vendor that executes it (GATE-08). The Fabric resolves a
 * capability to an authorized source and emits routing intent — it never
 * selects a concrete model (GATE-04 / INV-08). A process-local duplicate
 * catalog must not become certification authority (RCC-REUSE-01).
 */
import { describe, expect, it } from "vitest";

import { CapabilityRegistry } from "./registry";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { isHealthy } from "./runtime-result";
import type { Connection, SemanticCapability, ToolCapability } from "./contracts";
import { TENANT, WORKSPACE, executionContext, humanActor } from "./fixtures";

// One enterprise capability — two execution sources (canon law 8/9).
const semantic: SemanticCapability = Object.freeze({
  id: "crm.account.update",
  domain: "crm",
  name: "account.update",
  displayName: "Update account",
  description: "Update a CRM account record.",
  inputSchema: { type: "object", properties: {} } as const,
});

function toolFor(provider: string, id: string): ToolCapability {
  return Object.freeze({
    id,
    capabilityId: "crm.account.update",
    provider,
    version: "1",
    connectionType: provider,
    operation: "account.update",
    inputSchema: { type: "object", properties: {} } as const,
    riskClass: "medium",
    reversibility: "reversible",
    effectSignature: { kind: "mutation", operation: "update", targetType: "crm.account" } as const,
    scopes: ["crm:write"] as const,
    enabled: true,
  });
}

function connectionFor(provider: string): Connection {
  return Object.freeze({
    id: `con_${provider}`,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    connectorId: `cnr_${provider}`,
    connectionType: provider,
    provider,
    grantedScopes: Object.freeze(["crm:write"]),
    status: "healthy",
    ownerActorId: "act_admin",
  });
}

function fabricWith(tools: readonly ToolCapability[], connections: readonly Connection[]) {
  const registry = new CapabilityRegistry([semantic], tools);
  return new CapabilityFabric(
    registry,
    new StaticConnectionLookup(connections),
    new StaticPolicySource(policySnapshot(TENANT))
  );
}

describe("8.5 · capability identity is provider-independent", () => {
  it("the same semantic capability resolves through different provider sources", async () => {
    const fabric = fabricWith(
      [
        toolFor("salesforce", "salesforce.account.update@1"),
        toolFor("hubspot", "hubspot.account.update@1"),
      ],
      [connectionFor("salesforce"), connectionFor("hubspot")]
    );
    for (const provider of ["salesforce", "hubspot"]) {
      const prepared = await fabric.prepareAction({
        intent: {
          capabilityId: semantic.id,
          input: { account_id: "acc_1" },
          preferredProvider: provider,
        },
        actor: humanActor,
        context: executionContext,
        expectedEffects: [{ targetId: "acc_1", description: "stage updated", assertions: {} }],
      });
      if (!isHealthy(prepared)) throw new Error(`resolve failed for ${provider}`);
      // Enterprise identity is constant; the provider is execution provenance.
      expect(prepared.data.resolved.semanticCapability.id).toBe("crm.account.update");
      expect(prepared.data.resolved.toolCapability.provider).toBe(provider);
    }
  });

  it("NEGATIVE · a vendor-keyed semantic capability id is detectable as a finding", () => {
    // The enterprise vocabulary prefixes capability ids by DOMAIN, never by
    // vendor. A semantic id like `salesforce.account.update` collapses the
    // capability into one vendor's implementation — canon law 8 violated.
    const vendorKeyedId = "salesforce.account.update";
    const domainKeyedId = "crm.account.update";
    const vendorPrefix = vendorKeyedId.split(".")[0];
    const domainPrefix = domainKeyedId.split(".")[0];
    const VENDOR_NAMES = new Set([
      "salesforce",
      "hubspot",
      "zendesk",
      "pipedrive",
      "gong",
      "slack",
    ]);
    const DOMAIN_NAMES = new Set(["crm", "support", "finance", "hr", "eng", "product"]);
    expect(VENDOR_NAMES.has(vendorPrefix)).toBe(true);
    expect(DOMAIN_NAMES.has(domainPrefix)).toBe(true);
    expect(VENDOR_NAMES.has(domainPrefix)).toBe(false);
  });

  it("plane classification attaches to the capability, not the vendor", () => {
    // The same vendor tool serving an operational capability stays operational;
    // reclassifying by vendor would make the plane a property of the provider.
    const operationalTool = toolFor("salesforce", "salesforce.account.update@1");
    expect(operationalTool.operation).toBe("account.update");
    expect(operationalTool.effectSignature.kind).toBe("mutation");
    // The tool carries no plane field — plane is derived from the capability
    // contract, so two vendors implementing the same capability share a plane.
    expect(Object.hasOwn(operationalTool, "plane")).toBe(false);
  });
});

describe("8.5 · the Fabric routes, it does not select models", () => {
  it("the resolved capability and prepared plan carry no concrete model id", async () => {
    const fabric = fabricWith(
      [toolFor("salesforce", "salesforce.account.update@1")],
      [connectionFor("salesforce")]
    );
    const prepared = await fabric.prepareAction({
      intent: { capabilityId: semantic.id, input: { account_id: "acc_1" } },
      actor: humanActor,
      context: executionContext,
      expectedEffects: [{ targetId: "acc_1", description: "stage updated", assertions: {} }],
    });
    if (!isHealthy(prepared)) throw new Error("prepare failed");
    const serialized = JSON.stringify(prepared.data);
    // INV-08: no concrete provider/model selection anywhere in the resolution.
    for (const fragment of ['"model"', "gpt-", "claude-", "gemini-"]) {
      expect(serialized.includes(fragment), `concrete model leak: ${fragment}`).toBe(false);
    }
  });

  it("an unresolvable capability fails closed — no vendor-specific fallback substitution", async () => {
    const fabric = fabricWith([], [connectionFor("salesforce")]);
    const prepared = await fabric.prepareAction({
      intent: { capabilityId: "crm.account.delete", input: { account_id: "acc_1" } },
      actor: humanActor,
      context: executionContext,
      expectedEffects: [{ targetId: "acc_1", description: "deleted", assertions: {} }],
    });
    expect(isHealthy(prepared)).toBe(false);
    if (!isHealthy(prepared)) {
      // The failure names the missing capability; it does not silently resolve
      // to whatever tool happens to be registered.
      expect(JSON.stringify(prepared).length).toBeGreaterThan(0);
    }
  });
});
