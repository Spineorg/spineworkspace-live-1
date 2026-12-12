import { describe, expect, it } from "vitest";

import { CapabilityRegistry, classifyForDiscovery } from "./registry";
import type { SemanticCapability, ToolCapability } from "./contracts";

const writeSemantic: SemanticCapability = Object.freeze({
  id: "crm.account.update",
  domain: "crm",
  name: "account.update",
  description: "Update a CRM account record.",
  inputSchema: { type: "object", properties: {} } as const,
});

const readSemantic: SemanticCapability = Object.freeze({
  id: "crm.account.read",
  domain: "crm",
  name: "account.read",
  description: "Read a CRM account record.",
  inputSchema: { type: "object", properties: {} } as const,
});

const writeTool: ToolCapability = Object.freeze({
  id: "salesforce.account.update@1",
  capabilityId: "crm.account.update",
  provider: "salesforce",
  version: "1",
  connectionType: "salesforce",
  operation: "account.update",
  inputSchema: { type: "object", properties: {} } as const,
  riskClass: "medium",
  reversibility: "reversible",
  effectSignature: { kind: "mutation", operation: "update", targetType: "crm.account" } as const,
  scopes: ["crm:write"] as const,
  enabled: true, // discovered as enabled — the gate must force this off
});

const readTool: ToolCapability = Object.freeze({
  id: "salesforce.account.read@1",
  capabilityId: "crm.account.read",
  provider: "salesforce",
  version: "1",
  connectionType: "salesforce",
  operation: "account.read",
  inputSchema: { type: "object", properties: {} } as const,
  riskClass: "read",
  reversibility: "reversible",
  effectSignature: { kind: "query", operation: "read", targetType: "crm.account" } as const,
  scopes: ["crm:read"] as const,
  enabled: true,
});

describe("default-deny on discovery (09 §8 rule 3 / §5 step 4)", () => {
  it("forces enabled=false and flags review for a newly discovered write-capable tool", () => {
    const classification = classifyForDiscovery(writeTool);
    expect(classification.reviewRequired).toBe(true);
    expect(classification.tool.enabled).toBe(false);
    expect(classification.reason).toBeDefined();
  });

  it("leaves a newly discovered read capability enabled and not review-gated", () => {
    const classification = classifyForDiscovery(readTool);
    expect(classification.reviewRequired).toBe(false);
    expect(classification.tool.enabled).toBe(true);
    expect(classification.reason).toBeUndefined();
  });

  it("registerDiscoveredTool persists the default-denied write tool as disabled", () => {
    const registry = new CapabilityRegistry([writeSemantic, readSemantic]);
    const result = registry.registerDiscoveredTool(writeTool);
    expect(result.reviewRequired).toBe(true);
    const stored = registry.getTool(writeTool.id);
    expect(stored?.enabled).toBe(false);
  });

  it("registerDiscoveredTool leaves a discovered read tool enabled", () => {
    const registry = new CapabilityRegistry([writeSemantic, readSemantic]);
    const result = registry.registerDiscoveredTool(readTool);
    expect(result.reviewRequired).toBe(false);
    expect(registry.getTool(readTool.id)?.enabled).toBe(true);
  });

  it("does not change registerTool semantics for already-reviewed tools", () => {
    // A tool explicitly reviewed-and-enabled through the ordinary path keeps its flag.
    const registry = new CapabilityRegistry([writeSemantic]);
    registry.registerTool(writeTool);
    expect(registry.getTool(writeTool.id)?.enabled).toBe(true);
  });

  it("treats a write-class tool as write-capable even if its op is read", () => {
    const oddTool: ToolCapability = Object.freeze({
      ...readTool,
      id: "salesforce.account.read.risky@1",
      riskClass: "high",
    });
    const classification = classifyForDiscovery(oddTool);
    expect(classification.reviewRequired).toBe(true);
    expect(classification.tool.enabled).toBe(false);
  });
});
