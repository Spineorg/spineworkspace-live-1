import { describe, it, expect, beforeEach, vi } from "vitest";
import { HITLOrchestrator } from "./hitl-orchestrator";
import type { HITLRequest, AIProposal, HumanApproval } from "./hitl-orchestrator";

describe("HITL Orchestrator", () => {
  let orchestrator: HITLOrchestrator;
  let mockEnv: any;
  let mockDb: any;

  beforeEach(() => {
    mockDb = {
      insertHITLRequest: vi.fn(),
      getHITLRequest: vi.fn(),
      insertProposal: vi.fn(),
      getProposal: vi.fn(),
      getProposalForRequest: vi.fn(),
      insertApproval: vi.fn(),
      getApprovalForProposal: vi.fn(),
      insertExecution: vi.fn(),
      updateExecution: vi.fn(),
      getExecutionForApproval: vi.fn(),
    };

    mockEnv = {
      INTELLIGENCE: {
        fetch: vi.fn(),
      },
    };

    orchestrator = new HITLOrchestrator(mockEnv, mockDb);
  });

  describe("Step 1: Capture Intent", () => {
    it("should capture human intent and store in DB", async () => {
      const mockContext = {
        get: vi.fn((key) => {
          const map: any = {
            "x-tenant-id": "tenant-123",
            "user-id": "user-456",
            "x-request-id": "req-789",
            workspace: "workspace-001",
            department: "sales",
            entity: "account-xyz",
          };
          return map[key];
        }),
        req: {
          header: vi.fn(() => "ui"),
        },
      };

      const request = await orchestrator.captureIntent(
        mockContext as any,
        "Create follow-up task for Acme Corp"
      );

      expect(request.intent).toBe("Create follow-up task for Acme Corp");
      expect(request.tenantId).toBe("tenant-123");
      expect(request.userId).toBe("user-456");
      expect(mockDb.insertHITLRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "Create follow-up task for Acme Corp",
        })
      );
    });
  });

  describe("Step 2: Generate Proposal", () => {
    it("should call Intelligence service and store proposal", async () => {
      const mockRequest: HITLRequest = {
        id: "req-1",
        tenantId: "tenant-123",
        userId: "user-456",
        intent: "Send renewal email",
        context: {},
        metadata: {
          source: "ui",
          timestamp: Date.now(),
          requestId: "req-789",
        },
      };

      const mockProposal: AIProposal = {
        id: "prop-1",
        hitlRequestId: "req-1",
        reasoning: "User wants to send renewal reminder",
        proposedAction: {
          type: "send_email",
          parameters: {
            to: "customer@example.com",
            template: "renewal-reminder",
          },
          expectedOutcome: "Email sent successfully",
          riskLevel: "low",
        },
        confidenceScore: 0.95,
        generatedAt: Date.now(),
      };

      mockEnv.INTELLIGENCE.fetch.mockResolvedValue(
        new Response(JSON.stringify(mockProposal), { status: 200 })
      );

      const proposal = await orchestrator.generateProposal(mockRequest);

      expect(proposal.proposedAction.type).toBe("send_email");
      expect(proposal.confidenceScore).toBe(0.95);
      expect(mockDb.insertProposal).toHaveBeenCalledWith(
        expect.objectContaining({
          hitlRequestId: "req-1",
        })
      );
    });
  });

  describe("Step 3: Wait for Approval", () => {
    it("should wait for human approval", async () => {
      const mockApproval: HumanApproval = {
        id: "app-1",
        proposalId: "prop-1",
        userId: "user-456",
        approved: true,
        feedback: "Looks good, approved",
        approvedAt: Date.now(),
      };

      mockDb.getApprovalForProposal.mockResolvedValue(mockApproval);

      const approval = await orchestrator.waitForApproval("prop-1", 5000);

      expect(approval).toBeDefined();
      expect(approval?.approved).toBe(true);
    });

    it("should timeout if no approval received", async () => {
      mockDb.getApprovalForProposal.mockResolvedValue(null);

      const approval = await orchestrator.waitForApproval("prop-1", 100);

      expect(approval).toBeNull();
    });
  });

  describe("Step 4: Submit Approval", () => {
    it("should submit human approval", async () => {
      const approval = await orchestrator.submitApproval("prop-1", "user-456", true, "Approved");

      expect(approval.approved).toBe(true);
      expect(approval.feedback).toBe("Approved");
      expect(mockDb.insertApproval).toHaveBeenCalledWith(
        expect.objectContaining({
          approved: true,
        })
      );
    });

    it("should submit rejection", async () => {
      const approval = await orchestrator.submitApproval(
        "prop-1",
        "user-456",
        false,
        "Does not look right"
      );

      expect(approval.approved).toBe(false);
      expect(approval.feedback).toBe("Does not look right");
    });
  });

  describe("Step 5: Execute Action", () => {
    it("should execute approved action and return success", async () => {
      const mockProposal: AIProposal = {
        id: "prop-1",
        hitlRequestId: "req-1",
        reasoning: "Send email",
        proposedAction: {
          type: "send_email",
          parameters: { to: "user@example.com" },
          expectedOutcome: "Email sent",
          riskLevel: "low",
        },
        confidenceScore: 0.9,
        generatedAt: Date.now(),
      };

      const mockApproval: HumanApproval = {
        id: "app-1",
        proposalId: "prop-1",
        userId: "user-456",
        approved: true,
        approvedAt: Date.now(),
      };

      mockDb.getProposal.mockResolvedValue(mockProposal);
      mockDb.updateExecution.mockResolvedValue(undefined);

      const result = await orchestrator.executeApprovedAction(mockApproval);

      expect(result.status).toBe("success");
      expect(mockDb.insertExecution).toHaveBeenCalled();
    });

    it("should handle rejection", async () => {
      const mockApproval: HumanApproval = {
        id: "app-1",
        proposalId: "prop-1",
        userId: "user-456",
        approved: false,
        approvedAt: Date.now(),
      };

      const result = await orchestrator.executeApprovedAction(mockApproval);

      expect(result.status).toBe("failed");
      expect(result.error).toContain("rejected");
    });
  });

  describe("Flow State", () => {
    it("should return complete flow state", async () => {
      const mockRequest: HITLRequest = {
        id: "req-1",
        tenantId: "tenant-123",
        userId: "user-456",
        intent: "Test intent",
        context: {},
        metadata: {
          source: "ui",
          timestamp: Date.now(),
          requestId: "req-789",
        },
      };

      const mockProposal: AIProposal = {
        id: "prop-1",
        hitlRequestId: "req-1",
        reasoning: "Test proposal",
        proposedAction: {
          type: "send_email",
          parameters: {},
          expectedOutcome: "Success",
          riskLevel: "low",
        },
        confidenceScore: 0.9,
        generatedAt: Date.now(),
      };

      const mockApproval: HumanApproval = {
        id: "app-1",
        proposalId: "prop-1",
        userId: "user-456",
        approved: true,
        approvedAt: Date.now(),
      };

      mockDb.getHITLRequest.mockResolvedValue(mockRequest);
      mockDb.getProposalForRequest.mockResolvedValue(mockProposal);
      mockDb.getApprovalForProposal.mockResolvedValue(mockApproval);
      mockDb.getExecutionForApproval.mockResolvedValue({
        status: "success",
        output: { emailId: "email-123" },
      });

      const state = await orchestrator.getFlowState("req-1");

      expect(state.request).toBeDefined();
      expect(state.proposal).toBeDefined();
      expect(state.approval).toBeDefined();
      expect(state.execution).toBeDefined();
      expect(state.stage).toBe("completed");
    });

    it("should determine stage from state", async () => {
      mockDb.getHITLRequest.mockResolvedValue({ id: "req-1" });
      mockDb.getProposalForRequest.mockResolvedValue(null);

      const state = await orchestrator.getFlowState("req-1");

      expect(state.stage).toBe("generating-proposal");
    });
  });

  describe("Error Handling", () => {
    it("should handle proposal generation failure gracefully", async () => {
      const mockRequest: HITLRequest = {
        id: "req-1",
        tenantId: "tenant-123",
        userId: "user-456",
        intent: "Test",
        context: {},
        metadata: {
          source: "ui",
          timestamp: Date.now(),
          requestId: "req-789",
        },
      };

      mockEnv.INTELLIGENCE.fetch.mockRejectedValue(new Error("Intelligence service error"));

      try {
        await orchestrator.generateProposal(mockRequest);
        expect.fail("Should have thrown");
      } catch (error) {
        expect(String(error)).toContain("Intelligence service error");
      }
    });

    it("should handle execution failure gracefully", async () => {
      const mockProposal: AIProposal = {
        id: "prop-1",
        hitlRequestId: "req-1",
        reasoning: "Test",
        proposedAction: {
          type: "send_email",
          parameters: {},
          expectedOutcome: "Success",
          riskLevel: "low",
        },
        confidenceScore: 0.9,
        generatedAt: Date.now(),
      };

      const mockApproval: HumanApproval = {
        id: "app-1",
        proposalId: "prop-1",
        userId: "user-456",
        approved: true,
        approvedAt: Date.now(),
      };

      mockDb.getProposal.mockResolvedValue(mockProposal);
      mockDb.updateExecution.mockRejectedValue(new Error("Execution failed"));

      const result = await orchestrator.executeApprovedAction(mockApproval);

      expect(result.status).toBe("failed");
      expect(result.error).toBeDefined();
    });
  });
});
