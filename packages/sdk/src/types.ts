/**
 * @spineworkspace/sdk/types — Type exports
 *
 * Re-export contracts and common types for SDK consumers.
 */

export type {
  PlatformContext,
  Capability,
  CapabilityExecution,
  CapabilityResult,
  Memory,
  MemoryQuery,
  Proposal,
  ProposalRequest,
  PlatformRequest,
  PlatformResponse,
  DiscoveryQuery,
  DiscoveryResult,
  Entity,
  Account,
} from "./contracts";

export type { AccountsClient } from "./accounts";

export type { CapabilityClient } from "./capability";

export type { MemoryClient } from "./memory";

export type { ProposalsClient } from "./proposals";
