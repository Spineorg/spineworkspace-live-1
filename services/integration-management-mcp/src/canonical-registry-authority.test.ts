import { describe, it, expect } from "vitest";
import { TOOL_CAPABILITIES, type ToolCapability } from "@spineworkspace/capability";
import {
  admitCanonicalTool,
  canonicalSemantic,
  requireCanonicalSemantic,
  registryDeclarationEvidence,
} from "./canonical-registry-authority";
const native = (): ToolCapability => {
  const row = TOOL_CAPABILITIES.find((t) => t.id === "hubspot.account.update@2");
  if (!row) throw new Error("seed missing");
  return { ...row, sourceKind: "iw-native", route: "connector" };
};
const read = (): ToolCapability => ({
  ...native(),
  id: "host-repo-read@1",
  capabilityId: "repo.read",
  provider: "github",
  sourceKind: "host",
  route: "mcp_pool",
  transport: "mcp",
  riskClass: "read",
  reversibility: "reversible",
  operation: "company-read",
  effectSignature: {
    kind: "account",
    operation: "read",
    targetType: "company",
  },
});
const approved = {
  sourceKind: "iw-native",
  registrationOrigin: "canonical_seed",
  reviewStatus: "approved",
} as const;
describe("canonical L1 runtime admission", () => {
  it("derives immutable semantics and policy from L1", () => {
    const value = canonicalSemantic("crm.account.update");
    expect(value?.inputSchema.required).toEqual(["accountId", "fields"]);
    expect(value?.policyRefs).toEqual(["capability.write.default"]);
    expect(canonicalSemantic("invented.read")).toBeUndefined();
  });
  it("rejects reused ids with broadened schemas", () => {
    const value = canonicalSemantic("crm.account.update");
    if (!value) throw new Error("missing");
    expect(() => requireCanonicalSemantic({ ...value, inputSchema: { type: "object" } })).toThrow(
      "semantic_contract_drift"
    );
  });
  it("allows exact reviewed native definitions without creating a connection", () => {
    expect(admitCanonicalTool(native(), approved)).toEqual({
      tool: native(),
      reason: null,
    });
  });
  it("cannot change a known operation, scope, schema, effect or risk while preserving its id", () => {
    for (const change of [
      { operation: "delete" },
      { scopes: [] },
      { inputSchema: { type: "object" } },
      { riskClass: "read" },
      {
        effectSignature: {
          kind: "account",
          operation: "delete",
          targetType: "company",
        },
      },
    ])
      expect(
        admitCanonicalTool({ ...native(), ...change } as ToolCapability, approved).tool.enabled
      ).toBe(false);
  });
  it("keeps unknown routes and disabled declarations unavailable", () => {
    expect(admitCanonicalTool({ ...native(), provider: "invented" }, approved).tool.enabled).toBe(
      false
    );
    const tool = TOOL_CAPABILITIES.find((t) => t.id === "internal.http.request@1");
    if (!tool) throw new Error("missing");
    expect(
      admitCanonicalTool(
        { ...tool, enabled: true, sourceKind: "iw-native", route: "connector" },
        approved
      ).tool.enabled
    ).toBe(false);
  });
  it("never treats a discovered write approval label as a reviewed source definition", () => {
    expect(
      admitCanonicalTool(native(), {
        ...approved,
        registrationOrigin: "discovered",
      })
    ).toMatchObject({
      reason: "write_policy_review_required",
      tool: { enabled: false },
    });
  });
  it("admits a declared host read but does not grant access or promote it to a write", () => {
    const registration = {
      sourceKind: "host",
      registrationOrigin: "discovered",
      reviewStatus: "pending",
    } as const;
    expect(admitCanonicalTool(read(), registration).tool.enabled).toBe(true);
    expect(
      admitCanonicalTool(
        {
          ...read(),
          effectSignature: {
            kind: "account",
            operation: "delete",
            targetType: "company",
          },
        },
        registration
      ).tool.enabled
    ).toBe(false);
  });
  it("rejects malformed registration and mismatched custody", () => {
    expect(() => admitCanonicalTool(native(), { ...approved, sourceKind: "host" })).toThrow(
      "tool_source_mismatch"
    );
  });
  it("binds diagnostics to both declaration sources and states reviews are not permission", async () => {
    const proof = await registryDeclarationEvidence();
    expect(proof.declarationHash).toMatch(/^[a-f0-9]{64}$/);
    expect(proof).toMatchObject({
      semanticCount: 185,
      integrationCount: 94,
      snapshotReviewsAuthorizeExecution: false,
      runtimeAuthorization: "tenant_binding_and_governance",
    });
  });
});
