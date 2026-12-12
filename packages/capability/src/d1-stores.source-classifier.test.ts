import { describe, expect, it } from "vitest";
import type { Connection } from "./contracts";
import { createConnectionSourceClassifier } from "./d1-stores";

const base: Omit<Connection, "id" | "connectorId" | "connectionType" | "provider"> = {
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  grantedScopes: [],
  status: "healthy",
};

function connection(
  id: string,
  connectorId: string,
  connectionType: string,
  provider: string
): Connection {
  return { ...base, id, connectorId, connectionType, provider };
}

describe("createConnectionSourceClassifier", () => {
  it("classifies explicitly configured managed connector ids", () => {
    const classify = createConnectionSourceClassifier({
      managedConnectorIds: ["pipedream-connect"],
      nativeConnectorIds: ["iw-salesforce"],
    });

    expect(classify(connection("a", "pipedream-connect", "salesforce", "salesforce"))).toBe(
      "managed"
    );
    expect(classify(connection("b", "iw-salesforce", "salesforce", "salesforce"))).toBe(
      "iw-native"
    );
  });

  it("supports connection-type classification without embedding provider names", () => {
    const classify = createConnectionSourceClassifier({
      managedConnectionTypes: ["managed_action_runtime"],
      nativeConnectionTypes: ["native_oauth"],
    });

    expect(classify(connection("a", "connector-a", "managed_action_runtime", "crm-a"))).toBe(
      "managed"
    );
    expect(classify(connection("b", "connector-b", "native_oauth", "crm-b"))).toBe("iw-native");
  });

  it("fails closed for unclassified connections", () => {
    const classify = createConnectionSourceClassifier({
      managedConnectorIds: ["managed-known"],
      nativeConnectorIds: ["native-known"],
    });

    expect(classify(connection("x", "unknown", "unknown", "salesforce"))).toBeNull();
  });

  it("rejects ambiguous configuration rather than silently choosing a source", () => {
    expect(() =>
      createConnectionSourceClassifier({
        managedConnectorIds: ["same"],
        nativeConnectorIds: ["same"],
      })
    ).toThrow(/ambiguous/i);
  });
});
