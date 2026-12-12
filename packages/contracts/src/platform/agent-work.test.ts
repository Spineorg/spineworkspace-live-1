import { describe, expect, it } from "vitest";
import type {
  SpineAgentWork,
  AgentTask,
  AgentArtifactProposal,
  AgentExecutionReceiptReference,
  WorkbenchSurface,
  AuthorizedWorkbenchContext,
} from "./index";

describe("Agent Work & Platform Contracts Validation", () => {
  it("validates SpineAgentWork contract structure and status transitions", () => {
    const task: AgentTask = {
      taskId: "task-01",
      assignedAgentRole: "spine_schema_agent",
      objective: "Validate foreign key mappings",
      requiredCapabilities: ["schema.validate"],
      status: "completed",
      inputContextRefs: ["spine.account:acc_01"],
      outputArtifactRefs: ["art-schema-01"],
      startedAt: "2026-10-14T10:00:00Z",
      completedAt: "2026-10-14T10:02:00Z",
    };

    const work: SpineAgentWork = {
      workId: "work-renewal-2026",
      tenantId: "spineworkspace",
      workspaceId: "ws_default",
      workbenchId: "wb_account_success",
      initiatedBy: {
        type: "human",
        principalId: "usr_alice",
      },
      coordinatorAgentId: "spine_twin",
      goal: "Analyze customer renewal exposure",
      contextSnapshotRef: "snap:20261014:acc01",
      tasks: [task],
      artifacts: ["art-schema-01"],
      evidenceRefs: ["ev_telemetry_01"],
      requiredCapabilities: ["crm.account.read", "crm.account.update"],
      policyRef: "dec_approve_24m_renewal",
      status: "running",
      version: 1,
      createdAt: "2026-10-14T10:00:00Z",
      updatedAt: "2026-10-14T10:02:00Z",
    };

    expect(work.workId).toBe("work-renewal-2026");
    expect(work.coordinatorAgentId).toBe("spine_twin");
    expect(work.tasks.length).toBe(1);
    expect(work.tasks[0].status).toBe("completed");
    expect(work.tasks[0].assignedAgentRole).toBe("spine_schema_agent");
  });

  it("validates AgentArtifactProposal separated evaluation and promotion lifecycle", () => {
    const proposal: AgentArtifactProposal = {
      artifactId: "art-schema-01",
      workId: "work-renewal-2026",
      producerAgentRole: "spine_schema_agent",
      artifactType: "schema_proposal",
      title: "BridgeKey Foreign Key Mapping",
      version: 1,
      contentSummary: "Normalized BridgeKey mapping",
      validationStatus: "validated_by_evaluator",
      promotionStatus: "promoted",
      promotionPolicyRef: "pol_schema_registry_promote",
      promotionAuthorizedBy: "usr_schema_governor",
      promotedToRegistry: true,
      createdAt: "2026-10-14T10:01:00Z",
    };

    expect(proposal.artifactType).toBe("schema_proposal");
    expect(proposal.validationStatus).toBe("validated_by_evaluator");
    expect(proposal.promotionStatus).toBe("promoted");
    expect(proposal.promotionPolicyRef).toBe("pol_schema_registry_promote");
    expect(proposal.promotionAuthorizedBy).toBe("usr_schema_governor");
    expect(proposal.promotedToRegistry).toBe(true);
  });

  it("validates AgentExecutionReceiptReference cryptographic schema, hash-chaining, and reconciliation status", () => {
    const receipt: AgentExecutionReceiptReference = {
      receiptId: "rcp_hermes_02",
      actionRef: "crm.account.update",
      policyRef: "dec_approve_24m_renewal",
      workId: "work-renewal-2026",
      taskId: "task-01",
      executedBy: "hermes_runtime",
      signingIdentity: "hermes-signer-v1@system",
      payloadDigest: "sha256:d8e8fca2dc0f896fd7cb4cb0031ba249",
      cryptographicSignature: "sig_ed25519_valid_proof_hash",
      previousReceiptId: "rcp_hermes_01",
      executionStatus: "executed",
      reconciliationStatus: "reconciled",
      timestamp: "2026-10-14T10:05:00Z",
    };

    expect(receipt.executedBy).toBe("hermes_runtime");
    expect(receipt.receiptId).toMatch(/^rcp_hermes_/);
    expect(receipt.signingIdentity).toBe("hermes-signer-v1@system");
    expect(receipt.payloadDigest).toMatch(/^sha256:/);
    expect(receipt.cryptographicSignature).toBeTruthy();
    expect(receipt.previousReceiptId).toBe("rcp_hermes_01");
    expect(receipt.executionStatus).toBe("executed");
    expect(receipt.reconciliationStatus).toBe("reconciled");
  });

  it("validates WorkbenchSurface and AuthorizedWorkbenchContext contracts", () => {
    const surfaces: WorkbenchSurface[] = ["workbench", "canvas", "twin", "library"];
    expect(surfaces.length).toBe(4);

    const authContext: AuthorizedWorkbenchContext = {
      principalId: "usr_alice",
      tenantId: "spineworkspace",
      workspaceId: "ws_01",
      primaryDomainId: "account_success",
      domainAccessMode: "single_domain",
      allowedDomainIds: ["account_success"],
      allowedCapabilities: ["workbench.read"],
      permissionsRef: "perm:usr_alice:account_success",
    };

    expect(authContext.domainAccessMode).toBe("single_domain");
    expect(authContext.allowedDomainIds).toContain("account_success");
  });
});
