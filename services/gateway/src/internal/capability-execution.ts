/**
 * Legacy capability execution entry.
 *
 * External execution must enter Govern prepare and Hermes; this entry refuses
 * execution so it cannot bypass governance or directly publish provider state.
 */
import type { SqlStore } from "@spineworkspace/contracts/infrastructure";
import type { Env } from "../index";

export interface ExecutionResult {
  success: boolean;
  spineEntityId?: string;
  spineEntityType?: string;
  providerResult?: Record<string, unknown>;
  signalEmitted?: boolean;
  error?: string;
}

export interface CapabilityExecutionPlan {
  capabilityId: string;
  provider: string;
  providerConfigKey: string;
  connectionId: string;
  request: {
    method: string;
    endpoint: string;
    data: Record<string, unknown>;
  };
  review: Record<string, unknown>;
  activeContext: {
    contextId: string;
    entityType: string;
    entityId: string;
  };
}

/**
 * Executes an approved capability plan and writes the result to the Spine.
 * Returns the Spine entity ID/type for projection refresh and signal emission.
 */
export async function executeApprovedPlan(
  db: SqlStore,
  env: Env,
  plan: CapabilityExecutionPlan,
  actor: { tenantId: string; userId: string }
): Promise<ExecutionResult> {
  void db;
  void env;
  void plan;
  void actor;
  return {
    success: false,
    error: "governed_execution_unavailable",
  };

  // External dispatch belongs to Hermes after Govern prepare.
}

export function resultReference(
  capabilityId: string,
  providerResult: unknown
): Record<string, unknown> {
  const record =
    providerResult && typeof providerResult === "object"
      ? (providerResult as Record<string, unknown>)
      : {};

  switch (capabilityId) {
    case "slack.message.send":
      return { channel: record.channel, timestamp: record.ts };
    case "gmail.message.send":
      return { messageId: record.id, threadId: record.threadId };
    case "google-calendar.event.create":
      return { eventId: record.id, htmlLink: record.htmlLink };
    case "jira.issue.create":
      return { issueId: record.id, issueKey: record.key };
    default:
      return {};
  }
}

