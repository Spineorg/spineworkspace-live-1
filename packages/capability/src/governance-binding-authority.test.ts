import { describe, expect, it } from "vitest";
import type { ExecutionBindingAuthority } from "./binding-authority";
import { createCanonicalRegistry } from "./catalog";
import type { ResolvedCapability } from "./contracts";
import { createExecutionPlan } from "./execution-plan";
import {
  TENANT,
  WORKSPACE,
  emailSendEffects,
  emailSendInput,
  executionContext,
  humanActor,
} from "./fixtures";
import { evaluate, policySnapshot } from "./governance";

const registry = createCanonicalRegistry();
const semantic = registry.getSemantic("email.send");
const tool = registry.getTool("gmail.email.send@2");
if (!semantic || !tool) throw new Error("canonical email capability fixture missing");

const hostBinding: ExecutionBindingAuthority = {
  kind: "host_binding",
  id: "cnb_gmail_host",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  grantedScopes: tool.scopes,
  authorizationStatus: "active",
  health: "healthy",
};

const resolved: ResolvedCapability = {
  semanticCapability: semantic,
  toolCapability: tool,
  connectionId: hostBinding.id,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
};

async function planForHost() {
  return createExecutionPlan({
    resolved,
    actor: humanActor,
    context: executionContext,
    normalizedInput: emailSendInput,
    expectedEffects: emailSendEffects,
    idempotencyKey: "idem_host_binding",
    createdAt: "2026-09-14T09:30:00.000Z",
  });
}

describe("Governance execution binding authority", () => {
  it("evaluates a healthy active host binding without coercing it to Connection", async () => {
    const plan = await planForHost();
    const decision = await evaluate({
      actor: humanActor,
      resolved,
      binding: hostBinding,
      plan,
      policy: policySnapshot(TENANT),
      context: executionContext,
      now: new Date("2026-09-14T09:30:00.000Z"),
    });

    expect(decision.decision).toBe("approval_required");
    expect(decision.reasonCodes).not.toContain("connection_mismatch");
    expect(decision.reasonCodes).not.toContain("host_binding_unavailable");
  });

  it("blocks a revoked host authorization before approval can grant authority", async () => {
    const plan = await planForHost();
    const decision = await evaluate({
      actor: humanActor,
      resolved,
      binding: { ...hostBinding, authorizationStatus: "revoked" },
      plan,
      policy: policySnapshot(TENANT),
      context: executionContext,
      now: new Date("2026-09-14T09:30:00.000Z"),
    });

    expect(decision.decision).toBe("blocked");
    expect(decision.reasonCodes).toContain("host_authorization_revoked");
  });

  it("retains the legacy operational Connection input as a compatibility path", async () => {
    const operational: ExecutionBindingAuthority = {
      kind: "operational_connection",
      id: hostBinding.id,
      tenantId: TENANT,
      workspaceId: WORKSPACE,
      grantedScopes: tool.scopes,
      status: "healthy",
    };
    const plan = await planForHost();
    const decision = await evaluate({
      actor: humanActor,
      resolved,
      binding: operational,
      plan,
      policy: policySnapshot(TENANT),
      context: executionContext,
      now: new Date("2026-09-14T09:30:00.000Z"),
    });

    expect(decision.decision).toBe("approval_required");
  });
});
