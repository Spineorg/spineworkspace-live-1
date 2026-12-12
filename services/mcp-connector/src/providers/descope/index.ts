/**
 * Descope MCP Adapter — internal execution surface.
 *
 * This is NOT a public MCP server. External AI clients (ChatGPT, Claude,
 * Perplexity, Hermes) connect to the IW-Spine-Network MCP package, never to
 * this adapter. The three tools exposed here are internal runtime tools used
 * by Hermes / the capability execution path only.
 *
 * Canonical law: IW-Spine-Network MCP exposes SpineWorkspace semantics.
 * Capability Fabric resolves bounded action. Governance authorizes
 * consequence. Hermes coordinates. Descope MCP resolves outbound
 * authorization and executes the activated provider route.
 */

import { DescopeConnectionResolver } from "./descope-connection-resolver";
import { DescopeCapabilityExecutor } from "./descope-capability-executor";
import type { DescopeClientConfig } from "./descope-client";
import type {
  AuthorizationResolutionRequest,
  AuthorizedCapabilityInvocation,
  CapabilityExecutionResult,
  ResolvedAuthorizationContext,
} from "./descope-types";

export interface DescopeAdapterConfig extends DescopeClientConfig {
  /** Continuity return-path emitter (Connector Sync / execution event). */
  emitResult?: import("./descope-capability-executor").ResultEmitter;
}

export class DescopeMcpAdapter {
  private readonly resolver: DescopeConnectionResolver;
  private readonly executor: DescopeCapabilityExecutor;

  constructor(config: DescopeAdapterConfig) {
    this.resolver = new DescopeConnectionResolver(config);
    this.executor = new DescopeCapabilityExecutor(
      config,
      config.emitResult ?? (async () => undefined)
    );
  }

  /** descope_connection_resolve — internal tool. */
  async connectionResolve(
    req: AuthorizationResolutionRequest
  ): Promise<ResolvedAuthorizationContext> {
    return this.resolver.resolve(req);
  }

  /** descope_connection_health — internal tool. */
  async connectionHealth(connectionId: string) {
    return this.resolver.health(connectionId);
  }

  /** descope_capability_execute — internal tool. */
  async capabilityExecute(
    invocation: AuthorizedCapabilityInvocation,
    resolved: ResolvedAuthorizationContext
  ): Promise<CapabilityExecutionResult> {
    return this.executor.execute(invocation, resolved);
  }
}

export * from "./descope-types";
export { DescopeAdapterErrors } from "./descope-errors";
export type { DescopeClientConfig } from "./descope-client";
export type { ResultEmitter } from "./descope-capability-executor";
