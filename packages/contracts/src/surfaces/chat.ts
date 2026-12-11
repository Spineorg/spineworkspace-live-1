/**
 * Chat / Brainstorming Surface Contract — Triage Hub
 *
 * The Chat surface IS the Triage Hub — the primary AI communication boundary.
 * This is not a separate window. It's the AI chat interface where:
 * - Brainstorming happens
 * - Work is assigned to Twin/Co-worker
 * - External agents/tools communicate
 * - All incoming information is received, classified, staged
 * - Proposals are presented for human approval
 *
 * Nav ID: chat
 * Route: /app/chat
 * Projection ID: platform.chat
 * Version: 1.0.0
 */

import { SurfaceBackendContract } from "./types";

export const chatSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "chat",
  route: "/app/chat",
  label: "Chat",
  projectionId: "platform.chat",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_session",
  primaryTable: "spine_sessions",
  supportingTables: [
    "spine_session_messages",
    "spine_triage_envelopes",
    "spine_triage_decisions",
    "spine_memory_candidates",
    "spine_knowledge_items",
    "spine_assignments",
    "spine_approvals",
    "spine_proposals",
    "spine_proposal_evidence",
    "spine_twin_context",
  ],
  readMode: "timeline",
  commands: [
    {
      commandId: "chat.send-message",
      commandVersion: "1.0.0",
      capabilityId: "chat.send",
      authority: "user",
      governanceRequired: false,
    },
    {
      commandId: "chat.assign-work",
      commandVersion: "1.0.0",
      capabilityId: "twin.assign",
      authority: "user",
      governanceRequired: false,
    },
    {
      commandId: "chat.create-proposal",
      commandVersion: "1.0.0",
      capabilityId: "twin.propose",
      authority: "twin",
      governanceRequired: true,
    },
    {
      commandId: "chat.approve-proposal",
      commandVersion: "1.0.0",
      capabilityId: "human.approve",
      authority: "human_approval",
      governanceRequired: true,
    },
    {
      commandId: "chat.reject-proposal",
      commandVersion: "1.0.0",
      capabilityId: "human.approve",
      authority: "human_approval",
      governanceRequired: true,
    },
    {
      commandId: "chat.modify-proposal",
      commandVersion: "1.0.0",
      capabilityId: "human.approve",
      authority: "human_approval",
      governanceRequired: true,
    },
    {
      commandId: "chat.request-evidence",
      commandVersion: "1.0.0",
      capabilityId: "twin.retrieve",
      authority: "user",
      governanceRequired: false,
    },
    {
      commandId: "chat.escalate-to-human",
      commandVersion: "1.0.0",
      capabilityId: "triage.escalate",
      authority: "twin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "triage-hub",
    publishEvents: [
      { eventType: "chat.message.sent", version: "1.0.0" },
      { eventType: "chat.work.assigned", version: "1.0.0" },
      { eventType: "chat.proposal.created", version: "1.0.0" },
      { eventType: "chat.proposal.approved", version: "1.0.0" },
      { eventType: "chat.proposal.rejected", version: "1.0.0" },
      { eventType: "chat.proposal.modified", version: "1.0.0" },
      { eventType: "triage.envelope.received", version: "1.0.0" },
      { eventType: "triage.envelope.classified", version: "1.0.0" },
      { eventType: "triage.envelope.staged", version: "1.0.0" },
      { eventType: "triage.envelope.quarantined", version: "1.0.0" },
      { eventType: "triage.decision.made", version: "1.0.0" },
    ],
    consumeEvents: [
      { eventType: "twin.observation", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "twin.context.gathered", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "twin.recommendation", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "capability.execution.started", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "capability.execution.completed", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "capability.execution.failed", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "assignment.progress", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "assignment.completed", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "verification.requested", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "promotion.approved", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "external.agent.message", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "webhook.received", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "mcp.tool.invoked", supportedVersions: ">=1.0.0 <2.0.0" },
    ],
    stream: "triage-hub-stream",
    idempotencyScope: "tenant:chat:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: true, role: true, department: true },
};

export const triageHubSurface = chatSurface;
