import { ApiError } from "../errors.js";
import { pathSegment, type GovernedTransport } from "../transport.js";
import type {
  HandoffDecisionResult,
  HandoffStateResponse,
  PreparedHandoff,
  TwinProposal,
} from "../workbench-types.js";

/**
 * Governed execution: proposal → package → approval → host → verified outcome.
 *
 * Only a Twin proposal the Gateway marked executable can be prepared, so a
 * workbench cannot invent a capability, target, or route. Read-class packages
 * are auto-approved by Gateway policy; write-class ones wait for `approve`.
 */
export function createExecutionApi(transport: GovernedTransport) {
  const decide = (packageId: string, decision: "approved" | "rejected", reason?: string) =>
    transport.request<HandoffDecisionResult>(
      `/api/v1/handoff/${pathSegment(packageId, "packageId")}/approve`,
      { method: "POST", body: { decision, ...(reason ? { reason } : {}) } }
    );

  return {
    prepare: (proposal: TwinProposal) => {
      if (!proposal.executable || !proposal.prepare_body) {
        return Promise.reject(
          new ApiError(
            proposal.governance?.note || "This proposal is not executable.",
            409,
            proposal.non_executable_reason || "proposal_not_executable",
            proposal
          )
        );
      }
      return transport.request<PreparedHandoff>("/api/v1/handoff/prepare", {
        method: "POST",
        body: { ...proposal.prepare_body },
      });
    },

    /** Call only after the user has reviewed the package and explicitly approved it. */
    approve: (packageId: string, reason?: string) => decide(packageId, "approved", reason),

    reject: (packageId: string, reason?: string) => decide(packageId, "rejected", reason),

    /** State, history and outcomes, for reconciliation and receipts. */
    state: (packageId: string) =>
      transport.request<HandoffStateResponse>(
        `/api/v1/handoff/${pathSegment(packageId, "packageId")}/state`
      ),
  };
}
