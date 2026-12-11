import { describe, expect, it } from "vitest";

import { FabricValidationError } from "./errors.ts";
import type { LoadedManifest } from "./load-manifests.ts";
import { validateManifests } from "./validate-manifests.ts";

function doc(
  kind: string,
  id: string,
  spec: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): LoadedManifest {
  return {
    file: `/tmp/${id}.yaml`,
    relativePath: `config/fabric/manifests/${id}.yaml`,
    raw: {
      apiVersion: "spineworkspace.io/v1",
      kind,
      metadata: { id, version: "1.0.0", owner: "platform" },
      spec,
      ...extra,
    },
  };
}

describe("validateManifests", () => {
  it("accepts a valid Environment manifest", () => {
    const manifests = validateManifests([doc("Environment", "test", { deploy: "test", name: "test" })]);
    expect(manifests).toHaveLength(1);
  });

  it("rejects unknown kind", () => {
    const loaded: LoadedManifest[] = [
      {
        file: "x.yaml",
        relativePath: "x.yaml",
        raw: {
          apiVersion: "spineworkspace.io/v1",
          kind: "NotAKind",
          metadata: { id: "x" },
          spec: {},
        },
      },
    ];
    expect(() => validateManifests(loaded)).toThrow(FabricValidationError);
  });

  it("rejects unsupported apiVersion", () => {
    const loaded: LoadedManifest[] = [
      {
        file: "x.yaml",
        relativePath: "x.yaml",
        raw: {
          apiVersion: "other/v1",
          kind: "Environment",
          metadata: { id: "test", version: "1.0.0" },
          spec: { deploy: "test" },
        },
      },
    ];
    expect(() => validateManifests(loaded)).toThrow(FabricValidationError);
  });

  it("rejects duplicate IDs", () => {
    const a = doc("Environment", "dup", { deploy: "test" });
    const b = doc("Environment", "dup", { deploy: "test" });
    expect(() => validateManifests([a, b])).toThrow(FabricValidationError);
  });

  it("rejects missing policyRef target", () => {
    const cap = doc("Capability", "crm.read", {
      policyRef: "governance/missing",
    });
    expect(() => validateManifests([cap])).toThrow(FabricValidationError);
  });

  it("rejects cyclic extends", () => {
    const a = doc("Environment", "a", { deploy: "a" }, { extends: ["Environment/b"] });
    const b = doc("Environment", "b", { deploy: "b" }, { extends: ["Environment/a"] });
    expect(() => validateManifests([a, b])).toThrow(FabricValidationError);
  });

  it("rejects embedded secret strings", () => {
    const bad = doc("Host", "bad", { token: "sk-live-secret" });
    expect(() => validateManifests([bad])).toThrow(FabricValidationError);
  });

  it("resolves governance policyRef alias", () => {
    const policy = doc("Policy", "crm-read", { capability: "crm.account.read" });
    const cap = doc("Capability", "crm.account.read", { policyRef: "governance/crm-read" });
    expect(validateManifests([policy, cap])).toHaveLength(2);
  });

  it("rejects a ConfigurationView in the Bootstrap tree", () => {
    const view = doc("ConfigurationView", "org.acme", {
      scope: { level: "organization", organizationId: "org_acme" },
    });
    expect(() => validateManifests([view])).toThrow(/tenant view lane/);
  });

  it("rejects providerRefs on bootstrap capabilities", () => {
    const cap: LoadedManifest = {
      file: "config/fabric/manifests/capabilities/x.capability.yaml",
      relativePath: "config/fabric/manifests/capabilities/x.capability.yaml",
      raw: {
        apiVersion: "spineworkspace.io/v1",
        kind: "Capability",
        metadata: { id: "x.read", version: "1.0.0", owner: "platform" },
        spec: { providerRefs: ["Connector/salesforce"], policyRef: "governance/crm-read" },
      },
    };
    const policy = doc("Policy", "crm-read", { capability: "crm.account.read" });
    expect(() => validateManifests([policy, cap])).toThrow(FabricValidationError);
  });
});
