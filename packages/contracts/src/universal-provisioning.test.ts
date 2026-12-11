import { describe, expect, it } from "vitest";
import {
  authorizedProvisioningCommandSchema,
  parseProvisioningBindingProjection,
  provisioningBindingProjectionSchema,
  provisioningCommandSchema,
  provisioningResourceDefinitionSchema,
  provisioningResourceKinds,
  type ProvisioningAuthorityScope,
} from "./universal-provisioning";

const authority: ProvisioningAuthorityScope = {
  scope: "workspace",
  targetId: "workspace-a",
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  principalId: "actor-a",
  environmentId: null,
};
const instant = "2026-11-14T22:00:00.000Z";

describe("universal provisioning contract", () => {
  it("supports all eight resource families without granting installation authority", () => {
    for (const kind of provisioningResourceKinds) {
      const definition = provisioningResourceDefinitionSchema.parse({
        version: "provisioning-resource.v1",
        resourceId: `fixture-${kind}`,
        kind,
        provisioner: kind === "infrastructure" ? "deployment_pipeline" : "gateway_activation",
        supportedScopes: kind === "infrastructure" ? ["environment"] : ["workspace"],
        requiredCapabilities: [],
        dependencies: [],
        configurationSchemaRef: null,
      });
      expect(definition.kind).toBe(kind);
      expect(definition).not.toHaveProperty("authority");
      expect(definition).not.toHaveProperty("credential");
    }
  });

  it("rejects identity and target IDs supplied in a client command", () => {
    const result = provisioningCommandSchema.safeParse({
      version: "provisioning-command.v1",
      resourceId: "hubspot",
      operation: "activate",
      targetScope: "workspace",
      configurationRef: "config:hubspot",
      idempotencyKey: "10000000-0000-4000-8000-000000000001",
      expectedBindingVersion: null,
      tenantId: "forged-tenant",
      targetId: "forged-workspace",
      principalId: "forged-user",
    });
    expect(result.success).toBe(false);
  });

  it("requires the authorized internal scope to match the requested scope", () => {
    const result = authorizedProvisioningCommandSchema.safeParse({
      version: "provisioning-command.v1",
      resourceId: "hubspot",
      operation: "activate",
      targetScope: "user",
      configurationRef: null,
      idempotencyKey: "10000000-0000-4000-8000-000000000002",
      expectedBindingVersion: null,
      authority,
    });
    expect(result.success).toBe(false);
  });

  it("models role ownership as an explicit tenant-scoped authority", () => {
    expect(
      authorizedProvisioningCommandSchema.parse({
        version: "provisioning-command.v1",
        resourceId: "tool:account-update",
        operation: "authorize",
        targetScope: "role",
        configurationRef: null,
        idempotencyKey: "10000000-0000-4000-8000-000000000003",
        expectedBindingVersion: null,
        authority: {
          scope: "role",
          targetId: "role:operator",
          tenantId: "tenant-a",
          workspaceId: null,
          principalId: "actor-a",
          environmentId: null,
        },
      }).authority.targetId
    ).toBe("role:operator");
  });

  it.each(["user", "organization"] as const)(
    "models one connector binding subject at %s scope",
    (subjectScope) => {
      const targetId = subjectScope === "user" ? "user:operator" : "organization:customer-zero";
      expect(
        authorizedProvisioningCommandSchema.parse({
          version: "provisioning-command.v1",
          resourceId: "connector:salesforce",
          operation: "authorize",
          targetScope: subjectScope,
          configurationRef: null,
          idempotencyKey:
            subjectScope === "user"
              ? "10000000-0000-4000-8000-000000000004"
              : "10000000-0000-4000-8000-000000000005",
          expectedBindingVersion: null,
          authority: {
            scope: subjectScope,
            targetId,
            tenantId: "tenant-a",
            workspaceId: subjectScope === "user" ? "workspace-a" : null,
            principalId: "actor-a",
            environmentId: null,
          },
        }).authority.targetId
      ).toBe(targetId);
    }
  );

  it("reserves infrastructure provisioning for the deployment pipeline", () => {
    expect(
      provisioningResourceDefinitionSchema.safeParse({
        version: "provisioning-resource.v1",
        resourceId: "worker-a",
        kind: "infrastructure",
        provisioner: "gateway_activation",
        supportedScopes: ["tenant"],
        requiredCapabilities: [],
        dependencies: [],
        configurationSchemaRef: "schema:worker",
      }).success
    ).toBe(false);
  });

  it("does not infer evidence from an active workflow state", () => {
    const projection = provisioningBindingProjectionSchema.parse({
      version: "provisioning-binding.v1",
      bindingId: "binding-a",
      bindingVersion: 1,
      resourceId: "hubspot",
      resourceKind: "connector",
      provisioner: "gateway_activation",
      authority,
      workflowState: "active",
      facts: [
        {
          dimension: "authorized",
          state: "confirmed",
          source: "gateway:grant-a",
          observedAt: instant,
          reason: null,
        },
        {
          dimension: "healthy",
          state: "not_reported",
          source: null,
          observedAt: null,
          reason: null,
        },
        {
          dimension: "verified",
          state: "not_reported",
          source: null,
          observedAt: null,
          reason: null,
        },
      ],
      auditReference: "audit:activation-a",
      updatedAt: instant,
    });
    expect(projection.workflowState).toBe("active");
    expect(projection.facts.find((fact) => fact.dimension === "healthy")?.state).toBe(
      "not_reported"
    );
    expect(projection.facts.find((fact) => fact.dimension === "verified")?.state).toBe(
      "not_reported"
    );
  });

  it("requires evidence for confirmed facts and reasons for failed facts", () => {
    for (const fact of [
      { dimension: "verified", state: "confirmed", source: null, observedAt: null, reason: null },
      { dimension: "healthy", state: "failed", source: null, observedAt: null, reason: null },
    ]) {
      expect(
        provisioningBindingProjectionSchema.safeParse({
          version: "provisioning-binding.v1",
          bindingId: "binding-a",
          bindingVersion: 1,
          resourceId: "hubspot",
          resourceKind: "connector",
          provisioner: "gateway_activation",
          authority,
          workflowState: "failed",
          facts: [fact],
          auditReference: "audit:a",
          updatedAt: instant,
        }).success
      ).toBe(false);
    }
  });

  it("fails closed when a valid projection belongs to another scope", () => {
    const input = {
      version: "provisioning-binding.v1",
      bindingId: "binding-a",
      bindingVersion: 1,
      resourceId: "hubspot",
      resourceKind: "connector",
      provisioner: "gateway_activation",
      authority,
      workflowState: "initiated",
      facts: [],
      auditReference: "audit:a",
      updatedAt: instant,
    };
    expect(parseProvisioningBindingProjection(input, authority)).not.toBeNull();
    expect(
      parseProvisioningBindingProjection(input, { ...authority, tenantId: "tenant-b" })
    ).toBeNull();
  });
});
